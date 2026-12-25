import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, utimes, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {after, before, describe, it} from 'node:test';
import {fetchToCache, findInFolders, hashes, mediaId, MediaError, pruneCache, verifiedStamp} from '../media.mjs';
import {checkRecipe, displayPath, publishUnique, runJob, safeName} from '../run.mjs';
import {findExport} from '../exports.mjs';
import {createResultServer, parseRange} from '../results.mjs';
import {agentPaths, agentPlist, installAgent, uninstallAgent} from '../launch-agent.mjs';
import {folders, paths, serve} from '../renderer.mjs';

let dir;
before(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'neko-renderer-')); });
after(async () => { await rm(dir, {recursive: true, force: true}); });
const sub = async (name) => { const d = path.join(dir, name); await mkdir(d, {recursive: true}); return d; };

/** Same algorithm, written independently: SHA-256 over the SHA-256 of each 4 MiB block. */
function expectedId(bytes, ext) {
  const outer = createHash('sha256');
  for (let i = 0; i < Math.max(1, Math.ceil(bytes.length / (4 << 20))); i++) outer.update(createHash('sha256').update(bytes.subarray(i * (4 << 20), (i + 1) * (4 << 20))).digest());
  return 'local/' + outer.digest('hex') + ext;
}

describe('media ids and folders', () => {
  it('hashes 4 MiB blocks and lowercases the extension', async () => {
    const d = await sub('ids');
    const bytes = randomBytes(9 * 1024 * 1024 + 5);
    await writeFile(path.join(d, 'Big.MOV'), bytes);
    assert.equal(await mediaId(path.join(d, 'Big.MOV')), expectedId(bytes, '.mov'));
    const exact = randomBytes(4 * 1024 * 1024);
    await writeFile(path.join(d, 'exact.png'), exact);
    assert.equal(await mediaId(path.join(d, 'exact.png')), expectedId(exact, '.png'));
    // Blocks are hashed side by side; both digests still cover the bytes in order.
    const long = randomBytes(33 * 1024 * 1024 + 7);
    await writeFile(path.join(d, 'long.mp4'), long);
    assert.deepEqual(await hashes(path.join(d, 'long.mp4')), {id: expectedId(long, '.mp4'), sha256: createHash('sha256').update(long).digest('hex')});
  });

  it('finds wanted ids in folders, skips links and hidden folders, and caches by path+size+mtime', async () => {
    const root = await sub('folders');
    const inside = path.join(root, 'shoot', 'day1');
    await mkdir(inside, {recursive: true});
    await mkdir(path.join(root, '.hidden'));
    const a = randomBytes(1000), b = randomBytes(2000), c = randomBytes(300);
    await writeFile(path.join(inside, 'a.mp4'), a);
    await writeFile(path.join(root, 'b.png'), b);
    await writeFile(path.join(root, '.hidden', 'c.mp4'), c);
    const outside = await sub('outside');
    await writeFile(path.join(outside, 'd.mp4'), randomBytes(10));
    await symlink(path.join(outside, 'd.mp4'), path.join(root, 'link.mp4'));
    const idA = expectedId(a, '.mp4'), idB = expectedId(b, '.png'), idC = expectedId(c, '.mp4'), idD = await mediaId(path.join(outside, 'd.mp4'));
    const indexFile = path.join(dir, 'index.json');
    const found = await findInFolders([root], new Set([idA, idB, idC, idD]), {indexFile});
    assert.deepEqual([...found.keys()].sort(), [idA, idB].sort());
    assert.equal(found.get(idA), path.join(inside, 'a.mp4'));
    const index = JSON.parse(await readFile(indexFile, 'utf8'));
    assert.equal(index.files[path.join(inside, 'a.mp4')].id, idA);
    assert.equal((await stat(indexFile)).mode & 0o777, 0o600);
    // A cached entry is trusted while size and mtime match ...
    index.files[path.join(root, 'b.png')].id = 'local/' + 'f'.repeat(64) + '.png';
    await writeFile(indexFile, JSON.stringify(index));
    assert.equal((await findInFolders([root], new Set(['local/' + 'f'.repeat(64) + '.png']), {indexFile})).size, 1);
    // ... and re-hashed once the file changes.
    await utimes(path.join(root, 'b.png'), new Date(), new Date(Date.now() + 5000));
    assert.equal((await findInFolders([root], new Set([idB]), {indexFile})).get(idB), path.join(root, 'b.png'));
  });
});

