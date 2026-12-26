// A helper beside the editor: what it asks for never changes whose step an edit is, and what it heard lands on
// the cut as it is now. The first part goes through the MCP endpoint, the second through the tools it calls.
import {afterEach,describe,expect,it} from 'vitest';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createLocalStores} from './local-stores.mjs';
import {createProjectTools} from './project-tools.mjs';
import {createStudioMcp} from './studio-mcp.mjs';
import {freshDatabase,testDatabaseUrl} from './test/pg.mjs';

const A='local/'+'a'.repeat(64)+'.mp4',B='local/'+'b'.repeat(64)+'.mp4';
const clip=(id,startMs,durationMs=6000,more={})=>({id,contentId:A,startMs,durationMs,cues:[],...more});
const open=[];
afterEach(async()=>{for(const done of open.splice(0).reverse())await done()});

/** An account with one project behind the real endpoint. connect() gives a tool caller over a connection of its own. */
async function endpoint(){
 const base=await mkdtemp(path.join(tmpdir(),'side-work-')),work=path.join(base,'alice','work'),pg=await freshDatabase();
 open.push(()=>rm(base,{recursive:true,force:true}),()=>pg.drop());
 await mkdir(path.join(work,'.vimax'),{recursive:true});
 await writeFile(path.join(work,'.vimax','sessions.json'),JSON.stringify({sessions:{p1:{session_id:'p1',project_name:'One',updated_at:'2026-12-01',created_at:'2026-12-01'}}}));
 await pg.stores.accounts.ensure('alice');
 const mcp=createStudioMcp({auth:pg.stores.auth,storesFor:n=>pg.stores.forAccount(n),workHome:n=>path.join(base,n,'work'),secretKey:randomBytes(32)});
 const server=createServer((req,res)=>{const url=new URL(req.url,'http://'+req.headers.host);(url.pathname.startsWith('/api/')?mcp.manage(req,res,url,'alice'):mcp.handlePublic(req,res,url)).catch(()=>{if(!res.headersSent)res.writeHead(500).end()})});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 open.push(()=>{server.closeAllConnections();return new Promise(done=>server.close(done))});
 const at='http://127.0.0.1:'+server.address().port;
 const post=async(route,body,headers={})=>(await fetch(at+route,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)})).json();
 async function connect(name){
  const {access_token}=await post('/api/mcp-connections',{name},{origin:at}),authorization='Bearer '+access_token;
  const rpc=(method,params)=>post('/mcp',{jsonrpc:'2.0',id:1,method,params},{authorization});
  await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'Claude Code',version:'1'}});
  return async(tool,args={})=>(await rpc('tools/call',{name:tool,arguments:{project_id:'p1',...args}})).result.structuredContent;
 }
 const steps=async()=>(await pg.db.query("SELECT client,asked,revision_before AS a,revision AS b FROM pd_edit_log WHERE maker='agent' ORDER BY revision")).rows;
 const lines=async()=>(await pg.db.query('SELECT role,request,revision_after AS r FROM pd_traces WHERE revision_after IS NOT NULL ORDER BY id')).rows;
 return {connect,steps,lines};
}
const zoom=(revision,value,more={})=>({operation:'zoom',clip_id:'c1',zoom:value,revision,...more});

