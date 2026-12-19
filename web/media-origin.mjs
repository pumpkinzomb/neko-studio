// User media is never served from the app origin. A signed-in GET of
// /api/artifact on the app answers 302 to a short-lived signed URL on a
// separate media origin (NEKO_MEDIA_ORIGIN). That origin has no cookies and no
// app code; a malicious upload rendered there cannot reach the session.
import {createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual} from 'node:crypto';
import {realpath} from 'node:fs/promises';
import path from 'node:path';
import {resolveArtifactPath, streamFile} from './server-lib.mjs';

export const MEDIA_TTL_MS = 10 * 60_000;
const ACCOUNT = /^[a-z][a-z0-9-]{2,29}$/;
const SESSION = /^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/;

/** Checks NEKO_MEDIA_ORIGIN: an origin (no path), on a different host than the app. */
export function checkMediaOrigin(value, appOrigin, {secure}) {
  let url;
  try { url = new URL(value); } catch { throw Error('NEKO_MEDIA_ORIGIN must be an origin such as https://studio-media.example.com'); }
  if (url.origin !== value.replace(/\/$/, '') || (secure && url.protocol !== 'https:')) throw Error('NEKO_MEDIA_ORIGIN must be a bare ' + (secure ? 'https ' : '') + 'origin');
  if (appOrigin && url.origin === new URL(appOrigin).origin) throw Error('NEKO_MEDIA_ORIGIN must differ from the app origin');
  return url.origin;
}

export function createMediaSigner({key, origin, ttlMs = MEDIA_TTL_MS, now = Date.now}) {
  if (!Buffer.isBuffer(key) || key.length < 32) throw Error('A 32-byte media key is required');
  const mac = (account, session, file, exp) => createHmac('sha256', key).update(['media-v1', account, session, file, exp].join('\n')).digest('base64url');
  // Opaque links (MCP media_link): the project and file are sealed with AES-GCM, so the URL names neither.
  const tokenKey = Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), 'media-token-v1', 32));
  const aad = (account) => Buffer.from('media-token-v1\n' + account);
  function open(account, token) {
    if (!/^[A-Za-z0-9_-]{40,2048}$/.test(token)) return null;
    const raw = Buffer.from(token, 'base64url');
    try {
      const decipher = createDecipheriv('aes-256-gcm', tokenKey, raw.subarray(0, 12));
      decipher.setAAD(aad(account));
      decipher.setAuthTag(raw.subarray(12, 28));
      const [session, file, exp] = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
      if (!SESSION.test(session) || typeof file !== 'string' || !file || file.length > 1024 || !Number.isSafeInteger(exp) || exp * 1000 <= now()) return null;
      return {account, session, path: file};
    } catch { return null; }
  }
  return {
    origin: () => typeof origin === 'function' ? origin() : origin,
    /** Signed media URL for one artifact. Expiry is rounded up to the minute so repeat loads can be cached. */
    sign(account, session, file) {
      const exp = Math.ceil((now() + ttlMs) / 60_000) * 60;
      const url = new URL('/media/' + account, this.origin());
      url.search = new URLSearchParams({session, path: file, exp: String(exp), sig: mac(account, session, file, exp)}).toString();
      return url.href;
    },
    /** Signed media URL that names neither the project nor the file: /media/<account>?t=<sealed token>. */
    seal(account, session, file) {
      if (!ACCOUNT.test(account) || !SESSION.test(session) || typeof file !== 'string' || !file || file.length > 1024) throw Error('Invalid media target');
      const exp = Math.ceil((now() + ttlMs) / 1000);
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', tokenKey, nonce);
      cipher.setAAD(aad(account));
      const data = Buffer.concat([cipher.update(JSON.stringify([session, file, exp]), 'utf8'), cipher.final()]);
      const url = new URL('/media/' + account, this.origin());
      url.search = new URLSearchParams({t: Buffer.concat([nonce, cipher.getAuthTag(), data]).toString('base64url')}).toString();
      return url.href;
    },
    /** {account, session, path} for a valid unexpired media URL (signed or sealed), else null. */
    verify(url) {
      const account = /^\/media\/([a-z][a-z0-9-]{2,29})$/.exec(url.pathname)?.[1];
      const q = url.searchParams;
      if (q.has('t')) return account && [...q.keys()].length === 1 ? open(account, q.get('t')) : null;
      const session = q.get('session') ?? '', file = q.get('path') ?? '', exp = q.get('exp') ?? '', sig = q.get('sig') ?? '';
      if (!account || !ACCOUNT.test(account) || !SESSION.test(session) || !file || file.length > 1024 || !/^\d{1,12}$/.test(exp)) return null;
      if (Number(exp) * 1000 <= now()) return null;
      const expected = Buffer.from(mac(account, session, file, Number(exp)));
      const given = Buffer.from(sig);
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
      return {account, session, path: file};
    },
  };
}

/**
 * Serves one verified media URL straight from the account's work folder.
 * workHome(account) -> that account's worker root. appOrigin may read it with CORS (no credentials).
 */
export async function serveMedia(req, res, url, {signer, workHome, appOrigin}) {
  const headers = {'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "sandbox; default-src 'none'", 'Cross-Origin-Resource-Policy': 'cross-origin',
    'Access-Control-Allow-Origin': appOrigin, Vary: 'Origin',
    // Media elements and canvas capture use crossOrigin="anonymous"; simple Range GETs need no preflight.
    'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length'};
  const fail = (status) => { res.writeHead(status, {...headers, 'Cache-Control': 'no-store'}); res.end(); };
  if (req.method === 'OPTIONS') { res.writeHead(204, {...headers, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Allow-Headers': 'Range, Accept', 'Access-Control-Max-Age': '600'}); return res.end(); }
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405);
  const target = signer.verify(url);
  if (!target) return fail(403);
  let file;
  try {
    const home = workHome(target.account);
    file = resolveArtifactPath(home, target.session, target.path);
    // The project folder may not lead elsewhere through a link.
    const sessionRoot = await realpath(path.join(home, '.working_dir', target.session));
    if (!(await realpath(file)).startsWith(sessionRoot + path.sep)) return fail(404);
  } catch { return fail(404); }
  return streamFile(req, res, file, {...headers, 'Cache-Control': 'private, max-age=300'});
}