describe('server media cache', () => {
  let server, port, served;
  before(async () => {
    server = createServer((req, res) => {
      const name = req.url.slice(1);
      if (name === 'expired') { res.writeHead(403); return res.end(); }
      if (!served[name]) { res.writeHead(404); return res.end(); }
      res.writeHead(200); res.end(served[name]);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    port = server.address().port;
  });
  after(() => server.close());

  it('downloads, verifies the content id and reuses verified files', async () => {
    const cache = path.join(dir, 'cache');
    const good = randomBytes(5000);
    served = {good, bad: randomBytes(5000)};
    const id = expectedId(good, '.mp4');
    const url = (n) => `http://127.0.0.1:${port}/${n}`;
    const file = await fetchToCache({id, url: url('good'), bytes: good.length}, cache);
    assert.equal(file, path.join(cache, id.slice(6)));
    assert.deepEqual(await readFile(file), good);
    assert.equal((await stat(cache)).mode & 0o777, 0o700);
    served = {};
    assert.equal(await fetchToCache({id, url: url('good'), bytes: good.length}, cache), file);
    served = {bad: randomBytes(5000)};
    const wrong = expectedId(randomBytes(10), '.mp4');
    await assert.rejects(fetchToCache({id: wrong, url: url('bad'), bytes: 5000}, cache), (e) => e instanceof MediaError && e.code === 'hash_mismatch');
    await assert.rejects(fetchToCache({id: wrong, url: url('bad'), bytes: 4000}, cache), (e) => e.code === 'hash_mismatch');
    await assert.rejects(fetchToCache({id: wrong, url: url('expired')}, cache), (e) => e.code === 'expired');
    await assert.rejects(fetchToCache({id: wrong, url: 'http://evil.example/x'}, cache), (e) => e.code === 'download_failed');
    await assert.rejects(fetchToCache({id: '../../etc/passwd', url: url('bad')}, cache), (e) => e.code === 'invalid_recipe');
    assert.deepEqual((await readdir(cache)).filter((f) => f.startsWith('.part')), []);
  });

  it('keeps downloads within a limit, never dropping one the job uses or a file it did not make', async () => {
    const cache = await sub('bounded');
    const name = (n) => String(n).repeat(64) + '.mp4';
    const put = async (file, day) => { await writeFile(path.join(cache, file), Buffer.alloc(100)); await utimes(path.join(cache, file), day * 86400, day * 86400); };
    for (const n of [1, 2, 3, 4]) await put(name(n), n);
    await put('.part-' + 'a'.repeat(16) + '.mp4', 1);
    await put('.part-' + 'b'.repeat(16) + '.mp4', 10);
    await put('my film.mp4', 1);
    await mkdir(path.join(cache, 'pieces-v1'));
    const now = 10.5 * 86400 * 1000;
    assert.equal(await pruneCache(cache, {limit: 400, now}), 100); // only the download a crash left behind
    assert.equal(await pruneCache(cache, {limit: 250, now, keep: new Set([path.join(cache, name(1))])}), 200);
    assert.deepEqual((await readdir(cache)).sort(), ['.part-' + 'b'.repeat(16) + '.mp4', name(1), name(4), 'my film.mp4', 'pieces-v1'].sort());
    assert.equal(await pruneCache(path.join(cache, 'none')), 0);
  });
});

describe('outputs and recipes', () => {
  it('names outputs safely and never overwrites', async () => {
    assert.equal(safeName('My film / 1: "cut"?', 'x'), 'My film 1 cut');
    assert.equal(safeName('..', 'Project'), 'Project');
    assert.equal(safeName('CON', 'Project'), 'Project');
    const out = await sub('out');
    for (let i = 0; i < 3; i++) await writeFile(path.join(out, `src${i}`), String(i));
    await writeFile(path.join(out, 'shorts.mp4'), 'existing');
    assert.equal(await publishUnique(path.join(out, 'src0'), out, 'shorts'), 'shorts (2).mp4');
    assert.equal(await publishUnique(path.join(out, 'src1'), out, 'shorts'), 'shorts (3).mp4');
    assert.equal(await readFile(path.join(out, 'shorts.mp4'), 'utf8'), 'existing');
  });

  it('accepts only recipes whose paths are the job content ids', () => {
    const id = 'local/' + 'a'.repeat(64) + '.mp4';
    const ids = new Set([id]);
    assert.equal(checkRecipe({version: 1, job: {shots: [{path: id}]}}, ids), true);
    assert.equal(checkRecipe({version: 1, job: {shots: [{path: id}], look: {layers: [{path: '/etc/passwd'}]}}}, ids), false);
    assert.equal(checkRecipe({version: 1, job: {shots: [{path: 'local/' + 'b'.repeat(64) + '.mp4'}]}}, ids), false);
    assert.equal(checkRecipe({version: 2, job: {shots: []}}, ids), false);
    const peak = {shots:[{path:id}],look:{peakNormalize:true}};
    assert.equal(checkRecipe({version:3,job:peak},ids),true);
    assert.equal(checkRecipe({version:1,job:peak},ids),false);
  });
});

// A stand-in for `python -m agent_runtime.local_render --stdio`.
async function fakePython(name, body) {
  const file = path.join(dir, name);
  await writeFile(file, `#!${process.execPath}\n` + `const chunks=[];process.stdin.on('data',c=>chunks.push(c));process.stdin.on('end',async()=>{
const req=JSON.parse(Buffer.concat(chunks));const fs=require('node:fs');${body}});\n`);
  await chmod(file, 0o755);
  return file;
}

async function fakeStudio() {
  const root = await sub('studio');
  await mkdir(path.join(root, 'agent_runtime'), {recursive: true});
  await writeFile(path.join(root, 'agent_runtime', 'local_render.py'), '');
  return root;
}

function fakeApi(job) {
  const calls = [];
  let cancelAfter = Infinity;
  return {calls, cancelAfter(n) { cancelAfter = n; },
    heartbeat: async (id, body) => { calls.push(['heartbeat', body.stage]); return calls.filter((c) => c[0] === 'heartbeat').length > cancelAfter ? {status: 'canceled'} : {status: 'rendering'}; },
    media: async () => ({media: job.media}),
    complete: async (id, body) => { calls.push(['complete', body]); return {status: 'done'}; },
    fail: async (id, body) => { calls.push(['fail', body]); return {status: 'failed'}; }};
}

describe('runJob', () => {
  it('renders with linked folder media and reports metadata, then reports missing media', async () => {
    const media = await sub('linked');
    const clip = randomBytes(800);
    await writeFile(path.join(media, 'clip.mp4'), clip);
    const id = expectedId(clip, '.mp4');
    const python = await fakePython('ok-python', `
      if(!req.files.every(f=>fs.existsSync(f)))process.exit(3);
      console.log(JSON.stringify({progress:1}));console.log(JSON.stringify({progress:0}));
      fs.writeFileSync(req.output,'rendered-video');
      console.log(JSON.stringify({result:{width:720,height:1280,fps:24,durationMs:1000}}));`);
    const outputRoot = path.join(dir, 'Movies');
    const job = {id: '0123456789abcdef', projectId: 'p1', projectName: 'My film / 1', label: 'shorts', media: [{id}],
      recipe: {version: 1, job: {shots: [{path: id}], preview: false}}};
    const api = fakeApi(job);
    const results = createResultServer({origin: 'https://studio.example'});
    await results.start();
    const ctx = {folders: [media], indexFile: path.join(dir, 'idx.json'), cacheDir: path.join(dir, 'c2'), outputRoot, studioRoot: await fakeStudio(), python, results};
    assert.equal(await runJob(job, api, ctx), 'done');
    const [, result] = api.calls.find((c) => c[0] === 'complete');
    // Studio gets a play link for exactly this file, and where it is.
    assert.match(result.localUrl, new RegExp(`^http://127\\.0\\.0\\.1:${results.port}/r/[A-Za-z0-9_-]{43}\\.mp4$`));
    assert.ok(result.localUntil > Date.now());
    assert.equal(result.location, displayPath(path.join(outputRoot, 'My film 1', result.filename)));
    assert.equal(await (await fetch(result.localUrl, {headers: {origin: 'https://studio.example'}})).text(), 'rendered-video');
    await results.close();
    assert.match(result.filename, /^shorts-\d{8}-\d{6}\.mp4$/);
    assert.equal(result.bytes, 14);
    assert.equal(result.sha256, createHash('sha256').update('rendered-video').digest('hex'));
    assert.equal(await readFile(path.join(outputRoot, 'My film 1', result.filename), 'utf8'), 'rendered-video');
    assert.deepEqual(await readdir(path.join(outputRoot, '.staging')), []);
    assert.deepEqual(api.calls.filter((c) => c[0] === 'heartbeat').map((c) => c[1]).slice(0, 2), ['media', 'render']);

    const missingId = 'local/' + 'e'.repeat(64) + '.png';
    const missing = {...job, media: [{id}, {id: missingId}], recipe: {version: 1, job: {shots: [{path: id}, {path: missingId}]}}};
    const api2 = fakeApi(missing);
    assert.equal(await runJob(missing, api2, ctx), 'failed');
    assert.deepEqual(api2.calls.find((c) => c[0] === 'fail')[1].missing, [missingId]);
  });

  it('stops the render and cleans up when the job is canceled, and reports Python failures', async () => {
    const media = await sub('linked2');
    const clip = randomBytes(500);
    await writeFile(path.join(media, 'clip.mp4'), clip);
    const id = expectedId(clip, '.mp4');
    const hang = await fakePython('hang-python', `fs.writeFileSync(req.output+'.partial','x');console.log(JSON.stringify({progress:1}));setInterval(()=>{},1000);`);
    const job = {id: 'fedcba9876543210', projectId: 'p1', projectName: 'P', label: 'reels', media: [{id}], recipe: {version: 1, job: {shots: [{path: id}]}}};
    const outputRoot = path.join(dir, 'Movies2');
    const api = fakeApi(job);
    api.cancelAfter(2); // media, render, then the progress beat says canceled
    const ctx = {folders: [media], indexFile: path.join(dir, 'idx2.json'), cacheDir: path.join(dir, 'c3'), outputRoot, studioRoot: await fakeStudio(), python: hang, heartbeatMs: 60_000}; // no timer beat may come first on a busy computer
    assert.equal(await runJob(job, api, ctx), 'canceled');
    assert.equal(api.calls.some((c) => c[0] === 'complete' || c[0] === 'fail'), false);
    assert.deepEqual(await readdir(path.join(outputRoot, '.staging')), []);

    const broken = await fakePython('broken-python', `process.stderr.write('Traceback\\nValueError: Select all matching local originals\\n');process.exit(1);`);
    const api2 = fakeApi(job);
    assert.equal(await runJob(job, api2, {...ctx, python: broken}), 'failed');
    assert.deepEqual(api2.calls.find((c) => c[0] === 'fail')[1], {code: 'render_failed', message: 'ValueError: Select all matching local originals'});
  });
});

describe('serve', () => {
  it('pulls a job from the server, refreshes a rejected access token under the lock, and renders it', async () => {
    const home = await sub('home');
    const linked = await sub('serve-media');
    const clip = randomBytes(600);
    await writeFile(path.join(linked, 'clip.mp4'), clip);
    const id = expectedId(clip, '.mp4');
    const seen = [];
    let token = 'nka_' + '1'.repeat(64), claimed = false;
    const server = createServer(async (req, res) => {
      let raw = '';
      for await (const c of req) raw += c;
      const body = raw && req.url !== '/oauth/token' ? JSON.parse(raw) : {};
      const send = (status, value) => { res.writeHead(status, {'content-type': 'application/json'}); res.end(value === undefined ? '' : JSON.stringify(value)); };
      if (req.url === '/oauth/token') {
        const form = new URLSearchParams(raw);
        seen.push(['refresh', form.get('refresh_token')]);
        token = 'nka_' + '2'.repeat(64);
        return send(200, {access_token: token, refresh_token: 'nkr_' + '3'.repeat(64), token_type: 'Bearer', expires_in: 3600, scope: 'render'});
      }
      if (req.headers.authorization !== 'Bearer ' + token) return send(401, {error: 'invalid_token'});
      seen.push([req.url, body.stage ?? body.code ?? '']);
      if (req.url === '/api/render-device/claim') {
        if (claimed) return send(204);
        claimed = true;
        return send(200, {job: {id: 'aaaaaaaaaaaaaaaa', projectId: 'p1', projectName: 'Demo', label: 'none', media: [{id}], recipe: {version: 1, timelineRevision: 7, job: {shots: [{path: id}]}}, leaseMs: 120000}});
      }
      if (req.url.endsWith('/heartbeat')) return send(200, {status: 'rendering', leaseMs: 120000});
      if (req.url.endsWith('/complete')) { seen.push(['result', body.filename]); return send(200, {status: 'done'}); }
      return send(404);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const p = {...paths({NEKO_RENDERER_HOME: home}), cache: path.join(home, 'cache'), output: path.join(home, 'out')};
    await folders(p, 'add', linked, () => {});
    await writeFile(p.credentials, JSON.stringify({version: 1, url: origin + '/mcp', resource: origin + '/mcp', tokenEndpoint: origin + '/oauth/token', clientId: 'dcr.x',
      accessToken: 'nka_' + '0'.repeat(64), refreshToken: 'nkr_' + '9'.repeat(64), expiresAt: Date.now() + 3600_000, scope: 'render'}), {mode: 0o600});
    const python = await fakePython('serve-python', `fs.writeFileSync(req.output,'v');console.log(JSON.stringify({result:{width:2,height:2,fps:24,durationMs:100}}));`);
    try {
      const code = await serve({p, studioRoot: await fakeStudio(), python, once: true, wait: 0, print: () => {}});
      assert.equal(code, 0);
    } finally { server.close(); }
    assert.deepEqual(seen[0], ['refresh', 'nkr_' + '9'.repeat(64)]);
    assert.deepEqual(seen.map((s) => s[0]).filter((u) => u.startsWith('/api')).slice(0, 2), ['/api/render-device/claim', '/api/render-device/jobs/aaaaaaaaaaaaaaaa/heartbeat']);
    assert.match(seen.find((s) => s[0] === 'result')[1], /^none-\d{8}-\d{6}\.mp4$/);
    // The finished file is on record as revision 7 of this Studio, and only that.
    const wanted = {project: 'p1', revision: 7, studio: origin};
    assert.equal((await findExport(p, wanted)).name, seen.find((s) => s[0] === 'result')[1]);
    for (const other of [{revision: 6}, {revision: undefined}, {project: 'p2'}, {studio: 'https://other.example'}]) assert.equal(await findExport(p, {...wanted, ...other}), null);
    const [note] = await readdir(path.join(home, 'exports', 'p1'));
    assert.equal((await stat(path.join(home, 'exports', 'p1', note))).mode & 0o777, 0o600);
    const creds = JSON.parse(await readFile(p.credentials, 'utf8'));
    assert.equal(creds.accessToken, token);
    assert.equal(creds.refreshToken, 'nkr_' + '3'.repeat(64));
    assert.equal((await stat(p.credentials)).mode & 0o777, 0o600);
    await assert.rejects(stat(p.pid));
  });
});

describe('play links (results.mjs)', () => {
  it('streams verified ranges above 512 MiB without reusing the grant',async()=>{
    const d=await sub('source-stream'), origin='https://studio.test';
    let time=0;
    const server=createResultServer({origin,now:()=>time});
    const file=path.join(d,'long.mp4'),token='b'.repeat(64),boundary=512*1024**2;
    const fd=await (await import('node:fs/promises')).open(file,'w');
    try{await fd.write(Buffer.from('abcdef'),0,6,boundary-2)}finally{await fd.close()}
    const id=await mediaId(file);
    try{
      await server.start();
      server.grantSources({token,ids:[id]},[d]);
      const base='http://127.0.0.1:'+server.port;
      const grant=()=>fetch(base+'/source/'+token+'/'+id.slice(6)+'?stream=1',{headers:{origin}});
      const r=await grant();
      assert.equal(r.status,204);
      assert.equal(Number(r.headers.get('x-source-size')),boundary+4);
      assert.equal((await grant()).status,404);
      const url=base+'/stream/'+r.headers.get('x-source-stream')+'/'+id.slice(6);
      const get=range=>fetch(url,{headers:{origin,range}});
      assert.equal((await fetch(url,{headers:{origin:'https://other.test'}})).status,403);
      const part=await get('bytes='+(boundary-1)+'-'+(boundary+1));
      assert.equal(part.status,206);
      assert.equal(part.headers.get('content-type'),'video/mp4');
      assert.equal(await part.text(),'bcd');
      assert.equal(await (await get('bytes=-2')).text(),'ef');
      assert.equal((await get('bytes='+(boundary+4)+'-')).status,416);
      assert.equal((await fetch(url,{method:'HEAD',headers:{origin}})).status,200);
      await writeFile(file,'other');
      assert.equal((await get('bytes=0-1')).status,409);
      await rm(file);
      assert.equal((await get('bytes=0-1')).status,410);
      time+=31*60000;
      assert.equal((await get('bytes=0-1')).status,404);
    }finally{await server.close()}
  });
  it('limits local originals to the Studio origin, a single read, exact bytes and expiry',async()=>{
    const d=await sub('originals'), origin='https://studio.test';
    let time=0;
    const server=createResultServer({origin,now:()=>time});
    const file=path.join(d,'song.m4a'), token='a'.repeat(64);
    const bytes=randomBytes((4<<20)+19);
    await writeFile(file,bytes);
    const id=await mediaId(file);
    try{
      await server.start();
      const get=(site=origin)=>fetch('http://127.0.0.1:'+server.port+'/source/'+token+'/'+id.slice(6),{headers:{origin:site}});
      assert.equal((await get()).status,404);
      server.grantSources({token,ids:[id]},[d]);
      assert.equal((await get('https://other.test')).status,403);
      const r=await get();
      assert.equal(r.headers.get('x-source-name'),'song.m4a');
      assert.ok(bytes.equals(Buffer.from(await r.arrayBuffer())));
      assert.equal((await get()).status,404);
      server.grantSources({token,ids:[id]},[d]);
      time+=120001;
      assert.equal((await get()).status,404);
      const index=path.join(d,'.index');
      server.grantSources({token,ids:[id]},[d],index);
      assert.equal((await get()).status,200);
      await writeFile(file,'changed');
      server.grantSources({token,ids:[id]},[d],index);
      assert.equal((await get()).status,409);
      await rm(file);
      server.grantSources({token,ids:[id]},[d],index);
      assert.equal((await get()).status,410);
    } finally {await server.close()}
  });
  const ORIGIN = 'https://studio.example';
  const raw = (port, route, {method = 'GET', headers = {}} = {}) => new Promise((resolve, reject) => {
    // node:http so Host and Origin can be set freely.
    import('node:http').then(({request}) => {
      const req = request({host: '127.0.0.1', port, path: route, method, headers}, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString()}));
      });
      req.on('error', reject);
      req.end();
    });
  });

  it('parses single byte ranges', () => {
    assert.equal(parseRange(undefined, 10), null);
    assert.deepEqual(parseRange('bytes=0-3', 10), {start: 0, end: 3});
    assert.deepEqual(parseRange('bytes=5-', 10), {start: 5, end: 9});
    assert.deepEqual(parseRange('bytes=-4', 10), {start: 6, end: 9});
    assert.deepEqual(parseRange('bytes=8-100', 10), {start: 8, end: 9});
    for (const bad of ['bytes=10-', 'bytes=4-2', 'bytes=-0', 'bytes=-', 'items=0-1', 'bytes=0-1,3-4']) assert.equal(parseRange(bad, 10), 'invalid', bad);
  });

  it('serves only its own files, with ranges, CORS for Studio only and the local network preflight', async () => {
    const d = await sub('play');
    const file = path.join(d, 'out.mp4');
    await writeFile(file, '0123456789');
    let t = Date.now();
    const results = createResultServer({origin: ORIGIN, now: () => t, ttlMs: 60_000});
    const port = await results.start();
    const {url, expiresAt} = await results.add(file);
    assert.equal(expiresAt, t + 60_000);
    const route = new URL(url).pathname;
    const host = {host: `127.0.0.1:${port}`};

    const whole = await raw(port, route, {headers: {...host, origin: ORIGIN}});
    assert.equal(whole.status, 200);
    assert.equal(whole.body, '0123456789');
    assert.equal(whole.headers['content-type'], 'video/mp4');
    assert.equal(whole.headers['accept-ranges'], 'bytes');
    assert.equal(whole.headers['access-control-allow-origin'], ORIGIN);
    // Studio's <video crossorigin> sends Range requests with its Origin.
    const studio = {...host, origin: ORIGIN};
    const media = await raw(port, route, {headers: {...studio, range: 'bytes=2-5'}});
    assert.equal(media.status, 206);
    assert.equal(media.body, '2345');
    assert.equal(media.headers['content-range'], 'bytes 2-5/10');
    assert.equal((await raw(port, route, {headers: {...studio, range: 'bytes=20-'}})).status, 416);
    const head = await raw(port, route, {method: 'HEAD', headers: studio});
    assert.equal(head.headers['content-length'], '10');

    // Preflight (Private Network Access / Local Network Access).
    const pre = await raw(port, route, {method: 'OPTIONS', headers: {...host, origin: ORIGIN, 'access-control-request-method': 'GET',
      'access-control-request-headers': 'range', 'access-control-request-private-network': 'true'}});
    assert.equal(pre.status, 204);
    assert.equal(pre.headers['access-control-allow-private-network'], 'true');
    assert.equal(pre.headers['access-control-allow-origin'], ORIGIN);
    assert.match(pre.headers['access-control-allow-headers'], /Range/);

    // No Origin (a plain tab or another site's no-cors <video>), other sites, other host names
    // (DNS rebinding), guessed tokens, other methods.
    assert.equal((await raw(port, route, {headers: host})).status, 403);
    assert.equal((await raw(port, route, {headers: {...host, origin: 'https://evil.example'}})).status, 403);
    assert.equal((await raw(port, route, {method: 'OPTIONS', headers: {...host, origin: 'https://evil.example', 'access-control-request-private-network': 'true'}})).status, 403);
    assert.equal((await raw(port, route, {headers: {host: `localhost:${port}`, origin: ORIGIN}})).status, 421);
    assert.equal((await raw(port, route, {headers: {host: `rebind.example:${port}`, origin: ORIGIN}})).status, 421);
    assert.equal((await raw(port, '/r/' + 'A'.repeat(43) + '.mp4', {headers: studio})).status, 404);
    assert.equal((await raw(port, '/' + path.basename(file), {headers: studio})).status, 404);
    assert.equal((await raw(port, route, {method: 'POST', headers: studio})).status, 405);

    // A file swapped for a link is not followed.
    await rm(file);
    await symlink('/etc/hosts', file);
    assert.equal((await raw(port, route, {headers: studio})).status, 404);
    await rm(file);
    await writeFile(file, 'again');
    assert.equal((await raw(port, route, {headers: studio})).status, 200);
    // Links expire.
    t += 60_001;
    assert.equal((await raw(port, route, {headers: studio})).status, 404);
    await results.close();
  });

  it('keeps unexpired links across a restart on the same port', async () => {
    const d = await sub('play-restart');
    const file = path.join(d, 'out.mp4');
    await writeFile(file, 'video');
    const store = path.join(d, 'results.json');
    const first = createResultServer({origin: ORIGIN, file: store});
    const port = await first.start();
    const {url} = await first.add(file);
    await first.close();
    assert.equal((await stat(store)).mode & 0o777, 0o600);
    const second = createResultServer({origin: ORIGIN, file: store});
    assert.equal(await second.start(), port);
    assert.equal(await (await fetch(url, {headers: {origin: ORIGIN}})).text(), 'video');
    await second.close();
  });
});