describe.skipIf(!testDatabaseUrl)('a brief belongs to the connection that asked for it',()=>{
 it('leaves the step of an editor alone when a helper of the same name reads the plan',async()=>{
  const {connect,steps,lines}=await endpoint(),editor=await connect('desk'),helper=await connect('laptop');
  await editor('skills_resolve',{intent:'Cut the ghost story tight',role:'editor'});
  await editor('timeline_import',{revision:0,timeline:{clips:[clip('c1',0)]}});
  await editor('timeline_edit',zoom(1,1.1));
  await helper('skills_resolve',{intent:'Listen for captions only',role:'sound'});
  await helper('project_read',{intent:'Listen for captions only',role:'sound'});
  await editor('timeline_edit',zoom(2,1.2));
  const own={client:'Claude Code',asked:'Cut the ghost story tight'};
  expect(await steps()).toEqual([{...own,a:0,b:1},{...own,a:1,b:3}]);
  expect(await lines()).toEqual([1,2,3].map(r=>({role:'editor',request:own.asked,r})));
  // A connection that never asked for a brief borrows nobody's.
  await (await connect('phone'))('timeline_edit',zoom(3,1.3));
  expect((await steps()).at(-1)).toEqual({client:'Claude Code',asked:'',a:3,b:4});
  expect((await lines()).at(-1)).toEqual({role:'pd',request:'',r:4});
 });
 it('goes by the role an edit names when several share one connection',async()=>{
  const {connect,steps,lines}=await endpoint(),shared=await connect('desk'),work={role:'editor'};
  await shared('skills_resolve',{intent:'Cut the ghost story tight',role:'editor'});
  await shared('timeline_import',{revision:0,timeline:{clips:[clip('c1',0)]},work});
  await shared('timeline_edit',zoom(1,1.1,{work}));
  await shared('skills_resolve',{intent:'Listen for captions only',role:'sound'});
  await shared('timeline_edit',zoom(2,1.2,{work}));
  expect((await steps()).at(-1)).toMatchObject({asked:'Cut the ghost story tight',a:1,b:3});
  expect((await lines()).at(-1)).toEqual({role:'editor',request:'Cut the ghost story tight',r:3});
 });
});

// ---------------------------------------------------------------- captions by footage

const w=(start_ms,end_ms,text,confidence=.95,more={})=>({start_ms,end_ms,text,confidence,...more});
const heard=(clip_id,from_ms,to_ms,words,more={})=>({clip_id,from_ms,to_ms,words,speech:words.map(({start_ms,end_ms})=>({start_ms,end_ms})),...more});
const byFile=(source_id,from_ms,to_ms,words,more={})=>{const {clip_id,...h}=heard('',from_ms,to_ms,words,more);return {...h,source_id}};
async function studio({linked=[A,B]}={}){
 const home=await mkdtemp(path.join(tmpdir(),'side-work-')),local=createLocalStores(home);
 await mkdir(path.join(home,'.working_dir','p1'),{recursive:true});
 const stores={...local,sources:{list:()=>linked,register:()=>false}};
 open.push(async()=>{local.close();await rm(home,{recursive:true,force:true})});
 const call=(tool,args={},on=stores)=>createProjectTools({home,stores:on,readProjects:async()=>({sessions:[{sessionId:'p1',projectName:'One'}]})}).call(tool,{project_id:'p1',...args},{source:'mcp',author:'Any client'});
 const read=async()=>(await call('timeline_read',{detail:'full'})).clips;
 // Every edit at the revision there is, as an editor who is alone would send it.
 const edit=async(operation,args={})=>{const {revision}=await call('timeline_read'),r=await call('timeline_edit',{operation,revision,...args});expect(r.status,JSON.stringify(r).slice(0,300)).toBe('saved');return r};
 const start=(...clips)=>call('timeline_import',{revision:0,timeline:{clips}});
 const pass=(revision,list,more={})=>call('timeline_edit',{operation:'caption_pass',revision,heard:list,...more});
 return {call,read,edit,start,pass,stores};
}
/** What a viewer reads, and at which moment of the footage. */
const shown=clips=>clips.map(c=>c.cues.map(q=>[q.text,c.startMs+Math.round(q.startMs*(c.rate??1))]));
const lineA=[w(10_500,11_500,' 문이'),w(11_500,12_400,' 열렸다')],lineB=[w(40_500,41_600,' 저기 봐')],lineC=[w(70_500,71_600,' 도망쳐')];

