// Opt-in channel upload for the local Studio: YouTube (private) and TikTok
// (inbox draft). Mount once in server.mjs:
//
//   const publishing = createPublishingRoute();
//   ...at the top of the request handler, after `url` is parsed:
//   if (await publishing.handle(request, response, url)) return;
//
// Access tokens live only in this process's memory, keyed by an HttpOnly
// cookie, so they are bound to one browser and lost on restart. Client secrets
// stay on the server. A channel is available only when its environment
// variables are set; see README.md next to this file.
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {
  CHANNELS,
  checkTitle,
  JSON_MAX_BYTES,
  looksLikeMp4,
  META_MAX_BYTES,
  parseCookies,
  publishMaxBytes,
  PublishError,
  readBody,
  sameOrigin,
  sendJson,
} from './shared.mjs';
import {createYoutubeAdapter, readYoutubeConfig} from './youtube.mjs';
import {createTiktokAdapter, readTiktokConfig, TIKTOK_MAX_BYTES} from './tiktok.mjs';

export const PUBLISH_COOKIE = 'vimax_publish';
const PREFIX = '/api/publishing/';
const MAX_SESSIONS = 32;
const PENDING_TTL_MS = 10 * 60_000;
const SESSION_ID = /^[A-Za-z0-9_-]{43}$/;
/** What the browser must echo back to prove it showed the destination. */
export const DESTINATIONS = {youtube: 'youtube:private', tiktok: 'tiktok:inbox'};

const CLOSE_SCRIPT = 'window.opener&&window.opener.postMessage("vimax-publishing","*");setTimeout(function(){window.close()},400);';
const CLOSE_SCRIPT_HASH = createHash('sha256').update(CLOSE_SCRIPT).digest('base64');

