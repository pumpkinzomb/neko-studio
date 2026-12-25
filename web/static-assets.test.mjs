import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer, request} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {afterAll, beforeAll, expect, it} from 'vitest';
import {KEEP, serveBuiltAsset, workerCacheControl} from './static-assets.mjs';

let dist, server;
const code = 'export const words = "' + 'neko '.repeat(4000) + '";';
beforeAll(async () => {
  dist = await mkdtemp(path.join(tmpdir(), 'static-assets-'));
  await mkdir(path.join(dist, 'assets', 'deep'), {recursive: true});
  for (const name of ['assets/index-CQe2WJMl.js', 'assets/font-D4-i_Mdk.woff2', 'assets/plain.js', 'assets/deep/index-CQe2WJMl.js', 'index-CQe2WJMl.js']) await writeFile(path.join(dist, name), code);
  server = createServer(async (req, res) => {
    if (await serveBuiltAsset(req, res, dist, path.join(dist, req.url), 'text/javascript')) return;
    res.writeHead(404); res.end();
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
});
afterAll(async () => { server.close(); server.closeAllConnections(); await rm(dist, {recursive: true, force: true}); });
const get = (url, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  request({host: '127.0.0.1', port: server.address().port, path: url, headers, method}, res => {
    const parts = []; res.on('data', c => parts.push(c)); res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(parts)}));
  }).on('error', reject).end();
});

it('lets a browser keep files whose name holds their hash, and packs them when it can unpack', async () => {
  const plain = await get('/assets/index-CQe2WJMl.js');
  expect([plain.status, plain.headers['cache-control'], plain.headers['content-encoding'], plain.body.toString()]).toEqual([200, KEEP, undefined, code]);
  expect((await get('/assets/index-CQe2WJMl.js', {'Accept-Encoding': 'br, gzip;q=0'})).headers['content-encoding']).toBeUndefined();
  for (let i = 0; i < 2; i++) {
    const small = await get('/assets/index-CQe2WJMl.js', {'Accept-Encoding': 'gzip, br'});
    expect([small.headers['content-encoding'], small.headers.vary, small.headers['content-length']]).toEqual(['gzip', 'Accept-Encoding', String(small.body.length)]);
    expect(small.body.length).toBeLessThan(code.length / 5);
    expect(gunzipSync(small.body).toString()).toBe(code);
  }
  expect((await get('/assets/font-D4-i_Mdk.woff2', {'Accept-Encoding': 'gzip'})).headers['content-encoding']).toBeUndefined();
  const head = await get('/assets/index-CQe2WJMl.js', {}, 'HEAD');
  expect([head.status, head.headers['content-length'], head.body.length]).toEqual([200, String(code.length), 0]);
});

it('leaves every other file to the uncached path', async () => {
  for (const url of ['/assets/plain.js', '/assets/deep/index-CQe2WJMl.js', '/index-CQe2WJMl.js']) expect((await get(url)).status, url).toBe(404);
});

it('lets the account server pass on nothing cacheable but those files', () => {
  const from = (statusCode, value) => ({statusCode, headers: {'cache-control': value}});
  expect(workerCacheControl('/assets/index-CQe2WJMl.js', from(200, KEEP))).toBe(KEEP);
  expect(workerCacheControl('/api/config', from(200, KEEP))).toBe('no-store');
  expect(workerCacheControl('/assets/gone.js', from(200, undefined))).toBe('no-store');
  expect(workerCacheControl('/assets/vimax.png', from(200, 'public, max-age=3600'))).toBe('no-store');
  expect(workerCacheControl('/assets/index-CQe2WJMl.js', from(500, KEEP))).toBe('no-store');
});
