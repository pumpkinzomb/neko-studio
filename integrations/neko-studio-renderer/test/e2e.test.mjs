// End to end: a real account server (web/accounts.mjs + PostgreSQL), the
// renderer's OAuth login with the render scope, a job created by the signed-in
// browser with one server upload and one file linked from this device, and
// `serve --once` running the real agent_runtime.local_render with FFmpeg.
// Skips with the reason when PostgreSQL, web/node_modules, FFmpeg or a Python
// with Pillow is missing. NEKO_RENDERER_PYTHON picks the Python.
import assert from 'node:assert/strict';
import {execFileSync, spawn, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {after, before, it} from 'node:test';
import {fileURLToPath} from 'node:url';
import {mediaId} from '../media.mjs';
import {findExport} from '../exports.mjs';
import {screening} from '../../neko-studio-mcp-bridge/local-review.mjs';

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
  // The same cut is saved as revision 1, and the editor sends the digest of its draft along.
  const draft = {version: 1, heading: '', overlays: [], clips: job.shots.map((s, i) => ({...s, id: 'c' + i, name: 'c' + i, focusX: .5}))};
  const stored = await browser('/api/studio-timeline', {method: 'PUT', body: JSON.stringify({session: 'demo-short', revision: 0, data: draft})});
  assert.equal(stored.status, 200, await stored.clone().text());
  const {editDigest} = await import('../../../web/edit-review.mjs');
  const created = await browser('/api/render-jobs', {method: 'POST', body: JSON.stringify({label: 'none', job, origin: {edit: editDigest(draft, job.look.output)}})});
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
  // The bridge opens this very file for revision 1 without a dialog, and nothing for revision 2.
  const shown = [], p = {home: env.NEKO_RENDERER_HOME};
  const look = (revision) => screening({project_id: 'demo-short', revision, mode: 'frames', times_ms: [500]}, {status: 'ok', revision, totalMs: 2000, clips: []},
    async () => { throw Error('dialog'); }, async (cmd, args) => { shown.push(args[args.indexOf('-i') + 1]); return execFileSync(ffmpeg, args); }, undefined,
    (project, wanted) => findExport(p, {project, revision: wanted, studio: studio.origin}));
  const screened = await look(1);
  assert.equal(path.basename(shown[0]), done.result.filename);
  assert.deepEqual([...Buffer.from(screened[1].data, 'base64').subarray(0, 2)], [0xff, 0xd8]);
  assert.equal(JSON.parse(screened.at(-1).text).export.revision, 1);
  await assert.rejects(look(2), /dialog/);
  // The server upload was verified into the content-addressed cache.
  const cached = (await mediaId(path.join(uploads,'clip.mp4'))).slice(6);
  const cache = path.join(dir,'cache');
  assert.deepEqual((await readdir(cache)).filter(name => name !== 'pieces-v1'), [cached]);
  assert.deepEqual(await readFile(path.join(cache,cached)), await readFile(path.join(uploads,'clip.mp4')));
});

