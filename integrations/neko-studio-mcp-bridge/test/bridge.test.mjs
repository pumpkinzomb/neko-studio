import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, stat, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {after, before, describe, it} from 'node:test';
import {INIT, killServes, runLogin, startServe, startStudio} from './studio-server.mjs';
import {createServer as createHttpServer} from 'node:http';
import {gzipSync} from 'node:zlib';
import {REAUTH_CODE, http, normalizeMcpUrl, withLock} from '../bridge.mjs';

let studio, dir;
const read = async (file) => JSON.parse(await readFile(file, 'utf8'));
const envFor = (file) => ({NEKO_STUDIO_MCP_CREDENTIALS: file});
const TOKEN_PATTERN = /nk[arc]_[a-f0-9]{64}/;

function assertPure(serve) {
  for (const line of serve.lines) {
    const msg = JSON.parse(line); // throws on anything but JSON
    assert.equal(msg.jsonrpc, '2.0', 'stdout line is not JSON-RPC: ' + line);
  }
  assert.doesNotMatch(serve.stderr, TOKEN_PATTERN, 'stderr leaked a token');
}

async function freshLogin(name) {
  const file = path.join(dir, name, 'credentials.json');
  const result = await runLogin(studio, envFor(file));
  assert.equal(result.code, 0, result.stderr);
  return file;
}

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'neko-mcp-bridge-creds-'));
  studio = await startStudio();
});
after(async () => {
  killServes();
  await studio?.stop();
  await rm(dir, {recursive: true, force: true});
});

describe('url handling', () => {
  it('normalizes origins and rejects plain http off loopback', () => {
    assert.equal(normalizeMcpUrl('https://alice.example.com'), 'https://alice.example.com/mcp');
    assert.equal(normalizeMcpUrl('https://alice.example.com/mcp/'), 'https://alice.example.com/mcp');
    assert.throws(() => normalizeMcpUrl('http://alice.example.com/mcp'));
    assert.throws(() => normalizeMcpUrl('https://alice.example.com/other'));
  });
});

describe('login', () => {
  it('registers, approves with PKCE and stores private credentials', async () => {
    const file = path.join(dir, 'login', 'credentials.json');
    const result = await runLogin(studio, envFor(file));
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.callback.status, 200);
    const auth = new URL(result.authUrl);
    assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(auth.searchParams.get('resource'), studio.mcpUrl);
    assert.match(auth.searchParams.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    assert.doesNotMatch(result.stdout + result.stderr, TOKEN_PATTERN);
    const creds = await read(file);
    assert.equal(creds.url, studio.mcpUrl);
    assert.equal(creds.clientName, 'Neko Agent (Paseo)');
    assert.equal(creds.scope, 'read edit');
    assert.match(creds.accessToken, /^nka_/);
    assert.match(creds.refreshToken, /^nkr_/);
    assert.ok(creds.expiresAt > Date.now() + 50 * 60_000);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal((await stat(path.dirname(file))).mode & 0o777, 0o700);
    const device = (await studio.devices()).find((d) => d.clientName === 'Neko Agent (Paseo)' && d.status === 'active');
    assert.ok(device, 'the device is listed in Studio settings');
  });

  it('reports a denied approval and stores nothing', async () => {
    const file = path.join(dir, 'denied', 'credentials.json');
    const result = await runLogin(studio, envFor(file), {decision: 'deny'});
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /access_denied/);
    await assert.rejects(stat(file));
  });
});

