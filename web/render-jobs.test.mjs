import {afterEach, describe, expect, it as test} from 'vitest';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {freshDatabase, testDatabaseUrl} from './test/pg.mjs';
import {createPgAuthStore} from './db/stores.mjs';
import {createPgRenderStore, MAX_ATTEMPTS, MAX_OPEN_JOBS, RENDER_LEASE_MS} from './db/render-store.mjs';
import {editDigest} from './edit-review.mjs';
import {makeJob} from './src/manualModel';
import {checkResult, createRenderJobs, mediaId, prepareJob} from './render-jobs.mjs';
import {connectionScopes} from './mcp-auth-store.mjs';

const it = test.skipIf(!testDatabaseUrl);
const ORIGIN = 'http://localhost:4174';
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

async function workFolder(accounts = ['alice', 'bobby']) {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-render-'));
  cleanup.push(() => rm(base, {recursive: true, force: true}));
  for (const name of accounts) {
    const work = path.join(base, name, 'work');
    await mkdir(path.join(work, '.vimax'), {recursive: true});
    await mkdir(path.join(work, '.working_dir', 'p1', 'uploads'), {recursive: true});
    await writeFile(path.join(work, '.vimax', 'sessions.json'), JSON.stringify({sessions: {p1: {session_id: 'p1', project_name: 'My film / 1'}}}));
  }
  return base;
}

const shot = (p, extra = {}) => ({path: p, startMs: 0, durationMs: 1000, cues: [], fit: true, ...extra});
const job = (shots, layers = []) => ({sessionId: 'p1', portrait: true, preview: false, normalize: false,
  look: {output: {resolution: 720, fps: 24, quality: 'standard'}, style: 'social', safe: {top: .1, bottom: .1, left: .05, right: .05}, layers},
  shots, transitions: shots.slice(1).map(() => ({type: 'cut', durationMs: 0}))});
const DEVICE = 'local/' + 'a'.repeat(64) + '.mp4';

describe('content ids', () => {
  test('match agent_runtime.local_render.media_id across 4 MiB blocks', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'studio-media-id-'));
    cleanup.push(() => rm(dir, {recursive: true, force: true}));
    const file = path.join(dir, 'Clip.MP4');
    await writeFile(file, randomBytes(9 * 1024 * 1024 + 17));
    const id = await mediaId(file);
    expect(id).toMatch(/^local\/[a-f0-9]{64}\.mp4$/);
    let python;
    try {
      python = execFileSync('python3', ['-I', '-c', 'import sys;sys.path.insert(0,sys.argv[1]);from pathlib import Path;from agent_runtime.local_render import media_id;print(media_id(Path(sys.argv[2])))',
        repoRoot, file], {encoding: 'utf8'}).trim();
    } catch { return; } // no python3 here: the renderer end-to-end test covers it
    expect(id).toBe(python);
  });
});

