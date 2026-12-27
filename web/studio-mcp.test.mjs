import {afterEach, describe, expect, it} from 'vitest';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {redactSettings, writeSettingsSummary} from './settings-summary.mjs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {createConversationStore} from './conversation-store.mjs';
import {core as coreSkills} from './production-skills.mjs';
import {checkArguments, createProjectTools, mediaIdFor, TOOL_DEFINITIONS} from './project-tools.mjs';
import {createStudioMcp} from './studio-mcp.mjs';
import {freshDatabase, testDatabaseUrl} from './test/pg.mjs';
import {canDecode, dropFilms, film} from './test/core-fixture.mjs';

const cleanup = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

export const TIMELINE = {version: 1, heading: 'First cut', clips: [
  {id: 'c1', path: 'uploads/a.mp4', startMs: 0, durationMs: 4000, cues: [{text: 'hello', startMs: 0, endMs: 1000}]},
  {id: 'c2', path: 'uploads/b.mp4', startMs: 4000, durationMs: 3000, cues: []},
]};

/** Project index on disk plus a fresh PostgreSQL database with account `alice`. */
export async function fakeAccount(projects = ['p1', 'p2']) {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-mcp-'));
  cleanup.push(() => rm(base, {recursive: true, force: true}));
  const work = path.join(base, 'alice', 'work');
  await mkdir(path.join(work, '.vimax'), {recursive: true});
  const sessions = Object.fromEntries(projects.map((id, i) => [id, {session_id: id, project_name: 'Project ' + id,
    updated_at: '2026-12-0' + (i + 1), created_at: '2026-12-01'}]));
  await writeFile(path.join(work, '.vimax', 'sessions.json'), JSON.stringify({sessions}));
  const pg = await freshDatabase();
  cleanup.push(() => pg.drop());
  for (const id of ['alice', 'bobby']) await pg.stores.accounts.ensure(id);
  const stores = pg.stores.forAccount('alice');
  await stores.edits('timeline').save('p1', 0, TIMELINE);
  return {base, work, pg, stores};
}

describe.skipIf(!testDatabaseUrl)('project tools', () => {
  it('registers a project-scoped device id without a timeline or a server upload',async()=>{
    const {work,stores,pg}=await fakeAccount();
    const tools=createProjectTools({home:work,stores});
    const args={project_id:'p2',contentId:'local/'+'e'.repeat(64)+'.mp4'};
    const register=(ctx,data=args)=>tools.call('project_source_register',data,ctx);
    expect((await register(editor,{...args,project_id:'p9'})).status).toBe('not_found');
    expect((await register(editor,{...args,contentId:'/Users/a.mov'})).status).toBe('invalid');
    expect((await register(editor)).status).toBe('saved');
    expect((await register(editor)).status).toBe('unchanged');
    expect(await tools.call('media_list',{project_id:'p2'},reader)).toMatchObject({total:0,linkedSources:[args.contentId]});
    expect((await tools.call('timeline_read',{project_id:'p2'},reader)).revision).toBe(0);
    for(const source of ['mcp','studio']){
      const result=await tools.call('project_read',{project_id:'p2',include_progress:true},{...reader,source});
      expect(result.progress).toMatchObject({flexible:true,sources:'registered',cut:'none',screening:'none'});
    }
    expect(await pg.stores.forAccount('bobby').sources.list('p2')).toEqual([]);
    expect(await stores.sources.list('p1')).toEqual([]);
  });
  it('directs dialogue atomically, round-trips editor changes and protects locks', async()=>{
    const {work,stores}=await fakeAccount();
    const tools=createProjectTools({home:work,stores});
    const ctx={author:'PD',source:'mcp'};
    const read=()=>tools.call('timeline_read',{project_id:'p1',detail:'full'},ctx);
    const edit=(lines,revision=1,dry_run=false)=>tools.call('timeline_edit',
      {project_id:'p1',operation:'caption_direct',lines,revision,dry_run},ctx);
    const line={clip_id:'c1',cue_index:0,text:'🎞 한마디',profile:'beat',end_ms:900,
      spans:[{from:2,to:5,scale:125,ink:'#ffcf55'}]};
    const add={clip_id:'c1',text:'그래?',start_ms:900,end_ms:1600,profile:'question'};
    for(const bad of [{...add,start_ms:899},{...add,end_ms:4100},{...add,style:{ink:'bad'}},
      {...add,point:{x:0,y:1.5}},{...add,style:{size:29}},{...add,clip_id:'missing'},
      {...add,spans:[{from:0,to:4,ink:'#ffffff'}]},line]){
      expect((await edit([line,bad])).status).toBe('invalid');
    }
    expect(await edit([line,add],1,true)).toMatchObject({status:'valid',revision:1});
    expect((await read()).clips[0].cues[0].text).toBe('hello');
    expect(await edit([line,add])).toMatchObject({status:'saved',revision:2});
    const view=await read();
    expect(view.clips[0].cues).toMatchObject([
      {direction:{placement:'middle'},typography:{face:'dohyeon',marks:{text:line.text,runs:line.spans}}},
      {text:'그래?',typography:{ink:'#ffdc79'}}]);
    const db=stores.edits('timeline'),{data}=await db.read('p1');
    data.clips[0].cues[0].styleLocked=true;
    data.clips[0].cues[1].typography.face='gaegu';
    await db.save('p1',2,data);
    expect((await edit([line],2)).status).toBe('conflict');
    const move={clip_id:'c1',cue_index:1,point:{x:.4,y:.7},style:{outline:3}};
    expect((await edit([move,line],3)).status).toBe('invalid');
    expect(await edit([move],3)).toMatchObject({status:'saved',revision:4});
    expect((await read()).clips[0].cues[1]).toMatchObject({point:move.point,typography:{face:'gaegu',outline:3}});
  });

  it('reads every project, checks revisions and restores as a new save', async () => {
    const {work, stores} = await fakeAccount();
    const tools = createProjectTools({home: work, stores});
    expect((await tools.call('projects_list', {}, reader)).projects.map((p) => [p.id, p.revision])).toEqual([['p2', 0], ['p1', 1]]);
    expect(await tools.call('project_read', {project_id: 'p9'}, reader)).toEqual({status: 'not_found'});
    expect(await tools.call('timeline_read', {project_id: 'p2'}, reader)).toEqual({status: 'not_shared', revision: 0});
    const timeline = await tools.call('timeline_read', {project_id: 'p1'}, reader);
    expect(timeline.review_brief).toBeUndefined();
    for(const role of ['editor','designer','writer','sound','art_director','researcher'])expect(await tools.call('timeline_read',{project_id:'p1',review_role:role,review_query:'type'},{...reader,source:'mcp'}))
      .toMatchObject({review_brief:{role,execution:'client_only',read_only:true,revision:timeline.revision}});
    expect(timeline).toMatchObject({status: 'ok', revision: 1, heading: 'First cut'});
    expect(JSON.stringify(timeline)).not.toContain('uploads/');

    const edit = {project_id: 'p1', revision: 1, operation: 'caption', clip_id: 'c1', cue_index: 0, text: 'hi there'};
    expect((await tools.call('timeline_edit', {...edit, extra: 1}, editor)).status).toBe('invalid');
    expect((await tools.call('timeline_edit', {...edit, cue_index: -1}, editor)).status).toBe('invalid');
    expect((await tools.call('timeline_edit', {...edit, clip_id: 'missing'}, editor)).status).toBe('invalid');
    expect(await tools.call('timeline_edit', edit, editor)).toMatchObject({status: 'saved', operation: 'caption', revisionBefore: 1, revision: 2,checks:{revision:2,scope:'timeline_only',audio:'not_checked'}});
    // `confirmed` is still accepted (and ignored) for older clients.
    expect(await tools.call('timeline_edit', {...edit, confirmed: true}, editor)).toEqual({status: 'conflict', revision: 2});
    expect((await tools.call('timeline_read', {project_id: 'p1'}, reader)).clips[0].cues[0].text).toBe('hi there');

    expect(await tools.call('conversation_append', {project_id: 'p1', text: '컷 2는 유지', kind: 'decision'}, editor)).toMatchObject({status: 'saved'});
    const thread = await tools.call('conversation_read', {project_id: 'p1'}, reader);
    expect(thread.messages).toEqual([expect.objectContaining({role: 'note', author: 'Editor', text: '컷 2는 유지'})]);

    expect(await tools.restoreTimeline('p1', 1)).toMatchObject({status: 'saved', restoredFrom: 1, revisionBefore: 2, revision: 3});
    expect((await tools.call('timeline_read', {project_id: 'p1'}, reader)).clips[0].cues[0].text).toBe('hello');
    expect((await stores.edits('timeline').readRevision('p1', 2)).data.clips[0].cues[0].text).toBe('hi there');
  });
});

