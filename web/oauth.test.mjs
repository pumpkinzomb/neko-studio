import {afterEach, describe, expect, it} from 'vitest';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {freshDatabase, testDatabaseUrl} from './test/pg.mjs';
import {createPgAuthStore} from './db/stores.mjs';
import {CODE_TTL_MS, TOKEN_TTL_MS} from './mcp-auth-store.mjs';
import {checkRedirectUri, pkceChallenge, createClientIds, createOAuth} from './oauth.mjs';
import {createStudioMcp, isPublicMcpPath} from './studio-mcp.mjs';
import {safeReturnPath} from './google-entry.mjs';

const ORIGIN = 'http://localhost:4174';
const REDIRECT = 'http://127.0.0.1:33418/callback';
const HOUR = 3600_000, DAY = 24 * HOUR;
const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

it('explains media access and destructive editing on the MCP consent screen, the same for every requested scope', async () => {
  const secretKey = randomBytes(32);
  const clientId = createClientIds(secretKey).issue({name:'Test editor', redirectUris:[REDIRECT], issuedAt:Date.now()});
  const oauth = createOAuth({secretKey});
  for (const scope of ['read', 'edit', 'read edit', '']) {
    const url = new URL('/oauth/authorize', ORIGIN);
    url.search = new URLSearchParams({client_id:clientId, redirect_uri:REDIRECT, response_type:'code',
      code_challenge_method:'S256', code_challenge:pkceChallenge(verifierFor()), scope}).toString();
    let html = '';
    await oauth.authorize({method:'GET'}, {writeHead:code=>expect(code).toBe(200), end:body=>{html=body}}, url, {accountId:'test'});
    for (const label of ['컷 추가·삭제', '서버 미디어', 'add or remove clips', 'save plans and thumbnails']) expect(html).toContain(label);
    expect(html).toContain('모든 Studio 프로젝트를 읽고 편집');
    expect(html).toContain('read and edit all Studio projects');
    // Nothing to choose but the decision.
    expect([...html.matchAll(/<(?:input|button)[^>]* name="([^"]+)"/g)].map((m) => m[1]).filter((n) => !url.searchParams.has(n))).toEqual(['csrf', 'decision', 'decision']);
  }
});

/** An account folder plus a test server that routes like accounts.mjs. */
async function setup() {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-oauth-'));
  cleanup.push(() => rm(base, {recursive: true, force: true}));
  const work = path.join(base, 'alice', 'work');
  await mkdir(path.join(work, '.vimax'), {recursive: true});
  await writeFile(path.join(work, '.vimax', 'sessions.json'), JSON.stringify({sessions: {
    p1: {session_id: 'p1', project_name: 'One'}, p2: {session_id: 'p2', project_name: '<b>Two</b>'}}}));
  const pg = await freshDatabase();
  cleanup.push(() => pg.drop());
  for (const id of ['alice', 'bobby']) await pg.stores.accounts.ensure(id);
  await pg.stores.forAccount('alice').edits('timeline').save('p1', 0, {version: 1, heading: 'Cut', clips: [{id: 'c1', path: 'uploads/a.mp4', startMs: 0, durationMs: 1000, cues: []}]});
  const clock = {t: Date.parse('2026-12-19T00:00:00Z')};
  const mcp = createStudioMcp({auth: createPgAuthStore(pg.db, {now: () => clock.t}), storesFor: (n) => pg.stores.forAccount(n), workHome: (n) => path.join(base, n, 'work'),
    secretKey: randomBytes(32), now: () => clock.t});
  const sessions = {alice: {accountId: 'alice', label: 'alice@example.test'}, bobby: {accountId: 'bobby', label: 'bobby@example.test'}};
  const server = createServer((req, res) => {
    const url = new URL(req.url, ORIGIN);
    // x-account: which signed-in browser makes the request (consent and Settings only).
    const account = req.headers['x-account'] || 'alice';
    const signedIn = req.headers['x-session'] === '1' ? sessions[account] : null;
    const run = isPublicMcpPath(url.pathname) ? mcp.handlePublic(req, res, url)
      : url.pathname === '/oauth/authorize' ? mcp.authorize(req, res, url, signedIn)
        : mcp.manage(req, res, url, account);
    run.catch(() => { res.statusCode = 500; res.end(); });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(async () => { mcp.close(); server.close(); });
  const port = server.address().port;
  /** form: URLSearchParams or plain object (sent urlencoded); body: JSON. */
  async function call(route, {method = 'GET', body, form, token, headers = {}} = {}) {
    const encoded = form instanceof URLSearchParams ? form.toString() : form ? new URLSearchParams(form).toString() : undefined;
    const res = await fetch('http://127.0.0.1:' + port + route, {method, redirect: 'manual',
      headers: {...(encoded !== undefined ? {'content-type': 'application/x-www-form-urlencoded'} : body !== undefined ? {'content-type': 'application/json'} : {}),
        ...(token ? {authorization: 'Bearer ' + token} : {}), ...headers},
      body: encoded ?? (body === undefined ? undefined : JSON.stringify(body))});
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return {status: res.status, text, json, headers: res.headers};
  }
  return {call, clock, base, pg};
}

const verifierFor = () => randomBytes(48).toString('base64url');
const rpc = (id, method, params) => ({jsonrpc: '2.0', id, method, ...(params ? {params} : {})});
const signedIn = {'x-session': '1'};
const consentHeaders = {'x-session': '1', origin: ORIGIN};

async function register(call, name = 'Claude Code') {
  const res = await call('/oauth/register', {method: 'POST', body: {client_name: name, redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none'}});
  expect(res.status).toBe(201);
  return res.json.client_id;
}

function authorizeQuery(clientId, challenge, extra = {}) {
  return '/oauth/authorize?' + new URLSearchParams({response_type: 'code', client_id: clientId, redirect_uri: REDIRECT,
    code_challenge: challenge, code_challenge_method: 'S256', state: 'st-123', scope: 'read edit', resource: ORIGIN + '/mcp', ...extra});
}

/** Opens consent as the signed-in user. Returns the query params and the page's CSRF token. */
async function consent(call, clientId, verifier, extra) {
  const query = authorizeQuery(clientId, pkceChallenge(verifier), extra);
  const page = await call(query, {headers: signedIn});
  expect(page.status).toBe(200);
  return {page, params: new URL(query, ORIGIN).searchParams, csrf: /name="csrf" value="([a-f0-9]{64})"/.exec(page.text)[1]};
}
const decide = (call, params, fields, headers = consentHeaders) =>
  call('/oauth/authorize', {method: 'POST', form: new URLSearchParams([...params, ...fields]), headers});

/** Approves and returns the redirect URL. */
async function approve(call, clientId, verifier) {
  const {params, csrf} = await consent(call, clientId, verifier);
  const res = await decide(call, params, [['csrf', csrf], ['decision', 'allow']]);
  expect(res.status).toBe(303);
  return new URL(res.headers.get('location'));
}

const exchange = (call, clientId, code, verifier, extra = {}) => call('/oauth/token', {method: 'POST', form: {grant_type: 'authorization_code', code,
  code_verifier: verifier, client_id: clientId, redirect_uri: REDIRECT, resource: ORIGIN + '/mcp', ...extra}});
async function connect(call) {
  const clientId = await register(call);
  const verifier = verifierFor();
  const back = await approve(call, clientId, verifier);
  const tokens = await exchange(call, clientId, back.searchParams.get('code'), verifier);
  expect(tokens.status).toBe(200);
  return {clientId, ...tokens.json};
}
const refresh = (call, clientId, token) => call('/oauth/token', {method: 'POST', form: {grant_type: 'refresh_token', refresh_token: token, client_id: clientId}});
const list = (call, token) => call('/mcp', {method: 'POST', token, body: rpc(1, 'tools/list')});
const devices = async (call) => (await call('/api/mcp-connections')).json.devices;
const INVALID_TOKEN = `Bearer error="invalid_token", resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`;

describe.skipIf(!testDatabaseUrl)('metadata documents', () => {
  it('publishes RFC 9728 and RFC 8414 metadata for the account host', async () => {
    const {call} = await setup();
    for (const route of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      expect((await call(route)).json).toEqual({resource: ORIGIN + '/mcp', authorization_servers: [ORIGIN], scopes_supported: ['read', 'edit', 'render'],
        bearer_methods_supported: ['header'], resource_name: 'Neko Studio'});
    }
    const as = (await call('/.well-known/oauth-authorization-server')).json;
    expect(as).toMatchObject({issuer: ORIGIN, authorization_endpoint: ORIGIN + '/oauth/authorize', token_endpoint: ORIGIN + '/oauth/token',
      registration_endpoint: ORIGIN + '/oauth/register', revocation_endpoint: ORIGIN + '/oauth/revoke', response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], authorization_response_iss_parameter_supported: true});
    const anonymous = await call('/mcp', {method: 'POST', body: rpc(1, 'initialize')});
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp", scope="read edit"`);
  });
});

describe.skipIf(!testDatabaseUrl)('dynamic client registration', () => {
  it('accepts https and loopback redirect URIs only', async () => {
    const {call} = await setup();
    for (const ok of ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:1234/cb', 'http://127.0.0.1/cb', 'http://[::1]:5/cb']) expect(checkRedirectUri(ok), ok).toBe(true);
    for (const bad of ['http://example.com/cb', 'http://localhost.evil.com/cb', 'ftp://x.com/cb', 'javascript:alert(1)', 'https://x.com/cb#frag',
      'https://user:pw@x.com/cb', 'myapp://cb', '', 'https://x.com/' + 'a'.repeat(400)]) expect(checkRedirectUri(bad), bad).toBe(false);
    expect((await call('/oauth/register', {method: 'POST', body: {redirect_uris: ['http://example.com/cb']}})).json.error).toBe('invalid_redirect_uri');
    expect((await call('/oauth/register', {method: 'POST', body: {redirect_uris: []}})).json.error).toBe('invalid_redirect_uri');
    expect((await call('/oauth/register', {method: 'POST', body: {redirect_uris: Array(6).fill(REDIRECT)}})).json.error).toBe('invalid_redirect_uri');
    expect((await call('/oauth/register', {method: 'POST', body: {redirect_uris: [REDIRECT], grant_types: ['client_credentials']}})).status).toBe(400);
    expect((await call('/oauth/register', {method: 'POST', body: {redirect_uris: [REDIRECT]}, headers: {origin: 'https://evil.example'}})).status).toBe(403);
    const ok = await call('/oauth/register', {method: 'POST', body: {client_name: 'Codex', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_post'}});
    expect(ok.json).toMatchObject({client_name: 'Codex', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none'});
    expect(ok.json.client_secret).toBeUndefined();
  });

  it('rate-limits registration per account', async () => {
    const {call} = await setup();
    const statuses = [];
    for (let i = 0; i < 11; i++) statuses.push((await call('/oauth/register', {method: 'POST', body: {redirect_uris: [REDIRECT]}})).status);
    expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe.skipIf(!testDatabaseUrl)('authorization code flow', () => {
  it('runs authorize + PKCE + token exchange end to end and connects to /mcp', async () => {
    const {call} = await setup();
    const clientId = await register(call);
    const verifier = verifierFor();
    const signedOut = await call(authorizeQuery(clientId, pkceChallenge(verifier)));
    expect(signedOut.status).toBe(200);
    expect(signedOut.text).toContain('먼저 로그인하세요');
    // Same-tab sign-in is the primary action and carries this exact authorize URL back; a new tab is secondary.
    const query = authorizeQuery(clientId, pkceChallenge(verifier));
    const primary = /<a class="button primary" href="([^"]+)">/.exec(signedOut.text);
    expect(primary[0]).not.toContain('target=');
    const landing = new URL(primary[1].replaceAll('&amp;', '&'), ORIGIN);
    expect(landing.pathname).toBe('/');
    expect(landing.searchParams.get('return_to')).toBe(query);
    expect(safeReturnPath(landing.searchParams.get('return_to'), ORIGIN)).toBe(query);
    expect(signedOut.text).toContain('href="/" target="_blank" rel="noopener"');
    const back = await approve(call, clientId, verifier);
    expect(back.origin + back.pathname).toBe(REDIRECT);
    expect(back.searchParams.get('state')).toBe('st-123');
    expect(back.searchParams.get('iss')).toBe(ORIGIN);
    const tokens = await exchange(call, clientId, back.searchParams.get('code'), verifier);
    expect(tokens.status).toBe(200);
    expect(tokens.headers.get('cache-control')).toBe('no-store');
    expect(tokens.json).toMatchObject({token_type: 'Bearer', expires_in: 3600, refresh_expires_in: 30 * 86400, scope: 'read edit'});
    expect(tokens.json.access_token).toMatch(/^nka_/);
    expect(tokens.json.refresh_token).toMatch(/^nkr_/);
    const init = await call('/mcp', {method: 'POST', token: tokens.json.access_token, body: rpc(1, 'initialize', {protocolVersion: '2025-11-25', clientInfo: {name: 'claude-code'}})});
    expect(init.json.result.serverInfo.name).toBe('neko-studio');
    const [device] = await devices(call);
    expect(device).toMatchObject({clientName: 'Claude Code', mcpClientName: 'claude-code', source: 'oauth', status: 'active', scopes: ['read', 'edit']});
    expect(device.accessExpiresAt - device.createdAt).toBe(HOUR);
    expect(device.refreshExpiresAt - device.createdAt).toBe(30 * DAY);
  });

  it('rejects a wrong verifier, a reused code (revoking its grant) and an expired code', async () => {
    const {call, clock} = await setup();
    const clientId = await register(call);
    const verifier = verifierFor();
    const first = await approve(call, clientId, verifier);
    expect((await exchange(call, clientId, first.searchParams.get('code'), verifierFor())).json.error).toBe('invalid_grant');
    // A failed attempt still consumes the code.
    expect((await exchange(call, clientId, first.searchParams.get('code'), verifier)).json.error).toBe('invalid_grant');

    const second = await approve(call, clientId, verifier);
    expect((await exchange(call, clientId, second.searchParams.get('code'), verifier, {redirect_uri: 'http://127.0.0.1:1/other'})).json.error).toBe('invalid_grant');

    const third = await approve(call, clientId, verifier);
    const good = await exchange(call, clientId, third.searchParams.get('code'), verifier);
    expect(good.status).toBe(200);
    expect((await list(call, good.json.access_token)).status).toBe(200);
    expect((await exchange(call, clientId, third.searchParams.get('code'), verifier)).json.error).toBe('invalid_grant');
    expect((await list(call, good.json.access_token)).status).toBe(401);
    expect((await devices(call)).find((d) => d.revokeReason === 'code_reuse')).toBeTruthy();

    const late = await approve(call, clientId, verifier);
    clock.t += CODE_TTL_MS + 1;
    expect((await exchange(call, clientId, late.searchParams.get('code'), verifier)).json.error).toBe('invalid_grant');
  });

  it('never redirects to unregistered URIs and redirects protocol errors with state', async () => {
    const {call} = await setup();
    const clientId = await register(call);
    const challenge = pkceChallenge(verifierFor());
    const foreign = await call(authorizeQuery(clientId, challenge, {redirect_uri: 'https://evil.example/cb'}), {headers: signedIn});
    expect(foreign.status).toBe(400);
    expect(foreign.headers.get('location')).toBeNull();
    expect((await call(authorizeQuery(clientId.slice(0, -2) + 'xx', challenge), {headers: signedIn})).status).toBe(400);
    // One issuer: the same registered client can ask any signed-in account, which sees its own label.
    const other = await call(authorizeQuery(clientId, challenge), {headers: {...signedIn, 'x-account': 'bobby'}});
    expect(other.status).toBe(200);
    expect(other.text).toContain('bobby@example.test');
    expect(other.text).not.toContain('alice');
    for (const [extra, error] of [[{code_challenge_method: 'plain'}, 'invalid_request'], [{code_challenge: ''}, 'invalid_request'],
      [{response_type: 'token'}, 'unsupported_response_type'], [{resource: 'https://other.example/mcp'}, 'invalid_target']]) {
      const res = await call(authorizeQuery(clientId, challenge, extra), {headers: signedIn});
      expect(res.status).toBe(303);
      const location = new URL(res.headers.get('location'));
      expect(location.origin + location.pathname).toBe(REDIRECT);
      expect(location.searchParams.get('error')).toBe(error);
      expect(location.searchParams.get('state')).toBe('st-123');
    }
  });

  it('protects the consent POST with origin and CSRF checks, and supports deny', async () => {
    const {call} = await setup();
    const clientId = await register(call);
    const verifier = verifierFor();
    const {page, params, csrf} = await consent(call, clientId, verifier);
    expect(page.text).toContain('127.0.0.1:33418');
    for (const label of ['컷 추가·삭제', '서버 미디어', 'add or remove clips', 'save plans and thumbnails']) expect(page.text).toContain(label);
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect((await decide(call, params, [['decision', 'allow']])).status).toBe(403);
    expect((await decide(call, params, [['csrf', 'a'.repeat(64)], ['decision', 'allow']])).status).toBe(403);
    expect((await decide(call, params, [['csrf', csrf], ['decision', 'allow']], {...signedIn, origin: 'https://evil.example'})).status).toBe(403);
    expect((await decide(call, params, [['csrf', csrf], ['decision', 'allow']], {origin: ORIGIN})).status).toBe(401);
    const denied = await decide(call, params, [['csrf', csrf], ['decision', 'deny']]);
    expect(new URL(denied.headers.get('location')).searchParams.get('error')).toBe('access_denied');
  });

  it('gives an app full agent access whichever scopes it asks for, now and after a refresh', async () => {
    const {call, pg} = await setup();
    const clientId = await register(call);
    for (const [n, scope] of ['read', 'edit', 'read edit', ''].entries()) {
      const verifier = verifierFor();
      const {params, csrf} = await consent(call, clientId, verifier, {scope});
      // Fields the page does not have change nothing.
      const allowed = await decide(call, params, [['csrf', csrf], ['decision', 'allow'], ...(n ? [] : [['project_mode', 'selected'], ['project', 'p1']])]);
      const tokens = await exchange(call, clientId, new URL(allowed.headers.get('location')).searchParams.get('code'), verifier);
      expect(tokens.json.scope).toBe('read edit');
      const use = async (token, name, args) => (await call('/mcp', {method: 'POST', token, body: rpc(2, 'tools/call', {name, arguments: args})})).json.result.structuredContent;
      expect((await use(tokens.json.access_token, 'projects_list', {})).projects.map((p) => p.id)).toEqual(['p1', 'p2']);
      expect(await use(tokens.json.access_token, 'timeline_edit', {project_id: 'p1', revision: 2 * n + 1, operation: 'title', text: 'a' + n})).toMatchObject({status: 'saved'});
      // An older stored string refreshes into the same access.
      await pg.db.query('UPDATE mcp_grants SET scopes = $1', ['["read"]']);
      const next = await refresh(call, clientId, tokens.json.refresh_token);
      expect(next.json.scope).toBe('read edit');
      expect(await use(next.json.access_token, 'timeline_edit', {project_id: 'p1', revision: 2 * n + 2, operation: 'title', text: 'b' + n})).toMatchObject({status: 'saved'});
    }
  });
});

describe.skipIf(!testDatabaseUrl)('refresh tokens', () => {
  it('expires OAuth access after 1 hour with invalid_token, then refreshes with rotation', async () => {
    const {call, clock} = await setup();
    const first = await connect(call);
    clock.t += HOUR - 1000;
    expect((await list(call, first.access_token)).status).toBe(200);
    clock.t += 1001;
    const expired = await list(call, first.access_token);
    expect(expired.status).toBe(401);
    expect(expired.headers.get('www-authenticate')).toBe(INVALID_TOKEN);
    const next = await refresh(call, first.clientId, first.refresh_token);
    expect(next.status).toBe(200);
    expect(next.json.expires_in).toBe(3600);
    expect(next.json.access_token).not.toBe(first.access_token);
    expect(next.json.refresh_token).not.toBe(first.refresh_token);
    expect((await list(call, next.json.access_token)).status).toBe(200);
    expect((await devices(call))[0].lastRefreshAt).toBe(clock.t);
    // Refresh needs the same client and a client_id.
    expect((await refresh(call, 'manual', next.json.refresh_token)).json.error).toBe('invalid_grant');
    expect((await call('/oauth/token', {method: 'POST', form: {grant_type: 'refresh_token', refresh_token: next.json.refresh_token}})).json.error).toBe('invalid_request');
  });

  it('revokes the whole device when a rotated refresh token is reused', async () => {
    const {call} = await setup();
    const first = await connect(call);
    const second = (await refresh(call, first.clientId, first.refresh_token)).json;
    const reuse = await refresh(call, first.clientId, first.refresh_token);
    expect(reuse.json.error).toBe('invalid_grant');
    expect(reuse.json.error_description).toContain('reuse');
    expect((await list(call, second.access_token)).status).toBe(401);
    expect((await refresh(call, first.clientId, second.refresh_token)).json.error).toBe('invalid_grant');
    expect((await devices(call))[0]).toMatchObject({status: 'revoked', revokeReason: 'refresh_reuse'});
  });

  it('keeps sliding while used, and stops refreshing 30 days after the last refresh', async () => {
    const {call, clock} = await setup();
    const first = await connect(call);
    clock.t += 30 * DAY - 1000;
    const kept = await refresh(call, first.clientId, first.refresh_token);
    expect(kept.status).toBe(200);
    clock.t += 30 * DAY + 1;
    expect((await refresh(call, first.clientId, kept.json.refresh_token)).json.error).toBe('invalid_grant');
    expect((await devices(call))[0].status).toBe('expired');
  });
});

describe.skipIf(!testDatabaseUrl)('revocation', () => {
  it('disconnecting a device in settings kills access and refresh on the next request', async () => {
    const {call, clock} = await setup();
    const a = await connect(call);
    clock.t += 1000;
    const b = await connect(call);
    // Newest first: b, then a.
    const [deviceB] = await devices(call);
    expect((await call('/api/mcp-connections?id=' + deviceB.id, {method: 'DELETE'})).status).toBe(403);
    expect((await call('/api/mcp-connections?id=' + deviceB.id, {method: 'DELETE', headers: {origin: ORIGIN}})).json).toEqual({revoked: 1});
    expect((await list(call, b.access_token)).status).toBe(401);
    expect((await refresh(call, b.clientId, b.refresh_token)).json.error).toBe('invalid_grant');
    expect((await list(call, a.access_token)).status).toBe(200);
    expect((await call('/api/mcp-connections?all=1', {method: 'DELETE', headers: {origin: ORIGIN}})).json).toEqual({revoked: 1});
    expect((await list(call, a.access_token)).status).toBe(401);
    expect((await devices(call)).every((d) => d.status === 'revoked' && d.accessExpiresAt === null)).toBe(true);
  });

  it('supports RFC 7009 revocation by clients', async () => {
    const {call} = await setup();
    const a = await connect(call);
    expect((await call('/oauth/revoke', {method: 'POST', form: {token: 'nka_' + '0'.repeat(64)}})).status).toBe(200);
    expect((await call('/oauth/revoke', {method: 'POST', form: {token: a.refresh_token, client_id: 'someone-else'}})).status).toBe(200);
    expect((await list(call, a.access_token)).status).toBe(200);
    expect((await call('/oauth/revoke', {method: 'POST', form: {token: a.refresh_token, client_id: a.clientId}})).status).toBe(200);
    expect((await list(call, a.access_token)).status).toBe(401);
  });
});

describe.skipIf(!testDatabaseUrl)('manual connections and storage', () => {
  it('issues a 7-day access + 30-day refresh pair once, refreshable at the token endpoint, storing only hashes', async () => {
    const {call, pg, clock} = await setup();
    expect(TOKEN_TTL_MS.manual).toEqual({access: 7 * DAY, refresh: 30 * DAY});
    expect((await call('/api/mcp-connections', {method: 'POST', body: {name: 'x'}})).status).toBe(403);
    const made = await call('/api/mcp-connections', {method: 'POST', headers: {origin: ORIGIN}, body: {name: 'Neko Agent'}});
    expect(made.status).toBe(201);
    expect(made.json).toMatchObject({clientId: 'manual', endpoint: ORIGIN + '/mcp', tokenEndpoint: ORIGIN + '/oauth/token',
      expires_in: 7 * 86400, refresh_expires_in: 30 * 86400, device: {source: 'manual', clientName: 'Neko Agent', status: 'active'}});
    expect(made.json.device.accessExpiresAt).toBe(clock.t + 7 * DAY);
    expect(made.json.device.refreshExpiresAt).toBe(clock.t + 30 * DAY);
    clock.t += 7 * DAY - 1000;
    expect((await list(call, made.json.access_token)).status).toBe(200);
    clock.t += 1001;
    const expired = await list(call, made.json.access_token);
    expect(expired.status).toBe(401);
    expect(expired.headers.get('www-authenticate')).toBe(INVALID_TOKEN);
    const next = await refresh(call, 'manual', made.json.refresh_token);
    expect(next.status).toBe(200);
    expect(next.json.expires_in).toBe(7 * 86400);
    expect((await list(call, next.json.access_token)).status).toBe(200);
    expect((await call('/api/mcp-connections')).text).not.toContain(made.json.access_token);
    const dump = JSON.stringify((await pg.db.query('SELECT * FROM mcp_tokens')).rows) + JSON.stringify((await pg.db.query('SELECT * FROM mcp_codes')).rows);
    for (const t of [made.json.refresh_token, next.json.access_token, next.json.refresh_token]) expect(dump).not.toContain(t.slice(4));
    for (const bad of [{}, {name: ''}, {name: 'x', projects: ['p1']}, {name: 'x', scopes: ['read']}, {name: 'x', extra: 1}])
      expect((await call('/api/mcp-connections', {method: 'POST', headers: {origin: ORIGIN}, body: bad})).status).toBe(400);
  });

  it('refuses cookies, foreign origins, other accounts and oversized bodies on /mcp', async () => {
    const {call} = await setup();
    const a = await connect(call);
    expect((await call('/mcp', {method: 'POST', body: rpc(1, 'ping'), headers: {cookie: 'neko_session=' + 'a'.repeat(64)}})).status).toBe(401);
    expect((await call('/mcp', {method: 'POST', token: a.access_token, body: rpc(1, 'ping'), headers: {origin: 'https://evil.example'}})).status).toBe(403);
    // The token decides the account, whoever's browser context the request claims.
    const listed = await call('/mcp', {method: 'POST', token: a.access_token, body: rpc(2, 'tools/call', {name: 'projects_list', arguments: {}}), headers: {'x-account': 'bobby'}});
    expect(listed.json.result.structuredContent.projects.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect((await call('/mcp', {method: 'POST', token: a.access_token, body: {...rpc(1, 'ping'), pad: 'x'.repeat(10 * 1024 * 1024 + 1)}})).status).toBe(413);
    expect((await call('/oauth/token', {method: 'POST', body: {grant_type: 'refresh_token'}})).status).toBe(400);
    expect((await call('/oauth/token', {method: 'POST', form: {grant_type: 'password'}})).json.error).toBe('unsupported_grant_type');
  });

  it('rate-limits the token endpoint per account', async () => {
    const {call} = await setup();
    let last;
    for (let i = 0; i < 61; i++) last = await call('/oauth/token', {method: 'POST', form: {grant_type: 'refresh_token', refresh_token: 'x', client_id: 'manual'}});
    expect(last.status).toBe(429);
  });
});

describe.skipIf(!testDatabaseUrl)('render devices', () => {
  it('grants `render` alone through its own consent, with no MCP access and no manual tokens', async () => {
    const {call} = await setup();
    const clientId = await register(call, 'Neko Studio Renderer');
    const verifier = verifierFor();
    const query = authorizeQuery(clientId, pkceChallenge(verifier), {scope: 'render'});
    const page = await call(query, {headers: signedIn});
    expect(page.status).toBe(200);
    expect(page.text).toContain('렌더 PC 연결 승인');
    expect(page.text).toContain('Approve render PC');
    const csrf = /name="csrf" value="([a-f0-9]{64})"/.exec(page.text)[1];
    const res = await decide(call, new URL(query, ORIGIN).searchParams, [['csrf', csrf], ['decision', 'allow']]);
    expect(res.status).toBe(303);
    const tokens = await exchange(call, clientId, new URL(res.headers.get('location')).searchParams.get('code'), verifier);
    expect(tokens.json.scope).toBe('render');
    expect((await devices(call)).find((d) => d.clientName === 'Neko Studio Renderer')).toMatchObject({scopes: ['render']});
    const mcp = await list(call, tokens.json.access_token);
    expect(mcp.status).toBe(403);
    expect(mcp.headers.get('www-authenticate')).toContain('error="insufficient_scope"');
    // Mixed scopes are refused back to the client; manual tokens cannot carry `render`.
    const mixed = await call(authorizeQuery(clientId, pkceChallenge(verifier), {scope: 'read render'}), {headers: signedIn});
    expect(new URL(mixed.headers.get('location')).searchParams.get('error')).toBe('invalid_scope');
    expect((await call('/api/mcp-connections', {method: 'POST', headers: {origin: ORIGIN}, body: {name: 'x', scopes: ['render']}})).status).toBe(400);
  });
});
