// OAuth 2.1 authorization server for the account MCP endpoint, per the MCP
// authorization spec (2025-11-25, compatible with 2025-06-18):
//   RFC 9728 protected resource metadata, RFC 8414 server metadata,
//   authorization code + PKCE S256 only, RFC 8707 resource binding,
//   RFC 7591 dynamic registration for public clients, RFC 7009 revocation,
//   RFC 9207 `iss` in the authorization response.
// Each account host (https://<account>.<domain>) is its own issuer.
//
// Registration is stateless: a client_id is a signed copy of the registered
// name and redirect URIs, so an anonymous /oauth/register never writes to disk.
import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {GRANTABLE_SCOPES, checkAccess} from './mcp-auth-store.mjs';

export const MANUAL_CLIENT_ID = 'manual';
const MAX_REDIRECTS = 5;
const MAX_REDIRECT_LENGTH = 300;
const FORM_LIMIT = 8192;
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

const b64 = (buf) => Buffer.from(buf).toString('base64url');
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const clean = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** https with a host, or http on a loopback host (desktop clients). No fragments or credentials. */
export function checkRedirectUri(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_REDIRECT_LENGTH || value.includes('#')) return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.username || url.password) return false;
  if (url.protocol === 'https:') return Boolean(url.hostname);
  if (url.protocol === 'http:') return LOOPBACK.includes(url.hostname);
  return false;
}

export const pkceChallenge = (verifier) => b64(createHash('sha256').update(verifier).digest());
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

export const resourceUrl = (origin) => origin + '/mcp';
export const resourceMetadataUrl = (origin) => origin + '/.well-known/oauth-protected-resource/mcp';

/** Accepts the canonical /mcp URL or the bare origin, any letter case for scheme/host, optional trailing slash. */
export function matchesResource(value, origin) {
  if (typeof value !== 'string' || value.length > 300 || value.includes('#')) return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.search || url.username || url.password) return false;
  const path = url.pathname.replace(/\/+$/, '');
  return url.origin === origin && (path === '' || path === '/mcp');
}

export function protectedResourceMetadata(origin) {
  return {
    resource: resourceUrl(origin),
    authorization_servers: [origin],
    scopes_supported: GRANTABLE_SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'Neko Studio',
  };
}

export function authorizationServerMetadata(origin) {
  return {
    issuer: origin,
    authorization_endpoint: origin + '/oauth/authorize',
    token_endpoint: origin + '/oauth/token',
    registration_endpoint: origin + '/oauth/register',
    revocation_endpoint: origin + '/oauth/revoke',
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: GRANTABLE_SCOPES,
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: false,
  };
}

export function createClientIds(secretKey) {
  if (!Buffer.isBuffer(secretKey) || secretKey.length < 32) throw Error('A 32-byte client signing key is required.');
  const sign = (account, payload) => b64(createHmac('sha256', secretKey).update(account + '.' + payload).digest());
  return {
    issue(account, {name, redirectUris, issuedAt}) {
      const payload = b64(JSON.stringify({n: name, r: redirectUris, t: issuedAt}));
      return 'dcr.' + payload + '.' + sign(account, payload);
    },
    /** {name, redirectUris, issuedAt} for a valid client_id of this account, else null. */
    verify(account, clientId) {
      if (typeof clientId !== 'string' || clientId.length > 4096) return null;
      const [prefix, payload, mac, extra] = clientId.split('.');
      if (prefix !== 'dcr' || !payload || !mac || extra !== undefined) return null;
      const expected = Buffer.from(sign(account, payload));
      const given = Buffer.from(mac);
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
      try {
        const {n, r, t} = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        if (typeof n !== 'string' || !Array.isArray(r) || !r.every(checkRedirectUri)) return null;
        return {name: n, redirectUris: r, issuedAt: t};
      } catch { return null; }
    },
  };
}

/** Fixed-window counters keyed by string. */
export function limiter(max, windowMs, now = Date.now) {
  const hits = new Map();
  return (key) => {
    const t = now();
    const recent = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
    if (hits.size > 10_000) hits.clear();
    if (recent.length >= max) { hits.set(key, recent); return true; }
    recent.push(t);
    hits.set(key, recent);
    return false;
  };
}