describe('serve', () => {
  it('forwards initialize, tools/list and tools/call; notifications write nothing', async () => {
    const file = await freshLogin('serve');
    const serve = startServe(envFor(file));
    const init = await serve.request('initialize', INIT);
    assert.equal(init.result.serverInfo.name, 'neko-studio');
    assert.equal(init.result.protocolVersion, '2025-06-18');
    serve.notify('notifications/initialized');
    const list = await serve.request('tools/list');
    const names = list.result.tools.map((t) => t.name);
    assert.ok(names.includes('projects_list') && names.includes('timeline_edit'), names.join());
    const edit=list.result.tools.find(t=>t.name==='timeline_edit').inputSchema.properties;
    assert.ok(edit.operation.enum.includes('caption_direct'));
    assert.ok(['skills_list','skills_resolve','skills_history','skills_update','screening_record'].every(name=>names.includes(name)));
    assert.ok(edit.lines.items.properties.profile.enum.includes('beat'));
    const call = await serve.request('tools/call', {name: 'projects_list', arguments: {}});
    assert.equal(call.result.isError, false);
    assert.deepEqual(call.result.structuredContent.projects.map((p) => p.name), ['Demo short film']);
    const unknown = await serve.request('nope/method');
    assert.equal(unknown.error.code, -32601);
    serve.send('not json');
    assert.equal(await serve.close(), 0);
    assert.equal(serve.lines.length, 5, serve.lines.join('\n')); // 4 replies + parse error, nothing for the notification
    assert.equal(JSON.parse(serve.lines.at(-1)).error.code, -32700);
    assertPure(serve);
  });

  it('refreshes an expired access token transparently', async () => {
    const file = await freshLogin('expired');
    const before = await read(file);
    await writeFile(file, JSON.stringify({...before, expiresAt: Date.now() - 1000}));
    const serve = startServe(envFor(file));
    assert.equal((await serve.request('initialize', INIT)).result.serverInfo.name, 'neko-studio');
    await serve.close();
    const afterCreds = await read(file);
    assert.notEqual(afterCreds.accessToken, before.accessToken);
    assert.notEqual(afterCreds.refreshToken, before.refreshToken);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal(serve.stderr.match(/refreshed access token/g)?.length, 1);
    assertPure(serve);
  });

  it('refreshes and retries once when the server answers 401 invalid_token', async () => {
    const file = await freshLogin('rejected');
    const before = await read(file);
    // Looks fresh locally, unknown to the server: the first call gets 401.
    await writeFile(file, JSON.stringify({...before, accessToken: 'nka_' + '0'.repeat(64)}));
    const serve = startServe(envFor(file));
    const reply = await serve.request('tools/call', {name: 'projects_list', arguments: {}});
    assert.equal(reply.result.isError, false);
    await serve.close();
    assert.match(serve.stderr, /access token rejected \(invalid_token\)/);
    assert.notEqual((await read(file)).refreshToken, before.refreshToken);
    assertPure(serve);
  });

  it('N=5 concurrent serve processes forced to refresh at once refresh exactly once', async () => {
    const file = await freshLogin('concurrent');
    const before = await read(file);
    await writeFile(file, JSON.stringify({...before, expiresAt: Date.now() - 1000}));
    const serves = Array.from({length: 5}, () => startServe(envFor(file)));
    const replies = await Promise.all(serves.map((s) => s.request('tools/call', {name: 'projects_list', arguments: {}})));
    for (const r of replies) assert.equal(r.result?.isError, false, JSON.stringify(r));
    // Every process keeps working afterwards with the shared rotated tokens.
    const second = await Promise.all(serves.map((s) => s.request('tools/list')));
    for (const r of second) assert.ok(r.result?.tools?.length, JSON.stringify(r));
    await Promise.all(serves.map((s) => s.close()));
    const refreshes = serves.reduce((n, s) => n + (s.stderr.match(/refreshed access token/g)?.length ?? 0), 0);
    assert.equal(refreshes, 1, serves.map((s) => s.stderr).join('\n---\n'));
    const creds = await read(file);
    assert.notEqual(creds.refreshToken, before.refreshToken);
    assert.equal(creds.invalid, undefined);
    const active = (await studio.devices()).filter((d) => d.status === 'active');
    assert.ok(active.length >= 1);
    // The device survived: a new call with the stored tokens still works.
    const check = startServe(envFor(file));
    assert.equal((await check.request('ping')).result !== undefined, true);
    await check.close();
    for (const s of serves) assertPure(s);
  });

  it('a revoked device gets a JSON-RPC error that says to log in again', async () => {
    const file = await freshLogin('revoked');
    const creds = await read(file);
    const before = new Set((await studio.devices()).filter((d) => d.status !== 'active').map((d) => d.id));
    // Find this login's device: the newest active Neko Agent device.
    const device = (await studio.devices()).find((d) => d.status === 'active' && d.clientName === 'Neko Agent (Paseo)');
    assert.equal(await studio.revokeDevice(device.id), 200);
    assert.ok(!before.has(device.id));
    const serve = startServe(envFor(file));
    const reply = await serve.request('tools/list');
    assert.equal(reply.error.code, REAUTH_CODE);
    assert.match(reply.error.message, /login/);
    assert.equal(reply.error.data.reauth, true);
    // A second request fails fast without touching the server again.
    const again = await serve.request('tools/list');
    assert.equal(again.error.code, REAUTH_CODE);
    await serve.close();
    const stored = await read(file);
    assert.ok(stored.invalid);
    assert.equal(stored.refreshToken, undefined, 'the dead refresh token is dropped');
    assert.notEqual(creds.refreshToken, undefined);
    assertPure(serve);
  });

  it('without credentials every request gets the login error', async () => {
    const serve = startServe(envFor(path.join(dir, 'none', 'credentials.json')));
    const reply = await serve.request('initialize', INIT);
    assert.equal(reply.error.code, REAUTH_CODE);
    await serve.close();
    assertPure(serve);
  });
});