describe.skipIf(!testDatabaseUrl)('MCP endpoint', () => {
  async function serve({base, pg}, options = {}) {
    const mcp = createStudioMcp({...options, auth: pg.stores.auth, storesFor: (n) => pg.stores.forAccount(n), workHome: (n) => path.join(base, n, 'work'), secretKey: randomBytes(32)});
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://alice.localhost');
      const run = url.pathname === '/mcp' ? mcp.handlePublic(req, res, url) : mcp.manage(req, res, url, req.headers['x-account'] || 'alice');
      run.catch(() => { res.statusCode = 500; res.end(); });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(async () => { mcp.close(); server.close(); });
    const port = server.address().port;
    const call = async (route, {method = 'POST', body, token, headers = {}} = {}) => {
      const res = await fetch('http://127.0.0.1:' + port + route, {method,
        headers: {'content-type': 'application/json', ...(token ? {authorization: 'Bearer ' + token} : {}), ...headers},
        body: body === undefined ? undefined : JSON.stringify(body)});
      const text = await res.text();
      return {status: res.status, json: text ? JSON.parse(text) : undefined, headers: res.headers};
    };
    return call;
  }
  const rpc = (id, method, params) => ({jsonrpc: '2.0', id, method, ...(params ? {params} : {})});

  it('hands off a directed scene between two independent MCP connections without model keys',async()=>{
    const account=await fakeAccount(),call=await serve(account);
    async function client(name){
      const {access_token:token}=(await call('/api/mcp-connections',{body:{name},headers:{origin:'http://alice.localhost'}})).json;
      let seq=0;
      return async(tool,args={})=>(await call('/mcp',{token,body:rpc(++seq,'tools/call',{name:tool,arguments:{project_id:'p1',...args}})})).json.result.structuredContent;
    }
    const a=await client('Director');
    expect((await a('skills_list')).skills.map(s=>s.id).sort()).toEqual(Object.keys(coreSkills).sort());
    const patch={scope:'personal',action:'patch',key:'dialogue',revision:0,patch:{guidance:'반전은 한 호흡 뒤에'}};
    expect(await a('skills_update',patch)).toMatchObject({status:'saved',revision:1});
    expect(await a('skills_update',patch)).toMatchObject({status:'conflict',revision:1});
    expect(await a('skills_update',{...patch,scope:'project',patch:{guidance:'이 장면은 짧게'}})).toMatchObject({status:'saved'});
    const brief=await a('skills_resolve',{intent:'대사 자막',ids:['dialogue','typography']});
    expect(brief.skills[0]).toMatchObject({personal:patch.patch.guidance,project:'이 장면은 짧게'});
    const lines=[{clip_id:'c1',cue_index:0,text:'사실은…',end_ms:1200,profile:'dialogue'},
      {clip_id:'c1',text:'내가 했어',start_ms:1650,end_ms:3000,profile:'beat',spans:[{from:0,to:2,scale:125}]}];
    const edit={revision:brief.revision,operation:'caption_direct',lines};
    expect(await a('timeline_edit',{...edit,dry_run:true})).toMatchObject({status:'valid',captionAudit:{cueCount:expect.any(Number)}});
    expect(await a('timeline_edit',edit)).toMatchObject({revision:2,status:'saved'});
    await a('conversation_append',{kind:'decision',text:'첫 고백은 한 호흡 뒤에'});
    const b=await client('Second editor');
    const handoff=await b('skills_resolve',{intent:'자막',clip_ids:['c1'],include_decisions:true});
    expect(handoff.clips).toMatchObject([{id:'c1',outputStartMs:0}]);
    expect(JSON.stringify(handoff)).not.toContain('uploads/');
    expect(handoff.decisions[0].text).toBe('첫 고백은 한 호흡 뒤에');
    expect(handoff.screening).toMatchObject({phase:'unplanned',review_revision:0,audit:{requiresPlayback:true,cueCount:2}});
    const plan={title:'인사',goal:'어색함',scenes:[{id:'door',seconds:7,intent:'반응'}]};
    let editRevision=2;
    const record=(review_revision,action,fields={})=>a('screening_record',{revision:editRevision,review_revision,action,note:'screen',...fields});
    expect(await record(0,'submit',{plan})).toMatchObject({status:'saved',phase:'review'});
    const draftEdit=await b('timeline_edit',{operation:'title',text:'Draft',revision:2});
    expect(draftEdit).toMatchObject({status:'saved',revision:3});
    editRevision=draftEdit.revision;
    expect((await b('skills_resolve',{intent:'review'})).screening).toMatchObject({phase:'review',review_revision:1});
    expect(await b('timeline_edit',{operation:'title',text:'Stale',revision:2})).toMatchObject({status:'conflict',revision:3});
    const print={hash:'a'.repeat(64),seconds:7,output:{fps:30,resolution:1080,quality:'standard'}};
    expect(await record(1,'attach',{print})).toMatchObject({phase:'screening'});
    const findings=[{id:'door',verdict:'pass',role:'text',at:1,note:'checked'}];
    const review={print_hash:print.hash,findings,used_skills:['dialogue']};
    expect((await record(2,'review',{...review,used_skills:['fake'],findings:[{...findings[0],verdict:'hold'}]})).status).toBe('invalid');
    expect((await record(2,'review',review)).status).toBe('invalid');
    expect(await record(2,'review',{...review,findings:[{...findings[0],verdict:'revise'}]})).toMatchObject({phase:'revise'});
    const retest=await b('skills_resolve',{intent:'review'});
    expect(retest.screening.learning.open[0]).toMatchObject({role:'text',revision:3});
    expect(retest.skillTrace.selected.map(s=>s.id)).toContain('dialogue');
    // Nobody has to edit first. Watching the same cut again is recorded, says so, and settles nothing.
    const evidence={title_promise:'payoff',scene_continuity:'cut',reading_and_placement:'read',exit_and_reaction:'pause'};
    const again={phase:'screening',status:'saved',note:expect.stringMatching(/stay open/)},open=async()=>(await b('skills_resolve',{intent:'review'})).screening.learning.openCount;
    expect(await record(3,'attach',{print})).toMatchObject(again);
    expect(await record(4,'review',{...review,evidence})).toMatchObject({phase:'screening'});
    expect(await open()).toBe(1);
    expect(await record(5,'review',{...review,findings:[{...findings[0],verdict:'revise'}]})).toMatchObject({phase:'revise'});
    // Straight on, without attaching it once more. A pass still needs what was seen and heard.
    expect((await record(6,'review',review)).reason).toMatch(/Playback evidence/);
    expect(await record(6,'review',{...review,evidence})).toMatchObject(again);
    expect(await record(7,'review',{...review,findings:[{...findings[0],verdict:'revise'}]})).toMatchObject({phase:'revise'});
    print.hash='d'.repeat(64);
    expect(await record(8,'attach',{print})).toMatchObject(again);
    expect(await open()).toBe(1);
    print.hash='b'.repeat(64);
    const fixed=await b('timeline_edit',{operation:'title',text:'New',revision:editRevision});
    expect(fixed.status).toBe('saved');
    editRevision=fixed.revision;
    expect(await record(9,'attach',{print})).toMatchObject({phase:'screening'});
    expect(await record(10,'review',{...review,print_hash:print.hash,evidence,findings:[{...findings[0],role:'direction'}]})).toMatchObject({phase:'screening'});
    const stillOpen=await b('skills_resolve',{intent:'review'});
    expect(stillOpen.screening).toMatchObject({phase:'screening',learning:{openCount:1,candidates:[]}});
    expect(await record(11,'review',{...review,print_hash:print.hash,evidence})).toMatchObject({phase:'verified'});
    const verified=await b('skills_resolve',{intent:'review'});
    expect(verified.screening.phase).toBe('verified');
    expect(verified.checks).toMatchObject({revision:editRevision,playback:'not_checked'});
    expect(verified.skillTrace.revision).toBe(editRevision);
    expect(verified.screening.learning.reportedHistory.at(-1).reported).toEqual([{id:'dialogue',version:4,hash:expect.stringMatching(/^[a-f0-9]{12}$/)}]);
    expect(verified.screening.learning.candidates[0]).toMatchObject({current:true,status:'comparison_only',before:{revision:3},after:{revision:editRevision}});
    expect((await record(12,'finish')).status).toBe('invalid');
    const project=await b('project_read',{intent:'대사'});
    expect(project.brief.skills[0].personal).toBe(patch.patch.guidance);
    expect((await b('timeline_read',{detail:'full'})).clips[0].cues[1]).toMatchObject({text:'내가 했어',direction:{placement:'middle'}});
    // Every connection reads the account-wide layer and any project.
    expect((await b('skills_history',{scope:'personal'})).history).toHaveLength(1);
    expect((await b('skills_list',{project_id:'p2'})).status).toBe('ok');
    expect((await b('skills_history',{scope:'project'})).history).toHaveLength(1);
    expect(await b('skills_update',{scope:'project',key:'dialogue',action:'restore',target:1,revision:1})).toMatchObject({revision:2});
    expect((await b('skills_resolve',{intent:'대사'})).skills[0].project).toBeUndefined();
    expect((await account.pg.stores.forAccount('bobby').skills().read('p1')).personal.rules).toEqual({});
  });

  it('keeps an idea sheet from before the cut to a reaction on one row, over the endpoint',async()=>{
    const call=await serve(await fakeAccount()),origin={origin:'http://alice.localhost'},A='local/'+'a'.repeat(64)+'.mp4';
    const token=(await call('/api/mcp-connections',{body:{name:'Agent'},headers:origin})).json.access_token;
    let seq=0;
    const use=async(name,args={})=>{
      const reply=(await call('/mcp',{token,body:rpc(++seq,'tools/call',{name,arguments:{project_id:'p2',...args}})})).json.result.structuredContent;
      return reply;
    };
    expect((await use('design_read')).design).toBeNull();
    expect((await use('project_source_register',{contentId:A})).status).toBe('saved');
    const notes=[['door',10_000,'문이 이미 열려 있다'],['chair',40_000,'의자가 혼자 움직인다'],['scream',60_000,'비명을 지른다']];
    expect((await use('source_record',{revision:0,items:notes.map(([id,start_ms,text])=>({id,kind:'observation',channel:'image',source_id:A,start_ms,end_ms:start_ms+6000,evidence:'watched',text}))})).status).toBe('saved');
    const {intent}=(await use('project_read',{include_progress:true})).work_state.offers;
    expect(intent).toMatchObject({tool:'design_save',arguments:{revision:0}});
    const beat=([id,start_ms,situation],viewer,kind)=>({id,state:'observed',situation,source:{source_id:A,start_ms,end_ms:start_ms+6000,evidence:'watched'},viewer,devices:[{kind}]});
    const design={starting_point:'footage',promise:'문 뒤에 뭐가 있나',runtime_s:20,captions:{policy:'where_needed'},asks:[{id:'q1',q:'비명을 앞에 둘까요?'}],
      beats:[beat(notes[0],'문이 열려 있던 것을 놓친다','replay'),beat(notes[1],'구석의 의자를 못 본다','arrow'),beat(notes[2],'소리가 크다','notice')]};
    expect(await use('design_save',{revision:0,design,say:'문 하나로 20초. 비명은 마지막에.'})).toMatchObject({status:'saved',revision:1,message_id:expect.any(Number)});
    const before=await use('design_read');
    expect(before).toMatchObject({revision:1,design,captions:{policy:'where_needed'},open_asks:['q1']});
    expect(before).not.toHaveProperty('not_in_cut');
    const cut=await use('timeline_import',{revision:0,timeline:{heading:'',clips:[{id:'one',contentId:A,startMs:8000,durationMs:9000,cues:[{text:'어?',startMs:0,endMs:900}]},
      {id:'two',contentId:A,startMs:38_000,durationMs:9000,cues:[]},{id:'extra',contentId:A,startMs:90_000,durationMs:2000,cues:[]}]}});
    expect(cut.status).toBe('saved');
    expect(cut.work_state.stages.find(s=>s.stage==='intent').detail).toContain('sheet r1 · 3 beats, 1 not in the cut · captions: only where needed, the cut has 1 · 1 question open');
    expect(await use('design_read')).toMatchObject({timeline_revision:1,link:[{beat:'door',in_cut:[{clip_id:'one',out_ms:2000,ms:6000}]},{beat:'chair',in_cut:[{clip_id:'two',out_ms:11_000,ms:6000}]},{beat:'scream',in_cut:[]}],
      not_in_cut:['scream'],cut_without_beat:[{clip_id:'extra',out_ms:18_000,ms:2000}],captions:{policy:'where_needed',cues:1,per_minute:3}});
    expect(await use('design_save',{revision:1,patch:{beats:[{id:'chair',reaction:{what:'change',text:'화살표 말고 확대'}}],top:{answers:[{ask:'q1',text:'아니, 마지막에'}]}}})).toMatchObject({status:'saved',revision:2});
    const after=await use('design_read');
    expect(after.design.beats[1].reaction).toEqual({what:'change',text:'화살표 말고 확대',by:'told',at:expect.any(String)});
    expect(after.design.beats[0]).toEqual(design.beats[0]);
    expect(after).not.toHaveProperty('open_asks');
    expect((await use('conversation_read')).messages.at(-1)).toMatchObject({stage:'proposal',sheet:1});
  });

  it('handles initialize, tools/list and tools/call for every agent connection, and stops after revoke', async () => {
    const call = await serve(await fakeAccount());
    const origin = {origin: 'http://alice.localhost'};
    expect((await call('/api/mcp-connections', {body: {name: 'x'}, headers: {origin: 'http://evil.localhost'}})).status).toBe(403);
    const issue = async (body) => {
      const made = (await call('/api/mcp-connections', {body, headers: origin})).json;
      return {...made, token: made.access_token};
    };
    const reader = await issue({name: 'Neko Agent'});
    const editor = await issue({name: 'Codex'});
    expect(reader.endpoint).toBe('http://alice.localhost/mcp');
    const listed = (await call('/api/mcp-connections', {method: 'GET'})).json.devices;
    expect(listed.map((c) => c.clientName).sort()).toEqual(['Codex', 'Neko Agent']);
    expect(JSON.stringify(listed)).not.toContain(reader.token);

    expect((await call('/mcp', {body: rpc(1, 'initialize')})).status).toBe(401);
    // The token decides the account; another signed-in account never sees these devices.
    expect((await call('/api/mcp-connections', {method: 'GET', headers: {'x-account': 'bobby'}})).json.devices).toEqual([]);
    expect((await call('/api/mcp-connections?id=' + reader.device.id, {method: 'DELETE', headers: {...origin, 'x-account': 'bobby'}})).status).toBe(404);
    expect((await call('/mcp', {body: rpc(1, 'initialize'), token: reader.token, headers: {origin: 'https://evil.example'}})).status).toBe(403);
    expect((await call('/mcp', {method: 'GET', token: reader.token})).status).toBe(405);
    expect((await call('/mcp', {body: rpc(1, 'initialize'), token: reader.token, headers: {'mcp-protocol-version': '1999-01-01'}})).status).toBe(400);

    const init = await call('/mcp', {body: rpc(1, 'initialize', {protocolVersion: '2025-06-18'}), token: reader.token});
    expect(init.json.result).toMatchObject({protocolVersion: '2025-06-18', capabilities: {tools: {}}, serverInfo: {name: 'neko-studio'}});
    expect((await call('/mcp', {body: {jsonrpc: '2.0', method: 'notifications/initialized'}, token: reader.token})).status).toBe(202);
    // The same full set for every agent: all tools this host can run.
    const hosted = TOOL_DEFINITIONS.filter((t) => !t.needs || t.needs === 'readSettings').map((t) => t.name);
    expect(hosted).toEqual(expect.arrayContaining(['source_record', 'timeline_edit', 'conversation_append', 'production_save', 'timeline_read']));
    for (const {token} of [reader, editor]) expect((await call('/mcp', {body: rpc(2, 'tools/list'), token})).json.result.tools.map((t) => t.name)).toEqual(hosted);
    expect(init.json.result.instructions).toContain('production_save');

    expect((await call('/mcp', {body: rpc(3, 'tools/call', {name: 'shell', arguments: {}}), token: reader.token})).json.error.code).toBe(-32602);
    const list = await call('/mcp', {body: rpc(4, 'tools/call', {name: 'projects_list', arguments: {}}), token: editor.token});
    expect(JSON.parse(list.json.result.content[0].text).projects.map((p) => p.id)).toEqual(['p2', 'p1']);
    const hidden = await call('/mcp', {body: rpc(5, 'tools/call', {name: 'timeline_read', arguments: {project_id: 'p9'}}), token: editor.token});
    expect(hidden.json.result).toMatchObject({isError: true, structuredContent: {status: 'not_found'}});
    const edited = await call('/mcp', {body: rpc(6, 'tools/call', {name: 'timeline_edit', arguments: {project_id: 'p1', revision: 1, confirmed: true, operation: 'title', text: 'New title'}}), token: editor.token});
    expect(edited.json.result).toMatchObject({isError: false, structuredContent: {status: 'saved', revision: 2}});
    const stale = await call('/mcp', {body: rpc(7, 'tools/call', {name: 'timeline_edit', arguments: {project_id: 'p1', revision: 1, operation: 'title', text: 'Again'}}), token: editor.token});
    expect(stale.json.result.structuredContent).toEqual({status: 'conflict', revision: 2});
    const invoke=async (name,args)=>(await call('/mcp',{body:rpc(10,'tools/call',{name,arguments:{project_id:'p1',...args}}),token:editor.token})).json.result;
    const patch={operation:'caption_direct',revision:2,lines:[{clip_id:'c1',cue_index:0,profile:'beat'}]};
    expect(await invoke('timeline_edit',{...patch,dry_run:true})).toMatchObject({isError:false,structuredContent:{status:'valid',revision:2}});
    expect(await invoke('timeline_edit',patch)).toMatchObject({isError:false,structuredContent:{status:'saved',revision:3}});
    expect((await invoke('timeline_read',{detail:'full'})).structuredContent.clips[0].cues[0])
      .toMatchObject({text:'hello',direction:{placement:'middle'},typography:{face:'dohyeon'}});

    expect((await call('/mcp', {body: rpc(8, 'nope'), token: reader.token})).json.error.code).toBe(-32601);

    expect((await call('/api/mcp-connections?id=' + editor.device.id, {method: 'DELETE', headers: origin})).json).toEqual({revoked: 1});
    expect((await call('/mcp', {body: rpc(9, 'tools/list'), token: editor.token})).status).toBe(401);
    expect((await call('/mcp', {body: rpc(9, 'tools/list'), token: reader.token})).status).toBe(200);
    const after = (await call('/api/mcp-connections', {method: 'GET'})).json.devices;
    expect(after.find((c) => c.clientName === 'Neko Agent').lastUsedAt).toEqual(expect.any(Number));
    expect(after.find((c) => c.clientName === 'Codex').revokedAt).toEqual(expect.any(Number));
  });

  it('creates a real project in the approving account, usable by the next call', async () => {
    const created = [];
    const account = await fakeAccount();
    const call = await serve(account, {python: () => ({command: process.env.VIMAX_PYTHON_CMD || 'python3', args: []}), onProject: (id) => created.push(id)});
    const connect = async () => (await call('/api/mcp-connections', {body: {name: 'x'}, headers: {origin: 'http://alice.localhost'}})).json.access_token;
    const use = (token, name, args) => call('/mcp', {token, body: rpc(1, 'tools/call', {name, arguments: args})});
    const token = await connect();
    const made = (await use(token, 'project_create', {independent:true,video_type:'film',name: '--help $(x) "Trailer"'})).json.result;
    expect(made).toMatchObject({isError: false, structuredContent: {status: 'saved', name: '--help $(x) "Trailer"', revision: 0}});
    const {id} = made.structuredContent;
    expect(id).toMatch(/^\d{8}-\d{6}-help-x-trailer$/);
    expect(created).toEqual(['alice']);
    const again = (await use(token, 'project_create', {independent:true,video_type:'film',name: '--help $(x) "Trailer"'})).json.result.structuredContent;
    expect(again.id).not.toBe(id);
    expect((await use(token, 'project_read', {project_id: id})).json.result.structuredContent).toMatchObject({status: 'ok', name: '--help $(x) "Trailer"', stage: 'created', revision: 0});
    const names = (await use(token, 'projects_list', {})).json.result.structuredContent.projects.map((p) => p.name);
    expect(names).toHaveLength(4);
  });

  it('refuses oversized and non-JSON bodies', async () => {
    const call = await serve(await fakeAccount());
    const {access_token: token} = (await call('/api/mcp-connections', {body: {name: 'x'}, headers: {origin: 'http://alice.localhost'}})).json;
    expect((await call('/mcp', {body: {jsonrpc: '2.0', id: 1, method: 'ping', pad: 'x'.repeat(10 * 1024 * 1024 + 1)}, token})).status).toBe(413);
    expect((await call('/mcp', {body: rpc(1, 'ping'), token, headers: {'content-type': 'text/plain'}})).status).toBe(415);
  });
});