export function createPublishingRoute({env = process.env, fetchImpl = fetch, now = Date.now} = {}) {
  const maxBytes = publishMaxBytes(env);
  const configs = {youtube: readYoutubeConfig(env), tiktok: readTiktokConfig(env)};
  const adapters = {
    youtube: configs.youtube.available ? createYoutubeAdapter(configs.youtube, {fetchImpl, now}) : null,
    tiktok: configs.tiktok.available ? createTiktokAdapter(configs.tiktok, {fetchImpl, now}) : null,
  };
  /** sessionId -> {tokens: {channel: {accessToken, expiresAt}}, pending: {channel: {state, verifier, expiresAt}}, seen} */
  const sessions = new Map();
  let uploading = false;

  function sessionFor(request) {
    const id = parseCookies(request.headers.cookie).get(PUBLISH_COOKIE);
    if (!id || !SESSION_ID.test(id)) return null;
    const session = sessions.get(id);
    if (!session) return null;
    session.seen = now();
    return session;
  }

  function createSession() {
    while (sessions.size >= MAX_SESSIONS) {
      let oldest = null;
      for (const [id, session] of sessions) if (!oldest || session.seen < oldest[1].seen) oldest = [id, session];
      sessions.delete(oldest[0]);
    }
    const id = randomBytes(32).toString('base64url');
    const session = {id, tokens: {}, pending: {}, seen: now()};
    sessions.set(id, session);
    return session;
  }

  function liveToken(session, channel) {
    const token = session?.tokens[channel];
    if (!token) return null;
    if (token.expiresAt <= now()) {
      delete session.tokens[channel];
      return null;
    }
    return token;
  }

  function channelStatus(channel, session, url) {
    const config = configs[channel];
    const limit = channel === 'tiktok' ? Math.min(maxBytes, TIKTOK_MAX_BYTES) : maxBytes;
    if (!config.available) return {available: false, reason: config.reason, connected: false, maxBytes: limit};
    if (!sameHost(url, config.origin)) return {available: false, reason: 'originMismatch', openAt: config.origin, connected: false, maxBytes: limit};
    const token = liveToken(session, channel);
    return {available: true, connected: Boolean(token), ...(token ? {expiresAt: token.expiresAt} : {}), maxBytes: limit};
  }

  async function status(request, response, url) {
    const session = sessionFor(request);
    const channels = {};
    for (const channel of CHANNELS) channels[channel] = channelStatus(channel, session, url);
    sendJson(response, 200, {channels});
  }

  /** Same-origin JSON with a known channel whose adapter is configured. */
  async function readChannelRequest(request) {
    if (!String(request.headers['content-type'] || '').startsWith('application/json')) {
      request.resume();
      throw new PublishError(415, 'request', 'Expected JSON.');
    }
    let body;
    try { body = JSON.parse((await readBody(request, JSON_MAX_BYTES)).toString('utf8')); }
    catch (error) {
      if (error instanceof PublishError) throw error;
      throw new PublishError(400, 'request', 'Expected a JSON body.');
    }
    return adapterFor(request, body?.channel);
  }

  function adapterFor(request, channel) {
    if (!CHANNELS.includes(channel)) throw new PublishError(400, 'request', 'Unknown channel.');
    const adapter = adapters[channel];
    if (!adapter) throw new PublishError(409, configs[channel].reason, 'This channel is not set up.');
    if (!sameOrigin(request.headers, adapter.origin)) {
      request.resume();
      throw new PublishError(403, 'origin', 'Open the Studio at the address registered for this channel.');
    }
    return adapter;
  }

  async function connect(request, response) {
    const adapter = await readChannelRequest(request);
    const existing = sessionFor(request);
    const session = existing ?? createSession();
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
    session.pending[adapter.id] = {state, verifier, expiresAt: now() + PENDING_TTL_MS};
    const headers = existing ? {} : {'Set-Cookie': sessionCookie(session.id, adapter.origin)};
    sendJson(response, 200, {authorizeUrl: adapter.authorizeUrl({state, codeChallenge})}, headers);
  }

  async function callback(request, response, url, channel) {
    const adapter = adapters[channel];
    const locale = String(request.headers['accept-language'] || '').toLowerCase().startsWith('ko') ? 'ko' : 'en';
    if (!adapter || !sameHost(url, adapter.origin)) return sendPage(response, 404, locale, false);
    const session = sessionFor(request);
    const pending = session?.pending[channel];
    if (session) delete session.pending[channel];
    const state = url.searchParams.get('state') || '';
    const code = url.searchParams.get('code') || '';
    if (!pending || pending.expiresAt <= now() || !sameSecret(state, pending.state) ||
        url.searchParams.has('error') || !code || code.length > 2_048) {
      return sendPage(response, 400, locale, false);
    }
    try {
      session.tokens[channel] = await adapter.exchangeCode(code, pending.verifier);
    } catch {
      return sendPage(response, 502, locale, false);
    }
    sendPage(response, 200, locale, true);
  }

  async function disconnect(request, response) {
    const adapter = await readChannelRequest(request);
    const session = sessionFor(request);
    const token = session?.tokens[adapter.id];
    if (session) {
      delete session.tokens[adapter.id];
      delete session.pending[adapter.id];
    }
    const revoked = token ? await adapter.revoke(token.accessToken) : false;
    sendJson(response, 200, {connected: false, revoked});
  }

  async function upload(request, response) {
    let meta;
    try {
      const raw = String(request.headers['x-publish-request'] || '');
      if (!raw || raw.length > META_MAX_BYTES) throw new Error('meta');
      meta = JSON.parse(decodeURIComponent(raw));
    } catch {
      request.resume();
      throw new PublishError(400, 'request', 'Missing upload details.');
    }
    const adapter = adapterFor(request, meta?.channel);
    if (String(request.headers['content-type'] || '') !== 'video/mp4') {
      request.resume();
      throw new PublishError(415, 'notMp4', 'Only MP4 files can be uploaded.');
    }
    if (meta.confirmed !== true || meta.destination !== DESTINATIONS[adapter.id]) {
      request.resume();
      throw new PublishError(400, 'confirm', 'Confirm the destination before uploading.');
    }
    if (checkTitle(meta.title)) {
      request.resume();
      throw new PublishError(400, 'title', 'Enter a title of up to 100 characters without < or >.');
    }
    const session = sessionFor(request);
    const token = liveToken(session, adapter.id);
    if (!token) {
      request.resume();
      throw new PublishError(401, 'notConnected', 'Connect the channel first.');
    }
    if (uploading) {
      request.resume();
      throw new PublishError(409, 'busy', 'Another upload is running.');
    }
    uploading = true;
    try {
      const video = await readBody(request, Math.min(maxBytes, adapter.maxBytes ?? maxBytes));
      if (!looksLikeMp4(video)) throw new PublishError(415, 'notMp4', 'The file is not an MP4 video.');
      const title = meta.title.trim();
      let result;
      try {
        result = await adapter.upload({accessToken: token.accessToken, title, video});
      } catch (error) {
        if (error instanceof PublishError && error.code === 'expired') delete session.tokens[adapter.id];
        throw error;
      }
      sendJson(response, 201, {result: {...result, title}});
    } finally {
      uploading = false;
    }
  }

  async function handle(request, response, url) {
    if (!url.pathname.startsWith(PREFIX)) return false;
    const route = url.pathname.slice(PREFIX.length);
    const method = request.method;
    try {
      if (route === 'status' && method === 'GET') await status(request, response, url);
      else if (route === 'connect' && method === 'POST') await connect(request, response);
      else if (route === 'disconnect' && method === 'POST') await disconnect(request, response);
      else if (route === 'upload' && method === 'POST') await upload(request, response);
      else if (route === 'youtube/callback' && method === 'GET') await callback(request, response, url, 'youtube');
      else if (route === 'tiktok/callback' && method === 'GET') await callback(request, response, url, 'tiktok');
      else {
        request.resume();
        sendJson(response, 404, {error: 'Not found.', code: 'notFound'});
      }
    } catch (error) {
      if (error instanceof PublishError) sendJson(response, error.status, {error: error.message, code: error.code});
      else sendJson(response, 500, {error: 'The upload route failed.', code: 'internal'});
    }
    return true;
  }

  return {handle};
}

