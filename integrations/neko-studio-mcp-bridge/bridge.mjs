#!/usr/bin/env node
// Neko Studio MCP stdio bridge.
//
// Runs as a local stdio MCP server (for Paseo `daemon.commonMcpServers`, Claude
// Code, Codex, ...) and forwards each JSON-RPC message to the remote Neko Studio
// Streamable HTTP endpoint (<origin>/mcp) with an OAuth bearer token. The
// bridge owns the OAuth lifecycle: login (DCR + PKCE + loopback callback),
// refresh, and revocation.
//
// Many `serve` processes share one credential file. The server rotates refresh
// tokens and revokes the whole device when an old refresh token is presented
// again, so a refresh happens only under an exclusive cross-process lock and
// always re-reads the file first: if another process already refreshed, its
// tokens are used as they are.
//
// stdout of `serve` carries JSON-RPC only. Logs go to stderr. Tokens are never logged.
import {spawn} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {lookup as dnsLookup} from 'node:dns';
import {chmod, mkdir, open, readFile, rename, stat, unlink} from 'node:fs/promises';
import {createServer, request as httpRequest} from 'node:http';
import {request as httpsRequest} from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';
import {createGunzip} from 'node:zlib';

export const CLIENT_NAME = 'Neko Agent (Paseo)';
export const BRIDGE_VERSION = '1.0.0';
const DEFAULT_DIR = path.join(os.homedir(), '.config', 'neko-studio-mcp');
const SCOPE = 'read edit';
const REFRESH_SKEW_MS = 60_000; // refresh when less than this is left
const HTTP_TIMEOUT_MS = 20_000;
const LOCK_STALE_MS = 45_000; // longer than any legitimate refresh (one HTTP call)
const LOCK_WAIT_MS = 60_000;
const LOGIN_TIMEOUT_MS = 10 * 60_000;
const BODY_LIMIT = 8 * 1024 * 1024;
export const REAUTH_CODE = -32001;

const log = (...parts) => process.stderr.write('[neko-studio-mcp] ' + parts.join(' ') + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64url = (buf) => Buffer.from(buf).toString('base64url');

export function credentialsPath(env = process.env) {
  return env.NEKO_STUDIO_MCP_CREDENTIALS ? path.resolve(env.NEKO_STUDIO_MCP_CREDENTIALS) : path.join(DEFAULT_DIR, 'credentials.json');
}

/** Accepts an origin or the /mcp URL; returns the canonical <origin>/mcp. */
export function normalizeMcpUrl(value) {
  if (!value) throw new UsageError('No MCP URL. Pass --url <https://nekostudio.app/mcp> or set NEKO_STUDIO_MCP_URL.');
  let url;
  try { url = new URL(value); } catch { throw new UsageError('Invalid MCP URL: ' + value); }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackHost(url.hostname))) {
    throw new UsageError('The MCP URL must use https (http is allowed only for localhost).');
  }
  if (url.username || url.password || url.search || url.hash) throw new UsageError('The MCP URL must not contain credentials, a query or a fragment.');
  const p = url.pathname.replace(/\/+$/, '');
  if (p !== '' && p !== '/mcp') throw new UsageError('The MCP URL must be <origin>/mcp.');
  return url.origin + '/mcp';
}

function isLoopbackHost(hostname) {
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '[::1]';
}

class UsageError extends Error {}
/** The stored credentials cannot be used any more; the user has to run `login`. */
export class ReauthError extends Error {}

// ---------------------------------------------------------------- HTTP

// RFC 6761: *.localhost is loopback. Local Studio account hosts are
// <account>.localhost:<port> and listen on 127.0.0.1, while some resolvers
// answer ::1 first, so pin them to 127.0.0.1.
function loopbackLookup(hostname, options, callback) {
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    if (options?.all) return callback(null, [{address: '127.0.0.1', family: 4}]);
    return callback(null, '127.0.0.1', 4);
  }
  return dnsLookup(hostname, options, callback);
}