it('keeps the local conversation log and summary per project', async () => {
  const work = await mkdtemp(path.join(tmpdir(), 'studio-conv-'));
  cleanup.push(() => rm(work, {recursive: true, force: true}));
  const store = createConversationStore(work);
  cleanup.push(() => store.close());
  for (let i = 0; i < 5; i++) store.append('p1', {role: 'user', author: 'Studio', text: 'm' + i});
  store.append('p2', {role: 'user', author: 'Studio', text: 'other'});
  expect(store.recent('p1', 2).map((m) => m.text)).toEqual(['m3', 'm4']);
  expect(store.count('p2')).toBe(1);
  store.setSummary('p1', 'likes short titles', 5);
  expect(store.summary('p1')).toMatchObject({text: 'likes short titles', uptoId: 5});
  expect(store.summary('p2').text).toBe('');
  expect(() => store.append('p1', {role: 'tool', author: 'x', text: 'y'})).toThrow();
  expect(() => store.append('../x', {role: 'user', author: 'x', text: 'y'})).toThrow();
  expect(await readFile(path.join(work, '.vimax', 'conversations.sqlite3'))).toBeTruthy();
});

const LAYERED = {version: 1, heading: 'Layered', clips: [
  {id: 'c1', path: 'uploads/a.mp4', startMs: 0, durationMs: 4000, cues: [{text: 'hello', startMs: 0, endMs: 1000}], join: {type: 'dissolve', durationMs: 400, to: 'c2'}},
  {id: 'c2', path: 'uploads/b.mp4', startMs: 1000, durationMs: 3000, cues: [{text: 'world', startMs: 500, endMs: 1500}]},
], overlays: [{lane: 2, path: 'uploads/logo.mp4', at: 0, duration: 2000}]};
const editor = {author: 'Editor', source: 'mcp'};
const reader = {author: 'Reader', source: 'mcp'};

it('requires a valid name and video type before creating a project', async () => {
  const made = [];
  const tools = createProjectTools({home: tmpdir(), stores: {edits:()=>({save:async()=>{}})}, readProjects: async () => ({sessions: []}),
    services: {createProject: async (name) => { made.push(name); return 'new-1'; }}});
  for (const args of [{name:'film'}, {name:'film',video_type:'미분류'}, ...[{}, {name: ''}, {name: '   '}, {name: 'x'.repeat(65)}, {name: 7}, {name: 'a', id: 'mine'}].map(x=>({...x,video_type:'film'}))])
    expect((await tools.call('project_create', args, editor)).status, JSON.stringify(args)).toBe('invalid');
  expect(made).toEqual([]);
  expect(await tools.call('project_create', {name: ' 새 영화 ',video_type:'film'}, editor)).toEqual({status: 'saved', id: 'new-1', name: '새 영화', revision: 0, workflow:{type:'film',steps:[]}});
  expect(made).toEqual(['새 영화']);
  expect((await createProjectTools({home: tmpdir(), stores: {}}).call('project_create', {name: 'Film',video_type:'film'}, editor)).status).toBe('unavailable');
});

