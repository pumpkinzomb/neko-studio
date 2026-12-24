#!/usr/bin/env node
// Neko Studio renderer: renders the export jobs of a Studio account on this PC.
//
// The account server keeps recipes and the job queue; this program only pulls
// (no inbound port), with an OAuth grant limited to the `render` scope. Login,
// refresh, the credential file and its cross-process lock come from the MCP
// bridge (../neko-studio-mcp-bridge/bridge.mjs). Each job runs
// `python -m agent_runtime.local_render --stdio` from a Studio checkout.
// Design: docs/local-render-design.ko.md.
import {chmod, mkdir, open, readFile, realpath, stat, unlink} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {ReauthError, http, login as bridgeLogin, logout as bridgeLogout, readCredentials, refreshCredentials, validCredentials} from '../neko-studio-mcp-bridge/bridge.mjs';
import {resolveProject,bind,unbind,ingest,projectRoot} from './projects.mjs';
import {writePrivateJson} from './media.mjs';
import {recordExport} from './exports.mjs';
import {runJob} from './run.mjs';
import {createResultServer} from './results.mjs';
import {installAgent, uninstallAgent} from './launch-agent.mjs';

export const RENDERER_VERSION = '1.1.0';
const CLAIM_WAIT_S = 25;
const USER_AGENT = `neko-studio-renderer/${RENDERER_VERSION} node/${process.versions.node}`;
const log = (...parts) => process.stderr.write('[neko-studio-renderer] ' + parts.join(' ') + '\n');
const sleep = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, {once: true});
});
class UsageError extends Error {}
// Under the LaunchAgent (KeepAlive), wait before exiting on a login problem so
// launchd does not restart a renderer that cannot work every 30 seconds.
const AGENT_RETRY_MS = 10 * 60_000;
const agentPause = (signal, env = process.env) => env.NEKO_RENDERER_AGENT === '1' ? sleep(AGENT_RETRY_MS, signal) : Promise.resolve();

/** Where everything lives. NEKO_RENDERER_HOME moves the config folder (tests, several accounts). */
export function paths(env = process.env) {
  const home = env.NEKO_RENDERER_HOME ? path.resolve(env.NEKO_RENDERER_HOME) : path.join(os.homedir(), '.config', 'neko-studio-renderer');
  return {home, credentials: path.join(home, 'credentials.json'), config: path.join(home, 'config.json'), index: path.join(home, 'media-index.json'),
    pid: path.join(home, 'serve.pid'), results: path.join(home, 'results.json'),
    cache: env.NEKO_RENDERER_CACHE ? path.resolve(env.NEKO_RENDERER_CACHE) : path.join(os.homedir(), '.cache', 'neko-studio-renderer', 'media'),
    output: env.NEKO_RENDERER_OUTPUT ? path.resolve(env.NEKO_RENDERER_OUTPUT) : path.join(os.homedir(), 'Movies', 'Neko Studio')};
}

async function ensureHome(p) {
  await mkdir(p.home, {recursive: true, mode: 0o700});
  await chmod(p.home, 0o700);
}

export async function readConfig(p) {
  try {
    const value = JSON.parse(await readFile(p.config, 'utf8'));
    return {folders: Array.isArray(value?.folders) ? value.folders.filter((f) => typeof f === 'string') : []};
  } catch (e) {
    if (e.code === 'ENOENT') return {folders: []};
    throw new Error(`${p.config} is not valid JSON.`);
  }
}

/** folders add|list|remove. Folders are stored as real absolute paths. */
export async function folders(p, action, dir, print = console.log) {
  const config = await readConfig(p);
  if (action === 'list' || !action) {
    if (!config.folders.length) print('No folders. Add one with: folders add <dir>');
    for (const f of config.folders) print(f);
    return config.folders;
  }
  if (!dir) throw new UsageError(`folders ${action} needs a folder.`);
  let target = path.resolve(dir);
  if (action === 'add') {
    target = await realpath(target).catch(() => { throw new UsageError('No such folder: ' + dir); });
    if (!(await stat(target)).isDirectory()) throw new UsageError('Not a folder: ' + dir);
    if (!config.folders.includes(target)) config.folders.push(target);
  } else if (action === 'remove') {
    const real = await realpath(target).catch(() => target);
    config.folders = config.folders.filter((f) => f !== target && f !== real);
  } else throw new UsageError('Unknown folders action ' + action);
  await ensureHome(p);
  await writePrivateJson(p.config, config);
  for (const f of config.folders) print(f);
  return config.folders;
}