describe('LaunchAgent (install-agent)', () => {
  it('writes a per-user plist with absolute paths, KeepAlive and logs under ~/Library/Logs', () => {
    const home = '/Users/me';
    const plist = agentPlist({node: '/opt/homebrew/bin/node', script: '/Studio & Co/integrations/neko-studio-renderer/renderer.mjs', studioRoot: '/Studio & Co',
      env: {NEKO_RENDERER_OUTPUT: '/Volumes/Work/Renders', SECRET: 'x'}, home});
    assert.match(plist, /<key>Label<\/key><string>app\.nekostudio\.renderer<\/string>/);
    assert.match(plist, /<string>\/opt\/homebrew\/bin\/node<\/string>\s*<string>\/Studio &amp; Co\/integrations\/neko-studio-renderer\/renderer\.mjs<\/string>\s*<string>serve<\/string>/);
    assert.match(plist, /<key>KeepAlive<\/key><true\/>/);
    assert.match(plist, /<key>RunAtLoad<\/key><true\/>/);
    assert.match(plist, /<string>\/Users\/me\/Library\/Logs\/neko-studio-renderer\/renderer\.log<\/string>/);
    assert.match(plist, /<key>NEKO_RENDERER_OUTPUT<\/key><string>\/Volumes\/Work\/Renders<\/string>/);
    assert.match(plist, /<key>NEKO_RENDERER_AGENT<\/key><string>1<\/string>/);
    assert.doesNotMatch(plist, /SECRET/);
    assert.throws(() => agentPlist({node: 'node', script: '/a.mjs', studioRoot: '/s', home}), /absolute/);
  });

  it('installs into gui/<uid> with launchctl and uninstalls, without sudo', async () => {
    const home = await sub('agent-home');
    const calls = [];
    const exec = async (file, args) => { calls.push([file, ...args]); return {code: 0, stdout: '', stderr: ''}; };
    const plist = await installAgent({script: '/s/integrations/neko-studio-renderer/renderer.mjs', studioRoot: '/s', node: '/usr/local/bin/node', home, uid: 501, platform: 'darwin', exec, env: {}});
    assert.equal(plist, agentPaths(home).plist);
    assert.equal((await stat(plist)).mode & 0o777, 0o644);
    assert.ok((await stat(agentPaths(home).logs)).isDirectory());
    assert.deepEqual(calls, [['/bin/launchctl', 'bootout', 'gui/501/app.nekostudio.renderer'], ['/bin/launchctl', 'bootstrap', 'gui/501', plist]]);
    assert.ok(calls.every((c) => !c.includes('sudo')));
    await assert.rejects(installAgent({script: '/s/r.mjs', studioRoot: '/s', home, uid: 501, platform: 'darwin', env: {},
      exec: async (f, a) => ({code: a[0] === 'bootstrap' ? 5 : 0, stdout: '', stderr: 'Bootstrap failed: 5: Input/output error'})}), /Input\/output error/);
    calls.length = 0;
    await uninstallAgent({home, uid: 501, platform: 'darwin', exec});
    assert.deepEqual(calls, [['/bin/launchctl', 'bootout', 'gui/501/app.nekostudio.renderer']]);
    await assert.rejects(stat(plist), {code: 'ENOENT'});
    await assert.rejects(installAgent({script: '/s/r.mjs', studioRoot: '/s', home, platform: 'linux', exec}), /macOS/);
  });
});