/** Minimal HTTP client: {status, headers, text}. Never follows redirects. */
export function http(urlString, {method = 'GET', headers = {}, body, timeout = HTTP_TIMEOUT_MS} = {}) {
  const url = new URL(urlString);
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  const payload = body === undefined ? undefined : Buffer.from(body);
  return new Promise((resolve, reject) => {
    const req = send(url, {method, lookup: loopbackLookup, timeout, agent: false,
      headers: {'User-Agent': `neko-studio-mcp-bridge/${BRIDGE_VERSION} node/${process.versions.node}`, Accept: 'application/json, text/event-stream', 'Accept-Encoding': 'gzip',
        ...headers, ...(payload ? {'Content-Length': String(payload.length)} : {})}}, (res) => {
      const chunks = [];
      let size = 0;
      // The limit counts unpacked bytes, so a small packed reply cannot fill the memory.
      const packed = res.headers['content-encoding'] === 'gzip';
      const reading = packed ? res.pipe(createGunzip()) : res;
      if (packed) res.on('aborted', () => reject(new Error('Response ended early')));
      reading.on('data', (c) => {
        size += c.length;
        if (size > BODY_LIMIT) { reject(new Error('Response too large')); req.destroy(); if (packed) reading.destroy(); return; }
        chunks.push(c);
      });
      reading.on('end', () => resolve({status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8')}));
      res.on('error', reject);
      if (packed) reading.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Request timed out')));
    req.on('error', reject);
    req.end(payload);
  });
}

const parseJson = (text) => { try { return JSON.parse(text); } catch { return undefined; } };
const form = (values) => new URLSearchParams(Object.entries(values).filter(([, v]) => v !== undefined && v !== null)).toString();

async function getJson(url) {
  const res = await http(url);
  const value = parseJson(res.text);
  if (res.status !== 200 || !value || typeof value !== 'object') throw new Error(`GET ${url} failed (HTTP ${res.status})`);
  return value;
}

// ---------------------------------------------------------------- credentials

export async function readCredentials(file) {
  let text;
  try { text = await readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  const value = parseJson(text);
  if (!value || typeof value !== 'object') throw new Error(`Credential file ${file} is not valid JSON.`);
  return value;
}

async function ensureDir(file) {
  const dir = path.dirname(file);
  await mkdir(dir, {recursive: true, mode: 0o700});
  // Tighten only the bridge's own default directory; never chmod a shared folder like /tmp.
  if (dir === DEFAULT_DIR) await chmod(dir, 0o700);
}

/** temp file (0600) + fsync + rename, so readers never see a partial file. */
export async function writeCredentials(file, value) {
  await ensureDir(file);
  const temp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  const handle = await open(temp, 'wx', 0o600);
  try {
    await handle.writeFile(JSON.stringify(value, null, 2) + '\n');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(temp, file);
  } catch (e) {
    await unlink(temp).catch(() => {});
    throw e;
  }
}

/**
 * Exclusive cross-process lock: `<file>.lock` created with O_EXCL. A lock
 * older than LOCK_STALE_MS (crashed holder) is broken. Released only by the
 * holder whose nonce is in the file.
 */
export async function withLock(file, work, {staleMs = LOCK_STALE_MS, waitMs = LOCK_WAIT_MS} = {}) {
  await ensureDir(file);
  const lock = file + '.lock';
  const nonce = `${process.pid}.${randomBytes(8).toString('hex')}`;
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const handle = await open(lock, 'wx', 0o600);
      try { await handle.writeFile(nonce); } finally { await handle.close(); }
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const info = await stat(lock).catch(() => null);
      if (info && Date.now() - info.mtimeMs > staleMs) {
        // Break it only if it is still the same stale lock we looked at.
        const holder = await readFile(lock, 'utf8').catch(() => null);
        const again = await stat(lock).catch(() => null);
        if (holder !== null && again && again.mtimeMs === info.mtimeMs) {
          log('breaking a stale credential lock');
          await unlink(lock).catch(() => {});
        }
        continue;
      }
      if (Date.now() > deadline) throw new Error('Timed out waiting for the credential lock ' + lock);
      await sleep(25 + Math.random() * 75);
    }
  }
  try {
    return await work();
  } finally {
    const holder = await readFile(lock, 'utf8').catch(() => null);
    if (holder === nonce) await unlink(lock).catch(() => {});
  }
}

const usable = (creds, now = Date.now()) => Boolean(creds?.accessToken && creds.refreshToken && !creds.invalid &&
  Number(creds.expiresAt) - now > REFRESH_SKEW_MS);

function tokenRecord(creds, tokens, now = Date.now()) {
  if (typeof tokens?.access_token !== 'string' || typeof tokens.refresh_token !== 'string') throw new Error('The token response is missing tokens.');
  const expiresIn = Number(tokens.expires_in) > 0 ? Number(tokens.expires_in) : 3600;
  const refreshIn = Number(tokens.refresh_expires_in) > 0 ? Number(tokens.refresh_expires_in) : null;
  const {invalid: _drop, ...rest} = creds;
  return {...rest, accessToken: tokens.access_token, refreshToken: tokens.refresh_token,
    expiresAt: now + expiresIn * 1000, refreshExpiresAt: refreshIn ? now + refreshIn * 1000 : null,
    scope: typeof tokens.scope === 'string' ? tokens.scope : creds.scope, refreshedAt: now};
}

const LOGIN_HINT = (file) => `Run \`node ${process.argv[1] ?? 'bridge.mjs'} login\`` +
  (file && file !== credentialsPath({}) ? ` with NEKO_STUDIO_MCP_CREDENTIALS=${file}` : '') + ' to reconnect Neko Studio.';

/**
 * Refreshes under the lock. `staleAccessToken` is the token the caller saw
 * failing or expiring; if the file already holds a different, usable token,
 * another process refreshed and that token is returned without a refresh.
 */
export async function refreshCredentials(file, staleAccessToken) {
  return withLock(file, async () => {
    const creds = await readCredentials(file);
    if (!creds) throw new ReauthError('Neko Studio is not connected. ' + LOGIN_HINT(file));
    if (creds.invalid) throw new ReauthError(`The Neko Studio connection is no longer valid (${creds.invalid}). ` + LOGIN_HINT(file));
    // Another process refreshed while we waited for the lock: use its tokens.
    if (creds.accessToken !== staleAccessToken && usable(creds)) return creds;
    let res;
    try {
      res = await http(creds.tokenEndpoint, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: form({grant_type: 'refresh_token', refresh_token: creds.refreshToken, client_id: creds.clientId, resource: creds.resource})});
    } catch (e) {
      // Network trouble: the refresh token may or may not have rotated server-side. Keep the file as is.
      throw new Error('Could not reach the Neko Studio token endpoint: ' + e.message);
    }
    const body = parseJson(res.text) ?? {};
    if (res.status === 200) {
      const next = tokenRecord(creds, body);
      await writeCredentials(file, next);
      log('refreshed access token');
      return next;
    }
    if (res.status === 400 || res.status === 401) {
      const reason = body.error_description || body.error || `HTTP ${res.status}`;
      // Drop the tokens so no process ever presents this refresh token again.
      const {accessToken: _a, refreshToken: _r, ...rest} = creds;
      await writeCredentials(file, {...rest, invalid: reason, invalidAt: Date.now()});
      log('refresh rejected: ' + reason);
      throw new ReauthError(`The Neko Studio connection was rejected (${reason}). ` + LOGIN_HINT(file));
    }
    throw new Error(`Token refresh failed (HTTP ${res.status}${body.error ? ', ' + body.error : ''}).`);
  });
}

/** Credentials with an access token valid for at least REFRESH_SKEW_MS. */
export async function validCredentials(file) {
  const creds = await readCredentials(file);
  if (!creds) throw new ReauthError('Neko Studio is not connected. ' + LOGIN_HINT(file));
  if (creds.invalid || !creds.refreshToken) throw new ReauthError(`The Neko Studio connection is no longer valid (${creds.invalid ?? 'no refresh token'}). ` + LOGIN_HINT(file));
  if (usable(creds)) return creds;
  return refreshCredentials(file, creds.accessToken);
}

// ---------------------------------------------------------------- discovery & login

export async function discover(mcpUrl) {
  const origin = new URL(mcpUrl).origin;
  let resource;
  for (const candidate of [origin + '/.well-known/oauth-protected-resource/mcp', origin + '/.well-known/oauth-protected-resource']) {
    try { resource = await getJson(candidate); break; } catch { /* try the next one */ }
  }
  if (!resource) throw new Error('Could not read the protected resource metadata of ' + mcpUrl);
  if (resource.resource && resource.resource !== mcpUrl) throw new Error(`The server says its resource is ${resource.resource}, not ${mcpUrl}.`);
  const issuer = resource.authorization_servers?.[0];
  if (typeof issuer !== 'string') throw new Error('The protected resource metadata names no authorization server.');
  const as = await getJson(issuer.replace(/\/+$/, '') + '/.well-known/oauth-authorization-server');
  if (as.issuer !== issuer) throw new Error('Authorization server issuer mismatch.');
  for (const key of ['authorization_endpoint', 'token_endpoint', 'registration_endpoint']) {
    if (typeof as[key] !== 'string') throw new Error(`The authorization server has no ${key}.`);
  }
  if (!as.code_challenge_methods_supported?.includes('S256')) throw new Error('The authorization server does not support PKCE S256.');
  return {resource: resource.resource ?? mcpUrl, issuer, authorizationEndpoint: as.authorization_endpoint, tokenEndpoint: as.token_endpoint,
    registrationEndpoint: as.registration_endpoint, revocationEndpoint: as.revocation_endpoint ?? null,
    issParameter: Boolean(as.authorization_response_iss_parameter_supported)};
}

const PAGE = (title, text) => `<!doctype html><meta charset="utf-8"><title>Neko Studio</title>
<body style="font:16px system-ui;background:#0e1015;color:#f4f6ff;max-width:520px;margin:12vh auto;padding:24px">
<h1 style="font-size:20px">${title}</h1><p>${text}</p></body>`;

/** Loopback redirect receiver on 127.0.0.1:<random>. */
function callbackServer(state, issuer, issRequired) {
  let settle;
  const result = new Promise((resolve, reject) => { settle = {resolve, reject}; });
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== '/callback') { res.writeHead(404).end(); return; }
    const done = (ok, title, text) => {
      res.writeHead(ok ? 200 : 400, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
      res.end(PAGE(title, text));
    };
    const params = url.searchParams;
    if (params.get('state') !== state) return done(false, 'Connection failed · 연결 실패', 'State mismatch. Start again from the terminal.');
    const iss = params.get('iss');
    if ((iss !== null || issRequired) && iss !== issuer) {
      done(false, 'Connection failed · 연결 실패', 'Issuer mismatch.');
      return settle.reject(new Error('Authorization response issuer mismatch.'));
    }
    if (params.get('error')) {
      done(false, 'Connection not approved · 연결이 승인되지 않았어요', 'You can close this tab. 이 탭을 닫아도 돼요.');
      return settle.reject(new Error('Authorization failed: ' + params.get('error') + (params.get('error_description') ? ' — ' + params.get('error_description') : '')));
    }
    const code = params.get('code');
    if (!code) return done(false, 'Connection failed · 연결 실패', 'No authorization code.');
    done(true, 'Neko Studio connected · 연결됐어요', 'Return to the terminal. You can close this tab. 터미널로 돌아가세요. 이 탭은 닫아도 돼요.');
    settle.resolve(code);
  });
  return {server, result};
}

/**
 * scope/clientName/software*: the render device (integrations/neko-studio-renderer) reuses this
 * login with scope `render`; userAgent, when given, is sent on registration and token calls.
 */
export async function login({url, open: openBrowser = false, file = credentialsPath(), timeoutMs = LOGIN_TIMEOUT_MS, print = (line) => process.stdout.write(line + '\n'),
  scope = SCOPE, clientName = CLIENT_NAME, softwareId = 'neko-studio-mcp-bridge', softwareVersion = BRIDGE_VERSION, userAgent} = {}) {
  const agent = userAgent ? {'User-Agent': userAgent} : {};
  const mcpUrl = normalizeMcpUrl(url);
  const meta = await discover(mcpUrl);
  const state = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const {server, result} = callbackServer(state, meta.issuer, meta.issParameter);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const redirectUri = `http://127.0.0.1:${server.address().port}/callback`;
  try {
    const reg = await http(meta.registrationEndpoint, {method: 'POST', headers: {'Content-Type': 'application/json', ...agent},
      body: JSON.stringify({client_name: clientName, redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'], token_endpoint_auth_method: 'none', software_id: softwareId, software_version: softwareVersion})});
    const client = parseJson(reg.text);
    if (reg.status !== 201 && reg.status !== 200) throw new Error(`Client registration failed (HTTP ${reg.status}${client?.error_description ? ': ' + client.error_description : ''}).`);
    if (typeof client?.client_id !== 'string') throw new Error('Client registration returned no client_id.');
    const authUrl = new URL(meta.authorizationEndpoint);
    for (const [k, v] of Object.entries({response_type: 'code', client_id: client.client_id, redirect_uri: redirectUri, scope,
      state, code_challenge: challenge, code_challenge_method: 'S256', resource: meta.resource})) authUrl.searchParams.set(k, v);
    print('Open this URL in a browser signed in to Neko Studio and approve the connection:');
    print('Neko Studio에 로그인된 브라우저에서 아래 주소를 열고 연결을 승인하세요:');
    print('');
    print(authUrl.href);
    print('');
    if (openBrowser) openUrl(authUrl.href);
    let timer;
    const code = await Promise.race([result, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Timed out waiting for approval.')), timeoutMs);
    })]).finally(() => clearTimeout(timer));
    const res = await http(meta.tokenEndpoint, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded', ...agent},
      body: form({grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: client.client_id, code_verifier: verifier, resource: meta.resource})});
    const tokens = parseJson(res.text);
    if (res.status !== 200) throw new Error(`Token exchange failed (HTTP ${res.status}${tokens?.error_description ? ': ' + tokens.error_description : ''}).`);
    // Replace an older connection: revoke it so it does not linger as a device.
    const previous = await readCredentials(file).catch(() => null);
    const creds = tokenRecord({version: 1, url: mcpUrl, resource: meta.resource, issuer: meta.issuer, tokenEndpoint: meta.tokenEndpoint,
      revocationEndpoint: meta.revocationEndpoint, clientId: client.client_id, clientName, redirectUri, connectedAt: Date.now()}, tokens);
    await withLock(file, () => writeCredentials(file, creds));
    if (previous?.refreshToken && previous.revocationEndpoint) await revokeQuietly(previous);
    print(`Connected to ${mcpUrl} (scope: ${creds.scope}). Credentials: ${file}`);
    return creds;
  } finally {
    server.close();
    server.closeAllConnections?.();
  }
}

function openUrl(href) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [href]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', href]] : ['xdg-open', [href]];
  try { spawn(cmd, args, {stdio: 'ignore', detached: true}).on('error', () => {}).unref(); } catch { /* print only */ }
}

async function revokeQuietly(creds) {
  const token = creds.refreshToken ?? creds.accessToken;
  if (!token || !creds.revocationEndpoint) return false;
  try {
    const res = await http(creds.revocationEndpoint, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: form({token, token_type_hint: creds.refreshToken ? 'refresh_token' : 'access_token', client_id: creds.clientId})});
    return res.status === 200;
  } catch { return false; }
}

