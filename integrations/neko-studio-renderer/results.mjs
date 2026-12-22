// Lets Studio play a finished render straight from this PC, without uploading it.
//
// A small HTTP server on 127.0.0.1 (random port) serves only files this
// renderer produced, each under its own random 256-bit token that expires
// (RESULT_TTL_MS). The account server only ever sees the URL; the browser
// loads it as <video src>. Range requests let the player seek.
//
// - Host must be exactly 127.0.0.1:<port> (no DNS rebinding through another name).
// - Every request must carry the Studio Origin (Studio loads the link with
//   <video crossorigin="anonymous">, so Chrome and Safari send it); CORS headers
//   name that origin only. A plain tab, another site or a script without the
//   Origin gets 403. Preflights get the Private Network Access / Local Network
//   Access answer `Access-Control-Allow-Private-Network: true`.
// - Tokens and the last port are kept in a 0600 file, so a restart (LaunchAgent
//   KeepAlive) keeps unexpired links working when the port is still free.
import {pipeline} from 'node:stream/promises';
import {originals} from './originals.mjs';
import {randomBytes} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat, readFile, realpath} from 'node:fs/promises';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {writePrivateJson} from './media.mjs';

export const RESULT_TTL_MS = 6 * 3600_000;
const MAX_ENTRIES = 200;
const TOKEN = /^\/r\/([A-Za-z0-9_-]{43})\.mp4$/;

