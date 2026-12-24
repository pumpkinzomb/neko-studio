// OAuth 2.1 authorization server for the account MCP endpoint, per the MCP
// authorization spec (2025-11-25, compatible with 2025-06-18):
//   RFC 9728 protected resource metadata, RFC 8414 server metadata,
//   authorization code + PKCE S256 only, RFC 8707 resource binding,
//   RFC 7591 dynamic registration for public clients, RFC 7009 revocation,
//   RFC 9207 `iss` in the authorization response.
// One issuer for the whole Studio (https://<domain>). The account is never
// taken from the URL: consent uses the signed-in session, and codes, access
// and refresh tokens each carry the account they were issued for.
//
// Registration is stateless: a client_id is a signed copy of the registered
// name and redirect URIs, so an anonymous /oauth/register never writes anything.
import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {GRANTABLE_SCOPES, RENDER_SCOPE, checkAccess} from './mcp-auth-store.mjs';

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
    scopes_supported: [...GRANTABLE_SCOPES, RENDER_SCOPE],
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
    scopes_supported: [...GRANTABLE_SCOPES, RENDER_SCOPE],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: false,
  };
}

export function createClientIds(secretKey) {
  if (!Buffer.isBuffer(secretKey) || secretKey.length < 32) throw Error('A 32-byte client signing key is required.');
  // 'studio-v2': client IDs from the per-account hosts (v1) no longer verify.
  const sign = (payload) => b64(createHmac('sha256', secretKey).update('studio-v2.' + payload).digest());
  return {
    issue({name, redirectUris, issuedAt}) {
      const payload = b64(JSON.stringify({n: name, r: redirectUris, t: issuedAt}));
      return 'dcr.' + payload + '.' + sign(payload);
    },
    /** {name, redirectUris, issuedAt} for a valid client_id, else null. */
    verify(clientId) {
      if (typeof clientId !== 'string' || clientId.length > 4096) return null;
      const [prefix, payload, mac, extra] = clientId.split('.');
      if (prefix !== 'dcr' || !payload || !mac || extra !== undefined) return null;
      const expected = Buffer.from(sign(payload));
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
/** Caller address for rate limits. Behind the local proxy, its X-Forwarded-For. */
export function remoteAddress(req) {
  const peer = req.socket?.remoteAddress ?? '';
  const loopback = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
  const forwarded = loopback ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
  return forwarded || peer || 'unknown';
}
const contentType = (req) => req.headers['content-type']?.split(';')[0].trim().toLowerCase();
function json(res, status, value, headers = {}) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Pragma: 'no-cache', ...headers});
  res.end(value === undefined ? undefined : JSON.stringify(value));
}
const oauthError = (res, status, error, description) => json(res, status, {error, ...(description ? {error_description: description} : {})});
/** Both languages; site.js shows the one matching the Studio language choice. Arguments are HTML. */
const both = (ko, en) => `<span lang="ko">${ko}</span><span lang="en">${en}</span>`;

/**
 * Same shell as the Google entry page (google-entry.mjs): /site/studio.css,
 * site.js for language and theme, the dot field and the footer links.
 * formTarget: origin the consent form may redirect to after the POST
 * (CSP form-action also covers the redirect that follows a submission).
 */