export async function logout({file = credentialsPath(), print = (l) => process.stdout.write(l + '\n')} = {}) {
  return withLock(file, async () => {
    const creds = await readCredentials(file);
    if (!creds) { print('Not connected.'); return false; }
    const revoked = await revokeQuietly(creds);
    await unlink(file);
    print(revoked ? 'Revoked the connection and deleted the credentials.' : 'Deleted the local credentials (the server could not be reached or the connection was already gone; remove it in Studio › Settings › MCP connections if it is still listed).');
    return true;
  });
}

// ---------------------------------------------------------------- serve

function challengeError(headers) {
  return /error="([^"]+)"/.exec(String(headers['www-authenticate'] ?? ''))?.[1] ?? null;
}

/** Posts one JSON-RPC message; returns the messages to write (possibly none). `choose` replaces the native dialog in tests. */
export function createForwarder({file = credentialsPath(), envUrl = process.env.NEKO_STUDIO_MCP_URL, choose} = {}) {
  let protocolVersion = null;
  const rpcError = (id, code, message, data) => ({jsonrpc: '2.0', id: id ?? null, error: {code, message, ...(data ? {data} : {})}});

  async function post(creds, msg) {
    const url = envUrl ? normalizeMcpUrl(envUrl) : creds.url;
    if (url !== creds.resource) throw new ReauthError(`The credentials are for ${creds.resource} but the bridge is configured for ${url}. ` + LOGIN_HINT(file));
    return http(url, {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + creds.accessToken,
      ...(protocolVersion ? {'MCP-Protocol-Version': protocolVersion} : {})}, body: JSON.stringify(msg)});
  }

  function parseResponse(res) {
    const type = String(res.headers['content-type'] ?? '').split(';')[0].trim();
    if (type === 'text/event-stream') {
      return res.text.split(/\r?\n\r?\n/).map((event) => event.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n'))
        .filter(Boolean).map(parseJson).filter((v) => v && typeof v === 'object');
    }
    const value = parseJson(res.text);
    return value === undefined ? [] : Array.isArray(value) ? value : [value];
  }

  /** Finds sources the creator linked to the project, so reading them again opens no dialog. */
  async function linkedFinder(linkedSources) {
    const {linkedFile} = await import('./local-media.mjs');
    const {paths} = await import('../neko-studio-renderer/renderer.mjs');
    return (id, contentId) => linkedFile(paths(), id, contentId, linkedSources);
  }

  return async function forward(msg) {
    const isRequest = msg.id !== undefined && msg.id !== null && typeof msg.method === 'string';
    const fail = (code, message, data) => isRequest ? [rpcError(msg.id, code, message, data)] : [];
    try {
      let creds = await validCredentials(file);
      const local=process.platform==='darwin'&&['tools/list','tools/call'].includes(msg.method)&&
        !creds.scope?.split(/\s+/).includes('render')&&await localEnabled(file);
      // Its arguments can hold a path of this Mac, so the call never travels to Studio.
      if(msg.method==='tools/call'&&msg.params?.name==='local_project_media'&&!(local&&isRequest))
        return fail(-32602,'Local projects are off. They need macOS and enable-local-projects.');
      if(local&&isRequest&&msg.method==='tools/call'&&['local_source_scan','local_reference_match'].includes(msg.params?.name)){
        const args=msg.params.arguments??{};
        const [read]=await forward({...msg,params:{name:'media_list',arguments:{project_id:args.project_id,limit:1}}});
        if(!read?.result||read.result.isError)return fail(-32602,'Media unavailable');
        try{
          const {matchReference,scanOriginal}=await import('./local-source.mjs');
          const content=await (msg.params.name==='local_source_scan'?scanOriginal:matchReference)(args,read.result.structuredContent,choose,undefined,
            await linkedFinder(read.result.structuredContent?.linkedSources));
          return [{jsonrpc:'2.0',id:msg.id,result:{content}}];
        }catch{return fail(-32602,'Check linked original, selection, source window and offline dependencies.')}
      }
      if(local&&isRequest&&msg.method==='tools/call'&&msg.params?.name==='local_screening'){
        const args=msg.params.arguments??{};
        const [read]=await forward({...msg,params:{name:'timeline_read',arguments:{project_id:args.project_id,...(args.mode==='blind_viewer'?{blind_viewer:true}:{detail:'full'})}}});
        if(!read?.result||read.result.isError)return fail(-32602,'Timeline unavailable');
        const {screening}=await import('./local-review.mjs');
        try{
          let find;
          const {findExport}=await import('../neko-studio-renderer/exports.mjs');
          const {paths}=await import('../neko-studio-renderer/renderer.mjs');
          const findRender=(project,revision)=>findExport(paths(),{project,revision,studio:new URL(creds.resource).origin});
          if(['speech','dialogue'].includes(args.mode)){
            const [media]=await forward({...msg,params:{name:'media_list',arguments:{project_id:args.project_id,limit:1}}});
            find=await linkedFinder(media?.result?.structuredContent?.linkedSources);
          }
          const content=await screening(args,read.result.structuredContent,choose,undefined,find,findRender);
          return [{jsonrpc:'2.0',id:msg.id,result:{content}}];
        }catch{return fail(-32602,'Check revision, selection, clip size and offline dependencies. No review confirmed.')}
      }
      if(local&&isRequest&&msg.method==='tools/call'&&msg.params?.name==='local_project_media'){
        const args=msg.params.arguments??{};
        const [check]=await forward({...msg,params:{name:'project_read',arguments:{project_id:args.project_id}}});
        if(!check?.result||check.result.isError)return fail(-32602,'Project unavailable');
        const {localMedia,registerLinked}=await import('./local-media.mjs');
        const {paths}=await import('../neko-studio-renderer/renderer.mjs');
        try{
          const linked=await localMedia(paths(),args,choose);
          const result=await registerLinked(linked,args.project_id,params=>forward({...msg,params}));
          return [{jsonrpc:'2.0',id:msg.id,result:{content:[{type:'text',text:JSON.stringify(result)}]}}];
        }catch{return fail(-32602,'Local operation cancelled or unavailable; check folder and file conflicts.')}
      }
      let res = await post(creds, msg);
      if (res.status === 401) {
        log(`access token rejected (${challengeError(res.headers) ?? 'no error code'}); refreshing`);
        creds = await refreshCredentials(file, creds.accessToken);
        res = await post(creds, msg);
        if (res.status === 401) throw new ReauthError('Neko Studio rejected the refreshed token. ' + LOGIN_HINT(file));
      }
      if (res.status === 202 || res.status === 204) return [];
      if (res.status === 403 && challengeError(res.headers) === 'insufficient_scope') {
        return fail(-32003, 'This Neko Studio connection is for a render PC and has no project tools. ' + LOGIN_HINT(file));
      }
      if (res.status === 429) return fail(-32004, 'Neko Studio rate limit reached; retry in a minute.');
      const messages = parseResponse(res);
      if(local&&msg.method==='tools/list'&&!msg.params?.cursor){
        const list=messages.find(m=>m.id===msg.id)?.result?.tools;
        if(Array.isArray(list))list.push((await import('./local-media.mjs')).tool,(await import('./local-review.mjs')).reviewTool,(await import('./local-source.mjs')).sourceTool,(await import('./local-source.mjs')).referenceTool);
      }
      if (res.status >= 400 && !messages.length) return fail(-32603, `Neko Studio returned HTTP ${res.status}.`);
      if (msg.method === 'initialize') {
        const reply = messages.find((m) => m.id === msg.id);
        if (typeof reply?.result?.protocolVersion === 'string') protocolVersion = reply.result.protocolVersion;
      }
      return isRequest || messages.length ? messages : [];
    } catch (e) {
      if (e instanceof ReauthError) { log(e.message); return fail(REAUTH_CODE, e.message, {reauth: true}); }
      if (e instanceof UsageError) { log(e.message); return fail(-32602, e.message); }
      log('request failed: ' + e.message);
      return fail(-32603, 'Neko Studio bridge error: ' + e.message);
    }
  };
}