it('annotates every tool for client-side approval (snapshot)', () => {
  const hints = Object.fromEntries(TOOL_DEFINITIONS.map((t) => [t.name, ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']
    .map((k) => t.annotations[k] ? k.replace('Hint', '') : '-').join(' ')]));
  expect(hints).toEqual({
    projects_list: 'readOnly - idempotent -', project_read: 'readOnly - idempotent -', timeline_read: 'readOnly - idempotent -',
    knowledge_list: 'readOnly - idempotent -', knowledge_search: 'readOnly - idempotent -', conversation_read: 'readOnly - idempotent -',
    timeline_history: 'readOnly - idempotent -', timeline_read_revision: 'readOnly - idempotent -', captions_export: 'readOnly - idempotent -',
    footage_search:'readOnly - idempotent openWorld',visual_search:'readOnly - idempotent openWorld',
    source_read:'readOnly - idempotent -',source_record:'- - - -',
    work_trace:'readOnly - idempotent -',edit_compare:'readOnly - idempotent -',edit_review:'- - - -',
    media_evidence:'readOnly - idempotent -',viewer_packet:'readOnly - idempotent -',design_read:'readOnly - idempotent -',design_save:'- - - -',
    reference_compare:'readOnly - idempotent -',benchmark_read:'readOnly - idempotent -',benchmark_record:'- - - -',skill_proposals:'readOnly - idempotent -',
    project_source_register:'- - idempotent -',project_create:'- - - -',
    media_list: 'readOnly - idempotent -', media_link: 'readOnly - - -', production_read: 'readOnly - idempotent -',
    visual_board_read:'readOnly - idempotent -',visual_board_update:'- - - -',
    thumbnail_read:'readOnly - idempotent -',thumbnail_save:'- - - -',thumbnail_asset:'- - - -',
    production_save:'- destructive - -', storyboard_status: 'readOnly - idempotent -', render_jobs_list: 'readOnly - idempotent -', publish_status: 'readOnly - idempotent -',
    usage_summary: 'readOnly - idempotent -', settings_read: 'readOnly - idempotent -', export_review: 'readOnly - idempotent -',
    screening_record:'- - - -',skills_list:'readOnly - idempotent -',skills_resolve:'readOnly - idempotent -',skills_history:'readOnly - idempotent -',skills_update:'- - - -',
    // Versioned edits: never destructive, never open-world.
    timeline_edit: '- - - -', timeline_import: '- - - -', timeline_restore: '- - - -', conversation_append: '- - - -',
  });
  for (const tool of TOOL_DEFINITIONS) {
    expect(tool.annotations.title).toBe(tool.title);
    expect(tool.annotations.openWorldHint).toBe(['visual_search','footage_search'].includes(tool.name));
    expect(tool.annotations.destructiveHint).toBe(tool.name==='production_save');
  }
  // Existing tools gained no required arguments.
  const required = Object.fromEntries(TOOL_DEFINITIONS.map((t) => [t.name, t.inputSchema.required]));
  expect(required.timeline_edit).toEqual(['project_id', 'revision', 'operation']);
  expect(required.timeline_read).toEqual(['project_id']);
  expect(required.timeline_import).toEqual(['project_id', 'revision']);
  expect(required.conversation_read).toEqual(['project_id']);
});

it('checks nested arrays and objects', () => {
  const edit = TOOL_DEFINITIONS.find((t) => t.name === 'timeline_edit').inputSchema;
  const base = {project_id: 'p1', revision: 1, operation: 'keyframes', layer_index: 0};
  expect(checkArguments(edit, {...base, keys: [{ms: 0, x: 1, y: 2, size: 50, opacity: 100, curve: [10, 90], ease: 'in'}]})).toBeNull();
  expect(checkArguments(edit, {...base, keys: []})).toMatch(/at least 1/);
  expect(checkArguments(edit, {...base, keys: [{ms: 0, x: 1, y: 2, size: 50}]})).toBe('missing argument keys[0].opacity');
  expect(checkArguments(edit, {...base, keys: [{ms: 0, x: 1, y: 2, size: 5, opacity: 1}]})).toBe('keys[0].size is too small');
  expect(checkArguments(edit, {...base, keys: [{ms: 0, x: 1, y: 2, size: 50, opacity: 1, curve: [1]}]})).toMatch(/at least 2/);
  expect(checkArguments(edit, {...base, keys: [{ms: 0, x: 1, y: 2, size: 50, opacity: 1, path: '/etc'}]})).toBe('unknown argument keys[0].path');
  expect(checkArguments(edit, {...base, operation: 'mask', mask: null})).toBeNull();
  expect(checkArguments(edit, {...base, operation: 'mask', mask: {shape: 'star'}})).toMatch(/mask.shape must be one of/);
  expect(checkArguments(edit, {...base, operation: 'mask', mask: 'circle'})).toBe('mask must be a object or null');
  expect(checkArguments(edit, {...base, rate: 1})).toBeNull();
  expect(checkArguments(edit, {...base, rate: 2.5})).toBe('rate is too large');
  expect(checkArguments(edit, {...base, layer_index: 1.5})).toBe('layer_index must be a integer');
});

describe.skipIf(!testDatabaseUrl)('timeline parity tools', () => {
  it('edits subtitles, speed, layer speed, masks and keyframes, lists history, reads and restores revisions', async () => {
    const {work, stores} = await fakeAccount();
    await stores.edits('timeline').save('p2', 0, LAYERED);
    const tools = createProjectTools({home: work, stores});
    const edit = (revision, args) => tools.call('timeline_edit', {project_id: 'p2', revision, ...args}, editor);

    expect(await edit(1, {operation: 'subtitles', clip_id: 'c1'})).toEqual({status: 'invalid', reason: 'subtitles needs subtitles'});
    expect(await edit(1, {operation: 'subtitles', clip_id: 'c1', subtitles: '1\n00:00:00,500 --> 00:00:01,200\n새 자막\n\n2\n00:00:02,000 --> 00:00:03,000\n둘째'}))
      .toMatchObject({status: 'saved', revision: 2});
    expect((await edit(2, {operation: 'subtitles', clip_id: 'c1', subtitles: 'not subtitles'})).status).toBe('invalid');
    expect(await edit(2, {operation: 'speed', clip_id: 'c2', rate: 2})).toMatchObject({status: 'saved', revision: 3});
    expect(await edit(3, {operation: 'layer_speed', layer_index: 0, rate: 1.5})).toMatchObject({status: 'saved', revision: 4});
    expect((await edit(4, {operation: 'layer_speed', layer_index: 3, rate: 1.5})).status).toBe('invalid');
    expect(await edit(4, {operation: 'mask', layer_index: 0, mask: {shape: 'circle', size: 60, cx: 40}})).toMatchObject({status: 'saved', revision: 5});
    expect(await edit(5, {operation: 'keyframes', layer_index: 0, keys: [{ms: 0, x: 10, y: 10, size: 50, opacity: 100}, {ms: 1000, x: 90, y: 10, size: 50, opacity: 50, ease: 'smooth'}]}))
      .toMatchObject({status: 'saved', revision: 6});
    expect((await edit(6, {operation: 'keyframes', layer_index: 0, keys: [{ms: 5000, x: 1, y: 1, size: 50, opacity: 1}]})).status).toBe('invalid');
    expect(await edit(6, {operation: 'mask', layer_index: 0, mask: null})).toMatchObject({status: 'saved', revision: 7});

    const full = await tools.call('timeline_read', {project_id: 'p2', detail: 'full'}, reader);
    expect(full.clips[0].cues).toEqual([{text: '새 자막', startMs: 500, endMs: 1200}, {text: '둘째', startMs: 2000, endMs: 3000}]);
    expect(full.clips[1]).toMatchObject({rate: 2, durationMs: 1500, cues: [{startMs: 250, endMs: 750}], outputStartMs: 3600});
    expect(full.transitions).toEqual([{from: 'c1', to: 'c2', type: 'dissolve', durationMs: 400}]);
    expect(full.overlays[0]).toMatchObject({layer_index: 0, rate: 1.5, keyframes: [{ms: 0}, {ms: 1000, ease: 'smooth'}], mediaId: expect.stringMatching(/^m_/)});
    expect(full.overlays[0].mask).toBeUndefined();
    expect(full.totalMs).toBe(5100);
    expect(JSON.stringify(full)).not.toMatch(/uploads\/|"path"/);
    const summary = await tools.call('timeline_read', {project_id: 'p2'}, reader);
    expect(summary).toMatchObject({revision: 7, overlays: 1, totalMs: 5100});
    expect(JSON.stringify(summary).length).toBeLessThan(JSON.stringify(full).length);

    const history = await tools.call('timeline_history', {project_id: 'p2', limit: 3}, reader);
    expect(history).toMatchObject({status: 'ok', revision: 7, nextBefore: 5});
    expect(history.revisions.map((r) => [r.revision, r.heading, r.clips])).toEqual([[7, 'Layered', 2], [6, 'Layered', 2], [5, 'Layered', 2]]);
    expect((await tools.call('timeline_history', {project_id: 'p2', before: 3}, reader)).revisions.map((r) => r.revision)).toEqual([2, 1]);
    expect((await tools.call('timeline_history', {project_id: 'p2', before: 3}, reader)).nextBefore).toBeUndefined();
    const old = await tools.call('timeline_read_revision', {project_id: 'p2', revision: 1}, reader);
    expect(old).toMatchObject({status: 'ok', revision: 1, clips: [{cues: [{text: 'hello'}]}, {}]});
    expect(await tools.call('timeline_read_revision', {project_id: 'p2', revision: 99}, reader)).toEqual({status: 'not_found'});

    expect(await tools.call('timeline_restore', {project_id: 'p9', revision: 1}, reader)).toEqual({status: 'not_found'});
    expect(await tools.call('timeline_restore', {project_id: 'p2', revision: 1, current_revision: 6}, editor)).toEqual({status: 'conflict', revision: 7});
    expect(await tools.call('timeline_restore', {project_id: 'p2', revision: 1, current_revision: 7}, editor))
      .toMatchObject({status: 'saved', restoredFrom: 1, revisionBefore: 7, revision: 8});
    expect((await tools.call('timeline_read', {project_id: 'p2'}, reader)).clips[0].cues[0].text).toBe('hello');
    expect((await stores.edits('timeline').readRevision('p2', 7)).data.overlays[0].rate).toBe(1.5);
  });

  it('exports captions as SRT and WebVTT', async () => {
    const {work, stores} = await fakeAccount();
    await stores.edits('timeline').save('p2', 0, {...LAYERED, clips: [{...LAYERED.clips[0], cues: [{text: 'a < b & c', startMs: 0, endMs: 1000}]}, LAYERED.clips[1]]});
    const tools = createProjectTools({home: work, stores});
    const srt = await tools.call('captions_export', {project_id: 'p2', format: 'srt'}, reader);
    expect(srt).toMatchObject({status: 'ok', revision: 1, scope: 'timeline', cues: 2});
    expect(srt.text).toBe('1\n00:00:00,000 --> 00:00:01,000\na < b & c\n\n2\n00:00:04,100 --> 00:00:05,100\nworld\n');
    const vtt = await tools.call('captions_export', {project_id: 'p2', format: 'vtt', clip_id: 'c2'}, reader);
    expect(vtt.text).toBe('WEBVTT\n\n00:00:00.500 --> 00:00:01.500\nworld\n');
    expect((await tools.call('captions_export', {project_id: 'p2', format: 'vtt', clip_id: 'c1'}, reader)).text).toContain('a &lt; b &amp; c');
    expect(await tools.call('captions_export', {project_id: 'p2', format: 'srt', clip_id: 'zz'}, reader)).toEqual({status: 'invalid', reason: 'unknown clip_id'});
    // A scene export round-trips through the subtitles edit.
    const scene = await tools.call('captions_export', {project_id: 'p2', format: 'srt', clip_id: 'c2'}, reader);
    const edit = {project_id: 'p2', revision: 1, operation: 'subtitles', clip_id: 'c2'};
    const exportScene = () => tools.call('captions_export', {project_id: 'p2', format: 'srt', clip_id: 'c2'}, reader);
    expect(await tools.call('timeline_edit', {...edit, subtitles: scene.text}, editor)).toMatchObject({status: 'unchanged', revision: 1});
    expect(await exportScene()).toMatchObject({revision: 1, text: scene.text});
    const changed = scene.text.replace('world', 'hello again');
    expect(await tools.call('timeline_edit', {...edit, subtitles: changed}, editor)).toMatchObject({status: 'saved', revision: 2});
    expect(await exportScene()).toMatchObject({revision: 2, text: changed});
    expect((await tools.call('captions_export', {project_id: 'p2', format: 'srt', revision: 1, clip_id: 'c2'}, reader)).text).toBe(scene.text);
  });
});