/** The Studio checkout and its Python. */
export async function studioRuntime({studioRoot, python} = {}) {
  const root = path.resolve(studioRoot ?? process.env.NEKO_RENDERER_STUDIO_ROOT ?? fileURLToPath(new URL('../..', import.meta.url)));
  await stat(path.join(root, 'agent_runtime', 'local_render.py')).catch(() => {
    throw new UsageError(`${root} is not a Neko Studio checkout (agent_runtime/local_render.py is missing). Pass --studio-root.`);
  });
  const venv = process.platform === 'win32' ? path.join(root, '.venv', 'Scripts', 'python.exe') : path.join(root, '.venv', 'bin', 'python');
  const exe = python ?? process.env.NEKO_RENDERER_PYTHON ?? venv;
  if (exe === venv) await stat(venv).catch(() => { throw new UsageError(`No Python at ${venv}. Create the Studio .venv or pass --python.`); });
  return {studioRoot: root, python: exe};
}

/** Device API with bearer auth; refreshes once on 401 under the shared credential lock. */
export function createApi(file) {
  async function call(method, route, body, {timeout = 20_000} = {}) {
    let creds = await validCredentials(file);
    const send = (c) => http(new URL(c.resource).origin + route, {method, timeout,
      headers: {Authorization: 'Bearer ' + c.accessToken, 'User-Agent': USER_AGENT, Accept: 'application/json',
        ...(body !== undefined ? {'Content-Type': 'application/json'} : {})}, body: body === undefined ? undefined : JSON.stringify(body)});
    let res = await send(creds);
    if (res.status === 401) {
      creds = await refreshCredentials(file, creds.accessToken);
      res = await send(creds);
      if (res.status === 401) throw new ReauthError('Neko Studio rejected the refreshed token. Run `renderer.mjs login` again.');
    }
    if (res.status === 403) throw new ReauthError('This connection has no render permission. Run `renderer.mjs login` again.');
    let json = null;
    try { json = res.text ? JSON.parse(res.text) : null; } catch { /* not JSON */ }
    return {status: res.status, json};
  }
  const info = {version: RENDERER_VERSION, platform: `${process.platform}-${process.arch}`};
  const held = async (route, body) => {
    const r = await call('POST', route, body);
    if (r.status === 404 || r.status === 409) return null;
    if (r.status >= 500 || r.status === 429) throw new Error(`HTTP ${r.status}`);
    return r.json ?? {};
  };
  return {
    call,
    async claim(wait = CLAIM_WAIT_S, sourcePort) {
      const r = await call('POST', '/api/render-device/claim', {wait, ...info, sourcePort}, {timeout: (wait + 20) * 1000});
      if (r.status === 204) return null;
      if (sourcePort && r.status === 200 && r.json?.sources) return {sources:r.json.sources};
      if (r.status !== 200 || !r.json?.job) throw new Error(`Claim failed (HTTP ${r.status})`);
      return r.json.job;
    },
    heartbeat: (id, body) => held(`/api/render-device/jobs/${id}/heartbeat`, {...body, ...info}),
    media: (id) => held(`/api/render-device/jobs/${id}/media`, {}),
    complete: (id, body) => held(`/api/render-device/jobs/${id}/complete`, body),
    fail: (id, body) => held(`/api/render-device/jobs/${id}/fail`, body),
    async status() {
      const q = new URLSearchParams(info).toString();
      const r = await call('GET', '/api/render-device/status?' + q);
      if (r.status !== 200) throw new Error(`Status failed (HTTP ${r.status})`);
      return r.json;
    },
  };
}

