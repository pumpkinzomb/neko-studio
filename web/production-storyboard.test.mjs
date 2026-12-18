// The storyboard route with a fake board worker: offline, no Python, no provider.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach, expect, it} from 'vitest';
import {checkBoardState, createProductionStoryboardRoute, parseBoardOutput, storyboardEnv} from './production-storyboard.mjs';

const source = path.dirname(fileURLToPath(import.meta.url));
const cleanup = [];
afterEach(async () => { while (cleanup.length) await cleanup.pop()(); });

async function start({busy = () => false, projects = ['known', 'fails', 'garbled', 'stale', 'plain']} = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vimax-board-'));
  cleanup.push(() => rm(root, {recursive: true, force: true}));
  let queue = Promise.resolve();
  const order = [];
  const built = [];
  const route = createProductionStoryboardRoute({
    repoRoot: root,
    pythonCommand: () => ({command: process.execPath, args: [path.join(source, 'test/fake-studio-board.mjs')]}),
    env: storyboardEnv({...process.env, OPENAI_API_KEY: 'sk-secret', UV_PUBLISH_TOKEN: 'secret', GEMINI_API_KEY: 'x'}, '/app/root'),
    sessionExists: async (id) => projects.includes(id) || id === 'no-plan',
    hasProduction: async (id) => id !== 'no-plan',
    isBusy: busy,
    serialize: (work) => { const result = queue.then(() => { order.push('start'); return work(); }).finally(() => order.push('end')); queue = result.catch(() => {}); return result; },
    onBuilt: (id) => built.push(id),
  });
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://' + request.headers.host);
    try {
      if (!await route.handle(request, response, url)) { response.writeHead(404); response.end('{}'); }
    } catch (error) {
      response.writeHead(error.statusCode || 500); response.end(JSON.stringify({error: error.message}));
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/production-storyboard`;
  const calls = async () => (await readFile(path.join(root, 'calls.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const status = (id) => fetch(base + '?sessionId=' + encodeURIComponent(id));
  const build = (body, headers = {}) => fetch(base, {method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify(body)});
  return {root, base, calls, status, build, built, order};
}

it('reads status and builds only on an explicit POST, with a provider-free worker', async () => {
  const api = await start();
  const status = await api.status('known');
  expect(status.status).toBe(200);
  expect(await status.json()).toEqual({state: 'missing', sceneCount: 2, shotCount: 5, dependencyCount: 3, duration: 42.5, changedShots: 0});
  expect(api.built).toEqual([]);
  const [call] = await api.calls();
  expect(call.request).toEqual({sessionId: 'known', operation: 'status'});
  expect(call.argv).toEqual(['-m', 'agent_runtime.studio_board']);
  expect(await realpath(call.cwd)).toBe(await realpath(api.root));
  expect(call.env.PYTHONPATH).toBe('/app/root');
  expect(call.env.UV_OFFLINE).toBe('1');
  for (const secret of ['OPENAI_API_KEY', 'UV_PUBLISH_TOKEN', 'GEMINI_API_KEY']) expect(call.env).not.toHaveProperty(secret);

  const built = await api.build({sessionId: 'known'});
  expect(built.status).toBe(200);
  expect((await built.json()).state).toBe('ready');
  expect(api.built).toEqual(['known']);
  expect((await api.calls()).map((c) => c.request.operation)).toEqual(['status', 'build']);
  expect(await (await api.status('stale')).json()).toMatchObject({state: 'stale', changedShots: 2});
});

it('rejects unknown projects, cross-origin or non-JSON builds and busy studios without running the worker', async () => {
  let busy = false;
  const api = await start({busy: () => busy});
  expect((await api.status('../other')).status).toBe(400);
  expect((await api.status('missing')).status).toBe(404);
  expect((await api.status('no-plan')).status).toBe(404);
  expect((await api.build({sessionId: 'known'}, {origin: 'https://evil.invalid'})).status).toBe(403);
  expect((await fetch(api.base, {method: 'POST', body: JSON.stringify({sessionId: 'known'})})).status).toBe(403);
  expect((await api.build({sessionId: 42})).status).toBe(400);
  expect((await api.build({sessionId: 'missing'})).status).toBe(404);
  expect((await fetch(api.base, {method: 'DELETE'})).status).toBe(404);
  busy = true;
  const refused = await api.build({sessionId: 'known'});
  expect(refused.status).toBe(409);
  expect(await api.calls()).toEqual([]);
});

it('reports worker errors and malformed answers, and runs requests one at a time', async () => {
  const api = await start();
  const failed = await api.build({sessionId: 'fails'});
  expect(failed.status).toBe(409);
  expect(await failed.json()).toEqual({error: 'The saved production changed while building.'});
  expect(api.built).toEqual([]);
  expect((await api.status('garbled')).status).toBe(502);
  await Promise.all([api.build({sessionId: 'known'}), api.status('known'), api.build({sessionId: 'plain'})]);
  expect(api.order.join(',')).toBe(Array(5).fill('start,end').join(','));
});

it('accepts exactly the board contract', () => {
  const ready = {state: 'ready', sceneCount: 1, shotCount: 2, dependencyCount: 0, duration: 8, changedShots: 0};
  expect(checkBoardState({...ready, extra: 1})).toEqual(ready);
  expect(checkBoardState({...ready, state: 'building'})).toBeNull();
  expect(checkBoardState({...ready, shotCount: -1})).toBeNull();
  expect(checkBoardState({...ready, duration: '8'})).toBeNull();
  expect(parseBoardOutput('log\n' + JSON.stringify(ready) + '\n', 0)).toEqual({state: ready});
  expect(parseBoardOutput(JSON.stringify(ready) + '\nlog', 0).statusCode).toBe(502);
  expect(parseBoardOutput(JSON.stringify({error: 'x'.repeat(900)}), 1).error).toHaveLength(300);
  expect(parseBoardOutput(JSON.stringify({error: 'nope'}), 0).statusCode).toBe(502);
});

async function realpath(p) {
  const {realpath: resolve} = await import('node:fs/promises');
  return resolve(p);
}