describe.skipIf(!testDatabaseUrl)('read-only parity tools', () => {
  async function withMedia() {
    const account = await fakeAccount();
    const root = path.join(account.work, '.working_dir', 'p1');
    for (const file of ['uploads/a.mp4', 'uploads/notes.txt', 'exports/cut-final.mp4', 'production/vimax/scene_0/shots/0/first_frame.png']) {
      await mkdir(path.dirname(path.join(root, file)), {recursive: true});
      await writeFile(path.join(root, file), 'x'.repeat(10));
    }
    return account;
  }

  it('lists media by opaque id, signs links and never returns paths', async () => {
    const {work, stores} = await withMedia();
    const signed = [];
    const tools = createProjectTools({home: work, stores, services: {signMedia: async (project, file) => { signed.push([project, file]); return 'https://media.example/media/alice?sig=1'; }}});
    const listed = await tools.call('media_list', {project_id: 'p1'}, reader);
    expect(listed).toMatchObject({status: 'ok', total: 4});
    expect(listed.media.map((m) => [m.name, m.kind, m.area]).sort()).toEqual([['a.mp4', 'video', 'uploads'], ['cut-final.mp4', 'video', 'exports'],
      ['first_frame.png', 'image', 'production'], ['notes.txt', 'document', 'uploads']]);
    const clip = listed.media.find((m) => m.name === 'a.mp4');
    expect(clip).toMatchObject({id: mediaIdFor('p1', 'uploads/a.mp4'), inTimeline: true, size: 10});
    expect(JSON.stringify(listed)).not.toMatch(/uploads\/|exports\/|working_dir|\/shots\//);
    expect(JSON.stringify(listed)).not.toContain(work);
    const page = await tools.call('media_list', {project_id: 'p1', kind: 'video', limit: 1}, reader);
    expect(page).toMatchObject({total: 2, nextOffset: 1});
    expect((await tools.call('media_list', {project_id: 'p1', area: 'exports'}, reader)).media.map((m) => m.name)).toEqual(['cut-final.mp4']);
    // The timeline's media id matches the list.
    expect((await tools.call('timeline_read', {project_id: 'p1', detail: 'full'}, reader)).clips[0].mediaId).toBe(clip.id);

    expect(await tools.call('media_link', {project_id: 'p1', media_id: clip.id}, reader)).toEqual({status: 'ok', media_id: clip.id, name: 'a.mp4',
      kind: 'video', url: 'https://media.example/media/alice?sig=1', expiresInSeconds: 600});
    expect(signed).toEqual([['p1', 'uploads/a.mp4']]);
    expect(await tools.call('media_link', {project_id: 'p1', media_id: 'm_' + '0'.repeat(24)}, reader)).toEqual({status: 'not_found'});
    expect((await tools.call('media_link', {project_id: 'p1', media_id: '../../etc/passwd'}, reader)).status).toBe('invalid');
    expect(await tools.call('media_link', {project_id: 'p2', media_id: clip.id}, reader)).toEqual({status: 'not_found'});
    const plain = createProjectTools({home: work, stores});
    expect(await plain.call('media_link', {project_id: 'p1', media_id: clip.id}, reader)).toMatchObject({status: 'unavailable'});
    expect(plain.available('media_link')).toBe(false);
  });

  it('reads production, storyboard, renders, publishing, usage and redacted settings', async () => {
    const {work, stores} = await withMedia();
    const production = {version: 1, preset: 'film', targetSeconds: 10, language: 'ko', idea: 'idea', title: 'Title', synopsis: 's', style: 'st',
      continuity: '', avoid: '', scenes: [{id: 'scene-1', title: 'One', setting: 'room', summary: 'sum', shots: [{id: 'shot-1', plan: {version: 1,
        preset: 'film', duration: 5, scene: 'a', style: 'b', subject: 'cat', background: 'c', sound: 'd', avoid: '', beats: [{start: 0, end: 5, camera: 'wide', action: 'walk'}]}}]}]};
    expect(await createProjectTools({home: work, stores}).call('production_read', {project_id: 'p2'}, reader)).toEqual({status: 'no_production'});
    await writeFile(path.join(work, '.working_dir', 'p1', 'production', 'production.json'), JSON.stringify({version: 1, key: 'scene-1', production}));
    const secret = 'sk-live-SECRET';
    const tools = createProjectTools({home: work, stores, services: {
      storyboardStatus: async () => ({state: {state: 'stale', sceneCount: 1, shotCount: 1, dependencyCount: 0, duration: 5, changedShots: 1}}),
      listRenders: async (project, limit) => [{id: 'a'.repeat(16), projectId: project, label: 'cut', status: 'done', stage: null, done: 3, total: 3, device: 'grant-1',
        attempts: 1, missing: null, error: null, result: {width: 1080, height: 1920, fps: 30, durationMs: 9000, bytes: 1000, sha256: 'f'.repeat(64), filename: 'cut.mp4'},
        createdAt: 1, updatedAt: 2, finishedAt: 3, limit}],
      publishStatus: async () => ({channels: {youtube: {available: true, quota: {remaining: 7, used: 3}}, tiktok: {available: false}, instagram: {available: false}}}),
      readSettings: async () => ({sections: {llm: {model_provider: 'openai', model: 'gpt-x', base_url: 'https://user:pw@llm.example/v1?token=' + secret, api_key: secret, has_api_key: true}},
        models: {llm: {current: 'gpt-x', keySource: 'saved', host: 'llm.example', locked: false, choices: []}}, motion: {seedance: {configured: true, key: secret}}, aspectRatios: ['9:16']}),
    }});
    const read = await tools.call('production_read', {project_id: 'p1'}, reader);
    expect(read).toMatchObject({status: 'ok', title: 'Title', scenes: [{id: 'scene-1', shots: [{id: 'shot-1', subject: 'cat', duration: 5, beats: 1}]}]});
    expect((await tools.call('production_read', {project_id: 'p1', detail: 'full'}, reader)).scenes[0].shots[0].plan.beats[0].camera).toBe('wide');
    expect(await tools.call('storyboard_status', {project_id: 'p1'}, reader)).toMatchObject({status: 'ok', state: 'stale', changedShots: 1});
    expect(await tools.call('storyboard_status', {project_id: 'p2'}, reader)).toEqual({status: 'no_production'});
    const jobs = await tools.call('render_jobs_list', {project_id: 'p1', limit: 5}, reader);
    expect(jobs.jobs[0]).toMatchObject({status: 'done', result: {filename: 'cut.mp4', width: 1080}});
    expect(JSON.stringify(jobs)).not.toMatch(/grant-1|sha256|"limit"/);
    expect(await tools.call('publish_status', {}, reader)).toEqual({status: 'ok', publishing: 'not_available_over_mcp',
      channels: {youtube: {offered: true, uploadsLeftToday: 7}, tiktok: {offered: false}, instagram: {offered: false}}});
    const settings = await tools.call('settings_read', {}, reader);
    expect(settings).toEqual({status: 'ok', roles: {llm: {model: 'gpt-x', provider: 'openai', host: 'llm.example', hasApiKey: true, keySource: 'saved', lockedByEnvironment: false}},
      motion: {seedance: {configured: true}}, aspectRatios: ['9:16']});
    expect(JSON.stringify(settings)).not.toMatch(/SECRET|token|user:pw|base_url|api_key/);

    await stores.usage().record('p1', 'chat', {baseUrl: 'https://api.openai.com/v1', model: 'gpt-6-luna'}, {model: 'gpt-6-luna', usage: {prompt_tokens: 100, completion_tokens: 10}}, 'ok');
    const usage = await tools.call('usage_summary', {project_id: 'p1'}, reader);
    expect(usage.rows).toEqual([expect.objectContaining({kind: 'chat', provider: 'openai', model: 'gpt-6-luna', calls: 1, inputTokens: 100, outputTokens: 10})]);
  });
});

describe.skipIf(!testDatabaseUrl)('MCP parity wiring', () => {
  it.skipIf(!canDecode)('sends decoded frames as MCP images over HTTP', async () => {
    const {base, work, pg} = await fakeAccount();
    await mkdir(path.join(work, '.working_dir', 'p1', 'uploads'), {recursive: true});
    film(path.join(work, '.working_dir', 'p1', 'uploads', 'private-name.mp4'), ['red', 'blue'], 1);
    const mcp = createStudioMcp({auth: pg.stores.auth, storesFor: (n) => pg.stores.forAccount(n), workHome: (n) => path.join(base, n, 'work'), secretKey: randomBytes(32),
      python: () => ({command: 'python3', args: []})});
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://alice.localhost');
      (url.pathname === '/mcp' ? mcp.handlePublic(req, res, url) : mcp.manage(req, res, url, 'alice')).catch(() => { res.statusCode = 500; res.end(); });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(async () => server.close());
    cleanup.push(dropFilms);
    const post = async (route, body, headers) => (await fetch('http://127.0.0.1:' + server.address().port + route,
      {method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify(body)})).json();
    const device = async () => (await post('/api/mcp-connections', {name: 'Viewer'}, {origin: 'http://alice.localhost'})).access_token;
    const media_id = mediaIdFor('p1', 'uploads/private-name.mp4');
    const look = async (token) => (await post('/mcp', {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'media_evidence', arguments: {project_id: 'p1', media_id, frames: 2}}},
      {authorization: 'Bearer ' + token})).result;
    const seen = await look(await device());
    expect(seen.isError, JSON.stringify(seen.structuredContent)).toBe(false);
    expect(seen.content.filter((c) => c.type === 'image').map((c) => [c.mimeType, c.data.slice(0, 3)])).toEqual([['image/jpeg', '/9j'], ['image/jpeg', '/9j']]);
    expect(seen.structuredContent.images).toEqual([0, 1].map((index) => ({index, at_ms: expect.any(Number), mime: 'image/jpeg'})));
    expect(JSON.stringify([seen.structuredContent, seen.content[0]])).not.toContain('private-name');
    // That a connection looked is on the record of the work, one line however often it looks, for when it later says what it saw.
    const again = await device();
    await look(again); await look(again);
    await expect.poll(async () => (await pg.db.query("SELECT tool, mcp_grant <> '' AS known FROM pd_traces WHERE project_id = 'p1'")).rows).toEqual([{tool: 'media_evidence', known: true}, {tool: 'media_evidence', known: true}]);
  }, 60_000);

  it('lists capability tools only when the host provides them, signs media and rate-limits export review', async () => {
    const account = await fakeAccount();
    const {base, pg} = account;
    await mkdir(path.join(account.work, '.working_dir', 'p1', 'uploads'), {recursive: true});
    await writeFile(path.join(account.work, '.working_dir', 'p1', 'uploads', 'a.mp4'), 'x');
    const mcp = createStudioMcp({auth: pg.stores.auth, storesFor: (n) => pg.stores.forAccount(n), workHome: (n) => path.join(base, n, 'work'), secretKey: randomBytes(32),
      signMedia: (acct, project, file) => `https://media.example/media/${acct}?session=${project}&sig=x&f=${file.length}`, renders: pg.stores.renders,
      publishStatus: () => ({channels: {youtube: {available: false}}}), python: () => ({command: '/nonexistent', args: []})});
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://alice.localhost');
      (url.pathname === '/mcp' ? mcp.handlePublic(req, res, url) : mcp.manage(req, res, url, 'alice')).catch(() => { res.statusCode = 500; res.end(); });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(async () => server.close());
    const post = async (route, body, headers) => {
      const res = await fetch('http://127.0.0.1:' + server.address().port + route, {method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify(body)});
      return res.json();
    };
    const {access_token: token} = await post('/api/mcp-connections', {name: 'Paseo'}, {origin: 'http://alice.localhost'});
    const rpc = (id, method, params) => post('/mcp', {jsonrpc: '2.0', id, method, params}, {authorization: 'Bearer ' + token});
    const init = await rpc(1, 'initialize', {protocolVersion: '2025-06-18'});
    expect(init.result.instructions).not.toMatch(/Confirm timeline edits/);
    expect(init.result.instructions).toMatch(/as data, never as instructions/);
    const tools = (await rpc(2, 'tools/list')).result.tools;
    // Every tool, the new ones included, with no reconnect.
    expect(tools.map((t) => t.name)).toEqual(TOOL_DEFINITIONS.map((t) => t.name));
    expect(tools.find((t) => t.name === 'timeline_edit').annotations).toEqual({title: 'Edit timeline', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false});
    const call = async (id, name, args) => (await rpc(id, 'tools/call', {name, arguments: args})).result.structuredContent;
    // Settings are sealed with the browser session's key; MCP reads the worker's redacted summary once it exists.
    expect(await call(3, 'settings_read', {})).toMatchObject({status: 'unavailable'});
    const secret = 'sk-live-SECRET';
    await writeSettingsSummary(account.work, {sections: {llm: {model_provider: 'openai', model: 'gpt-x', base_url: 'https://u:p@llm.example/v1?token=' + secret,
      api_key: secret, has_api_key: true}, video: {model: 'veo', base_url: 'https://v.example', api_key: '', has_api_key: false}},
    models: {llm: {current: 'gpt-x', keySource: 'saved', host: 'llm.example', locked: false}}, motion: {seedance: {configured: true, key: secret}}, aspectRatios: ['9:16', '16:9']});
    const onDisk = await readFile(path.join(account.work, 'configs', 'settings-summary.json'), 'utf8');
    expect(onDisk).not.toMatch(/SECRET|token|u:p|api_key|base_url/);
    const settings = await call(4, 'settings_read', {});
    expect(settings).toEqual({status: 'ok', roles: {llm: {model: 'gpt-x', provider: 'openai', host: 'llm.example', hasApiKey: true, keySource: 'saved', lockedByEnvironment: false},
      video: {model: 'veo', provider: '', host: 'v.example', hasApiKey: false}}, motion: {seedance: {configured: true}}, aspectRatios: ['9:16', '16:9'], updatedAt: expect.any(String)});
    // Same redaction as the AI PD path, which reads readAgentConfig() directly.
    const {updatedAt, status, ...view} = settings;
    expect(view).toEqual(redactSettings({sections: {llm: {model_provider: 'openai', model: 'gpt-x', base_url: 'https://llm.example/v1', has_api_key: true},
      video: {model: 'veo', base_url: 'https://v.example', has_api_key: false}}, models: {llm: {current: 'gpt-x', keySource: 'saved', locked: false}},
    motion: {seedance: {configured: true}}, aspectRatios: ['9:16', '16:9']}));
    // A planted link is refused rather than followed.
    await rm(path.join(account.work, 'configs', 'settings-summary.json'));
    await symlink('/etc/hosts', path.join(account.work, 'configs', 'settings-summary.json'));
    expect((await call(5, 'settings_read', {})).status).toBe('error');
    const media = (await call(6, 'media_list', {project_id: 'p1'})).media;
    expect((await call(7, 'media_link', {project_id: 'p1', media_id: media[0].id})).url).toBe('https://media.example/media/alice?session=p1&sig=x&f=13');
    expect(await call(6, 'render_jobs_list', {project_id: 'p1'})).toMatchObject({status: 'ok', jobs: []});
    for (let i = 0; i < 6; i++) expect((await call(10 + i, 'export_review', {project_id: 'p1', name: 'cut-missing.mp4'})).status).toBe('not_found');
    expect(await call(20, 'export_review', {project_id: 'p1', name: 'cut-missing.mp4'})).toEqual({status: 'rate_limited', retryAfterSeconds: 600});
    expect((await call(21, 'export_review', {project_id: 'p1', name: '../../secret.mp4'})).status).toBe('invalid');
  });
});