it('resolves moved content after restart, invalidates same-size replacements and reports loss',async()=>{
 const d=await sub('reconnect');
 const a=path.join(d,'take.mp4'), b=path.join(d,'renamed.mp4'), index=path.join(d,'.lookup');
 const origin='https://studio.example', token='e'.repeat(64);
 const time=new Date('2025-02-01T00:00:00Z');
 await writeFile(a,'take-one');await utimes(a,time,time);
 const id=await mediaId(a);
 async function reopen(code){
  const srv=createResultServer({origin});
  try{
   await srv.start();srv.grantSources({token,ids:[id]},[d],index);
   const res=await fetch('http://127.0.0.1:'+srv.port+'/source/'+token+'/'+id.slice(6),{headers:{origin}});
   assert.equal(res.status,code);
   if(code===200)assert.equal(await res.text(),'take-one');
  }finally{await srv.close()}
 }
 await reopen(200);
 await rename(a,b); await reopen(200);
 await rename(b,a);await writeFile(b,'take-two');await utimes(b,time,time);
 assert.equal((await findInFolders([d],new Set([id]),{indexFile:index})).get(id),a);
 await reopen(200);await writeFile(a,'take-two');await utimes(a,time,time);
 assert.equal((await findInFolders([d],new Set([id]),{indexFile:index})).size,0);
 await reopen(409);await rm(a);await reopen(410);
});