it('renders music (device soundtrack + server timeline audio), 0.34x slow motion, and serves a play link', {timeout: 300_000}, async (t) => {
  if (skipReason) return t.skip(skipReason);
  // Same renderer home as the first test: already logged in, folder linked.
  const env = {NEKO_RENDERER_HOME: path.join(dir, 'home'), NEKO_RENDERER_OUTPUT: path.join(dir, 'Movies2'), NEKO_RENDERER_CACHE: path.join(dir, 'cache'),
    NEKO_RENDERER_STUDIO_ROOT: repo, NEKO_RENDERER_PYTHON: py};
  const uploads = path.join(studio.home, '.vimax/accounts/alice/work/.working_dir/demo-short/uploads');
  await mkdir(uploads, {recursive: true});
  // A timeline music layer from the server (an audio overlay, as the editor saves it) ...
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=330:d=6', '-c:a', 'aac', path.join(uploads, 'bgm.m4a')]);
  // ... and a replacement soundtrack only on this PC (job.music, content id).
  const linked = path.join(dir, 'linked');
  await mkdir(linked, {recursive: true});
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=880:d=6', '-c:a', 'aac', path.join(linked, 'song.m4a')]);
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=f=220:d=2', '-t', '2',
    '-pix_fmt', 'yuv420p', '-shortest', path.join(uploads, 'talk.mp4')]);
  const songId = await mediaId(path.join(linked, 'song.m4a'));
  assert.equal((await run(['folders', 'add', linked], env).done).code, 0);

  const job = {sessionId: 'demo-short', portrait: false, preview: true, normalize: false,
    shots: [{path: 'uploads/talk.mp4', startMs: 0, durationMs: 2000, rate: 0.34, fit: true, cues: []}], transitions: [],
    music: {path: songId, startMs: 500},
    look: {style: 'plain', heading: '', safe: {top: .05, bottom: .05, left: .04, right: .04}, output: {resolution: 720, fps: 24, quality: 'compact'},
      layers: [{kind: 'audio', shot: 0, at: 0, duration: 2000, timeline: true, path: 'uploads/bgm.m4a', sourceMs: 0, gain: 60}]}};
  const browser = (route, init = {}) => fetch(studio.origin + route, {...init, headers: {cookie: studio.cookie, origin: studio.origin, 'content-type': 'application/json', ...init.headers}});
  // A look the renderer cannot read is refused when queued, not on the PC.
  const refused = await browser('/api/render-jobs', {method: 'POST', body: JSON.stringify({label: 'none', job: {...job, look: {...job.look, safe: undefined}}})});
  assert.equal(refused.status, 400);
  assert.deepEqual(await refused.json(), {error: 'invalid_job', field: 'look.safe'});
  const created = await browser('/api/render-jobs', {method: 'POST', body: JSON.stringify({label: 'none', job})});
  assert.equal(created.status, 201, await created.clone().text());
  const {job: queued} = await created.json();

  // A long-running serve (as under the LaunchAgent): the play link works while it runs.
  const serving = run(['serve'], env);
  let done;
  try {
    for (let i = 0; i < 240 && !done; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const state = await (await browser('/api/render-jobs?project=demo-short')).json();
      const j = state.jobs.find((x) => x.id === queued.id);
      if (j?.status === 'failed') assert.fail(JSON.stringify(j));
      if (j?.status === 'done') done = j;
    }
    assert.ok(done, 'render did not finish');
    const file = path.join(dir, 'Movies2', 'Demo short film', done.result.filename);
    assert.equal(done.result.location, file.startsWith(os.homedir() + path.sep) ? '~' + file.slice(os.homedir().length) : file);
    assert.match(done.result.localUrl, /^http:\/\/127\.0\.0\.1:\d+\/r\/[A-Za-z0-9_-]{43}\.mp4$/);
    const bytes = await readFile(file);
    const ranged = await fetch(done.result.localUrl, {headers: {range: 'bytes=0-99', origin: studio.origin}});
    assert.equal(ranged.status, 206);
    assert.equal(ranged.headers.get('access-control-allow-origin'), studio.origin);
    assert.deepEqual(Buffer.from(await ranged.arrayBuffer()), bytes.subarray(0, 100));

    const probe = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_streams', file], {encoding: 'utf8'}));
    const audio = probe.streams.find((s) => s.codec_type === 'audio');
    assert.ok(Math.abs(Number(audio.duration) - 2) < 0.1, 'audio ' + audio.duration);
    // The soundtrack (880 Hz) replaced the clip's 220 Hz sound; the 330 Hz layer is mixed on top.
    const level = (f) => {
      const r = spawnSync(ffmpeg, ['-v', 'info', '-i', file, '-af', `bandpass=f=${f}:width_type=q:w=8,volumedetect`, '-f', 'null', '-'], {encoding: 'utf8'});
      return Number(/mean_volume: (-?[\d.]+) dB/.exec(r.stderr)?.[1] ?? -99);
    };
    assert.ok(level(880) > -35, '880 Hz ' + level(880));
    assert.ok(level(330) > -40, '330 Hz ' + level(330));
    assert.ok(level(220) < level(880) - 20, `clip sound should be replaced: 220 Hz ${level(220)} vs 880 Hz ${level(880)}`);
  } finally {
    serving.child.kill('SIGTERM');
    await serving.done;
  }
});