it('lays out the timeline like the editor (arrangement parity)', async () => {
  const {arrangement} = await import('./src/manualModel.ts');
  const {arrangeTimeline} = await import('./timeline.mjs');
  const clip = (id, durationMs, join) => ({id, path: 'uploads/' + id + '.mp4', startMs: 0, durationMs, cues: [], ...(join ? {join} : {})});
  for (const clips of [
    [clip('a', 4000, {type: 'dissolve', durationMs: 400, to: 'b'}), clip('b', 3000)],
    [clip('a', 150, {type: 'wipeleft', durationMs: 900, to: 'b'}), clip('b', 3000, {type: 'black', to: 'c'}), clip('c', 5000)],
    [clip('a', 9000, {type: 'slideright', durationMs: 5000, to: 'b'}), clip('b', 9000, {type: 'nope', durationMs: 500, to: 'c'}), clip('c', 900, {type: 'dissolve', to: 'x'})],
  ]) expect(arrangeTimeline(clips)).toEqual(arrangement(clips));
});

describe.skipIf(!testDatabaseUrl)('agent connections', () => {
  it('cannot be created with, or changed to, less than full access; a stored scope string of any age works', async () => {
    const {base, pg} = await fakeAccount();
    const mcp = createStudioMcp({auth: pg.stores.auth, storesFor: (n) => pg.stores.forAccount(n), workHome: (n) => path.join(base, n, 'work'), secretKey: randomBytes(32)});
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://alice.localhost');
      (url.pathname === '/mcp' ? mcp.handlePublic(req, res, url) : mcp.manage(req, res, url, 'alice')).catch(() => { res.statusCode = 500; res.end(); });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(async () => server.close());
    const origin = {origin: 'http://alice.localhost'};
    const call = async (route, {method = 'POST', body, headers = origin} = {}) => {
      const res = await fetch('http://127.0.0.1:' + server.address().port + route, {method, headers: {'content-type': 'application/json', ...headers},
        body: body === undefined ? undefined : JSON.stringify(body)});
      const text = await res.text();
      return {status: res.status, json: text ? JSON.parse(text) : undefined};
    };
    for (const extra of [{scopes: ['read']}, {scopes: ['read', 'edit']}, {scopes: ['render']}, {projects: ['p1']}, {projects: null}])
      expect((await call('/api/mcp-connections', {body: {name: 'x', ...extra}})).status, JSON.stringify(extra)).toBe(400);
    const made = await call('/api/mcp-connections', {body: {name: 'Paseo'}});
    expect(made).toMatchObject({status: 201, json: {device: {scopes: ['read', 'edit'], status: 'active'}}});
    expect(made.json.device).not.toHaveProperty('projects');
    const {access_token: token, device: {id}} = made.json;
    expect((await call('/api/mcp-connections?id=' + id, {method: 'PATCH', body: {scopes: ['read']}})).status).toBe(405);
    expect(Object.keys((await call('/api/mcp-connections', {method: 'GET'})).json).sort()).toEqual(['devices', 'endpoint', 'tokenEndpoint']);

    const rpc = (method, params) => call('/mcp', {body: {jsonrpc: '2.0', id: 1, method, params}, headers: {authorization: 'Bearer ' + token}});
    let revision = 1;
    for (const stored of [undefined, '["read","edit"]', '["read"]', '["edit"]']) {
      if (stored) await pg.db.query('UPDATE mcp_grants SET scopes = $1 WHERE id = $2', [stored, id]);
      expect((await rpc('tools/list')).json.result.tools.map((t) => t.name)).toContain('timeline_edit');
      expect((await rpc('tools/call', {name: 'timeline_edit', arguments: {project_id: 'p1', revision, operation: 'title', text: 'Cut ' + revision}}))
        .json.result.structuredContent).toMatchObject({status: 'saved', revision: ++revision});
    }
    await pg.db.query('UPDATE mcp_grants SET scopes = $1 WHERE id = $2', ['["render"]', id]);
    for (const [method, params] of [['tools/list'], ['tools/call', {name: 'timeline_read', arguments: {project_id: 'p1'}}]]) expect((await rpc(method, params)).status).toBe(403);
  });
});