/**
 * server.mjs parses every request as http://<Host>, so the scheme of a
 * TLS-terminated request is unknown here; compare the host. The Origin check
 * on every POST still compares the full origin.
 */
function sameHost(url, origin) {
  return new URL(origin).host === url.host;
}

function sameSecret(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

function sessionCookie(id, origin) {
  // Lax so the cookie comes back on the provider's top-level redirect.
  const secure = origin.startsWith('https:') ? '; Secure' : '';
  return `${PUBLISH_COOKIE}=${id}; Path=/api/publishing; HttpOnly; SameSite=Lax${secure}`;
}

const PAGES = {
  en: {ok: 'Channel connected. You can close this window and return to Neko Studio.', fail: 'The channel was not connected. Close this window and try again from Neko Studio.'},
  ko: {ok: '채널이 연결되었습니다. 이 창을 닫고 Neko Studio로 돌아가세요.', fail: '채널을 연결하지 못했습니다. 이 창을 닫고 Neko Studio에서 다시 시도하세요.'},
};

/** The result page never echoes the code, state or provider error. */
function sendPage(response, status, locale, ok) {
  const text = PAGES[locale][ok ? 'ok' : 'fail'];
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'none'; script-src 'sha256-${CLOSE_SCRIPT_HASH}'; style-src 'unsafe-inline'`,
  });
  response.end(`<!doctype html><html lang="${locale}"><meta charset="utf-8"><title>Neko Studio</title>` +
    `<p style="font:14px system-ui;margin:2rem">${text}</p><script>${CLOSE_SCRIPT}</script></html>`);
}
