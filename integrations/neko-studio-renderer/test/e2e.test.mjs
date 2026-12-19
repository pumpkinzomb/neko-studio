// End to end: a real account server (web/accounts.mjs + PostgreSQL), the
// renderer's OAuth login with the render scope, a job created by the signed-in
// browser with one server upload and one file linked from this device, and
// `serve --once` running the real agent_runtime.local_render with FFmpeg.
// Skips with the reason when PostgreSQL, web/node_modules, FFmpeg or a Python
// with Pillow is missing. NEKO_RENDERER_PYTHON picks the Python.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {after, before, it} from 'node:test';
import {fileURLToPath} from 'node:url';
import {mediaId} from '../media.mjs';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const RENDERER = fileURLToPath(new URL('../renderer.mjs', import.meta.url));
const which = (name) => { try { return execFileSync('/usr/bin/env', ['which', name], {encoding: 'utf8'}).trim(); } catch { return ''; } };
const ffmpeg = existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : which('ffmpeg');
const ffprobe = existsSync('/opt/homebrew/bin/ffprobe') ? '/opt/homebrew/bin/ffprobe' : which('ffprobe');

let dir;
async function python() {
  const works = (exe) => { try { execFileSync(exe, ['-c', 'import PIL, agent_runtime.local_render'], {cwd: repo, stdio: 'ignore', timeout: 180_000}); return true; } catch { return false; } };
  for (const exe of [process.env.NEKO_RENDERER_PYTHON, path.join(repo, '.venv', 'bin', 'python')].filter(Boolean)) if (existsSync(exe) && works(exe)) return exe;
  const uv = existsSync('/opt/homebrew/bin/uv') ? '/opt/homebrew/bin/uv' : which('uv');
  if (!uv) return null;
  // No Studio .venv here: an ephemeral uv environment with Pillow, outside the checkout.
  const wrapper = path.join(dir, 'python');
  await writeFile(wrapper, `#!/bin/sh\nexec "${uv}" run --quiet --no-project --with 'pillow>=13' --python 3.12 python "$@"\n`);
  await chmod(wrapper, 0o755);
  return works(wrapper) ? wrapper : null;
}

const skip = !process.env.NEKO_TEST_DATABASE_URL ? 'NEKO_TEST_DATABASE_URL is not set'
  : !existsSync(path.join(repo, 'web', 'node_modules')) ? 'web/node_modules is missing'
    : !ffmpeg || !ffprobe ? 'FFmpeg/ffprobe not found' : false;
let studio, py, skipReason = skip;
before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'neko-renderer-e2e-'));
  if (skipReason) return;
  py = await python();
  if (!py) { skipReason = 'no Python with Pillow (create the Studio .venv, install uv, or set NEKO_RENDERER_PYTHON)'; return; }
  const {startStudio} = await import('../../neko-studio-mcp-bridge/test/studio-server.mjs');
  studio = await startStudio({projects: [{id: 'demo-short', name: 'Demo short film'}]});
});
after(async () => {
  await studio?.stop();
  await rm(dir, {recursive: true, force: true});
});

function run(args, env, onLine) {
  const child = spawn(process.execPath, [RENDERER, ...args], {env: {PATH: process.env.PATH, HOME: process.env.HOME, ...env}, stdio: ['ignore', 'pipe', 'pipe']});
  let stdout = '', stderr = '';
  child.stdout.on('data', (c) => { stdout += c; onLine?.(stdout); });
  child.stderr.on('data', (c) => { stderr += c; });
  return {child, done: new Promise((resolve) => child.once('exit', (code) => resolve({code, stdout, stderr})))};
}