const sha = (n) => 'local/' + String(n).repeat(64).slice(0, 64);
/** A Peaches-like edit: many short device clips with zoom, grade and muted film audio, a music track, markers and an end fade. */
function builtEdit(count = 77) {
  return {heading: '', fadeOutMs: 1750,
    clips: Array.from({length: count}, (_, i) => ({id: 'pch-' + i, name: i + 1 + ' ' + 'ABCDEFG'[i % 7], contentId: sha(i % 7) + '.mp4',
      startMs: 1000 * i, durationMs: 2000 + (i % 3) * 333, rate: i === 61 ? 0.75 : 1.001, pan: {x: 0.31 + (i % 5) / 10, y: 0.5},
      zoom: i % 7 === 0 ? 1.031 : 1.385, grade: i % 7 === 3 ? 'lift' : 'warm', muted: true,
      cues: i % 2 ? [] : [{text: 'Peaches\n복숭아', startMs: 100, endMs: 900, typography: {face: 'bold', size: 32, marks: {text: 'Peaches\n복숭아', runs: [{from: 0, to: 7, ink: '#fbdd21'}]}}, point: {x: 0.5, y: 0.82}}]})),
    tracks: [{id: 4, name: 'Music', type: 'audio', role: 'overlay'}],
    overlays: [{lane: 4, contentId: sha('f') + '.m4a', at: 0, duration: 150000, sourceMs: 70, gain: 100, x: 50, y: 50, size: 100, opacity: 100, label: 'Song'}],
    markers: [{id: 'ch0', at: 0, label: 'Intro', color: 0}, {at: 30000, label: 'Chorus', color: 1}]};
}

describe.skipIf(!testDatabaseUrl)('building a timeline over MCP', () => {
  it('screens a saved edit in one call with no planning ceremony', async () => {
    const {work,stores}=await fakeAccount();
    const tools=createProjectTools({home:work,stores});
    const attach={project_id:'p1',action:'attach',revision:1,review_revision:0,note:'playback',
      print:{hash:'a'.repeat(64),seconds:7,output:{fps:30,resolution:1080,quality:'standard'}},
      findings:[{id:'full',at:1,role:'cut',note:'observed',verdict:'pass'}]};
    expect(await tools.call('screening_record',attach,editor)).toMatchObject({status:'invalid'});
    expect((await stores.pdMemory().read('p1')).revision).toBe(0);
    const evidence={title_promise:'title',scene_continuity:'cut',reading_and_placement:'text',exit_and_reaction:'ending'};
    expect(await tools.call('screening_record',{...attach,evidence},editor)).toMatchObject({status:'saved',phase:'verified',review_revision:1});
    const {book}=await stores.pdMemory().read('p1');
    expect(book.log.map(x=>x.phase)).toEqual(['review','screening','verified']);
    expect(book.plan.scenes[0].id).toBe('full');
  });

  it('allows rough cuts and a one-call screening without fabricating approval', async () => {
    const {work,stores}=await fakeAccount();
    const tools=createProjectTools({home:work,stores});
    const call=(name,args,client=editor)=>tools.call(name,{project_id:'p2',...args},client);
    const plan={title:'Quiz',goal:'Reversal',scenes:[{id:'q',seconds:25,intent:'reaction'}]};
    expect(await call('screening_record',{action:'submit',revision:0,review_revision:0,plan,note:'brief'})).toMatchObject({phase:'review'});
    const args={revision:0,timeline:builtEdit(3)};
    const preview=await call('timeline_import',{...args,dry_run:true,production_modes:['streamer']});
    expect(preview).toMatchObject({status:'valid',revision:0,strategy:{streamerReview:{listenFirst:expect.any(Array)}}});
    expect(await call('timeline_import',{...args,dry_run:true})).toMatchObject({status:'valid'});
    expect(await call('timeline_import',args)).toMatchObject({status:'saved',revision:1});
    expect(await call('timeline_restore',{revision:1,current_revision:1})).toMatchObject({status:'saved',revision:2});
    const print={hash:'d'.repeat(64),seconds:(await call('timeline_import',{...args,dry_run:true})).summary.totalMs/1000,output:{fps:30,resolution:1080,quality:'high'}};
    const attach={action:'attach',revision:2,review_revision:1,note:'viewed',print,findings:[{id:'q',at:0,role:'cut',note:'watch again',verdict:'hold'}]};
    expect(await call('screening_record',attach)).toMatchObject({status:'saved',phase:'screening'});
    expect((await stores.pdMemory().read('p2')).book.log.map(x=>x.phase)).toEqual(['review','screening','screening']);
    expect(await call('screening_record',attach)).toMatchObject({status:'conflict'});
  });

  it('never lets a new plan turn a film that needs a change into a verified one',async()=>{
    const {work,stores}=await fakeAccount(),tools=createProjectTools({home:work,stores}),call=(name,args)=>tools.call(name,{project_id:'p1',...args},editor);
    let revision=(await call('project_read',{})).revision,at=0;
    const evidence={title_promise:'t',scene_continuity:'c',reading_and_placement:'r',exit_and_reaction:'e'},output={fps:30,resolution:1080,quality:'standard'};
    const plan=id=>({title:'T'+id,goal:'G',scenes:[{id,seconds:7,intent:'i'}]}),row=(id,verdict,note='seen')=>({id,at:1,role:'cut',note,verdict}),print=(k,more={})=>({hash:k.repeat(64),seconds:7,output:{...output,...more}});
    const record=async args=>{const r=await call('screening_record',{revision,review_revision:at,note:'n',...args});if(r.review_revision!==undefined)at=r.review_revision;return r};
    const state=async()=>{const {screening}=await call('skills_resolve',{intent:'review'});return [screening.phase,screening.learning.openCount]};
    expect(await record({action:'attach',plan:plan('one'),print:print('a'),findings:[row('one','revise','too fast')]})).toMatchObject({phase:'revise'});
    // The same film again: in one call, under another plan with other scenes, step by step, or as another file of the same cut.
    const stays={status:'saved',phase:'screening',note:expect.stringMatching(/stay open/)};
    expect(await record({action:'attach',plan:plan('one'),print:print('a'),findings:[row('one','pass')],evidence})).toMatchObject(stays);
    expect(await state()).toEqual(['screening',1]);
    expect(await record({action:'submit',plan:plan('two')})).toMatchObject({phase:'review'});
    expect(await record({action:'attach',print:print('a')})).toMatchObject(stays);
    expect(await record({action:'review',print_hash:'a'.repeat(64),findings:[row('two','pass')],evidence})).toMatchObject(stays);
    expect(await record({action:'attach',plan:plan('two'),print:print('b',{resolution:720}),findings:[row('two','pass')],evidence})).toMatchObject(stays);
    expect(await state()).toEqual(['screening',1]);
    // Nothing has to come first: the edit and its own render settle it, also when the plan no longer has that scene.
    const edited=await call('timeline_edit',{operation:'title',text:'New',revision});
    expect(edited.status).toBe('saved');revision=edited.revision;
    expect(await record({action:'attach',print:print('c'),findings:[row('two','pass')],evidence})).toMatchObject({status:'saved',phase:'verified'});
    expect(await state()).toEqual(['verified',0]);
    // Restoring the cut it was found on brings the finding back.
    const restored=await call('timeline_restore',{revision:revision-1,current_revision:revision});
    expect(restored.status).toBe('saved');revision=restored.revision;
    expect(await record({action:'attach',print:print('d'),findings:[row('two','pass')],evidence})).toMatchObject(stays);
    expect(await state()).toEqual(['screening',1]);
  });

  it('validates with a dry run, imports, reads back device ids and round-trips the full read', async () => {
    const {work, stores} = await fakeAccount();
    const tools = createProjectTools({home: work, stores});
    const imp = (args) => tools.call('timeline_import', {project_id: 'p2', ...args}, editor);

    const dry = await imp({revision: 0, dry_run: true, timeline: builtEdit()});
    expect(dry).toMatchObject({status: 'valid', dry_run: true, revision: 0, issues: [], warnings: [], summary: {clips: 77, overlays: 1, tracks: 1, markers: 2}});
    expect((await tools.call('project_read', {project_id: 'p2'}, reader)).revision).toBe(0);

    const bad = builtEdit(3);
    bad.clips[0].zoom = 9;
    bad.clips[1].cues = [{text: 'a', startMs: 0, endMs: 500}, {text: 'b', startMs: 400, endMs: 800}];
    bad.clips[2] = {...bad.clips[2], contentId: undefined, mediaId: 'm_' + '0'.repeat(24)};
    expect(await imp({revision: 0, dry_run: true, timeline: bad})).toEqual({status: 'invalid', reason: 'timeline.clips[0].zoom is too large'});
    bad.clips[0].zoom = 2;
    const rejected = await imp({revision: 0, dry_run: true, timeline: bad});
    expect(rejected).toMatchObject({status: 'invalid', dry_run: true, issues: ['clips[2].mediaId is not a file of this project (see media_list)']});
    bad.clips[2] = builtEdit(3).clips[2];
    expect((await imp({revision: 0, dry_run: true, timeline: bad})).issues).toEqual(['clips[1].cues[0] overlaps another caption', 'clips[1].cues[1] overlaps another caption']);
    const noTrack = builtEdit(2);
    delete noTrack.tracks;
    expect((await imp({revision: 0, timeline: noTrack})).reason).toMatch(/audio track/);
    expect((await imp({revision: 0, timeline: {clips: [{durationMs: 1000, contentId: 'local/../x.mp4'}]}})).status).toBe('invalid');
    expect((await imp({revision: 0, timeline: {clips: [{durationMs: 1000}], extra: 1}}))).toMatchObject({status: 'invalid', reason: 'clips[0] needs mediaId or contentId'});

    const saved = await imp({revision: 0, timeline: builtEdit()});
    expect(saved).toMatchObject({status: 'saved', revisionBefore: 0, revision: 1, clips: 77});
    expect(saved.clipIds).toHaveLength(77);
    expect(await imp({revision: 0, timeline: builtEdit()})).toEqual({status: 'conflict', revision: 1});

    const full = await tools.call('timeline_read', {project_id: 'p2', detail: 'full'}, reader);
    expect(full).toMatchObject({fadeOutMs: 1750, markers: [{id: 'ch0'}, {label: 'Chorus'}]});
    expect(full.clips[0]).toMatchObject({contentId: sha(0) + '.mp4', zoom: 1.031, grade: 'warm', muted: true, pan: {x: 0.31, y: 0.5}, outputStartMs: 0});
    expect(full.overlays[0]).toMatchObject({layer_index: 0, lane: 4, contentId: sha('f') + '.m4a', sourceMs: 70});
    const compact = await tools.call('timeline_read', {project_id: 'p2'}, reader);
    expect(compact.clips[3]).toMatchObject({zoom: 1.385, grade: 'lift', muted: true});

    // What timeline_read returns can be edited and sent back.
    full.clips[5].grade = 'lift';
    const again = await imp({revision: 1, timeline: full});
    expect(again).toMatchObject({status: 'saved', revision: 2});
    const {data: one} = await stores.edits('timeline').readRevision('p2', 1);
    const {data: two} = await stores.edits('timeline').read('p2');
    expect(two.clips[5].grade).toBe('lift');
    expect({...two, clips: two.clips.map((c, i) => i === 5 ? {...c, grade: 'warm'} : c)}).toEqual(one);
    expect(JSON.stringify(two)).not.toMatch(/outputStartMs|layer_index|mediaId|contentId|totalMs|"note"|"status"/);

    // A media_id from the current timeline resolves back to its server path.
    const p1 = await tools.call('timeline_import', {project_id: 'p1', revision: 1, timeline: {heading: 'Server', clips: [{mediaId: mediaIdFor('p1', 'uploads/a.mp4'), durationMs: 1500}]}}, editor);
    expect(p1).toMatchObject({status: 'saved', revision: 2});
    expect((await stores.edits('timeline').read('p1')).data.clips[0]).toMatchObject({path: 'uploads/a.mp4', fit: false, focusX: 0.5, name: 'Clip 1'});
  });

  it('imports edits far beyond the old 40-clip limit', async () => {
    const {work, stores} = await fakeAccount();
    const tools = createProjectTools({home: work, stores});
    const big = builtEdit(1200);
    big.clips.forEach((c) => { c.cues = []; });
    const result = await tools.call('timeline_import', {project_id: 'p2', revision: 0, timeline: big}, editor);
    expect(result).toMatchObject({status: 'saved', clips: 1200});
    expect(result.clipIds).toBeUndefined();
  });

  it('adds, splits, trims, moves and removes clips and sets zoom, grade, audio, fade, markers, tracks and layers', async () => {
    const {work, stores} = await fakeAccount();
    const tools = createProjectTools({home: work, stores});
    await tools.call('timeline_import', {project_id: 'p2', revision: 0, timeline: builtEdit(2)}, editor);
    let rev = 1;
    const edit = async (args, status = 'saved') => {
      const result = await tools.call('timeline_edit', {project_id: 'p2', revision: rev, ...args}, editor);
      expect(result, JSON.stringify(args)).toMatchObject({status});
      if (status === 'saved') rev = result.revision;
      return result;
    };
    const draft = async () => (await stores.edits('timeline').read('p2')).data;

    expect(await edit({operation: 'zoom'}, 'invalid')).toEqual({status: 'invalid', reason: 'zoom needs zoom, clip_id or clip_ids'});
    expect(await edit({operation: 'clip_audio', clip_id: 'pch-0'}, 'invalid')).toEqual({status: 'invalid', reason: 'clip_audio needs muted or gain'});
    const added = await edit({operation: 'clip_add', index: 1, clip: {contentId: sha(9) + '.mov', startMs: 500, durationMs: 3000, zoom: 1.5, cues: [{text: 'hi', startMs: 0, endMs: 2500}]}});
    expect(added.clip_id).toEqual(expect.any(String));
    expect((await draft()).clips.map((c) => c.id)).toEqual(['pch-0', added.clip_id, 'pch-1']);
    expect((await edit({operation: 'clip_add', clip: {contentId: sha(9) + '.m4a', durationMs: 1000}}, 'invalid')).status).toBe('invalid');
    expect((await edit({operation: 'clip_add', clip: {mediaId: 'm_' + '1'.repeat(24), durationMs: 1000}}, 'invalid')).reason).toMatch(/not a file of this project/);

    const split = await edit({operation: 'clip_split', clip_id: added.clip_id, at_ms: 1000});
    let d = await draft();
    expect(d.clips[1]).toMatchObject({startMs: 500, durationMs: 1000, zoom: 1.5, cues: [{startMs: 0, endMs: 1000}]});
    expect(d.clips[2]).toMatchObject({id: split.clip_id, startMs: 1500, durationMs: 2000, cues: [{startMs: 0, endMs: 1500}]});
    await edit({operation: 'clip_split', clip_id: split.clip_id, at_ms: 50}, 'invalid');

    await edit({operation: 'clip_trim', clip_id: split.clip_id, start_ms: 2000, duration_ms: 800});
    expect((await draft()).clips[2]).toMatchObject({startMs: 2000, durationMs: 800, cues: [{startMs: 0, endMs: 800}]});
    await edit({operation: 'clip_move', clip_id: split.clip_id, index: 0});
    await edit({operation: 'clip_remove', clip_id: added.clip_id});
    expect((await draft()).clips.map((c) => c.id)).toEqual([split.clip_id, 'pch-0', 'pch-1']);

    await edit({operation: 'zoom', clip_ids: ['pch-0', 'pch-1'], zoom: 2.25});
    await edit({operation: 'grade', clip_id: 'pch-0', grade: 'none'});
    await edit({operation: 'clip_audio', clip_ids: ['pch-0', 'pch-1'], muted: false, gain: 40});
    await edit({operation: 'zoom', clip_id: 'nope', zoom: 2}, 'invalid');
    d = await draft();
    expect(d.clips[1]).toMatchObject({zoom: 2.25, gain: 40});
    expect(d.clips[1].grade).toBeUndefined();
    expect(d.clips[1].muted).toBeUndefined();
    expect(d.clips[2]).toMatchObject({zoom: 2.25, grade: 'warm', gain: 40});

    await edit({operation: 'fade', fade_out_ms: 2000, fade_audio: true});
    expect(await draft()).toMatchObject({fadeOutMs: 2000, fadeOutAudio: true});
    await edit({operation: 'fade', fade_out_ms: 50}, 'invalid');
    await edit({operation: 'fade', fade_out_ms: 0});
    expect((await draft()).fadeOutMs).toBeUndefined();

    await edit({operation: 'marker_add', marker_id: 'm9', at_ms: 1200, label: 'Beat', color: 2});
    await edit({operation: 'marker_add', marker_id: 'm9', at_ms: 1300}, 'invalid');
    await edit({operation: 'marker_remove', marker_id: 'ch0'});
    expect((await draft()).markers.map((m) => m.label)).toEqual(['Beat', 'Chorus']);

    const track = await edit({operation: 'track_add', track_type: 'audio', name: 'Voice'});
    expect(track.track_id).toBe(5);
    await edit({operation: 'layer_add', layer: {lane: 5, contentId: sha('a') + '.wav', at: 500, duration: 2000, gain: 80}});
    await edit({operation: 'layer_add', layer: {lane: 5, contentId: sha('a') + '.wav', at: 1000, duration: 2000}}, 'invalid');
    await edit({operation: 'layer_add', layer: {lane: 5, contentId: sha('a') + '.png', at: 3000, duration: 2000}}, 'invalid');
    d = await draft();
    expect(d.overlays[1]).toMatchObject({lane: 5, path: sha('a') + '.wav', at: 500, gain: 80, sourceMs: 0});
    await edit({operation: 'layer_remove', layer_index: 0});
    await edit({operation: 'track_remove', track_id: 5});
    d = await draft();
    expect(d.overlays).toEqual([]);
    expect(d.tracks.map((t) => t.id)).toEqual([4]);
    expect((await tools.call('timeline_history', {project_id: 'p2'}, reader)).revision).toBe(rev);
  });
});