/** One `serve` per config folder: a pid file whose process must still be alive. */
async function singleInstance(p) {
  for (let i = 0; i < 2; i++) {
    try {
      const handle = await open(p.pid, 'wx', 0o600);
      await handle.writeFile(String(process.pid));
      await handle.close();
      return async () => {
        const holder = await readFile(p.pid, 'utf8').catch(() => '');
        if (holder === String(process.pid)) await unlink(p.pid).catch(() => {});
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const other = Number(await readFile(p.pid, 'utf8').catch(() => ''));
      let alive = false;
      if (Number.isSafeInteger(other) && other > 0) { try { process.kill(other, 0); alive = true; } catch (err) { alive = err.code === 'EPERM'; } }
      if (alive) throw new UsageError(`Another renderer is already serving (pid ${other}).`);
      await unlink(p.pid).catch(() => {});
    }
  }
  throw new Error('Could not take the serve lock ' + p.pid);
}

/** Pulls and renders jobs, one at a time, until `signal` aborts (or after one job with `once`). */
export async function serve({p = paths(), studioRoot, python, once = false, wait = CLAIM_WAIT_S, signal, print = log, heartbeatMs, fetchImpl, play = true} = {}) {
  const runtime = await studioRuntime({studioRoot, python});
  await ensureHome(p);
  if (!(await readCredentials(p.credentials))) {
    print('Not connected. Run: renderer.mjs login --url https://nekostudio.app');
    await agentPause(signal);
    throw new UsageError('Not connected.');
  }
  const release = await singleInstance(p);
  const api = createApi(p.credentials);
  const studio = new URL((await readCredentials(p.credentials)).resource).origin;
  let backoff = 1000;
  // Studio plays finished renders from this PC through 127.0.0.1 (results.mjs).
  let results = null;
  if (play) {
    results = createResultServer({origin: studio, file: p.results, log: print});
    try { await results.start(); } catch (e) { print('play links off: ' + e.message); results = null; }
  }
  print(`serving render jobs · studio ${runtime.studioRoot} · output ${p.output}` + (results ? ` · play links on 127.0.0.1:${results.port}` : ''));
  try {
    while (!signal?.aborted) {
      let job;
      try {
        job = await api.claim(wait, !once && results ? results.port : undefined);
        if (job?.sources) {
          const scoped=await resolveProject(p,job.sources.projectId,(await readConfig(p)).folders).catch(()=>({folders:[]}));
          results.grantSources(job.sources, scoped.folders, p.index);
          continue;
        }
        backoff = 1000;
      } catch (e) {
        if (e instanceof ReauthError) { print(e.message); await agentPause(signal); return 1; }
        print(`server unreachable (${e.message}); retrying in ${Math.round(backoff / 1000)}s`);
        await sleep(backoff, signal);
        backoff = Math.min(60_000, backoff * 2);
        continue;
      }
      if (!job) { if (once) return 0; continue; }
      print(`job ${job.id} · ${job.projectName ?? job.projectId} · ${job.label || 'render'}`);
      const config = await readConfig(p);
      const scoped=await resolveProject(p,job.projectId,config.folders).catch(()=>({folders:[],projectUnavailable:true}));
      const outcome = await runJob(job, api, {...scoped, indexFile: p.index, cacheDir: p.cache, outputRoot: p.output,
        studioRoot: runtime.studioRoot, python: runtime.python, signal, log: print, heartbeatMs, fetchImpl, results,
        recordExport: (entry) => recordExport(p, {...entry, studio})});
      print(`job ${job.id} ${outcome}`);
      if (once) return outcome === 'done' ? 0 : 1;
    }
    return 0;
  } finally {
    await results?.close();
    await release();
  }
}

export async function status({p = paths(), offline = false, print = console.log} = {}) {
  const creds = await readCredentials(p.credentials);
  const config = await readConfig(p);
  print('Config: ' + p.home);
  print('Folders: ' + (config.folders.length ? config.folders.join(', ') : 'none'));
  print('Output: ' + p.output);
  try {
    const runtime = await studioRuntime();
    print('Studio: ' + runtime.studioRoot + ' · Python: ' + runtime.python);
  } catch (e) { print('Studio: ' + e.message); }
  if (!creds) { print('Status: not connected. Run: renderer.mjs login --url https://nekostudio.app'); return 1; }
  print('Server: ' + new URL(creds.resource).origin + ' · scope: ' + (creds.scope ?? 'unknown'));
  if (creds.invalid) { print(`Status: needs login (${creds.invalid})`); return 1; }
  if (offline) return 0;
  try {
    const s = await createApi(p.credentials).status();
    print(`Status: connected as ${s.device?.name ?? 'render PC'} · queued jobs: ${s.queued}`);
    return 0;
  } catch (e) { print('Status: error — ' + e.message); return 1; }
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = {_: []};
  const value = (i, name) => { if (rest[i + 1] === undefined) throw new UsageError(`${name} needs a value`); return rest[i + 1]; };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--open') opts.open = true;
    else if (a === '--offline') opts.offline = true;
    else if (a === '--once') opts.once = true;
    else if (a === '--no-play') opts.play = false;
    else if (['--url', '--studio-root', '--python', '--name'].includes(a)) { opts[a.slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = value(i, a); i++; }
    else if (a.startsWith('--')) throw new UsageError('Unknown option ' + a);
    else opts._.push(a);
  }
  return {command, opts};
}

const USAGE = `Usage: renderer.mjs <command>
  login --url https://nekostudio.app [--name <device name>] [--open]   connect this PC (render permission only)
  serve [--studio-root <dir>] [--python <exe>] [--once] [--no-play]    pull and render jobs; --no-play: no 127.0.0.1 play links
  install-agent [--studio-root <dir>] [--python <exe>]                 macOS: start serve at login and keep it running (LaunchAgent)
  uninstall-agent                                                      macOS: stop it and remove the LaunchAgent
  status [--offline]                                                   show the connection
  logout                                                               disconnect and delete the credentials
  project bind|init|status|unlink <projectId> [dir]                     link existing or initialize layout
  project link|copy|move <projectId> <file>                            import a local source
  folders add|list|remove [<dir>]                                      folders searched for media linked from this device
Env: NEKO_RENDERER_HOME, NEKO_RENDERER_OUTPUT (default ~/Movies/Neko Studio), NEKO_RENDERER_CACHE, NEKO_RENDERER_STUDIO_ROOT, NEKO_RENDERER_PYTHON`;

export async function main(argv = process.argv.slice(2)) {
  const {command, opts} = parseArgs(argv);
  const p = paths();
  if (command === 'login') {
    await ensureHome(p);
    const stored = await readCredentials(p.credentials).catch(() => null);
    const url = opts.url ?? (stored?.resource ? new URL(stored.resource).origin : null);
    const name = (opts.name ?? `Neko Studio Renderer · ${os.hostname().split('.')[0]}`).slice(0, 80);
    await bridgeLogin({url, open: opts.open, file: p.credentials, scope: 'render', clientName: name, softwareId: 'neko-studio-renderer',
      softwareVersion: RENDERER_VERSION, userAgent: USER_AGENT});
    return 0;
  }
  if (command === 'serve') {
    const controller = new AbortController();
    for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => { log('stopping…'); controller.abort(); });
    return serve({p, studioRoot: opts.studioRoot, python: opts.python, once: opts.once, play: opts.play !== false, signal: controller.signal});
  }
  if (command === 'install-agent') {
    const runtime = await studioRuntime({studioRoot: opts.studioRoot, python: opts.python});
    if (!(await readCredentials(p.credentials))) throw new UsageError('Not connected. Run: renderer.mjs login --url https://nekostudio.app');
    await installAgent({script: fileURLToPath(import.meta.url), studioRoot: runtime.studioRoot, python: opts.python ? runtime.python : undefined, env: process.env, print: console.log});
    return 0;
  }
  if (command === 'uninstall-agent') {
    await uninstallAgent({print: console.log});
    return 0;
  }
  if (command === 'status') return status({p, offline: opts.offline});
  if (command === 'logout') { await bridgeLogout({file: p.credentials}); return 0; }
  if(command==='project'){
    const [action,id,arg]=opts._;
    if(action==='bind'||action==='init')console.log(await bind(p,id,arg,action==='init'));
    else if(action==='unlink')await unbind(p,id);
    else if(action==='status')console.log(await projectRoot(p,id)??'Not linked');
    else console.log(JSON.stringify(await ingest(await projectRoot(p,id),arg,action)));
    return 0;
  }
  if (command === 'folders') { await folders(p, opts._[0], opts._[1]); return 0; }
  process.stderr.write(USAGE + '\n');
  return command === undefined || command === 'help' || command === '--help' ? 0 : 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then((code) => { process.exitCode = code; }, (e) => {
    const usage = e instanceof UsageError || e.usage === true;
    log(usage ? e.message : 'error: ' + e.message);
    process.exitCode = usage ? 2 : 1;
  });
}