export async function serve({input = process.stdin, output = process.stdout, file = credentialsPath()} = {}) {
  const forward = createForwarder({file});
  const write = (m) => output.write(JSON.stringify(m) + '\n');
  const pending = new Set();
  const rl = createInterface({input, crlfDelay: Infinity});
  for await (const line of rl) {
    if (!line.trim()) continue;
    const msg = parseJson(line);
    if (!msg || typeof msg !== 'object') { write({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'Parse error'}}); continue; }
    if (Array.isArray(msg)) { write({jsonrpc: '2.0', id: null, error: {code: -32600, message: 'JSON-RPC batches are not supported'}}); continue; }
    if (msg.method === undefined) continue; // a response to a server request; this server sends none
    const task = forward(msg).then((out) => out.forEach(write)).catch((e) => log('unexpected: ' + e.message));
    pending.add(task);
    task.finally(() => pending.delete(task));
  }
  await Promise.allSettled([...pending]);
}

// ---------------------------------------------------------------- status

export async function status({file = credentialsPath(), offline = false, print = (l) => process.stdout.write(l + '\n')} = {}) {
  const creds = await readCredentials(file);
  print('Credentials: ' + file);
  if (!creds) { print('Status: not connected. ' + LOGIN_HINT(file)); return 1; }
  const when = (t) => t ? new Date(t).toISOString() : 'unknown';
  print('Endpoint: ' + creds.url);
  print('Client: ' + (creds.clientName ?? CLIENT_NAME));
  print('Scope: ' + (creds.scope ?? 'unknown'));
  if (creds.invalid) { print(`Status: needs login (${creds.invalid}). ` + LOGIN_HINT(file)); return 1; }
  print('Access token expires: ' + when(creds.expiresAt));
  print('Refresh token expires: ' + when(creds.refreshExpiresAt));
  if (offline) return 0;
  const [reply] = await createForwarder({file})({jsonrpc: '2.0', id: 'status', method: 'ping'});
  if (reply?.error) { print('Status: error — ' + reply.error.message); return 1; }
  print('Status: connected');
  return 0;
}

