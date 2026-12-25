// The built app's own files. Vite puts a hash of the content in their names, so a browser may keep them for good,
// and a new build has new names. index.html is not one of them: it names the current build and the account.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {gzip} from 'node:zlib';

export const KEEP = 'private, max-age=31536000, immutable';
const HASHED = /^[\w.]+-[\w-]{8}\.(js|css|wasm|woff2|svg|png|webp)$/;
const PACKED = /\.(js|css|wasm|svg)$/;
const pack = promisify(gzip);
const packed = new Map(); // one entry per file of this build, so it cannot grow past the build

/** Sends a file of <dist>/assets and returns true, or returns false for anything else. */
export async function serveBuiltAsset(request, response, dist, file, type) {
  const name = path.basename(file);
  if (path.dirname(file) !== path.join(dist, 'assets') || !HASHED.test(name)) return false;
  let body = await readFile(file);
  const headers = {'Content-Type': type, 'Cache-Control': KEEP};
  if (PACKED.test(name)) {
    headers.Vary = 'Accept-Encoding';
    if (/\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/.test(String(request.headers['accept-encoding'] ?? ''))) {
      if (!packed.has(file)) packed.set(file, pack(body).catch(error => { packed.delete(file); throw error; }));
      body = await packed.get(file);
      headers['Content-Encoding'] = 'gzip';
    }
  }
  response.writeHead(200, {...headers, 'Content-Length': body.length});
  response.end(request.method === 'HEAD' ? undefined : body);
  return true;
}

/** Everything of a worker stays uncached at the account server, except a built file the worker marked itself. */
export const workerCacheControl = (pathname, upstream) =>
  upstream.statusCode === 200 && pathname.startsWith('/assets/') && upstream.headers['cache-control'] === KEEP ? KEEP : 'no-store';