describe('a pass lands on the cut as it is now',()=>{
 it('leaves out a clip that was removed and still captions the others',async()=>{
  const {start,edit,pass,read}=await studio();
  await start(clip('c1',10_000),clip('c2',40_000),clip('c3',70_000));
  await edit('clip_remove',{clip_id:'c3'});
  const saved=await pass(1,[heard('c1',10_000,16_000,lineA),heard('c2',40_000,46_000,lineB),heard('c3',70_000,76_000,lineC)]);
  expect(saved,saved.reason).toMatchObject({status:'saved',revision:3,revisionBefore:2,note:expect.stringContaining('from r1 to r2'),
   caption_pass:{added:2,listened_at:1,not_in_cut:[{source_id:A,from_ms:70_000,to_ms:76_000}],facts:{clips_listened:2}}});
  expect(shown(await read())).toEqual([[['문이 열렸다',10_500]],[['저기 봐',40_500]]]);
 });
 it('leaves out a clip that shows another part of the footage now',async()=>{
  const {start,edit,pass,read}=await studio();
  await start(clip('c1',10_000),clip('c2',40_000));
  await edit('clip_trim',{clip_id:'c2',start_ms:90_000,duration_ms:6000});
  const saved=await pass(1,[heard('c1',10_000,16_000,lineA),heard('c2',40_000,46_000,lineB)]);
  expect(saved).toMatchObject({status:'saved',caption_pass:{added:1,still_to_listen:['c2']}});
  expect(shown(await read())).toEqual([[['문이 열렸다',10_500]],[]]);
 });
 it('gives both halves of a split clip their words',async()=>{
  const {start,edit,pass,read}=await studio(),words=[...lineA,w(14_000,15_000,' 누구야')];
  await start(clip('c1',10_000));
  const {clip_id:tail}=await edit('clip_split',{clip_id:'c1',at_ms:3000});
  await edit('clip_move',{clip_id:tail,index:0});
  const saved=await pass(1,[heard('c1',10_000,16_000,words)]);
  expect(saved).toMatchObject({status:'saved',caption_pass:{added:2,still_to_listen:[],facts:{clips_listened:2}}});
  expect(shown(await read())).toEqual([[['누구야',14_000]],[['문이 열렸다',10_500]]]);
 });
 it('gives another file under the same clip id none of the words',async()=>{
  const {call,start,pass,read}=await studio();
  await start(clip('c1',10_000),clip('c2',40_000));
  await call('timeline_import',{revision:1,timeline:{clips:[clip('c1',10_000,6000,{contentId:B}),clip('c2',40_000)]}});
  const list=[heard('c1',10_000,16_000,lineA),heard('c2',40_000,46_000,lineB)];
  // With the revision that was listened to, or with the footage named, also at the current one.
  for(const [revision,sent] of [[1,list],[2,list.map(h=>({...h,source_id:A}))]])
   expect(await pass(revision,sent,{dry_run:true})).toMatchObject({status:'valid',caption_pass:{added:1,not_in_cut:[{source_id:A,from_ms:10_000,to_ms:16_000}]}});
  expect((await pass(1,list)).status).toBe('saved');
  expect(await pass(1,list)).toMatchObject({status:'unchanged',note:expect.stringContaining('Nothing of what was heard is new')});
  expect(shown(await read())).toEqual([[],[['저기 봐',40_500]]]);
 });
 it('brings back no line that was deleted, silenced or muted',async()=>{
  const {call,start,edit,pass,read}=await studio();
  // The first line was written by hand before anybody listened.
  const cue=(text,startMs,endMs)=>({text,startMs,endMs});
  await start(clip('c1',10_000,6000,{cues:[cue('문이 열렸다',600,2200)]}),clip('c2',40_000),clip('c3',70_000));
  const clips=await read();clips[0].cues=[];
  await call('timeline_import',{revision:1,timeline:{clips}});
  await edit('silence',{clip_id:'c2',start_ms:0,duration_ms:3000});
  await edit('clip_audio',{clip_id:'c3',muted:true});
  const list=[heard('c1',10_000,16_000,[...lineA,w(14_000,15_000,' 누구야')]),heard('c2',40_000,46_000,[...lineB,w(44_000,45_000,' 가자')]),heard('c3',70_000,76_000,lineC)];
  const saved=await pass(1,list);
  expect(saved).toMatchObject({status:'saved',caption_pass:{added:2,muted:['c3'],left_out:[{clip_id:'c1',text:'문이 열렸다',reason:'the caption here was deleted'},{clip_id:'c2',text:'저기 봐',reason:'marked as meant to be silent'}]}});
  const after=[[['누구야',14_000]],[['가자',44_000]],[]];
  expect(shown(await read())).toEqual(after);
  // Somebody deletes a line the pass put up. Sent again, by clip or by footage, it stays away.
  const now=await read();now[0].cues=[];
  const {revision}=await call('timeline_import',{revision:saved.revision,timeline:{clips:now}});
  for(const [at,sent] of [[1,list],[saved.revision,list],[revision,list],[revision,list.map(h=>({...h,source_id:A}))]])expect((await pass(at,sent)).status).toBe('unchanged');
  expect(shown(await read())).toEqual([[],...after.slice(1)]);
 });
 it('puts footage that is used twice up twice, once each, and keeps what stands there',async()=>{
  const {start,pass,read,edit}=await studio();
  const own={text:'문이 열렸다!',startMs:400,endMs:2500,styleLocked:true,point:{x:.5,y:.3}};
  await start(clip('c1',10_000,6000,{cues:[own]}),clip('c2',8000,8000,{rate:2}),clip('c3',10_000,6000,{contentId:B}));
  await edit('clip_move',{clip_id:'c2',index:0});
  const saved=await pass(1,[heard('c1',10_000,16_000,lineA),heard('c2',8000,24_000,[...lineA,w(20_000,21_500,' 누구야')])]);
  expect(saved).toMatchObject({status:'saved',caption_pass:{added:2,kept:1}});
  const [twice,one,other]=await read();
  expect(shown([twice])).toEqual([[['문이 열렸다',10_500],['누구야',expect.any(Number)]]]);
  expect(one.cues).toEqual([own]);expect(other.cues).toEqual([]);
 });
 it('works it out again when somebody saves in between, and only then',async()=>{
  const {call,start,pass,read,stores,edit}=await studio();
  await start(clip('c1',10_000),clip('c2',40_000));
  let times=0;
  const busy={...stores,edits:scope=>{
   const db=stores.edits(scope);
   return scope!=='timeline'?db:{...db,save:async(id,revision,data)=>{if(times++<2)await edit('clip_trim',{clip_id:'c1',start_ms:10_000+times*100,duration_ms:5000});return db.save(id,revision,data)}};
  }};
  const list=[heard('c1',10_000,16_000,lineA),heard('c2',40_000,46_000,lineB)];
  const saved=await call('timeline_edit',{operation:'caption_pass',revision:1,heard:list},busy);
  expect(saved).toMatchObject({status:'saved',revisionBefore:3,revision:4,caption_pass:{added:2,listened_at:1}});
  expect(shown(await read())).toEqual([[['문이 열렸다',10_500]],[['저기 봐',40_500]]]);
  // Every other operation still needs the exact revision, and nobody listened to a cut that does not exist.
  expect(await call('timeline_edit',{operation:'zoom',clip_id:'c1',zoom:1.2,revision:1})).toEqual({status:'conflict',revision:4});
  expect(await pass(9,list)).toEqual({status:'conflict',revision:4});
 });
 it('says which part of a pass cannot be used and why',async()=>{
  const {start,pass,edit,read}=await studio();
  await start(clip('c1',10_000),clip('c2',40_000));await edit('clip_remove',{clip_id:'c2'});
  const strange='local/'+'c'.repeat(64)+'.mp4',{clip_id,...bare}=heard('c1',10_000,16_000,lineA);
  expect((await pass(1,[bare])).reason).toMatch(/heard\[0\] needs source_id or clip_id/);
  expect((await pass(1,[heard('gone',0,1000,[])])).reason).toMatch(/gone is not in revision 1/);
  expect((await pass(1,[byFile(strange,0,1000,[])])).reason).toMatch(/is not media of this project/);
  expect(await pass(1,[byFile(strange,0,1000,[]),byFile(A,10_000,16_000,lineA),byFile(A,40_000,46_000,lineB)],{clip_ids:['c9']})).toMatchObject({status:'unchanged',caption_pass:{unknown_source:[strange],added:0}});
  expect(await pass(1,[byFile(A,10_000,16_000,lineA)],{clip_ids:['c1']})).toMatchObject({status:'saved'});
  expect(shown(await read())).toEqual([[['문이 열렸다',10_500]]]);
 });
});