// ---------------------------------------------------------------- CLI

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--open') opts.open = true;
    else if (a === '--offline') opts.offline = true;
    else if (a === '--url') opts.url = rest[++i];
    else if (a.startsWith('--url=')) opts.url = a.slice(6);
    else throw new UsageError('Unknown option ' + a);
  }
  return {command, opts};
}

const USAGE = `Usage: bridge.mjs <command>
  enable-local-projects | disable-local-projects | local-projects-status   Mac: project media by native chooser or given path; linked files are read without a chooser
  login [--url <https://nekostudio.app/mcp>]   [--open]   connect (DCR + PKCE, browser approval)
  serve                                                     stdio MCP server (for commonMcpServers)
  status [--offline]                                        show the connection and check it
  logout                                                    revoke and delete the credentials
Env: NEKO_STUDIO_MCP_CREDENTIALS (default ~/.config/neko-studio-mcp/credentials.json), NEKO_STUDIO_MCP_URL`;

async function localEnabled(file){
  if(process.env.NEKO_LOCAL_PROJECTS!==undefined)return process.env.NEKO_LOCAL_PROJECTS==='1';
  return (await readFile(file+'.local-projects','utf8').catch(()=>''))==='enabled';
}

export async function main(argv = process.argv.slice(2)) {
  const {command, opts} = parseArgs(argv);
  const file = credentialsPath();
  if(['enable-local-projects','disable-local-projects','local-projects-status'].includes(command)){
    const marker=file+'.local-projects';
    if(command==='enable-local-projects'&&!await localEnabled(file)){
      const f=await open(marker,'wx',0o600);
      try{await f.writeFile('enabled')}finally{await f.close()}
    }
    if(command==='disable-local-projects')await unlink(marker).catch(e=>{if(e.code!=='ENOENT')throw e});
    console.log('Local projects: '+(await localEnabled(file)?'enabled':'disabled'));
    return 0;
  }
  if (command === 'serve') { await serve({file}); return 0; }
  if (command === 'login') {
    const stored = await readCredentials(file).catch(() => null);
    await login({url: opts.url ?? process.env.NEKO_STUDIO_MCP_URL ?? stored?.url, open: opts.open, file});
    return 0;
  }
  if (command === 'status') return status({file, offline: opts.offline});
  if (command === 'logout') { await logout({file}); return 0; }
  process.stderr.write(USAGE + '\n');
  return command === undefined || command === 'help' || command === '--help' ? 0 : 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then((code) => { process.exitCode = code; }, (e) => {
    log(e instanceof UsageError ? e.message : 'error: ' + e.message);
    process.exitCode = e instanceof UsageError ? 2 : 1;
  });
}
