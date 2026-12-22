// Drives the real server entry (source and installed layouts) with a production
// built by the browser's own code. Offline: no provider, no generation.
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {cp, copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach, expect, it} from 'vitest';
import {checkProduction, sameProduction} from './production-projects.mjs';
import {checkProductionAnswer, replaceShot, sampleAnswer, sampleRequest} from './src/production.ts';

const source = path.dirname(fileURLToPath(import.meta.url));
// The project Python, resolved like server.mjs does in a checkout: VIMAX_PYTHON_CMD, else the repo .venv
// (`uv sync --frozen`, as in the Dockerfile and CI). A bare system python3 lacks the board's packages.
const repoVenv = path.resolve(source, '../.venv/bin/python3');
const python = process.env.VIMAX_PYTHON_CMD || (existsSync(repoVenv) ? repoVenv : 'python3');
const cleanup = [];
afterEach(async () => { while (cleanup.length) await cleanup.pop()(); });

function sample(prefix = 'a') {
  let n = 0;
  const result = checkProductionAnswer(sampleAnswer('en'), sampleRequest('en'), (kind) => `${prefix}${kind}${++n}`);
  if (!result.ok) throw new Error('sample production did not check');
  return result.production;
}

async function workspace(layout) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vimax-production-'));
  cleanup.push(() => rm(root, {recursive: true, force: true}));
  await mkdir(path.join(root, '.vimax/logs'), {recursive: true});
  await mkdir(path.join(root, '.working_dir/other'), {recursive: true});
  await writeFile(path.join(root, '.working_dir/other/notes.txt'), 'keep');
  await writeFile(path.join(root, '.vimax/sessions.json'), JSON.stringify({active_session_id: 'other', sessions: {other: {session_id: 'other', working_dir: '.working_dir/other'}}}));
  let client = source;
  if (layout === 'installed') {
    client = path.join(root, '.vimax/clients/test/web');
    await mkdir(client, {recursive: true});
    for (const file of ['server.mjs', 'motion.mjs', 'server-lib.mjs', 'config-store.mjs', 'experimental.mjs', 'director.mjs','pd-usage.mjs', 'director-core.mjs', 'production-core.mjs', 'production-projects.mjs', 'production-storyboard.mjs', 'cut-route.mjs', 'trends.mjs','studio-tools.mjs','timeline.mjs','edit-store.mjs','pd-chat.mjs','project-tools.mjs','cueDirection.mjs','production-skills.mjs','editorial-review.mjs','production-director.mjs','pd-collaboration.mjs','screening.mjs','viewer-check.mjs','conversation-store.mjs','sqlite-file.mjs','local-stores.mjs','worker-stores.mjs','knowledge.mjs','settings-summary.mjs']) {
      await copyFile(path.join(source, file), path.join(client, file));
    }
    await cp(path.join(source, 'publishing'), path.join(client, 'publishing'), {recursive: true});
    await symlink(path.join(source, 'node_modules'), path.join(client, 'node_modules'), 'junction');
  }
  return {root, client};
}

