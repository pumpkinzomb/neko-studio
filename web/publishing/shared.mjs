// Shared pieces of the channel upload route. Nothing here logs, and nothing
// from a provider's error body is passed back to the browser: provider errors
// can echo tokens or request details.

// Only the encrypted account store (or memory in personal mode) sees these fields.
export function renewalFields(data,now){
  if(typeof data?.refresh_token!=='string'||!data.refresh_token.trim())return {};
  const seconds=Number(data.refresh_expires_in??data.refresh_token_expires_in);
  return {refreshToken:data.refresh_token,...(Number.isFinite(seconds)&&seconds>0?{refreshExpiresAt:now()+seconds*1000}:{})};
}

export async function renewGrant({fetchImpl,url,credentials,timeout,now,previous,required,analytics,tiktok=false}){
  const response=await providerFetch(fetchImpl,url,{
    method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({...credentials,grant_type:'refresh_token',refresh_token:previous.refreshToken}).toString(),
  },timeout,'tokenFailed');
  const data=await readProviderJson(response);
  const error=data?.error?.code??data?.error;
  if([400,401].includes(response.status)&&['invalid_grant','invalid_refresh_token','refresh_token_invalid'].includes(error))
    throw new PublishError(401,'expired','Reconnect this channel.');
  const seconds=Number(data?.expires_in);
  if(!response.ok||error||typeof data?.access_token!=='string'||!data.access_token.trim()||!Number.isFinite(seconds)||seconds<=0)
    throw new PublishError(503,'tokenFailed','Could not renew the connection. Try again later.');
  if(tiktok&&data.open_id!==previous.accountId)
    throw new PublishError(409,'connectionChanged','Reconnect this account.');
  const scopes=typeof data.scope==='string'?data.scope.split(/[,\s]+/):null;
  if(scopes&&!required.every(scope=>scopes.includes(scope)))
    throw new PublishError(401,'expired','Reconnect to grant the required permissions.');
  return {...previous,...renewalFields(data,now),accessToken:data.access_token,
    expiresAt:now()+(seconds-Math.min(seconds/10,60))*1000,
    analytics:!!previous.analytics&&(!scopes||scopes.includes(analytics))};
}

export const CHANNELS = ['youtube', 'tiktok', 'instagram'];
export const TITLE_MAX = 100;
export const DEFAULT_MAX_BYTES = 256 * 1024 * 1024;
const MIN_MAX_BYTES = 1024 * 1024;
const MAX_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const MIN_VIDEO_BYTES = 1024;
export const JSON_MAX_BYTES = 2_048;
export const META_MAX_BYTES = 2_048;
export const PROVIDER_JSON_MAX_BYTES = 64_000;

export class PublishError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Upper bound for one upload, from VIMAX_PUBLISH_MAX_BYTES, clamped. */
export function publishMaxBytes(env = process.env) {
  const value = Number(env.VIMAX_PUBLISH_MAX_BYTES);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_MAX_BYTES;
  return Math.min(Math.max(Math.floor(value), MIN_MAX_BYTES), MAX_MAX_BYTES);
}

/** Titles are plain one-line text. YouTube rejects `<` and `>`. */
export function checkTitle(title) {
  if (typeof title !== 'string') return 'title';
  const trimmed = title.trim();
  if (!trimmed || [...trimmed].length > TITLE_MAX) return 'title';
  if (/[<>\u0000-\u001f\u007f]/.test(trimmed)) return 'title';
  return '';
}

/** An MP4 (ISO BMFF) file starts with a box whose type is `ftyp`. */
export function looksLikeMp4(buffer) {
  return buffer.length >= MIN_VIDEO_BYTES && buffer.toString('latin1', 4, 8) === 'ftyp';
}

/**
 * Same-origin requests only. Browsers send Origin on every POST and PUT, so a
 * missing Origin is rejected too; Sec-Fetch-Site catches the rest.
 */
export function sameOrigin(headers, origin) {
  if (!origin || headers.origin !== origin) return false;
  const site = headers['sec-fetch-site'];
  return !site || site === 'same-origin';
}

export function isLoopbackHost(hostname) {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}

export function parseCookies(header) {
  const cookies = new Map();
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    cookies.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  return cookies;
}

export async function readBody(request, maxBytes) {
  const declared = Number(request.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes) {
    request.resume();
    throw new PublishError(413, 'tooLarge', 'The file is larger than the upload limit.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      request.resume();
      throw new PublishError(413, 'tooLarge', 'The file is larger than the upload limit.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

/** Reads a provider JSON answer up to `maxBytes`; null when it is not JSON. */
export async function readProviderJson(response, maxBytes = PROVIDER_JSON_MAX_BYTES) {
  let text = '';
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        try { await reader.cancel(); } catch { /* already closed */ }
        return null;
      }
      text += decoder.decode(value, {stream: true});
    }
    text += decoder.decode();
  } else {
    text = await response.text();
    if (text.length > maxBytes) return null;
  }
  try { return JSON.parse(text); } catch { return null; }
}

export async function discardBody(response) {
  try { await response.body?.cancel(); } catch { /* already closed */ }
}

/**
 * fetch with a timeout and no redirects. Any transport failure becomes one
 * generic PublishError so nothing from the exception (which can include the
 * URL) reaches the browser.
 */
export async function providerFetch(fetchImpl, url, init, timeoutMs, failure) {
  try {
    return await fetchImpl(url, {...init, redirect: 'error', signal: AbortSignal.timeout(timeoutMs)});
  } catch {
    throw new PublishError(502, failure, 'Could not reach the channel provider.');
  }
}

export function sendJson(response, status, payload, headers = {}) {
  if (response.writableEnded) return;
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(JSON.stringify(payload));
}
