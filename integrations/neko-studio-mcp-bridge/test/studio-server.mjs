// Test harness: a real Studio account server (web/accounts.mjs) in a temp
// NEKO_ACCOUNT_HOME with its own PostgreSQL database (NEKO_TEST_DATABASE_URL, needs
// web/node_modules), a password account created through the local form, and
// programmatic OAuth consent with that account's session cookie. Every account
// shares the one origin http://localhost:<port>.
import {spawn} from 'node:child_process';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {http} from '../bridge.mjs';
import {freshDatabase, testDatabaseUrl} from '../../../web/test/pg.mjs';

const accountsFile = fileURLToPath(new URL('../../../web/accounts.mjs', import.meta.url));
export const BRIDGE = fileURLToPath(new URL('../bridge.mjs', import.meta.url));

export async function startStudio({account = 'alice', projects = [{id: 'demo-short', name: 'Demo short film'}]} = {}) {
  if (!testDatabaseUrl) throw new Error('Set NEKO_TEST_DATABASE_URL (a PostgreSQL user that may create databases); see web/README.md.');
  const home = await mkdtemp(path.join(os.tmpdir(), 'neko-mcp-bridge-'));
  const pg = await freshDatabase({migrated: false});
  const child = spawn(process.execPath, [accountsFile], {cwd: home, stdio: ['ignore', 'pipe', 'pipe'],
    env: {PATH: process.env.PATH, NEKO_ACCOUNT_HOME: home, NEKO_ACCOUNT_PORT: '0', NEKO_MEDIA_PORT: '0', NEKO_DATABASE_URL: pg.url,
      NEKO_LOGIN_MODE: 'password', NEKO_DEV_LOGIN: '', VIMAX_PYTHON_CMD: 'python3'}});
  let stderr = '';
  child.stderr.on('data', (c) => { stderr += c; });
  const port = await new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (c) => {
      out += c;
      const m = /Studio accounts: http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (m) resolve(Number(m[1]));
    });
    child.once('exit', (code) => reject(new Error(`accounts.mjs exited (${code}): ${stderr}`)));
  });
  const origin = `http://localhost:${port}`;
  const password = 'correct horse battery staple';
  const created = await http(origin + '/auth/create', {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded', Origin: origin},
    body: new URLSearchParams({name: account, password, confirm: password, agree: 'yes'}).toString()});
  const cookie = String(created.headers['set-cookie']?.[0] ?? '').split(';')[0];
  if (created.status !== 303 || !cookie) throw new Error('Could not create the test account (HTTP ' + created.status + ')');
  const work = path.join(home, '.vimax/accounts', account, 'work', '.vimax');
  await mkdir(work, {recursive: true});
  const now = new Date().toISOString();
  await writeFile(path.join(work, 'sessions.json'), JSON.stringify({active_session_id: projects[0]?.id ?? '',
    sessions: Object.fromEntries(projects.map((p) => [p.id, {session_id: p.id, project_name: p.name, stage: 'created', created_at: now, updated_at: now}]))}));

  /** Approves a printed authorization URL like a signed-in user would; returns the callback response. */
  async function approve(authUrl, {decision = 'allow', edit = true} = {}) {
    const page = await http(authUrl, {headers: {Cookie: cookie}});
    if (page.status !== 200) throw new Error('Consent page HTTP ' + page.status);
    const fields = new URLSearchParams();
    for (const m of page.text.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) {
      fields.append(m[1], m[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
    }
    if (!fields.get('csrf')) throw new Error('No CSRF token on the consent page');
    fields.set('decision', decision);
    fields.set('project_mode', 'all');
    if (edit) fields.set('grant_edit', '1');
    const posted = await http(origin + '/oauth/authorize', {method: 'POST', body: fields.toString(),
      headers: {Cookie: cookie, Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded'}});
    if (posted.status !== 303) throw new Error('Consent POST HTTP ' + posted.status);
    return http(posted.headers.location);
  }

  const devices = async () => JSON.parse((await http(origin + '/api/mcp-connections', {headers: {Cookie: cookie}})).text).devices;
  const revokeDevice = async (id) => (await http(origin + '/api/mcp-connections?id=' + id, {method: 'DELETE', headers: {Cookie: cookie, Origin: origin}})).status;

  async function stop() {
    child.kill('SIGTERM');
    await new Promise((r) => { if (child.exitCode !== null) r(); else child.once('exit', r); });
    await rm(home, {recursive: true, force: true});
    await pg.drop();
  }
  return {home, port, origin, mcpUrl: origin + '/mcp', cookie, approve, devices, revokeDevice, stop};
}

/** Runs `bridge.mjs login` as a user would and approves the printed URL. */
export async function runLogin(studio, env, {decision = 'allow', edit = true} = {}) {
  const child = spawn(process.execPath, [BRIDGE, 'login', '--url', studio.mcpUrl], {env: {PATH: process.env.PATH, ...env}, stdio: ['ignore', 'pipe', 'pipe']});
  let stdout = '', stderr = '';
  child.stderr.on('data', (c) => { stderr += c; });
  const exit = new Promise((r) => child.once('exit', (code) => r(code)));
  const authUrl = await new Promise((resolve, reject) => {
    child.stdout.on('data', (c) => {
      stdout += c;
      const m = /^(http\S+\/oauth\/authorize\?\S+)$/m.exec(stdout);
      if (m) resolve(m[1]);
    });
    exit.then((code) => reject(new Error(`login exited early (${code}): ${stderr}`)));
  });
  const callback = await studio.approve(authUrl, {decision, edit});
  const code = await exit;
  return {code, stdout, stderr, authUrl, callback};
}

const live = new Set();
/** Kills serve processes a failed test left running, so the run can exit. */
export function killServes() { for (const c of live) c.kill('SIGKILL'); live.clear(); }

/** A `bridge.mjs serve` process with a line-oriented JSON-RPC client. */
export function startServe(env) {
  const child = spawn(process.execPath, [BRIDGE, 'serve'], {env: {PATH: process.env.PATH, ...env}, stdio: ['pipe', 'pipe', 'pipe']});
  live.add(child);
  child.once('exit', () => live.delete(child));
  const lines = [];
  const waiters = new Map();
  let buffer = '', stderr = '';
  child.stderr.on('data', (c) => { stderr += c; });
  child.stdout.on('data', (c) => {
    buffer += c;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 1);
      lines.push(line);
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      waiters.get(msg.id)?.(msg);
      waiters.delete(msg.id);
    }
  });
  let next = 1;
  const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');
  function request(method, params) {
    const id = next++;
    const reply = new Promise((resolve, reject) => {
      waiters.set(id, resolve);
      setTimeout(() => reject(new Error(`no reply to ${method}; stderr: ${stderr}`)), 30_000).unref();
    });
    send({jsonrpc: '2.0', id, method, ...(params ? {params} : {})});
    return reply;
  }
  const notify = (method, params) => send({jsonrpc: '2.0', method, ...(params ? {params} : {})});
  async function close() {
    child.stdin.end();
    const code = await new Promise((r) => { if (child.exitCode !== null) r(child.exitCode); else child.once('exit', r); });
    if (buffer) lines.push(buffer);
    return code;
  }
  return {child, request, notify, send, close, lines, get stderr() { return stderr; }};
}

export const INIT = {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'bridge-test', version: '1'}};