async function start({root, client}, layout) {
  const server = spawn(process.execPath, [path.join(client, 'server.mjs')], {
    cwd: root,
    env: {...process.env, VIMAX_WORKSPACE_ROOT: root, VIMAX_WEB_PORT: '0', VIMAX_WEB_HOST: '127.0.0.1',
      VIMAX_AGENT_COMMAND: process.execPath, VIMAX_AGENT_ARGS: '',
      VIMAX_AGENT_ENTRY: layout === 'installed' ? path.resolve(source, '../main_agent.py') : path.join(source, 'test/controlled-agent.mjs'),
      PYTHONPATH: '', VIMAX_PYTHON_CMD: python},
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const stop = async () => {
    if (server.exitCode !== null) return;
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  };
  cleanup.push(stop);
  const [line] = await once(server.stdout, 'data');
  const base = String(line).trim().split(' ').at(-1);
  const send = (method, body, headers = {}) => fetch(base + '/api/production-projects', {
    method, headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify(body),
  });
  const get = async (sessionId) => fetch(base + '/api/production-projects?sessionId=' + encodeURIComponent(sessionId));
  return {base, stop, send, get};
}

const sessions = async (root) => JSON.parse(await readFile(path.join(root, '.vimax/sessions.json'), 'utf8')).sessions;

it.each(['source', 'installed'])('creates one real project per production, reads and saves shot edits (%s)', async (layout) => {
  const project = await workspace(layout);
  let api = await start(project, layout);
  const production = sample();

  // Double submit and overlapping requests return the same project.
  const created = await Promise.all([1, 2, 3].map(() => api.send('POST', {production})));
  expect(created.map((r) => r.status)).toEqual([200, 200, 200]);
  const ids = await Promise.all(created.map((r) => r.json()));
  const {sessionId} = ids[0];
  expect(ids).toEqual([{sessionId}, {sessionId}, {sessionId}]);
  expect(Object.keys(await sessions(project.root)).sort()).toEqual(['other', sessionId].sort());
  expect((await sessions(project.root))[sessionId].project_name).toBe(production.title);
  expect((await (await fetch(api.base + '/api/sessions')).json()).sessions.map((s) => s.sessionId)).toContain(sessionId);
  expect(await (await api.get(sessionId)).json()).toEqual({production});
  expect(await (await api.get('other')).json()).toEqual({production: null});
  expect(await readFile(path.join(project.root, '.working_dir/other/notes.txt'), 'utf8')).toBe('keep');

  // A retry after a restart still finds the same project.
  await api.stop();
  api = await start(project, layout);
  expect(await (await api.send('POST', {production})).json()).toEqual({sessionId});
  expect(Object.keys(await sessions(project.root))).toHaveLength(2);

  const shot = production.scenes[1].shots[0];
  const edited = replaceShot(production, shot.id, {...shot.plan, sound: 'Only rain', beats: [{...shot.plan.beats[0], camera: 'Handheld'}]});
  expect((await api.send('PUT', {sessionId, production: edited})).status).toBe(200);
  expect(await (await api.get(sessionId)).json()).toEqual({production: edited});

  // Only shot plans of the same production may change.
  for (const changed of [
    {...edited, title: 'Another film'},
    {...edited, scenes: edited.scenes.slice(1)},
    {...edited, scenes: [{...edited.scenes[0], id: 'other-key'}, ...edited.scenes.slice(1)]},
    {...edited, scenes: edited.scenes.map((s, i) => i ? s : {...s, shots: s.shots.slice(1)})},
    sample('b'),
  ]) expect((await api.send('PUT', {sessionId, production: changed})).status).toBe(409);
  expect((await api.send('PUT', {sessionId: 'other', production: edited})).status).toBe(409);
  expect((await api.send('PUT', {sessionId: 'missing', production: edited})).status).toBe(404);
  expect(await (await api.get(sessionId)).json()).toEqual({production: edited});
  const files = await readdir(path.join(project.root, '.working_dir', sessionId, 'production'));
  expect(files).toEqual(['production.json']);

  // Validation, ids and same-origin JSON.
  expect((await api.send('POST', {production}, {origin: 'https://other.invalid'})).status).toBe(403);
  expect((await fetch(api.base + '/api/production-projects', {method: 'POST', body: JSON.stringify({production})})).status).toBe(403);
  expect((await api.send('POST', {production: {...production, version: 2}})).status).toBe(400);
  expect((await api.send('POST', {production: {...production, scenes: []}})).status).toBe(400);
  expect((await api.send('PUT', {sessionId: '../other', production: edited})).status).toBe(400);
  expect((await api.get('../other')).status).toBe(400);
  expect((await api.get('missing')).status).toBe(404);
  expect(Object.keys(await sessions(project.root))).toHaveLength(2);
});

it('refuses to create or save while a turn is running', async () => {
  const project = await workspace('source');
  const api = await start(project, 'source');
  const post = (route, body) => fetch(api.base + route, {method: 'POST', body: JSON.stringify(body)});
  const production = sample();
  const {sessionId} = await (await api.send('POST', {production})).json();
  expect((await post('/api/agent/start', {sessionId: 'other'})).status).toBe(200);
  expect((await post('/api/messages', {sessionId: 'other', text: 'plan a film'})).status).toBe(202);
  expect((await api.send('POST', {production: sample('c')})).status).toBe(409);
  expect((await api.send('PUT', {sessionId, production})).status).toBe(409);
  expect(Object.keys(await sessions(project.root))).toHaveLength(2);
  await writeFile(path.join(project.root, 'finish-turn'), 'ok');
  await expect.poll(async () => (await api.send('POST', {production: sample('c')})).status).toBe(200);
});

it('accepts exactly the browser production shape', () => {
  const production = sample();
  expect(checkProduction(JSON.parse(JSON.stringify(production)))).toEqual(production);
  expect(checkProduction({...production, extra: true})).toEqual(production);
  expect(checkProduction({...production, language: 'fr'})).toBeNull();
  expect(checkProduction({...production, scenes: [{...production.scenes[0], shots: [{id: 'x', plan: {}}]}]})).toBeNull();
  const duplicate = {...production, scenes: [production.scenes[0], production.scenes[0]]};
  expect(checkProduction(duplicate)).toBeNull();
  expect(sameProduction(production, production)).toBe(true);
});

// Needs the Python board module (agent_runtime/studio_board.py) and the project runtime it imports
// (pydantic, langchain_core, OpenCV); offline, no provider. CI provisions it and must not skip.
const boardModule = path.resolve(source, '../agent_runtime/studio_board.py');
const boardRuntime = existsSync(boardModule) && spawnSync(python, ['-c', 'import agents.camera_image_generator, interfaces, pipelines.script2video_pipeline'],
  {cwd: path.resolve(source, '..'), stdio: 'ignore', timeout: 60_000}).status === 0;
if (!boardRuntime && process.env.CI) throw Error('CI must provide the project Python runtime (uv sync --frozen) for the storyboard tests');
it.runIf(boardRuntime).each(['source', 'installed'])('builds the offline ViMax storyboard of a saved production (%s)', async (layout) => {
  const project = await workspace(layout);
  const api = await start(project, layout);
  const production = sample();
  const {sessionId} = await (await api.send('POST', {production})).json();
  const board = (method = 'GET') => fetch(api.base + '/api/production-storyboard' + (method === 'GET' ? '?sessionId=' + sessionId : ''),
    method === 'GET' ? {} : {method, headers: {'content-type': 'application/json'}, body: JSON.stringify({sessionId})});
  const saved = await readFile(path.join(project.root, '.working_dir', sessionId, 'production/production.json'), 'utf8');
  const shots = production.scenes.reduce((n, scene) => n + scene.shots.length, 0);

  expect(await (await board()).json()).toMatchObject({state: 'missing'});
  expect(existsSync(path.join(project.root, '.working_dir', sessionId, 'production/vimax'))).toBe(false);
  const built = await board('POST');
  expect(built.status).toBe(200);
  expect(await built.json()).toMatchObject({state: 'ready', sceneCount: production.scenes.length, shotCount: shots, changedShots: shots});
  expect(await (await board()).json()).toMatchObject({state: 'ready', changedShots: 0});

  const listed = (await (await fetch(api.base + '/api/artifacts?session=' + sessionId)).json()).artifacts.map((a) => a.path);
  for (const [n, scene] of production.scenes.entries()) {
    expect(listed).toEqual(expect.arrayContaining([`production/vimax/scene_${n}/storyboard.json`, `production/vimax/scene_${n}/camera_tree.json`,
      ...scene.shots.map((_, i) => `production/vimax/scene_${n}/shots/${i}/shot_description.json`)]));
  }
  expect(listed.filter((p) => p.startsWith('production/vimax/') && !p.endsWith('.json'))).toEqual([]);
  expect(await readFile(path.join(project.root, '.working_dir', sessionId, 'production/production.json'), 'utf8')).toBe(saved);

  const shot = production.scenes[0].shots[0];
  expect((await api.send('PUT', {sessionId, production: replaceShot(production, shot.id, {...shot.plan, sound: 'Only rain'})})).status).toBe(200);
  expect(await (await board()).json()).toMatchObject({state: 'stale', changedShots: 1});
  expect(await (await board('POST')).json()).toMatchObject({state: 'ready', changedShots: 1});
  expect(await (await board()).json()).toMatchObject({state: 'ready', changedShots: 0});
  expect((await fetch(api.base + '/api/production-storyboard?sessionId=other')).status).toBe(404);
}, 30000);