function page(res, status, {title, lead, body = '', formTarget = ''}) {
  res.writeHead(status, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'self'; script-src 'self'; font-src 'self'; img-src 'self' data:; " +
      "form-action 'self'" + (formTarget ? ' ' + formTarget : '')});
  res.end(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Neko Studio</title><link rel="stylesheet" href="/site/studio.css"></head>
<body class="login consent"><div id="field" aria-hidden="true"></div><header class="top"></header>
<main><span aria-hidden="true" class="mark"></span>
<h1 class="logo" translate="no"><b>Neko</b> Studio</h1>
<p class="tagline">${both(...title)}</p><p class="sub">${both(...lead)}</p>
${body}</main>
<footer data-links></footer>
<script src="/site/site.js"></script><script src="/site/motion.js" defer></script>
</body></html>`);
}
const notice = (res, status, title, lead) => page(res, status, {title, lead});
const REFUSED = ['요청을 거부했어요', 'Request refused'];

/**
 * auth -> createPgAuthStore (db/stores.mjs): one store for every account.
 * listProjects(account) -> [{sessionId, projectName}].
 * Consent takes the signed-in session: {accountId, label, oauthCsrf}.
 */
export function createOAuth({secretKey, auth, listProjects, now = Date.now}) {
  const clients = createClientIds(secretKey);
  const registerLimit = limiter(10, 10 * 60_000, now);
  const registerGlobal = limiter(100, 10 * 60_000, now);
  const tokenLimit = limiter(60, 60_000, now);
  const revokeLimit = limiter(60, 60_000, now);

  const client = (clientId) => clients.verify(clientId);

  /** Validates an authorization request. {fail:'page'|'redirect', ...} or {ok:true, request}. */
  function checkAuthorize(params, url) {
    const get = (k) => params.get(k) ?? '';
    const clientId = get('client_id'), redirectUri = get('redirect_uri');
    const registered = client(clientId);
    if (!registered) return {fail: 'page', message: ['등록되지 않은 앱이에요. 앱에서 연결을 다시 시작해 주세요.', 'This app is not registered. Start the connection again from the app.']};
    if (!registered.redirectUris.includes(redirectUri)) return {fail: 'page', message: ['등록된 돌아갈 주소와 달라서 요청을 처리하지 않았어요.', 'The return address does not match the registered one, so the request was not processed.']};
    const state = get('state');
    const back = (error, description) => ({fail: 'redirect', redirectUri, state, error, description});
    if (state.length > 1000) return back('invalid_request', 'state is too long');
    if (get('response_type') !== 'code') return back('unsupported_response_type');
    if (get('code_challenge_method') !== 'S256' || !CHALLENGE.test(get('code_challenge'))) return back('invalid_request', 'PKCE with S256 is required');
    const resource = params.get('resource');
    if (resource !== null && !matchesResource(resource, url.origin)) return back('invalid_target', 'resource must be this server\'s /mcp URL');
    const requested = get('scope').split(' ').filter(Boolean);
    // A render device asks for `render` alone (see mcp-auth-store.mjs).
    const render = requested.includes(RENDER_SCOPE);
    if (render && requested.some((s) => s !== RENDER_SCOPE)) return back('invalid_scope', 'render cannot be combined with other scopes');
    return {ok: true, request: {clientId, clientName: clean(registered.name, 80) || 'MCP 앱', redirectUri, state,
      challenge: get('code_challenge'), resource: resourceUrl(url.origin), render, wantsEdit: !render && (requested.includes('edit') || !requested.length)}};
  }

  function redirectTo(res, {redirectUri, state, ...params}, origin) {
    const target = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) if (v) target.searchParams.set(k, v);
    if (state) target.searchParams.set('state', state);
    target.searchParams.set('iss', origin);
    res.writeHead(303, {Location: target.href, 'Cache-Control': 'no-store'});
    res.end();
  }

  function consentPage(res, {request, label, projects, csrf, params}) {
    const target = new URL(request.redirectUri);
    const loopback = LOOPBACK.includes(target.hostname);
    const hidden = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource']
      .filter((k) => params.has(k)).map((k) => `<input type="hidden" name="${k}" value="${esc(params.get(k))}">`).join('');
    const list = projects.length
      ? projects.map((p) => `<label><input type="checkbox" name="project" value="${esc(p.sessionId)}"> ${esc(p.projectName || p.sessionId)}</label>`).join('')
      : `<p class="note">${both('프로젝트가 없어요.', 'No projects yet.')}</p>`;
    const app = `<b>${esc(request.clientName)}</b>`;
    const targetBlock = `<div class="target">${both('승인 후 돌아갈 주소', 'Returns to')}<b>${esc(target.host)}</b>
    ${loopback ? `<p class="note">${both('이 컴퓨터에서 실행 중인 앱으로 돌아갑니다. 직접 시작한 연결이 아니라면 거부하세요.', 'This returns to an app running on this computer. Deny if you did not start this connection.')}</p>` : ''}</div>`;
    if (request.render) return page(res, 200, {formTarget: target.origin,
      title: ['렌더 PC 연결 승인', 'Approve render PC'],
      lead: [`${app} 앱이 <b>${esc(label)}</b> 계정의 출력 작업을 이 PC에서 렌더하려고 해요. 앱 이름은 앱이 직접 밝힌 것으로 확인되지 않았어요.`,
        `${app} wants to render the export jobs of <b>${esc(label)}</b> on this PC. The name is provided by the app and not verified.`],
      body: `<form class="consent-form" method="post" action="/oauth/authorize">${hidden}<input type="hidden" name="csrf" value="${esc(csrf)}">
  ${targetBlock}
  <fieldset><legend>${both('권한', 'Access')}</legend>
    <label><input type="checkbox" checked disabled> ${both('렌더 · 내가 요청한 출력 작업과 그 작업의 미디어만 받아요', 'Render · only the export jobs you start and their media')}</label>
    <p class="note">${both('프로젝트, 대화, 타임라인을 읽거나 고칠 수 없어요. 완성 파일은 이 PC에만 저장돼요.', 'It cannot read or edit projects, conversations or timelines. Finished files stay on this PC.')}</p>
  </fieldset>
  <div class="actions"><button class="secondary" name="decision" value="deny">${both('거부', 'Deny')}</button><button class="primary" name="decision" value="allow">${both('승인', 'Approve')}</button></div>
  <p class="note">${both("승인하면 이 PC가 '설정 › MCP 연결'에 렌더 PC로 추가돼요. 언제든 연결을 해제할 수 있어요.",
    'The PC appears in Settings › MCP connections as a render PC. You can disconnect it any time.')}</p>
</form>`});
    page(res, 200, {formTarget: target.origin,
      title: ['앱 연결 승인', 'Approve app connection'],
      lead: [`${app} 앱이 <b>${esc(label)}</b> 계정의 Studio 프로젝트에 접근하려고 해요. 앱 이름은 앱이 직접 밝힌 것으로 확인되지 않았어요.`,
        `${app} wants to access the Studio projects of <b>${esc(label)}</b>. The name is provided by the app and not verified.`],
      body: `<form class="consent-form" method="post" action="/oauth/authorize">${hidden}<input type="hidden" name="csrf" value="${esc(csrf)}">
  ${targetBlock}
  <fieldset><legend>${both('권한', 'Access')}</legend>
    <label><input type="checkbox" checked disabled> ${both('읽기 · 프로젝트, 타임라인, 대화, 참고 자료와 서버 미디어', 'Read · projects, timelines, conversations, references and server media')}</label>
    <label><input type="checkbox" name="grant_edit" value="1"${request.wantsEdit ? ' checked' : ''}> ${both('편집 · 컷 추가·삭제, 자막과 화면 조정, 기획안·썸네일 저장, 대화 메모 등', 'Edit · add or remove clips, adjust captions and framing, save plans and thumbnails, add conversation notes and more')}</label>
    <p class="note">${both('유료 생성, 렌더, 게시는 MCP로 할 수 없어요.', 'Paid generation, rendering and publishing are not available over MCP.')}</p>
  </fieldset>
  <fieldset><legend>${both('프로젝트', 'Projects')}</legend>
    <label><input type="radio" name="project_mode" value="all" checked> ${both('모든 프로젝트', 'All projects')}</label>
    <label><input type="radio" name="project_mode" value="selected"> ${both('선택한 프로젝트만', 'Only selected projects')}</label>
    <div class="projects">${list}</div>
  </fieldset>
  <div class="actions"><button class="secondary" name="decision" value="deny">${both('거부', 'Deny')}</button><button class="primary" name="decision" value="allow">${both('승인', 'Approve')}</button></div>
  <p class="note">${both("승인하면 이 기기가 '설정 › MCP 연결'에 추가돼요. 앱은 1시간짜리 접근 토큰을 스스로 갱신하고, 30일 동안 쓰지 않으면 다시 승인해야 해요. 언제든 연결을 해제할 수 있어요.",
    'The device appears in Settings › MCP connections. The app renews its one-hour access on its own; after 30 days unused it needs approval again. You can disconnect it any time.')}</p>
</form>`});
  }

  /** GET/POST /oauth/authorize. `session` is the signed-in Studio session, or null. */
  async function authorize(req, res, url, session) {
    if (req.method === 'GET') {
      const checked = checkAuthorize(url.searchParams, url);
      if (checked.fail === 'page') return notice(res, 400, ['연결할 수 없어요', 'Cannot connect'], checked.message);
      if (checked.fail === 'redirect') return redirectTo(res, {redirectUri: checked.redirectUri, state: checked.state, error: checked.error, error_description: checked.description}, url.origin);
      if (!session) {
        const app = `<b>${esc(checked.request.clientName)}</b>`;
        return page(res, 200, {title: ['먼저 로그인하세요', 'Sign in first'],
          lead: [`${app} 연결을 승인하려면 이 브라우저에서 Studio에 로그인해야 해요.`,
            `To approve ${app}, sign in to Studio in this browser.`],
          // Same tab by default: the landing keeps this exact URL and returns here after sign-in.
          // Embedded browsers often cannot open a new tab, so that is only the secondary option.
          body: `<div class="actions single"><a class="button primary" href="/?return_to=${esc(encodeURIComponent(url.pathname + url.search))}">${both('로그인하고 계속하기', 'Sign in and continue')}</a></div>` +
            `<p class="note">${both('다른 탭에서 로그인하려면', 'Prefer another tab?')} <a href="/" target="_blank" rel="noopener">${both('새 탭에서 로그인', 'Sign in in a new tab')}</a> · ` +
            `<a href="${esc(url.pathname + url.search)}">${both('로그인했어요 · 다시 시도', 'Signed in · try again')}</a></p>`});
      }
      session.oauthCsrf ??= randomBytes(32).toString('hex');
      return consentPage(res, {request: checked.request, label: session.label || session.accountId, projects: checked.request.render ? [] : await listProjects(session.accountId),
        csrf: session.oauthCsrf, params: url.searchParams});
    }
    if (req.method !== 'POST') { res.writeHead(405, {Allow: 'GET, POST'}); return res.end(); }
    if (!session) return notice(res, 401, ['로그인이 필요해요', 'Sign-in required'], ['Studio에 로그인한 뒤 앱에서 연결을 다시 시작해 주세요.', 'Sign in to Studio, then start the connection again from the app.']);
    if (req.headers.origin !== url.origin || contentType(req) !== 'application/x-www-form-urlencoded') return notice(res, 403, REFUSED, ['이 요청은 Studio 승인 화면에서 보낸 것이 아니에요.', 'This request did not come from the Studio approval page.']);
    const raw = await readBody(req);
    if (raw === null) return notice(res, 413, REFUSED, ['요청이 너무 커요.', 'The request is too large.']);
    const form = new URLSearchParams(raw);
    const csrf = form.get('csrf') ?? '';
    const expected = session.oauthCsrf ?? '';
    if (!expected || csrf.length !== expected.length || !timingSafeEqual(Buffer.from(csrf), Buffer.from(expected))) {
      return notice(res, 403, ['요청을 확인할 수 없어요', 'Could not verify the request'], ['앱에서 연결을 다시 시작해 주세요.', 'Start the connection again from the app.']);
    }
    const checked = checkAuthorize(form, url);
    if (checked.fail === 'page') return notice(res, 400, ['연결할 수 없어요', 'Cannot connect'], checked.message);
    if (checked.fail === 'redirect') return redirectTo(res, {redirectUri: checked.redirectUri, state: checked.state, error: checked.error, error_description: checked.description}, url.origin);
    const {request} = checked;
    if (form.get('decision') !== 'allow') return redirectTo(res, {redirectUri: request.redirectUri, state: request.state, error: 'access_denied'}, url.origin);
    let projects = null;
    if (!request.render && form.get('project_mode') === 'selected') {
      const known = new Set((await listProjects(session.accountId)).map((p) => p.sessionId));
      projects = form.getAll('project').filter((p) => known.has(p));
      if (!projects.length) return notice(res, 400, ['프로젝트를 하나 이상 고르세요', 'Choose at least one project'], ['뒤로 가서 다시 선택해 주세요.', 'Go back and choose again.']);
    }
    const access = checkAccess({scopes: request.render ? [RENDER_SCOPE] : form.get('grant_edit') === '1' ? ['read', 'edit'] : ['read'], projects});
    const code = await auth.createCode(session.accountId, {clientId: request.clientId, clientName: request.clientName, redirectUri: request.redirectUri,
      challenge: request.challenge, resource: request.resource, ...access});
    return redirectTo(res, {redirectUri: request.redirectUri, state: request.state, code}, url.origin);
  }

  /** POST /oauth/token. The code or refresh token decides the account. */
  async function token(req, res, url) {
    if (req.method !== 'POST') return json(res, 405, undefined, {Allow: 'POST'});
    if (req.headers.origin !== undefined && req.headers.origin !== url.origin) return oauthError(res, 403, 'invalid_request', 'cross-origin request');
    if (contentType(req) !== 'application/x-www-form-urlencoded') return oauthError(res, 400, 'invalid_request', 'use application/x-www-form-urlencoded');
    if (tokenLimit(remoteAddress(req))) return json(res, 429, {error: 'slow_down'}, {'Retry-After': '60'});
    const raw = await readBody(req);
    if (raw === null) return oauthError(res, 413, 'invalid_request', 'body too large');
    const form = new URLSearchParams(raw);
    for (const [k] of form) if (form.getAll(k).length > 1) return oauthError(res, 400, 'invalid_request', 'repeated parameter ' + k);
    const clientId = form.get('client_id') ?? '';
    const resource = form.get('resource');
    if (resource !== null && !matchesResource(resource, url.origin)) return oauthError(res, 400, 'invalid_target');
    const grantType = form.get('grant_type');
    const reply = ({grant, tokens}) => json(res, 200, {...tokens, scope: grant.scopes.join(' ')});
    if (grantType === 'authorization_code') {
      const registered = client(clientId);
      if (!registered) return oauthError(res, 401, 'invalid_client');
      const verifier = form.get('code_verifier') ?? '';
      const redeemed = await auth.redeemCode(form.get('code'));
      if (redeemed.status !== 'ok') return oauthError(res, 400, 'invalid_grant', 'code is invalid, expired or already used');
      const data = redeemed.data;
      if (data.clientId !== clientId || data.redirectUri !== form.get('redirect_uri')) return oauthError(res, 400, 'invalid_grant', 'client or redirect_uri mismatch');
      if (!VERIFIER.test(verifier) || pkceChallenge(verifier) !== data.challenge) return oauthError(res, 400, 'invalid_grant', 'PKCE verification failed');
      try {
        const issued = await auth.createGrant({accountId: redeemed.accountId, clientId, clientName: data.clientName, userAgent: req.headers['user-agent'],
          scopes: data.scopes, projects: data.projects, resource: data.resource, source: 'oauth'});
        await redeemed.bind(issued.grant.id);
        return reply(issued);
      } catch (error) {
        if (error?.statusCode === 409) return oauthError(res, 400, 'invalid_grant', 'too many connected devices; disconnect one in Studio settings');
        throw error;
      }
    }
    if (grantType === 'refresh_token') {
      if (!clientId) return oauthError(res, 400, 'invalid_request', 'client_id is required');
      const result = await auth.refresh(form.get('refresh_token'), {clientId, userAgent: req.headers['user-agent']});
      if (result.status !== 'ok') return oauthError(res, 400, 'invalid_grant', {
        reused: 'refresh token reuse detected; the connection was revoked', expired: 'refresh token expired',
        revoked: 'the connection was revoked', client_mismatch: 'client mismatch'}[result.status] ?? 'invalid refresh token');
      return reply(result);
    }
    return oauthError(res, 400, 'unsupported_grant_type');
  }

  /** POST /oauth/revoke (RFC 7009). Always 200 for well-formed requests. */
  async function revoke(req, res, url) {
    if (req.method !== 'POST') return json(res, 405, undefined, {Allow: 'POST'});
    if (req.headers.origin !== undefined && req.headers.origin !== url.origin) return oauthError(res, 403, 'invalid_request');
    if (contentType(req) !== 'application/x-www-form-urlencoded') return oauthError(res, 400, 'invalid_request');
    if (revokeLimit(remoteAddress(req))) return json(res, 429, {error: 'slow_down'}, {'Retry-After': '60'});
    const raw = await readBody(req);
    if (raw === null) return oauthError(res, 413, 'invalid_request');
    const form = new URLSearchParams(raw);
    const clientId = form.get('client_id') ?? undefined;
    await auth.revokeToken(form.get('token'), {clientId});
    return json(res, 200, {});
  }

  /** POST /oauth/register (RFC 7591), public clients only. */
  async function register(req, res, url) {
    if (req.method !== 'POST') return json(res, 405, undefined, {Allow: 'POST'});
    if (req.headers.origin !== undefined && req.headers.origin !== url.origin) return oauthError(res, 403, 'invalid_request');
    if (contentType(req) !== 'application/json') return oauthError(res, 400, 'invalid_client_metadata', 'use application/json');
    if (registerLimit(remoteAddress(req)) || registerGlobal('*')) return json(res, 429, {error: 'slow_down'}, {'Retry-After': '600'});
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
    return json(res, 201, {client_id: clients.issue({name, redirectUris, issuedAt}), client_id_issued_at: issuedAt,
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
