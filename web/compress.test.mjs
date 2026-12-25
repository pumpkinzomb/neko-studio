import {once} from 'node:events';
import {createServer, request} from 'node:http';
import {gunzipSync} from 'node:zlib';
import {afterAll, beforeAll, expect, it} from 'vitest';
import {acceptsGzip, passOn, sendPacked} from './compress.mjs';

const big = {clips: Array.from({length: 500}, (_, i) => ({id: 'c' + i, name: '클립 ' + i, startMs: i * 1000}))}, small = {ok: true};
let worker, gate, closed = 0;
const listen = async server => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return server.address().port; };
beforeAll(async () => {
  worker = createServer((req, res) => {
    const json = value => { res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'}); res.end(JSON.stringify(value)); };
    if (req.url === '/big') return json(big);
    if (req.url === '/small') return json(small);
    if (req.url === '/empty') { res.writeHead(200, {'Content-Type': 'application/json'}); return res.end(); }
    if (req.url === '/none') { res.writeHead(204, {'Content-Type': 'application/json'}); return res.end(); }
    if (req.url === '/parts') { res.writeHead(200, {'Content-Type': 'application/json', Vary: 'Origin'}); res.write('['); setTimeout(() => { res.write('"' + 'a'.repeat(3000) + '",'); setTimeout(() => res.end('1]'), 10); }, 10); return; }
    if (req.url === '/broken') { res.writeHead(200, {'Content-Type': 'application/json', 'Content-Length': 90_000}); res.write('x'.repeat(5000)); setTimeout(() => res.destroy(), 20); return; }
    if (req.url === '/video') { res.writeHead(206, {'Content-Type': 'video/mp4', 'Content-Range': 'bytes 0-4999/9000'}); return res.end(Buffer.alloc(5000)); }
    if (req.url === '/events') { res.writeHead(200, {'Content-Type': 'text/event-stream'}); res.write('data: ' + 'x'.repeat(4000) + '\n\n'); res.on('close', () => closed++); }
  });
  const port = await listen(worker);
  gate = createServer((req, res) => {
    if (req.url === '/direct') return void sendPacked(req, res, 201, big, {'X-Kept': '1'});
    const up = request({host: '127.0.0.1', port, path: req.url, method: req.method}, r => passOn(req, res, r, {...r.headers, 'cache-control': 'no-store'}));
    up.on('error', () => res.destroy()); res.on('close', () => up.destroy()); up.end();
  });
  await listen(gate);
});
afterAll(() => { for (const s of [worker, gate]) { s.close(); s.closeAllConnections(); } });
const get = (path, encoding = 'gzip, br', method = 'GET') => new Promise((resolve, reject) => {
  request({host: '127.0.0.1', port: gate.address().port, path, method, headers: encoding ? {'Accept-Encoding': encoding} : {}}, res => {
    const parts = []; res.on('data', c => parts.push(c)); res.on('error', reject);
    res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(parts)}));
  }).on('error', reject).end();
});

it('packs large JSON of a worker and of the server itself, with the same content', async () => {
  for (const path of ['/big', '/direct']) {
    const [packed, plain] = [await get(path), await get(path, '')];
    expect([packed.headers['content-encoding'], packed.headers.vary, plain.headers['content-encoding'], plain.headers.vary], path).toEqual(['gzip', 'Accept-Encoding', undefined, 'Accept-Encoding']);
    expect(JSON.parse(plain.body)).toEqual(big);
    expect(gunzipSync(packed.body).equals(plain.body)).toBe(true);
    expect(packed.body.length).toBeLessThan(plain.body.length / 4);
    expect(packed.headers['cache-control']).toBe('no-store');
  }
  expect((await get('/direct')).headers['x-kept']).toBe('1');
  const parts = await get('/parts');
  expect([JSON.parse(gunzipSync(parts.body))[1], parts.headers.vary]).toEqual([1, 'Origin, Accept-Encoding']);
});

it('leaves small, empty and HEAD replies, media and event streams as they are', async () => {
  for (const [path, body] of [['/small', '{"ok":true}'], ['/empty', ''], ['/none', '']]) {
    const r = await get(path);
    expect([r.headers['content-encoding'], r.body.toString()], path).toEqual([undefined, body]);
  }
  expect((await get('/big', 'gzip', 'HEAD')).headers['content-encoding']).toBeUndefined();
  const video = await get('/video');
  expect([video.status, video.headers['content-encoding'], video.headers.vary, video.body.length]).toEqual([206, undefined, undefined, 5000]);
  // An event arrives while the stream stays open, and leaving ends it at the worker.
  await new Promise((resolve, reject) => {
    const req = request({host: '127.0.0.1', port: gate.address().port, path: '/events', headers: {'Accept-Encoding': 'gzip'}}, res => {
      expect(res.headers['content-encoding']).toBeUndefined();
      res.once('data', c => { expect(c.toString()).toMatch(/^data: x/); req.destroy(); resolve(); });
    }).on('error', reject); req.end();
  });
  await expect.poll(() => closed).toBe(1);
});

it('breaks off with the worker instead of ending as if complete', async () => {
  await expect(get('/broken')).rejects.toThrow();
});

it('reads what a client accepts', () => {
  const ask = value => acceptsGzip({headers: {'accept-encoding': value}});
  expect(['gzip', 'br, GZIP;q=0.5', 'deflate,gzip ; q=1'].map(ask)).toEqual([true, true, true]);
  expect([undefined, '', 'br', 'gzip;q=0', 'gzip; q=0.000', 'x-gzip'].map(ask)).toEqual(Array(6).fill(false));
});