/** `bytes=a-b` (one range) -> {start, end} | null (whole file) | 'invalid'. */
export function parseRange(header, size) {
  if (header === undefined) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'invalid';
  let start, end;
  if (m[1] === '') { // suffix: the last N bytes
    const n = Number(m[2]);
    if (!n) return 'invalid';
    start = Math.max(0, size - n); end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return 'invalid';
  return {start, end};
}

/**
 * origin: the Studio origin allowed to read results (https://nekostudio.app).
 * file:   where tokens are kept (0600), or null for memory only.
 */
export function createResultServer({origin, file = null, ttlMs = RESULT_TTL_MS, now = Date.now, log = () => {}} = {}) {
  const entries = new Map(); // token -> {file, expiresAt}
  const sources = originals(now);
  // Per-file, origin-bound leases. Never include these in persisted exports.
  const streams = new Map();
  const idle = 30 * 60_000;
  let readers = 0;
  let server = null, port = 0;
  const save = () => file ? writePrivateJson(file, {version: 1, port, entries: [...entries].map(([token, e]) => ({token, ...e}))}).catch((e) => log('could not save play links: ' + e.message)) : Promise.resolve();
  const prune = () => {
    const t = now();
    for (const [token, e] of entries) if (e.expiresAt <= t) entries.delete(token);
    while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value);
  };

  function cors(req, headers) {
    if (req.headers.origin === origin) Object.assign(headers, {'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges'});
    headers.Vary = 'Origin';
    return headers;
  }

  async function handle(req, res) {
    const base = {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'};
    const deny = (status) => { res.writeHead(status, cors(req, base)); res.end(); };
    if (req.headers.host !== `127.0.0.1:${port}`) return deny(421);
    if (req.headers.origin !== origin) return deny(403);
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const source = /^\/source\/([a-f0-9]{64})\/([a-f0-9]{64}\.[a-z0-9]+)$/.exec(url.pathname);
    const sourceStream = /^\/stream\/([a-f0-9]{64})\/([a-f0-9]{64}\.[a-z0-9]+)$/.exec(url.pathname);
    const match = TOKEN.exec(url.pathname);
    if (req.method === 'OPTIONS') {
      if (!match && !source && !sourceStream) return deny(403);
      const headers = cors(req, {...base, 'Access-Control-Allow-Methods': 'GET, HEAD', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Max-Age': '600'});
      // Chrome Private Network Access / Local Network Access preflight.
      if (req.headers['access-control-request-private-network'] === 'true' || req.headers['access-control-request-local-network'] === 'true') {
        headers['Access-Control-Allow-Private-Network'] = 'true';
        headers['Access-Control-Allow-Local-Network'] = 'true';
      }
      res.writeHead(204, headers);
      return res.end();
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, cors(req, {...base, Allow: 'GET, HEAD, OPTIONS'})); return res.end(); }
    if (sourceStream) {
      const lease=streams.get(sourceStream[1]);
      if(!lease||lease.id!==sourceStream[2]||lease.until<=now())return deny(404);
      const {item}=lease;
      const range=parseRange(req.headers.range,item.size);
      const headers=cors(req,{...base,'Accept-Ranges':'bytes','Content-Type':lease.type});
      if(range==='invalid'){
        res.writeHead(416,{...headers,'Content-Range':'bytes */'+item.size});return res.end();
      }
      if(readers>=12)return deny(503);
      readers++;
      try{
        const status=await item.check();
        if(status!==200)return deny(status);
        lease.until=now()+idle;
        const start=range?.start??0,end=range?.end??item.size-1;
        headers['Content-Length']=end-start+1;
        if(range)headers['Content-Range']='bytes '+start+'-'+end+'/'+item.size;
        res.writeHead(range?206:200,headers);
        if(req.method==='HEAD')return res.end();
        await pipeline(item.chunks(start,end),res).catch(()=>res.destroy());
        return;
      }finally{readers--}
    }
    if (source && req.method === 'GET') {
      const item = await sources.get(source[1], 'local/' + source[2]);
      if (!item) return deny(404);
      if (item.status) return deny(item.status);
      const headers = cors(req, {...base, 'Content-Length':item.size, 'Content-Type':'application/octet-stream'});
      headers['Access-Control-Expose-Headers'] = 'X-Source-Name, Content-Length';
      headers['X-Source-Name'] = encodeURIComponent(item.name);
      if(url.searchParams.get('stream')==='1'){
        for(const [key,v] of streams)if(v.until<=now())streams.delete(key);
        if(streams.size>=256)return deny(503);
        const token=randomBytes(32).toString('hex');
        const type=({mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime',m4v:'video/mp4',
          mp3:'audio/mpeg',m4a:'audio/mp4',wav:'audio/wav',ogg:'audio/ogg',aac:'audio/aac',flac:'audio/flac',
          png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif'})[source[2].split('.')[1]]||'application/octet-stream';
        streams.set(token,{id:source[2],item,type,until:now()+idle});
        delete headers['Content-Length'];
        headers['X-Source-Stream']=token;
        headers['X-Source-Size']=String(item.size);
        headers['Access-Control-Expose-Headers']='X-Source-Name, X-Source-Stream, X-Source-Size';
        res.writeHead(204,headers);return res.end();
      }
      res.writeHead(200, headers);
      return pipeline(item.chunks(),res).catch(()=>res.destroy());
    }
    const entry = match && entries.get(match[1]);
    if (!entry || entry.expiresAt <= now()) return deny(404);
    let info;
    try {
      // Only the very file this renderer published: no link, same real path.
      info = await lstat(entry.file);
      if (!info.isFile() || await realpath(entry.file) !== entry.file) throw Error('moved');
    } catch { return deny(404); }
    const range = parseRange(req.headers.range, info.size);
    const headers = cors(req, {...base, 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Disposition': 'inline'});
    if (range === 'invalid') { res.writeHead(416, {...headers, 'Content-Range': `bytes */${info.size}`}); return res.end(); }
    const {start, end} = range ?? {start: 0, end: info.size - 1};
    headers['Content-Length'] = String(info.size ? end - start + 1 : 0);
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
    res.writeHead(range ? 206 : 200, headers);
    if (req.method === 'HEAD' || !info.size) return res.end();
    const stream = createReadStream(entry.file, {start, end});
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }

  return {
    grantSources: sources.grant,
    get port() { return port; },
    /** Listens on 127.0.0.1, on the saved port when it is free, otherwise a random one. */
    async start() {
      let saved = null;
      if (file) {
        try {
          const value = JSON.parse(await readFile(file, 'utf8'));
          if (value?.version === 1) saved = value;
        } catch { /* first start */ }
      }
      for (const e of Array.isArray(saved?.entries) ? saved.entries : []) {
        if (typeof e?.token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(e.token) && typeof e.file === 'string' && Number.isSafeInteger(e.expiresAt)) entries.set(e.token, {file: e.file, expiresAt: e.expiresAt});
      }
      prune();
      const listen = (p) => new Promise((resolve, reject) => {
        const s = createServer((req, res) => { handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }); });
        s.once('error', reject);
        s.listen(p, '127.0.0.1', () => { s.off('error', reject); resolve(s); });
      });
      const wanted = Number.isSafeInteger(saved?.port) && saved.port >= 1024 && saved.port <= 65535 ? saved.port : 0;
      try { server = await listen(wanted); } catch { server = await listen(0); }
      server.keepAliveTimeout = 5000;
      port = server.address().port;
      if (wanted && port !== wanted) entries.clear(); // old links named the old port
      await save();
      return port;
    },
    /** A play link for a file this renderer just wrote. Returns {url, expiresAt}. */
    async add(path) {
      if (!server) throw Error('result server not started');
      prune();
      const token = randomBytes(32).toString('base64url');
      const expiresAt = now() + ttlMs;
      entries.set(token, {file: await realpath(path), expiresAt});
      await save();
      return {url: `http://127.0.0.1:${port}/r/${token}.mp4`, expiresAt};
    },
    async close() {
      if (!server) return;
      server.closeAllConnections?.();
      server.close();
      await once(server, 'close').catch(() => {});
      server = null;
    },
  };
}