describe('prepareJob', () => {
  test('preserves preview dimensions without rewriting the PC export profile', async () => {
    const home = path.join(await workFolder(['alice']), 'alice', 'work');
    const preview = job([shot(DEVICE)]);
    preview.preview = true;
    preview.look.previewResolution = 1080;
    const prepared = await prepareJob({label:'preview',job:preview},{home});
    expect(prepared.recipe.job).toMatchObject({preview:true,look:{previewResolution:1080,
      output:{resolution:720,fps:24,quality:'standard'}}});
    expect(prepared.media).toEqual([{id:DEVICE,source:'device'}]);
  });
  test('replaces server paths by content ids and keeps device ids', async () => {
    const base = await workFolder(['alice']);
    const home = path.join(base, 'alice', 'work');
    await writeFile(path.join(home, '.working_dir/p1/uploads/a.MP4'), 'video-bytes');
    await writeFile(path.join(home, '.working_dir/p1/uploads/tone.wav'), 'audio-bytes');
    const prepared = await prepareJob({label: 'shorts', job: job([shot('uploads/a.MP4'), shot(DEVICE)], [{kind: 'sound', path: 'uploads/tone.wav', at: 0, duration: 500, timeline: true}])}, {home});
    const serverId = await mediaId(path.join(home, '.working_dir/p1/uploads/a.MP4'));
    expect(serverId.endsWith('.mp4')).toBe(true);
    expect(prepared.projectId).toBe('p1');
    expect(prepared.recipe.version).toBe(1);
    const peak = job([shot(DEVICE)]);
    peak.look = {...peak.look, peakNormalize:true};
    const normalized = await prepareJob({label:'shorts',job:peak},{home});
    expect(normalized.recipe.version).toBe(3);
    expect(normalized.recipe.job.look.peakNormalize).toBe(true);
    expect(prepared.recipe.job.shots.map((s) => s.path)).toEqual([serverId, DEVICE]);
    expect(prepared.recipe.job.look.layers[0].path).toMatch(/^local\/[a-f0-9]{64}\.wav$/);
    expect(JSON.stringify(prepared.recipe)).not.toContain('uploads/');
    expect(prepared.media).toEqual(expect.arrayContaining([{id: serverId, source: 'server', path: 'uploads/a.MP4', bytes: 11}, {id: DEVICE, source: 'device'}]));
  });

  test('music from the server or the device becomes a content id', async () => {
    const base = await workFolder(['alice']);
    const home = path.join(base, 'alice', 'work');
    await writeFile(path.join(home, '.working_dir/p1/uploads/song.mov'), 'song-bytes');
    const server = await prepareJob({label: 'shorts', job: {...job([shot(DEVICE)]), music: {path: 'uploads/song.mov', startMs: 1500}}}, {home});
    const id = await mediaId(path.join(home, '.working_dir/p1/uploads/song.mov'));
    expect(server.recipe.job.music).toEqual({path: id, startMs: 1500});
    expect(server.media).toEqual(expect.arrayContaining([{id, source: 'server', path: 'uploads/song.mov', bytes: 10}]));
    const song = 'local/' + 'b'.repeat(64) + '.m4a';
    const device = await prepareJob({job: {...job([shot(DEVICE)]), music: {path: song, startMs: 0}}}, {home});
    expect(device.recipe.job.music).toEqual({path: song, startMs: 0});
    expect(device.media).toEqual(expect.arrayContaining([{id: song, source: 'device'}]));
    const code = (music) => prepareJob({job: {...job([shot(DEVICE)]), music}}, {home}).then(() => 'ok', (e) => [e.statusCode, e.code, e.missing]);
    expect(await code({path: 'uploads/none.mp4', startMs: 0})).toEqual([400, 'missing_media', ['uploads/none.mp4']]);
    for (const bad of [{path: 'uploads/song.wav', startMs: 0}, {path: 'local/' + 'b'.repeat(64) + '.mp3', startMs: 0}, {path: 'uploads/song.mov', startMs: -1},
      {path: 'uploads/song.mov', startMs: 0, url: 'https://evil.example'}, {path: '/Users/me/song.mov', startMs: 0}, 'uploads/song.mov', null]) {
      expect(await code(bad)).toEqual([400, 'invalid_job', undefined]);
    }
  });

  test('refuses looks that would crash the renderer', async () => {
    const base = await workFolder(['alice']);
    const home = path.join(base, 'alice', 'work');
    const field = (change) => {
      const value = job([shot(DEVICE, {cues: [{startMs: 0, endMs: 500, text: 'hi'}]})]);
      value.look.safe = {top: .1, bottom: .1, left: .05, right: .05};
      change(value);
      return prepareJob({job: value}, {home}).then(() => 'ok', (e) => [e.statusCode, e.code, e.field]);
    };
    expect(await field(() => {})).toBe('ok');
    // Each of these raised KeyError/AttributeError in agent_runtime.local_render before.
    expect(await field((j) => { delete j.look; })).toEqual([400, 'invalid_job', 'look']);
    expect(await field((j) => { delete j.look.output; })).toEqual([400, 'invalid_job', 'look.output']);
    expect(await field((j) => { j.look.output = {resolution: 720}; })).toEqual([400, 'invalid_job', 'look.output']);
    expect(await field((j) => { delete j.look.safe; })).toEqual([400, 'invalid_job', 'look.safe']);
    expect(await field((j) => { j.look.style = 'plain'; delete j.look.safe; })).toEqual([400, 'invalid_job', 'look.safe']);
    expect(await field((j) => { j.look.safe.top = .5; })).toEqual([400, 'invalid_job', 'look.safe']);
    expect(await field((j) => { j.look.layers = 'x'; })).toEqual([400, 'invalid_job', 'look.layers']);
    expect(await field((j) => { j.look.layers = [null]; })).toEqual([400, 'invalid_job', 'look.layers']);
    expect(await field((j) => { j.look.layers = [{kind: 'image', shot: 0, at: 0, duration: 100, path: DEVICE.replace('.mp4', '.png')}]; })).toEqual([400, 'invalid_job', 'look.layers.position']);
    expect(await field((j) => { j.look.style = 'plain'; j.look.story = 'x'; })).toEqual([400, 'invalid_job', 'look.story']);
    expect(await field((j) => { j.look.story = {credits: [], at: 0}; })).toEqual([400, 'invalid_job', 'look.story.credits']);
    expect(await field((j) => { j.look.story = {credits: ['a']}; })).toEqual([400, 'invalid_job', 'look.story.at']);
    expect(await field((j) => { j.look.style = 'classic'; j.shots[0].cues[0].typography = 'x'; })).toEqual([400, 'invalid_job', 'cue']);
    expect(await field((j) => { j.look.style = 'neon'; })).toEqual([400, 'invalid_job', 'look.style']);
    expect(await field((j) => { j.look.style = 'classic'; delete j.look.safe; })).toBe('ok');
  });

  test('rejects foreign paths, missing files and unknown projects', async () => {
    const base = await workFolder(['alice']);
    const home = path.join(base, 'alice', 'work');
    const code = (body) => prepareJob(body, {home}).then(() => 'ok', (e) => [e.statusCode, e.code, e.missing]);
    expect(await code({job: job([shot('../../etc/passwd.mp4')])})).toEqual([400, 'invalid_job', undefined]);
    expect(await code({job: job([shot(DEVICE)], [{kind: 'image', path: '/Users/me/secret.png'}])})).toEqual([400, 'invalid_job', undefined]);
    expect(await code({job: job([shot(DEVICE)], [{kind: 'image', path: 'https://evil.example/x.png'}])})).toEqual([400, 'invalid_job', undefined]);
    expect(await code({label: 'Bad Label', job: job([shot(DEVICE)])})).toEqual([400, 'invalid_job', undefined]);
    expect(await code({job: job([shot('uploads/none.mp4')])})).toEqual([400, 'missing_media', ['uploads/none.mp4']]);
    expect(await code({job: {...job([shot(DEVICE)]), sessionId: 'p2'}})).toEqual([404, 'project_not_found', undefined]);
    expect(await code({job: job([])})).toEqual([400, 'invalid_job', undefined]);
    expect(await code({job: job([shot(DEVICE, {zoom: 5})])})).toEqual([400, 'invalid_job', undefined]);
    expect(await code({job: job([shot(DEVICE, {grade: 'sepia'})])})).toEqual([400, 'invalid_job', undefined]);
  });

  test('takes device jobs up to the timeline cap of 5000 clips', async () => {
    const base = await workFolder(['alice']);
    const home = path.join(base, 'alice', 'work');
    const caption = 'I took my chick up to the north\n북쪽으로 내 여자를 데려갔지';
    const styled = (i) => shot(DEVICE, {id: crypto.randomUUID(), name: i + ' G', startMs: 103853, durationMs: 120, rate: 1.001, fit: false, focusX: 0.31,
      pan: {x: 0.31, y: 0.5}, zoom: 1.385, grade: 'warm', muted: true, cues: [{startMs: 0, endMs: 100, text: caption, point: {x: 0.5, y: 0.82},
        direction: {look: 'dialogue', placement: 'lower'}, typography: {face: 'bold', size: 32, leading: 117, ink: '#FFF6E8', shadow: true, outline: 0, intro: 'off', exit: false,
          marks: {text: caption, runs: [{from: 0, to: 31, ink: '#fbdd21'}, {from: 32, to: 47, scale: 88}]}}}]});
    const big = job(Array.from({length: 5000}, (_, i) => styled(i)));
    big.look = {...big.look, style: 'plain', framing: big.shots.map((s) => s.pan), fadeOutMs: 1750};
    const prepared = await prepareJob({label: 'none', job: big}, {home});
    expect(prepared.recipe.job.shots).toHaveLength(5000);
    expect(await prepareJob({job: job(Array.from({length: 5001}, () => shot(DEVICE)))}, {home}).catch((e) => e.code)).toBe('invalid_job');
  });
});