describe('lock', () => {
  it('serializes holders and breaks a stale lock', async () => {
    const file = path.join(dir, 'lock', 'credentials.json');
    const order = [];
    await Promise.all([1, 2, 3].map((n) => withLock(file, async () => {
      order.push('in' + n);
      await new Promise((r) => setTimeout(r, 30));
      order.push('out' + n);
    })));
    for (let i = 0; i < order.length; i += 2) assert.equal(order[i].slice(2), order[i + 1].slice(3));
    await writeFile(file + '.lock', 'dead');
    const old = new Date(Date.now() - 120_000);
    const {utimes} = await import('node:fs/promises');
    await utimes(file + '.lock', old, old);
    assert.equal(await withLock(file, async () => 'ok', {waitMs: 2000}), 'ok');
    await assert.rejects(stat(file + '.lock'));
  });
});

describe('status and logout', () => {
  it('status checks the connection; logout revokes and deletes', async () => {
    const file = await freshLogin('logout');
    const {spawnSync} = await import('node:child_process');
    const run = (cmd) => spawnSync(process.execPath, [new URL('../bridge.mjs', import.meta.url).pathname, cmd], {env: {PATH: process.env.PATH, ...envFor(file)}, encoding: 'utf8'});
    const st = run('status');
    assert.equal(st.status, 0, st.stdout + st.stderr);
    assert.match(st.stdout, /Status: connected/);
    assert.doesNotMatch(st.stdout + st.stderr, TOKEN_PATTERN);
    const creds = await read(file);
    const out = await run('logout');
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /Revoked/);
    await assert.rejects(stat(file));
    // The server no longer accepts the old refresh token's device.
    await writeFile(file, JSON.stringify({...creds, expiresAt: 0}), {mode: 0o600});
    const serve = startServe(envFor(file));
    assert.equal((await serve.request('ping')).error.code, REAUTH_CODE);
    await serve.close();
  });
});

it('unpacks packed replies, but never past the size limit and never a half one', async () => {
  const value = {jsonrpc: '2.0', id: 1, result: {text: '자막 '.repeat(50_000)}}, packed = gzipSync(JSON.stringify(value));
  const bomb = gzipSync(Buffer.alloc(9 * 1024 * 1024, 'a'));
  let accepted;
  const server = createHttpServer((req, res) => {
    accepted = req.headers['accept-encoding'];
    if (req.url === '/plain') return res.end(JSON.stringify(value));
    const body = req.url === '/bomb' ? bomb : packed;
    res.writeHead(200, {'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Content-Length': body.length});
    if (req.url === '/half') { res.write(body.subarray(0, 100)); return void setTimeout(() => res.destroy(), 20); }
    res.end(req.url === '/damaged' ? Buffer.alloc(body.length, 1) : body);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const at = (name) => http('http://127.0.0.1:' + server.address().port + name);
  try {
    for (const name of ['/packed', '/plain']) assert.deepEqual(JSON.parse((await at(name)).text), value);
    assert.equal(accepted, 'gzip');
    await assert.rejects(at('/bomb'), /too large/);
    await assert.rejects(at('/half'));
    await assert.rejects(at('/damaged'));
  } finally { server.close(); server.closeAllConnections(); }
});