it('renders a server upload plus a device-linked file on this PC', {timeout: 300_000}, async (t) => {
  if (skipReason) return t.skip(skipReason);
  const env = {NEKO_RENDERER_HOME: path.join(dir, 'home'), NEKO_RENDERER_OUTPUT: path.join(dir, 'Movies'), NEKO_RENDERER_CACHE: path.join(dir, 'cache'),
    NEKO_RENDERER_STUDIO_ROOT: repo, NEKO_RENDERER_PYTHON: py};

  // 1. Login with the render scope; the consent is approved like a signed-in user would.
  let approved;
  const login = run(['login', '--url', studio.origin, '--name', 'Test render PC'], env, (out) => {
    const m = /^(http\S+\/oauth\/authorize\?\S+)$/m.exec(out);
    if (m && !approved) approved = studio.approve(m[1], {edit: false});
  });
  const loggedIn = await login.done;
  assert.equal(loggedIn.code, 0, loggedIn.stderr);
  assert.equal((await approved).status, 200);
  assert.match(new URL(/^(http\S+\/oauth\/authorize\?\S+)$/m.exec(loggedIn.stdout)[1]).searchParams.get('scope'), /^render$/);
  const device = (await studio.devices()).find((d) => d.clientName === 'Test render PC');
  assert.deepEqual(device.scopes, ['render']);

  // 2. Media: one upload on the server, one file only on this PC.
  const uploads = path.join(studio.home, '.vimax/accounts/alice/work/.working_dir/demo-short/uploads');
  await mkdir(uploads, {recursive: true});
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24', '-t', '1', '-pix_fmt', 'yuv420p', path.join(uploads, 'clip.mp4')]);
  const linked = path.join(dir, 'linked');
  await mkdir(linked);
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=640x360', '-frames:v', '1', path.join(linked, 'still.png')]);
  const stillId = await mediaId(path.join(linked, 'still.png'));
  const added = await run(['folders', 'add', linked], env).done;
  assert.equal(added.code, 0, added.stderr);

  // 3. The browser queues the job (same body as /api/cut, mixed media).
  const shot = (p) => ({path: p, startMs: 0, durationMs: 1000, fit: true, cues: []});
  const job = {sessionId: 'demo-short', portrait: false, preview: false, normalize: false, shots: [shot('uploads/clip.mp4'), shot(stillId)],
    transitions: [{type: 'cut', durationMs: 0}],
    look: {style: 'plain', heading: '', safe: {top: .05, bottom: .05, left: .04, right: .04}, output: {resolution: 720, fps: 24, quality: 'standard'}, layers: []}};
  const browser = (route, init = {}) => fetch(studio.origin + route, {...init, headers: {cookie: studio.cookie, origin: studio.origin, 'content-type': 'application/json', ...init.headers}});
  const created = await browser('/api/render-jobs', {method: 'POST', body: JSON.stringify({label: 'none', job})});
  assert.equal(created.status, 201, await created.clone().text());
  const {job: queued} = await created.json();

  // 4. The PC renders it.
  const served = await run(['serve', '--once'], env).done;
  assert.equal(served.code, 0, served.stderr);
  const state = await (await browser('/api/render-jobs?project=demo-short')).json();
  const done = state.jobs.find((j) => j.id === queued.id);
  assert.equal(done.status, 'done', JSON.stringify(done));
  assert.equal(state.online, true);
  const out = path.join(dir, 'Movies', 'Demo short film');
  assert.deepEqual(await readdir(out), [done.result.filename]);
  const bytes = await readFile(path.join(out, done.result.filename));
  assert.equal(done.result.bytes, bytes.length);
  assert.equal(done.result.sha256, createHash('sha256').update(bytes).digest('hex'));
  const probe = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path.join(out, done.result.filename)], {encoding: 'utf8'}));
  const video = probe.streams.find((s) => s.codec_type === 'video');
  assert.equal(video.height, done.result.height);
  assert.ok(Math.abs(Number(probe.format.duration) - 2) < 0.3, 'duration ' + probe.format.duration);
  // The server upload was verified into the content-addressed cache.
  assert.equal((await readdir(path.join(dir, 'cache'))).length, 1);
});