test('results keep a loopback play link and a location, never anything else', () => {
  const now = 1_000_000;
  const base = {width: 1280, height: 720, fps: 24, durationMs: 2000, bytes: 10, sha256: 'a'.repeat(64), filename: 'none-1.mp4'};
  const url = 'http://127.0.0.1:51234/r/' + 'A'.repeat(43) + '.mp4';
  expect(checkResult({...base, localUrl: url, localUntil: now + 3600_000, location: '~/Movies/Neko Studio/Film/none-1.mp4'}, now))
    .toEqual({...base, localUrl: url, localUntil: now + 3600_000, location: '~/Movies/Neko Studio/Film/none-1.mp4'});
  for (const localUrl of ['http://localhost:51234/r/' + 'A'.repeat(43) + '.mp4', 'https://evil.example/r/' + 'A'.repeat(43) + '.mp4',
    'http://127.0.0.1:51234/r/short.mp4', 'http://127.0.0.1:80/r/' + 'A'.repeat(43) + '.mp4', 'javascript:alert(1)']) {
    expect(checkResult({...base, localUrl, localUntil: now + 1000}, now)).toEqual(base);
  }
  expect(checkResult({...base, localUrl: url, localUntil: now - 1}, now)).toEqual(base);
  expect(checkResult({...base, localUrl: url, localUntil: now + 25 * 3600_000}, now)).toEqual(base);
  expect(checkResult({...base, location: 'relative/x.mp4'}, now)).toEqual(base);
  expect(checkResult({...base, location: '~/x\n.mp4'}, now)).toEqual(base);
});