describe('what the idea sheet says about captions',()=>{
 const sheet=policy=>({starting_point:'footage',beats:[{id:'a',state:'planned',situation:'문'}],captions:{policy}});
 const list=[heard('c1',10_000,16_000,[...lineA,w(14_000,15_000,' 7시야',.5)]),heard('c2',40_000,46_000,lineB)];
 const begin=async policy=>{const s=await studio();await s.start(clip('c1',10_000),clip('c2',40_000));if(policy)expect((await s.call('design_save',{revision:0,design:sheet(policy)})).status).toBe('saved');return s};
 const stage=(r,name)=>r.work_state.stages.find(s=>s.stage===name);
 it('puts every line up without a sheet, or when it asks for every line',async()=>{
  for(const policy of [undefined,'every_line']){
   const {pass,read,call}=await begin(policy);
   expect(await pass(1,list)).toMatchObject({status:'saved',revision:2,caption_pass:{added:3}});
   expect(shown(await read()).flat()).toHaveLength(3);
   expect((await call('source_read')).total).toBe(0);
  }
 });
 it('keeps notes instead where captions are only wanted where needed, and puts the chosen ones up in one call',async()=>{
  const {call,pass,read,edit}=await begin('where_needed');
  await call('source_record',{revision:0,items:[{id:'mine',kind:'observation',channel:'image',source_id:A,start_ms:0,end_ms:900,evidence:'frame',text:'복도'}]});
  expect((await call('project_read',{include_progress:true})).work_state.offers.captions.why).toMatch(/notes to choose from/);
  const before=await read(),kept=await pass(1,list);
  expect(kept).toMatchObject({status:'saved',revision:1,note:expect.stringMatching(/^Kept as heard notes because the sheet says only where needed; nothing was put up/),
   caption_pass:{kept_as:'heard_notes',policy:'where_needed',lines_kept:3,unsure:1}});
  expect(kept.revisionBefore).toBeUndefined();
  expect(await read()).toEqual(before);
  expect(await pass(1,list)).toMatchObject({status:'unchanged',note:expect.stringMatching(/already listened to.*Nothing was put up/),caption_pass:{lines_kept:0}});
  const {total,items}=await call(kept.caption_pass.read.tool,kept.caption_pass.read.arguments);
  expect(total).toBe(3);expect(items.map(r=>[r.text,r.start_ms,!!r.check])).toEqual([['문이 열렸다',10_500,false],['7시야',14_000,true],['저기 봐',40_500,false]]);
  // Somebody else's notes stay, and a correction of a line is what goes up.
  const notes=await call('source_read');
  expect(await call('source_record',{revision:notes.revision,items:[{id:items[1].id,kind:'observation',channel:'speech',source_id:A,start_ms:14_000,end_ms:15_000,evidence:'listened',text:'일곱 시야'}]})).toMatchObject({status:'saved'});
  expect((await pass(1,list)).status).toBe('unchanged');
  await edit('clip_move',{clip_id:'c2',index:0});
  const put=(note_ids,revision=2)=>call('timeline_edit',{operation:'caption_pass',revision,note_ids});
  expect(await put([items[2].id],1)).toEqual({status:'conflict',revision:2});
  expect((await put(['h-000000000000'])).reason).toMatch(/h-000000000000 is not a heard line/);
  const up=await put([items[2].id,items[1].id]);
  expect(up).toMatchObject({status:'saved',revision:3,caption_pass:{added:2,chosen:2}});expect(up.caption_pass).not.toHaveProperty('still_to_listen');
  expect(shown(await read())).toEqual([[['저기 봐',40_500]],[['일곱 시야',14_000]]]);
  expect((await read()).flatMap(c=>c.cues).some(q=>q.check)).toBe(false);
  // Everything was heard, so nobody is sent to listen again and the chosen lines count as heard.
  expect(stage(up,'captions')).toMatchObject({state:'done',detail:'2 of 2 clips with sound listened to · 2 captions · 3 heard lines kept as notes'});
  expect(stage(up,'caption_review').state).toBe('done');
  expect(up.work_state.next?.tool).not.toBe('local_captions');
  expect((await put([items[2].id],3)).status).toBe('unchanged');
  // The clip is gone: said, and nothing else happens.
  await edit('clip_remove',{clip_id:'c1'});
  expect(await put([items[0].id],4)).toMatchObject({status:'unchanged',note:expect.stringContaining('1 of 1 chosen lines did not go up'),caption_pass:{not_placed:[{note_id:items[0].id}]}});
 });
 it('keeps the doubt and the place of text in the picture with a line',async()=>{
  const {call,pass,read}=await begin('where_needed');
  const kept=await pass(1,[{...heard('c1',10_000,16_000,[w(12_000,13_500,' 뭐라고',.3)]),screen_text:[{at_ms:12_700,x:.2,y:.84,w:.6,h:.08,text:'간판'}]}]),[line]=kept.caption_pass.lines;
  expect(line).toMatchObject({text:'뭐라고',check:{reasons:['low_confidence'],confidence:.3}});
  expect(JSON.stringify([kept,await call('source_read')])).not.toContain('간판');
  await call('timeline_edit',{operation:'caption_pass',revision:1,note_ids:[line.note_id]});
  const [cue]=(await read())[0].cues;
  expect(cue.check).toEqual({reasons:['low_confidence'],confidence:.3});expect(cue.point.y).toBeLessThan(.84);
 });
 it('keeps notes when the sheet wants no captions, and puts all up once it changes its mind',async()=>{
  const {call,pass,read}=await begin('none');
  expect((await call('project_read',{include_progress:true})).work_state.offers.captions.why).toMatch(/asks for no captions, so nothing is put up/);
  expect(await pass(1,list,{dry_run:true})).toMatchObject({status:'valid',dry_run:true,note:expect.stringContaining('the sheet says no captions'),caption_pass:{lines_kept:3}});
  expect((await call('source_read')).total).toBe(0);
  expect((await pass(1,list)).status).toBe('saved');
  await call('design_save',{revision:1,patch:{top:{captions:{policy:'every_line'}}}});
  expect(await pass(1,list)).toMatchObject({status:'saved',revision:2,caption_pass:{added:3}});
  expect(shown(await read()).flat()).toHaveLength(3);
 });
 it('says nothing of the sheet to an editor who works blind',async()=>{
  const {call,start}=await studio();
  await start(clip('c1',10_000));await call('design_save',{revision:0,design:sheet('none')});
  const {cut_id}=await call('timeline_import',{revision:0,cut_label:'Mine',blind_source:true,timeline:{clips:[clip('mine',10_000)]}});
  const saved=await call('timeline_edit',{cut_id,blind_source:true,operation:'caption_pass',revision:1,heard:[heard('mine',10_000,16_000,lineA)]});
  expect(saved).toMatchObject({status:'saved',revision:2,caption_pass:{added:1}});
  expect(JSON.stringify(saved)).not.toMatch(/sheet|policy/);
 });
});