it('vouches for a file only while it is the one this process hashed',async()=>{
  const d=await sub('vouch'), file=path.join(d,'movie.mp4');
  await writeFile(file,'original');
  const id=expectedId(Buffer.from('original'),'.mp4');
  assert.equal(await verifiedStamp(file,id),null); // not hashed yet
  await mediaId(file);
  const s=await stat(file,{bigint:true});
  assert.equal(await verifiedStamp(file,id),[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':'));
  assert.equal(await verifiedStamp(file,expectedId(Buffer.from('other'),'.mp4')),null);
  assert.equal(await verifiedStamp(file,id.replace('.mp4','.mov')),null);
  await symlink(file,path.join(d,'link.mp4'));
  assert.equal(await verifiedStamp(path.join(d,'link.mp4'),id),null);
  await writeFile(file,'modified'); // same size
  await utimes(file,Number(s.atimeMs)/1000,Number(s.mtimeMs)/1000);
  assert.equal(await verifiedStamp(file,id),null);
});
it('reuses playback fingerprints only for the unchanged file identity',async()=>{
  const {fingerprint}=await import('../media.mjs');
  const {open}=await import('node:fs/promises');
  const d=await sub('fingerprints'), file=path.join(d,'movie.mp4');
  await writeFile(file,'original');
  const id=await mediaId(file);
  const fd=await open(file,'r');
  try{
    let reads=0;
    const counted={stat:opts=>fd.stat(opts),read(...args){reads++;return fd.read(...args)}};
    assert.equal('local/'+(await fingerprint(counted,true)).hex+'.mp4',id);
    assert.equal(reads,0);
    await writeFile(file,'modified');
    const changed=await fingerprint(counted,true);
    assert.notEqual('local/'+changed.hex+'.mp4',id);
    assert.ok(reads>0);
  }finally{await fd.close()}
});