test('the render scope stands alone', () => {
  expect(connectionScopes(['render'])).toEqual(['render']);
  expect(() => connectionScopes(['read', 'render'])).toThrow();
  for (const asked of [['read', 'edit'], ['read'], ['edit'], []]) expect(connectionScopes(asked)).toEqual(['read', 'edit']);
});

/** Account server routes for render jobs over a real database, with a controllable clock. */
async function setup({readDraft} = {}) {
  const base = await workFolder();
  const pg = await freshDatabase();
  cleanup.push(() => pg.drop());
  for (const id of ['alice', 'bobby']) await pg.stores.accounts.ensure(id);
  const clock = {t: Date.parse('2026-12-19T00:00:00Z')};
  const now = () => clock.t;
  const auth = createPgAuthStore(pg.db, {now});
  const renders = createPgRenderStore(pg.db, {now});
  const signed = [];
  const routes = createRenderJobs({registerSources:(account,id,ids)=>pg.stores.forAccount(account).sources.register(id,ids),readSources:(account,id)=>pg.stores.forAccount(account).sources.list(id),readDraft:readDraft??(async (account,id)=>({data:account==='alice'&&id==='p1'?{clips:[{path:DEVICE}]}:null})), renders, auth, now, claimPollMs: 50, workHome: (n) => path.join(base, n, 'work'),
    signMedia: (account, project, file) => { signed.push([account, project, file]); return `http://127.0.0.1:9/media/${account}?session=${project}&path=${encodeURIComponent(file)}`; }});
  const server = createServer((req, res) => {
    const url = new URL(req.url, ORIGIN);
    const run = url.pathname.startsWith('/api/render-device/') ? routes.device(req, res, url) : routes.browser(req, res, url, req.headers['x-account'] || 'alice');
    run.catch((e) => { console.error(e); res.statusCode = 500; res.end(); });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
  const port = server.address().port;
  async function call(route, {method = 'GET', body, token, account, origin = ORIGIN} = {}) {
    const res = await fetch('http://127.0.0.1:' + port + route, {method, headers: {...(body !== undefined ? {'content-type': 'application/json'} : {}),
      ...(token ? {authorization: 'Bearer ' + token} : {}), ...(account ? {'x-account': account} : {}), ...(method !== 'GET' && !token ? {origin} : {})},
    body: body === undefined ? undefined : JSON.stringify(body)});
    const text = await res.text();
    return {status: res.status, json: text ? JSON.parse(text) : undefined, headers: res.headers};
  }
  const grant = async (accountId, scopes) => (await auth.createGrant({accountId, clientId: 'dcr.test', clientName: 'PC ' + scopes.join('+'), userAgent: 'test',
    scopes, resource: ORIGIN + '/mcp', source: 'oauth'}));
  const upload = (account, name, data) => writeFile(path.join(base, account, 'work', '.working_dir/p1/uploads', name), data);
  return {call, grant, clock, signed, upload, auth, renders,stores:pg.stores,base};
}

describe('render job API', () => {
  it('shares browser links with MCP without names, paths or timeline writes',async()=>{
    const {call,base,stores}=await setup();
    const route='/api/render-jobs/sources',account='bobby',method='PUT',body={project:'p1',ids:[DEVICE,DEVICE]};
    expect((await call(route,{method,account,body,origin:'https://other.test'})).status).toBe(403);
    expect((await call(route,{method,account,body:{...body,ids:['/Users/x.mp4']}})).status).toBe(400);
    expect((await call(route,{method,account,body:{...body,project:'p2'}})).status).toBe(404);
    expect((await call(route,{method,account,body})).json).toEqual({added:true});
    expect((await call(route,{method,account,body})).json).toEqual({added:false});
    const {createProjectTools}=await import('./project-tools.mjs');
    const tools=createProjectTools({home:path.join(base,account,'work'),stores:stores.forAccount(account)});
    expect(await tools.call('media_list',{project_id:'p1'},{source:'mcp'})).toMatchObject({linkedSources:[DEVICE],total:0});
  });
  it('links a local original through MCP and streams it before a first edit without uploading',async()=>{
    const {call,grant,stores,base}=await setup();
    const {localMedia,registerLinked}=await import('../integrations/neko-studio-mcp-bridge/local-media.mjs');
    const {createResultServer}=await import('../integrations/neko-studio-renderer/results.mjs');
    const {resolveProject}=await import('../integrations/neko-studio-renderer/projects.mjs');
    const {createProjectTools}=await import('./project-tools.mjs');
    const p={home:base}, root=path.join(base,'originals'), file=path.join(root,'Sources','clip.mp4');
    const link=(action,selected)=>localMedia(p,{project_id:'p1',action},async()=>selected);
    await link('init',root);
    await writeFile(file,'example-original');
    const tools=createProjectTools({home:path.join(base,'bobby','work'),stores:stores.forAccount('bobby')});
    const linked=await link('link',file);
    const result=await registerLinked(linked,'p1',async msg=>{
      expect(Object.keys(msg.arguments).sort()).toEqual(['contentId','project_id']);
      const data=await tools.call(msg.name,msg.arguments,{source:'mcp'});
      return [{result:{structuredContent:data}}];
    });
    expect(result.registered).toBe(true);
    const uncertain=await registerLinked(linked,'p1',async()=>{throw Error('connection lost')});
    expect(uncertain).toMatchObject({registered:null,contentId:linked.contentId});
    const route='/api/render-jobs/sources',account='bobby';
    const {ids}=(await call(route+'?project=p1',{account})).json;
    expect(ids).toEqual([linked.contentId]);
    const pc=await grant(account,['render']);
    const srv=createResultServer({origin:ORIGIN});
    await srv.start();cleanup.push(()=>srv.close());
    const pending=call(route,{account,method:'POST',body:{project:'p1',ids}});
    const claim=await call('/api/render-device/claim',{method:'POST',body:{wait:2,sourcePort:srv.port},token:pc.tokens.access_token});
    const source=claim.json.sources;
    srv.grantSources(source,(await resolveProject(p,source.projectId,[])).folders);
    const {token,port}=(await pending).json;
    const host='http://127.0.0.1:'+port, key=ids[0].slice(6);
    const lease=await fetch(host+'/source/'+token+'/'+key+'?stream=1',{headers:{origin:ORIGIN}});
    expect(lease.status).toBe(204);
    const response=await fetch(host+'/stream/'+lease.headers.get('X-Source-Stream')+'/'+key,{headers:{origin:ORIGIN,range:'bytes=0-6'}});
    expect(response.status).toBe(206);
    expect(await response.text()).toBe('example');
    expect((await stores.forAccount(account).edits('timeline').read('p1')).revision).toBe(0);
  });
  it('grants only registered sources before any timeline exists',async()=>{
    const {call,grant,stores}=await setup();
    const route='/api/render-jobs/sources';
    await stores.forAccount('bobby').sources.register('p1',DEVICE);
    expect((await call(route+'?project=p1',{account:'bobby'})).json.ids).toEqual([DEVICE]);
    expect((await call(route+'?project=p1',{account:'alice'})).json.ids).toEqual([]);
    expect((await call(route+'?project=p2',{account:'bobby'})).status).toBe(404);
    const pc=await grant('bobby',['render']);
    const pending=call(route,{method:'POST',account:'bobby',body:{project:'p1',ids:[DEVICE,'local/'+'c'.repeat(64)+'.mp4']}});
    const result=await call('/api/render-device/claim',{method:'POST',body:{wait:2,sourcePort:53210},token:pc.tokens.access_token});
    expect(result.json.sources.ids).toEqual([DEVICE]);
    expect((await pending).json.ids).toEqual([DEVICE]);
  });
  it('rendezvous requires same origin, saved IDs and the matching render account', async () => {
    const {call,grant}=await setup();
    const pc=await grant('alice',['render']), other=await grant('bobby',['render']);
    const route='/api/render-jobs/sources', method='POST';
    const ids=[DEVICE,'local/'+'b'.repeat(64)+'.mp4','../x'];
    const body={project:'p1',ids};
    expect((await call(route,{method,body,origin:'https://other.test'})).status).toBe(403);
    expect((await call(route,{method,body:{...body,project:'unknown'}})).status).toBe(404);
    expect((await call(route,{method,body:{...body,ids:ids.slice(1)}})).status).toBe(204);
    const claim=(device,wait)=>call('/api/render-device/claim',{method,body:{wait,sourcePort:53210},token:device.tokens.access_token});
    const pending=call(route,{method,body});
    expect((await claim(other,0)).status).toBe(204);
    const result=await claim(pc,2);
    expect(result.json.sources.projectId).toBe(body.project);
    expect(result.json.sources.ids).toEqual([DEVICE]);
    expect((await pending).json).toEqual({port:53210,token:result.json.sources.token,ids:[DEVICE]});
    expect((await claim(pc,0)).status).toBe(204);
  });
  it('connects the footage of a cut that has a text layer or a drawn shape, which have no source file', async () => {
    const overlays=[{lane:5,path:'',at:0,duration:1000,sourceMs:0,x:50,y:50,size:40,opacity:100,label:'Look here'},
      {lane:4,path:'',at:0,duration:1000,sourceMs:0,x:50,y:50,size:20,opacity:100,shape:{kind:'arrow'}}];
    const draft={version:1,heading:'',overlays,clips:[{id:'a',path:DEVICE,name:'a',startMs:0,durationMs:2000,fit:true,focusX:.5,cues:[]}]};
    const {call,grant}=await setup({readDraft:async()=>({revision:3,data:draft})});
    const pc=await grant('alice',['render']);
    const pending=call('/api/render-jobs/sources',{method:'POST',body:{project:'p1',ids:[DEVICE]}});
    const claimed=await call('/api/render-device/claim',{method:'POST',body:{wait:2,sourcePort:53210},token:pc.tokens.access_token});
    expect(claimed.json.sources.ids).toEqual([DEVICE]);
    expect((await pending).json.ids).toEqual([DEVICE]);
  });
  it('tells the render PC which saved revision a job shows, only when that is proven', async () => {
    const output = {fps: 30, resolution: 720, quality: 'high'};
    const draft = {version: 1, heading: '', overlays: [], clips: [{id: 'a', path: DEVICE, name: 'a', startMs: 0, durationMs: 2000, fit: true, focusX: .5, cues: []}]};
    const {call, grant} = await setup({readDraft: async () => ({revision: 5, data: draft})});
    const pc = await grant('alice', ['render']);
    const sent = async (edited) => {
      const body = {label: 'none', job: makeJob('p1', edited, 'none', output), origin: {edit: editDigest(edited, output)}, timelineRevision: 9};
      const made = await call('/api/render-jobs', {method: 'POST', body});
      expect(made.status).toBe(201);
      const {recipe, id} = (await call('/api/render-device/claim', {method: 'POST', body: {}, token: pc.tokens.access_token})).json.job;
      await call('/api/render-jobs/' + id + '/cancel', {method: 'POST'});
      return recipe;
    };
    expect(await sent(draft)).toMatchObject({version: 1, timelineRevision: 5});
    expect(await sent({...draft, heading: 'Not saved yet'})).not.toHaveProperty('timelineRevision');
  });
  it('queues a job, hands it to the render PC of the same account only, and records the result', async () => {
    const {call, grant, signed, upload} = await setup();
    await upload('alice', 'a.mp4', 'server-video');
    const pc = await grant('alice', ['render']);
    const mcp = await grant('alice', ['read', 'edit']);
    const other = await grant('bobby', ['render']);
    expect((await call('/api/render-jobs')).json).toMatchObject({online: false, devices: [], jobs: []});

    // Only render grants pull jobs; read/edit MCP grants are refused.
    expect((await call('/api/render-device/claim', {method: 'POST', body: {}, token: mcp.tokens.access_token})).status).toBe(403);
    expect((await call('/api/render-device/claim', {method: 'POST', body: {}})).status).toBe(401);
    expect((await call('/api/render-device/claim', {method: 'POST', body: {}, token: 'nka_' + '0'.repeat(64)})).status).toBe(401);
    expect((await call('/api/render-device/claim', {method: 'POST', body: {}, token: pc.tokens.access_token})).status).toBe(204);

    // Browser create needs the same origin.
    expect((await call('/api/render-jobs', {method: 'POST', body: {label: 'shorts', job: job([shot('uploads/a.mp4'), shot(DEVICE)])}, origin: 'http://evil.test'})).status).toBe(403);
    const created = await call('/api/render-jobs', {method: 'POST', body: {label: 'shorts', job: job([shot('uploads/a.mp4'), shot(DEVICE)])}});
    expect(created.status).toBe(201);
    expect(created.json.job).toMatchObject({projectId: 'p1', label: 'shorts', status: 'queued'});
    expect(JSON.stringify(created.json)).not.toContain('recipe');

    // Another account's PC sees nothing.
    expect((await call('/api/render-device/claim', {method: 'POST', body: {}, token: other.tokens.access_token})).status).toBe(204);
    const claimed = await call('/api/render-device/claim', {method: 'POST', body: {version: '1.0.0', platform: 'darwin-arm64'}, token: pc.tokens.access_token});
    expect(claimed.status).toBe(200);
    const j = claimed.json.job;
    expect(j).toMatchObject({id: created.json.job.id, projectId: 'p1', projectName: 'My film / 1', label: 'shorts', leaseMs: RENDER_LEASE_MS});
    expect(JSON.stringify(j.recipe)).not.toContain('uploads/');
    const server = j.media.find((m) => m.url);
    expect(server).toMatchObject({bytes: 12});
    expect(j.media.find((m) => !m.url)).toEqual({id: DEVICE});
    expect(signed).toEqual([['alice', 'p1', 'uploads/a.mp4']]);

    const listed = await call('/api/render-jobs?project=p1');
    expect(listed.json.online).toBe(true);
    expect(listed.json.devices).toMatchObject([{id: pc.grant.id, name: 'PC render', platform: 'darwin-arm64', online: true, busy: true}]);
    expect((await call('/api/render-jobs', {account: 'bobby'})).json.jobs).toEqual([]);

    // Progress, scoped to the holder.
    const hb = (token, body = {}) => call(`/api/render-device/jobs/${j.id}/heartbeat`, {method: 'POST', body, token});
    expect((await hb(other.tokens.access_token)).status).toBe(404);
    expect((await hb(pc.tokens.access_token, {stage: 'render', done: 1, total: 2})).json).toEqual({status: 'rendering', leaseMs: RENDER_LEASE_MS});
    expect((await call('/api/render-jobs')).json.jobs[0]).toMatchObject({status: 'rendering', stage: 'render', done: 1, total: 2});
    expect((await call(`/api/render-device/jobs/${j.id}/media`, {method: 'POST', body: {}, token: pc.tokens.access_token})).json.media).toHaveLength(2);

    // Result: metadata only, validated.
    const complete = (body) => call(`/api/render-device/jobs/${j.id}/complete`, {method: 'POST', body, token: pc.tokens.access_token});
    const result = {width: 720, height: 1280, fps: 24, durationMs: 2000, bytes: 1234, sha256: 'b'.repeat(64), filename: 'shorts-20261219-000000.mp4'};
    expect((await complete({...result, filename: '../../evil.mp4'})).status).toBe(400);
    expect((await complete({...result, sha256: 'xyz'})).status).toBe(400);
    expect((await complete(result)).json).toEqual({status: 'done'});
    expect((await complete(result)).status).toBe(409);
    expect((await call('/api/render-jobs')).json.jobs[0]).toMatchObject({status: 'done', result, done: 2});
  });

  it('cancels, fails with a filtered missing list, requeues lost jobs and caps open jobs', async () => {
    const {call, grant, clock, auth} = await setup();
    const pc = await grant('alice', ['render']);
    const pc2 = await grant('alice', ['render']);
    const create = () => call('/api/render-jobs', {method: 'POST', body: {label: 'reels', job: job([shot(DEVICE)])}});
    const claim = (g) => call('/api/render-device/claim', {method: 'POST', body: {}, token: g.tokens.access_token});

    // Cancel while rendering: the next heartbeat tells the PC to stop.
    const a = (await create()).json.job;
    expect((await claim(pc)).json.job.id).toBe(a.id);
    expect((await call(`/api/render-jobs/${a.id}/cancel`, {method: 'POST', account: 'bobby'})).status).toBe(404);
    expect((await call(`/api/render-jobs/${a.id}/cancel`, {method: 'POST'})).json.job.status).toBe('canceled');
    expect((await call(`/api/render-device/jobs/${a.id}/heartbeat`, {method: 'POST', body: {}, token: pc.tokens.access_token})).json).toEqual({status: 'canceled'});

    // Failure with missing media: only ids of this job are kept.
    const b = (await create()).json.job;
    expect((await claim(pc)).json.job.id).toBe(b.id);
    const failed = await call(`/api/render-device/jobs/${b.id}/fail`, {method: 'POST', token: pc.tokens.access_token,
      body: {code: 'missing_media', message: 'Not found', missing: [DEVICE, 'local/' + 'c'.repeat(64) + '.mp4', '/etc/passwd']}});
    expect(failed.json).toEqual({status: 'failed'});
    expect((await call('/api/render-jobs')).json.jobs.find((x) => x.id === b.id)).toMatchObject({status: 'failed', error: 'missing_media: Not found', missing: [DEVICE]});

    // A PC that stops sending heartbeats loses the job after the lease; another PC gets it.
    const c = (await create()).json.job;
    expect((await claim(pc)).json.job.id).toBe(c.id);
    expect((await claim(pc2)).status).toBe(204);
    clock.t += RENDER_LEASE_MS + 1;
    expect((await claim(pc2)).json.job.id).toBe(c.id);
    expect((await call(`/api/render-device/jobs/${c.id}/heartbeat`, {method: 'POST', body: {}, token: pc.tokens.access_token})).status).toBe(404);
    // After MAX_ATTEMPTS lost leases the job fails instead of looping.
    for (let i = 2; i < MAX_ATTEMPTS; i++) { clock.t += RENDER_LEASE_MS + 1; expect((await claim(pc)).json.job.id).toBe(c.id); }
    clock.t += RENDER_LEASE_MS + 1;
    expect((await claim(pc2)).status).toBe(204);
    expect((await call('/api/render-jobs')).json.jobs.find((x) => x.id === c.id)).toMatchObject({status: 'failed', error: 'device_lost'});

    // A restarted PC gives back what it held before taking the next job.
    const d = (await create()).json.job;
    expect((await claim(pc)).json.job.id).toBe(d.id);
    expect((await claim(pc)).json.job.id).toBe(d.id);

    // Revoked PCs are refused right away.
    await auth.revokeGrant('alice', pc.grant.id);
    expect((await claim(pc)).status).toBe(401);
    expect((await call('/api/render-jobs')).json.devices.map((x) => x.id)).toEqual([pc2.grant.id]);

    // Open-job cap per account.
    const open = (await call('/api/render-jobs')).json.jobs.filter((x) => ['queued', 'claimed', 'rendering'].includes(x.status)).length;
    for (let i = open; i < MAX_OPEN_JOBS; i++) expect((await create()).status).toBe(201);
    expect((await create()).json).toEqual({error: 'too_many_jobs'});
  });

  it('long-polls until a job arrives', async () => {
    const {call, grant} = await setup();
    const pc = await grant('alice', ['render']);
    const waiting = call('/api/render-device/claim', {method: 'POST', body: {wait: 5}, token: pc.tokens.access_token});
    await new Promise((r) => setTimeout(r, 150));
    const created = (await call('/api/render-jobs', {method: 'POST', body: {label: 'none', job: job([shot(DEVICE)])}})).json.job;
    const started = Date.now();
    const claimed = await waiting;
    expect(claimed.status).toBe(200);
    expect(claimed.json.job.id).toBe(created.id);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