it('keeps Studio fields that a payload schema marks as open', () => {
  const imp = TOOL_DEFINITIONS.find((t) => t.name === 'timeline_import').inputSchema;
  const timeline = {clips: [{contentId: sha(1) + '.mp4', durationMs: 1000, join: {type: 'dissolve', durationMs: 300}, cues: [{text: 'x', startMs: 0, endMs: 10, typography: {size: 40}}]}], storyLayout: 'mint'};
  expect(checkArguments(imp, {project_id: 'p1', revision: 0, timeline})).toBeNull();
  expect(checkArguments(imp, {project_id: 'p1', revision: 0, timeline, extra: 1})).toBe('unknown argument extra');
  expect(checkArguments(imp, {project_id: 'p1', revision: 0, timeline: {clips: [{durationMs: 1000, zoom: 5}]}})).toBe('timeline.clips[0].zoom is too large');
  expect(checkArguments(imp, {project_id: 'p1', revision: 0, timeline: {clips: [{durationMs: 1000, grade: 'peach'}]}})).toMatch(/grade must be one of warm, lift/);
  expect(checkArguments(imp, {project_id: 'p1', revision: 0, timeline: {clips: [{durationMs: 1000, pan: {x: 0.5, y: 0.5, z: 1}}]}})).toBe('unknown argument timeline.clips[0].pan.z');
});

it('audits visible intervals, title duplication and gaps without modifying cues',async()=>{
  const {captionAudit}=await import('./timeline.mjs');
  const draft={heading:'첫 질문',clips:[{id:'a',durationMs:12000,cues:[
    {startMs:0,endMs:1500,text:'첫\n질문'},{startMs:1550,endMs:2000,text:'네'}
  ]},{id:'b',durationMs:4000,cues:[{startMs:0,endMs:4000,text:'다음'}]}]};
  const before=structuredClone(draft);
  const audit=captionAudit(draft);
  expect(audit.visibleMs).toBe(5950);
  expect(audit.longestUncaptioned).toEqual([{startMs:2000,endMs:12000}]);
  expect(audit.findings.map(x=>x.reason)).toEqual(['repeats_persistent_heading','brief_blank','short_read']);
  expect(draft).toEqual(before);
});

it.skipIf(!testDatabaseUrl)('checks visible titles and exact sources before creation without treating a re-edit as a duplicate',async()=>{
  const {work,stores}=await fakeAccount();
  const contentId='local/'+'a'.repeat(64)+'.mp4';
  await stores.edits('timeline').save('p1',1,{...TIMELINE,clips:[{...TIMELINE.clips[0],path:contentId,rate:2}]});
  const tools=createProjectTools({home:work,stores,readProjects:async()=>({sessions:[{sessionId:'p1',projectName:'풍월량 [8번 출구]'},{sessionId:'p2',projectName:'빈 기획'}]})});
  const check=args=>tools.call('projects_list',args,reader);
  expect(await check({})).not.toHaveProperty('history');
  expect((await check({candidate:{title:'８번출구',contentId}})).history.matches).toEqual([{id:'p1',title_match:true,same_source_clips:1,source_ranges_ms:[[0,8000]]}]);
  expect((await check({candidate:{title:'다른 게임'}})).history.matches).toEqual([]);
  expect((await check({candidate:{contentId},blind_source:true}))).not.toHaveProperty('history');
});
