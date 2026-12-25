// Large JSON replies (a full timeline can be over a megabyte) travel packed when the client can unpack them.
// Media, event streams and anything already encoded are never touched. The session cookie is SameSite=Lax and MCP
// uses bearer tokens, so another site cannot make a signed-in browser fetch these replies to measure their size.
import {pipeline} from 'node:stream/promises';
import {promisify} from 'node:util';
import {createGzip, gzip} from 'node:zlib';

const LEVEL = 4; // about as small as the default for timelines, in half the time
const MIN_BYTES = 2048; // below this a reply fits in a packet or two anyway
const JSON_TYPE = /^application\/json\s*(?:;|$)/i;
const pack = promisify(gzip);

export function acceptsGzip(request) {
  for (const part of String(request.headers['accept-encoding'] ?? '').split(',')) {
    const [name, ...options] = part.trim().toLowerCase().split(/\s*;\s*/);
    if (name === 'gzip') return !options.some(o => /^q=0(?:\.0*)?$/.test(o));
  }
  return false;
}

const varied = value => !value ? 'Accept-Encoding' : /(^|,)\s*(accept-encoding|\*)\s*(,|$)/i.test(value) ? value : value + ', Accept-Encoding';

/** Sends one JSON value. */
export async function sendPacked(request, response, status, value, headers = {}) {
  let body = Buffer.from(JSON.stringify(value));
  const head = {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers, Vary: 'Accept-Encoding'};
  if (body.length >= MIN_BYTES && acceptsGzip(request)) {
    body = await pack(body, {level: LEVEL});
    head['Content-Encoding'] = 'gzip';
  }
  if (response.destroyed) return;
  response.writeHead(status, {...head, 'Content-Length': body.length});
  response.end(body);
}

/** Passes on a reply of a worker with `headers`, packing it when it is a large JSON body. */
export async function passOn(request, response, upstream, headers) {
  const plain = () => { response.writeHead(upstream.statusCode, headers); upstream.pipe(response); };
  if (!JSON_TYPE.test(upstream.headers['content-type'] ?? '') || upstream.headers['content-encoding'] || upstream.headers['content-range'] ||
      request.method === 'HEAD' || upstream.statusCode === 204 || upstream.statusCode === 304) return plain();
  headers = {...headers, vary: varied(headers.vary)};
  if (!acceptsGzip(request)) return plain();
  try {
    // Workers send JSON without a length, so its first part tells a small reply from a large one.
    const rest = upstream[Symbol.asyncIterator](), parts = [];
    let size = 0, next;
    while (size < MIN_BYTES && !(next = await rest.next()).done) { parts.push(next.value); size += next.value.length; }
    const first = Buffer.concat(parts);
    if (size < MIN_BYTES) {
      response.writeHead(upstream.statusCode, headers);
      return void response.end(first);
    }
    const {'content-length': _, ...packed} = headers;
    response.writeHead(upstream.statusCode, {...packed, 'content-encoding': 'gzip'});
    await pipeline(async function* () { yield first; yield* rest; }, createGzip({level: LEVEL}), response);
  } catch {
    response.destroy(); // the worker broke off, or the reader left
  }
}