async function readBody(req, limit = FORM_LIMIT) {
  if (Number(req.headers['content-length'] || 0) > limit) { req.resume(); return null; }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
const contentType = (req) => req.headers['content-type']?.split(';')[0].trim().toLowerCase();
function json(res, status, value, headers = {}) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Pragma: 'no-cache', ...headers});
  res.end(value === undefined ? undefined : JSON.stringify(value));
}
const oauthError = (res, status, error, description) => json(res, status, {error, ...(description ? {error_description: description} : {})});
function html(res, status, title, body) {
  res.writeHead(status, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"});
  res.end('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Neko Studio · ' + esc(title) + '</title>' +
    '<style>*{box-sizing:border-box}body{background:#0e1015;color:#f4f6ff;font:15px/1.65 system-ui;margin:6vh auto;padding:24px;max-width:520px}small,a{color:#a6c4ef}' +
    'form{display:grid;gap:14px}fieldset{border:1px solid #373d4d;border-radius:10px;padding:12px 14px;display:grid;gap:6px}legend{padding:0 6px;color:#adb6c7}' +
    'button{font:inherit;padding:12px;border:1px solid #373d4d;border-radius:10px;cursor:pointer;background:#bfd6ff;color:#121522;font-weight:600}.secondary{background:none;color:#eee}' +
    '.row{display:grid;grid-template-columns:1fr 1fr;gap:10px}.host{font-size:18px;font-weight:600;word-break:break-all}.warn{color:#f2c879}aside{font-size:13px;color:#adb6c7}' +
    '.projects{max-height:200px;overflow:auto;display:grid;gap:4px;padding-left:20px}</style><small>NEKO STUDIO　/　MCP</small>' + body + '</html>');
}

/**
 * store(account, create) -> createAuthStore for that account (or null when it has none).
 * listProjects(account) -> [{sessionId, projectName}].
 */
export function createOAuth({secretKey, store, listProjects, now = Date.now}) {
  const clients = createClientIds(secretKey);
  const registerLimit = limiter(10, 10 * 60_000, now);
  const registerGlobal = limiter(100, 10 * 60_000, now);
  const tokenLimit = limiter(60, 60_000, now);
  const revokeLimit = limiter(60, 60_000, now);

  function client(account, clientId) {
    return clients.verify(account, clientId);
  }

  /** Validates an authorization request. {fail:'page'|'redirect', ...} or {ok:true, request}. */
  function checkAuthorize(params, url, account) {
    const get = (k) => params.get(k) ?? '';
    const clientId = get('client_id'), redirectUri = get('redirect_uri');
    const registered = client(account, clientId);
    if (!registered) return {fail: 'page', message: '등록되지 않은 앱이에요. 앱에서 연결을 다시 시작해 주세요.'};
    if (!registered.redirectUris.includes(redirectUri)) return {fail: 'page', message: '등록된 돌아갈 주소와 다릅니다. 이 요청은 처리하지 않았어요.'};
    const state = get('state');
    const back = (error, description) => ({fail: 'redirect', redirectUri, state, error, description});
    if (state.length > 1000) return back('invalid_request', 'state is too long');
    if (get('response_type') !== 'code') return back('unsupported_response_type');
    if (get('code_challenge_method') !== 'S256' || !CHALLENGE.test(get('code_challenge'))) return back('invalid_request', 'PKCE with S256 is required');
    const resource = params.get('resource');
    if (resource !== null && !matchesResource(resource, url.origin)) return back('invalid_target', 'resource must be this account\'s /mcp URL');
    const requested = get('scope').split(' ').filter(Boolean);
    return {ok: true, request: {clientId, clientName: clean(registered.name, 80) || 'MCP 앱', redirectUri, state,
      challenge: get('code_challenge'), resource: resourceUrl(url.origin), wantsEdit: requested.includes('edit') || !requested.length}};
  }

  function redirectTo(res, {redirectUri, state, ...params}, origin) {
    const target = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) if (v) target.searchParams.set(k, v);
    if (state) target.searchParams.set('state', state);
    target.searchParams.set('iss', origin);
    res.writeHead(303, {Location: target.href, 'Cache-Control': 'no-store'});
    res.end();
  }

  function consentPage(res, {request, account, projects, csrf, params}) {
    const target = new URL(request.redirectUri);
    const loopback = LOOPBACK.includes(target.hostname);
    const hidden = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource']
      .filter((k) => params.has(k)).map((k) => `<input type="hidden" name="${k}" value="${esc(params.get(k))}">`).join('');
    const list = projects.length
      ? projects.map((p) => `<label><input type="checkbox" name="project" value="${esc(p.sessionId)}"> ${esc(p.projectName || p.sessionId)}</label>`).join('')
      : '<small>프로젝트가 없어요.</small>';
    html(res, 200, '연결 승인', `<h1>앱 연결 승인</h1>
      <p><b>${esc(request.clientName)}</b> <small>(앱이 직접 밝힌 이름, 확인되지 않음)</small>이 <b>@${esc(account)}</b> 계정의 Studio 프로젝트에 접근하려고 해요.</p>
      <p>승인 후 돌아갈 주소<br><span class="host">${esc(target.host)}</span></p>
      ${loopback ? '<p class="warn">이 컴퓨터에서 실행 중인 앱으로 돌아갑니다. 직접 시작한 연결이 아니라면 거부하세요.</p>' : ''}
      <form method="post" action="/oauth/authorize">${hidden}<input type="hidden" name="csrf" value="${esc(csrf)}">
        <fieldset><legend>권한</legend>
          <label><input type="checkbox" checked disabled> 읽기 · 프로젝트, 타임라인, 대화</label>
          <label><input type="checkbox" name="grant_edit" value="1"${request.wantsEdit ? ' checked' : ''}> 편집 · 제목, 자막, 화면 초점, 대화 메모</label>
          <small>유료 생성, 렌더, 게시는 MCP로 할 수 없어요.</small>
        </fieldset>
        <fieldset><legend>프로젝트</legend>
          <label><input type="radio" name="project_mode" value="all" checked> 모든 프로젝트</label>
          <label><input type="radio" name="project_mode" value="selected"> 선택한 프로젝트만</label>
          <div class="projects">${list}</div>
        </fieldset>
        <div class="row"><button class="secondary" name="decision" value="deny">거부</button><button name="decision" value="allow">승인</button></div>
      </form>
      <aside>승인하면 이 기기가 '설정 › MCP 연결'에 추가돼요. 앱은 1시간짜리 접근 토큰을 스스로 갱신하고, 30일 동안 쓰지 않으면 다시 승인해야 해요. 언제든 연결을 해제할 수 있어요.</aside>`);
  }

  /** GET/POST /oauth/authorize. `session` is the signed-in Studio session for this account, or null. */
  async function authorize(req, res, url, account, session) {
    if (req.method === 'GET') {
      const checked = checkAuthorize(url.searchParams, url, account);
      if (checked.fail === 'page') return html(res, 400, '연결 오류', `<h1>연결할 수 없어요</h1><p>${esc(checked.message)}</p>`);
      if (checked.fail === 'redirect') return redirectTo(res, {redirectUri: checked.redirectUri, state: checked.state, error: checked.error, error_description: checked.description}, url.origin);
      if (!session) {
        return html(res, 200, '로그인 필요', `<h1>먼저 로그인하세요</h1><p><b>${esc(checked.request.clientName)}</b> 연결을 승인하려면 이 브라우저에서 <b>@${esc(account)}</b> 계정으로 Studio에 로그인해야 해요.</p>
          <p><a href="/" target="_blank" rel="noopener">새 탭에서 로그인</a></p><p><a href="${esc(url.pathname + url.search)}">로그인했어요 · 다시 시도</a></p>`);
      }
      session.oauthCsrf ??= randomBytes(32).toString('hex');
      return consentPage(res, {request: checked.request, account, projects: await listProjects(account), csrf: session.oauthCsrf, params: url.searchParams});
    }
    if (req.method !== 'POST') { res.writeHead(405, {Allow: 'GET, POST'}); return res.end(); }
    if (!session) return html(res, 401, '로그인 필요', '<h1>로그인이 필요해요</h1><p>Studio에 로그인한 뒤 앱에서 연결을 다시 시작해 주세요.</p>');
    if (req.headers.origin !== url.origin || contentType(req) !== 'application/x-www-form-urlencoded') return html(res, 403, '거부됨', '<h1>요청을 거부했어요</h1>');
    const raw = await readBody(req);
    if (raw === null) return html(res, 413, '거부됨', '<h1>요청이 너무 커요</h1>');
    const form = new URLSearchParams(raw);
    const csrf = form.get('csrf') ?? '';
    const expected = session.oauthCsrf ?? '';
    if (!expected || csrf.length !== expected.length || !timingSafeEqual(Buffer.from(csrf), Buffer.from(expected))) {
      return html(res, 403, '거부됨', '<h1>요청을 확인할 수 없어요</h1><p>페이지를 새로 고친 뒤 다시 시도해 주세요.</p>');
    }
    const checked = checkAuthorize(form, url, account);
    if (checked.fail === 'page') return html(res, 400, '연결 오류', `<h1>연결할 수 없어요</h1><p>${esc(checked.message)}</p>`);
    if (checked.fail === 'redirect') return redirectTo(res, {redirectUri: checked.redirectUri, state: checked.state, error: checked.error, error_description: checked.description}, url.origin);
    const {request} = checked;
    if (form.get('decision') !== 'allow') return redirectTo(res, {redirectUri: request.redirectUri, state: request.state, error: 'access_denied'}, url.origin);
    let projects = null;
    if (form.get('project_mode') === 'selected') {
      const known = new Set((await listProjects(account)).map((p) => p.sessionId));
      projects = form.getAll('project').filter((p) => known.has(p));
      if (!projects.length) return html(res, 400, '연결 오류', '<h1>프로젝트를 하나 이상 고르세요</h1><p>뒤로 가서 다시 선택해 주세요.</p>');
    }
    const access = checkAccess({scopes: form.get('grant_edit') === '1' ? ['read', 'edit'] : ['read'], projects});
    const code = store(account, true).createCode({clientId: request.clientId, clientName: request.clientName, redirectUri: request.redirectUri,
      challenge: request.challenge, resource: request.resource, ...access});
    return redirectTo(res, {redirectUri: request.redirectUri, state: request.state, code}, url.origin);
  }

  /** POST /oauth/token */
  async function token(req, res, url, account) {
    if (req.method !== 'POST') return json(res, 405, undefined, {Allow: 'POST'});
    if (req.headers.origin !== undefined && req.headers.origin !== url.origin) return oauthError(res, 403, 'invalid_request', 'cross-origin request');
    if (contentType(req) !== 'application/x-www-form-urlencoded') return oauthError(res, 400, 'invalid_request', 'use application/x-www-form-urlencoded');
    if (tokenLimit(account)) return json(res, 429, {error: 'slow_down'}, {'Retry-After': '60'});
    const raw = await readBody(req);
    if (raw === null) return oauthError(res, 413, 'invalid_request', 'body too large');
    const form = new URLSearchParams(raw);
    for (const [k] of form) if (form.getAll(k).length > 1) return oauthError(res, 400, 'invalid_request', 'repeated parameter ' + k);
    const clientId = form.get('client_id') ?? '';
    const resource = form.get('resource');
    if (resource !== null && !matchesResource(resource, url.origin)) return oauthError(res, 400, 'invalid_target');
    const accounts = store(account, false);
    const grantType = form.get('grant_type');
    const reply = ({grant, tokens}) => json(res, 200, {...tokens, scope: grant.scopes.join(' ')});
    if (grantType === 'authorization_code') {
      const registered = client(account, clientId);
      if (!registered) return oauthError(res, 401, 'invalid_client');
      if (!accounts) return oauthError(res, 400, 'invalid_grant');
      const verifier = form.get('code_verifier') ?? '';
      const redeemed = accounts.redeemCode(form.get('code'));
      if (redeemed.status !== 'ok') return oauthError(res, 400, 'invalid_grant', 'code is invalid, expired or already used');
      const data = redeemed.data;
      if (data.clientId !== clientId || data.redirectUri !== form.get('redirect_uri')) return oauthError(res, 400, 'invalid_grant', 'client or redirect_uri mismatch');
      if (!VERIFIER.test(verifier) || pkceChallenge(verifier) !== data.challenge) return oauthError(res, 400, 'invalid_grant', 'PKCE verification failed');
      try {
        const issued = accounts.createGrant({clientId, clientName: data.clientName, userAgent: req.headers['user-agent'],
          scopes: data.scopes, projects: data.projects, resource: data.resource, source: 'oauth'});
        redeemed.bind(issued.grant.id);
        return reply(issued);
      } catch (error) {
        if (error?.statusCode === 409) return oauthError(res, 400, 'invalid_grant', 'too many connected devices; disconnect one in Studio settings');
        throw error;
      }
    }
    if (grantType === 'refresh_token') {
      if (!clientId) return oauthError(res, 400, 'invalid_request', 'client_id is required');
      if (!accounts) return oauthError(res, 400, 'invalid_grant');
      const result = accounts.refresh(form.get('refresh_token'), {clientId, userAgent: req.headers['user-agent']});
      if (result.status !== 'ok') return oauthError(res, 400, 'invalid_grant', {
        reused: 'refresh token reuse detected; the connection was revoked', expired: 'refresh token expired',
        revoked: 'the connection was revoked', client_mismatch: 'client mismatch'}[result.status] ?? 'invalid refresh token');
      return reply(result);
    }
    return oauthError(res, 400, 'unsupported_grant_type');
  }

  /** POST /oauth/revoke (RFC 7009). Always 200 for well-formed requests. */
  async function revoke(req, res, url, account) {
    if (req.method !== 'POST') return json(res, 405, undefined, {Allow: 'POST'});
    if (req.headers.origin !== undefined && req.headers.origin !== url.origin) return oauthError(res, 403, 'invalid_request');
    if (contentType(req) !== 'application/x-www-form-urlencoded') return oauthError(res, 400, 'invalid_request');
    if (revokeLimit(account)) return json(res, 429, {error: 'slow_down'}, {'Retry-After': '60'});
    const raw = await readBody(req);
    if (raw === null) return oauthError(res, 413, 'invalid_request');
    const form = new URLSearchParams(raw);
    const clientId = form.get('client_id') ?? undefined;
    store(account, false)?.revokeToken(form.get('token'), {clientId});
    return json(res, 200, {});
  }

  /** POST /oauth/register (RFC 7591), public clients only. */
  async function register(req, res, url, account) {
    if (req.method !== 'POST') return json(res, 405, undefined, {Allow: 'POST'});
    if (req.headers.origin !== undefined && req.headers.origin !== url.origin) return oauthError(res, 403, 'invalid_request');
    if (contentType(req) !== 'application/json') return oauthError(res, 400, 'invalid_client_metadata', 'use application/json');
    if (registerLimit(account) || registerGlobal('*')) return json(res, 429, {error: 'slow_down'}, {'Retry-After': '600'});
    const raw = await readBody(req);
    if (raw === null) return oauthError(res, 413, 'invalid_client_metadata', 'body too large');
    let meta;
    try { meta = JSON.parse(raw); } catch { return oauthError(res, 400, 'invalid_client_metadata', 'invalid JSON'); }
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return oauthError(res, 400, 'invalid_client_metadata');
    const uris = meta.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > MAX_REDIRECTS) return oauthError(res, 400, 'invalid_redirect_uri', 'one to five redirect_uris are required');
    if (!uris.every(checkRedirectUri)) return oauthError(res, 400, 'invalid_redirect_uri', 'redirect_uris must be https, or http on localhost/127.0.0.1/[::1]');
    if (meta.grant_types !== undefined && (!Array.isArray(meta.grant_types) || !meta.grant_types.includes('authorization_code') ||
        meta.grant_types.some((g) => !['authorization_code', 'refresh_token'].includes(g)))) return oauthError(res, 400, 'invalid_client_metadata', 'unsupported grant_types');
    if (meta.response_types !== undefined && (!Array.isArray(meta.response_types) || meta.response_types.some((r) => r !== 'code'))) {
      return oauthError(res, 400, 'invalid_client_metadata', 'unsupported response_types');
    }
    const name = clean(meta.client_name, 80) || 'MCP 앱';
    const issuedAt = Math.floor(now() / 1000);
    const redirectUris = [...new Set(uris)];
    return json(res, 201, {client_id: clients.issue(account, {name, redirectUris, issuedAt}), client_id_issued_at: issuedAt,
      client_name: name, redirect_uris: redirectUris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      // Public clients only: no secret is issued whatever was requested.
      token_endpoint_auth_method: 'none'});
  }

  function metadata(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, undefined, {Allow: 'GET'});
    const body = url.pathname.startsWith('/.well-known/oauth-protected-resource')
      ? protectedResourceMetadata(url.origin) : authorizationServerMetadata(url.origin);
    // Public, credential-free documents; browser-based clients may read them.
    return json(res, 200, body, {'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300'});
  }

  return {authorize, token, revoke, register, metadata};
}
