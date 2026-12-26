// Records kept for memory: what the creator played, what was sent, the edits of a job and how it stood when it was rendered.
import {expect,it} from 'vitest';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createCompactor} from '../compactor.mjs';
import {readSessionIds} from '../server-lib.mjs';
import {GONE_AFTER} from './pd-memory.mjs';
import {cutFacts,cutMeasures,cutSnapshot,snapshotDelta} from '../edit-facts.mjs';
import {freshDatabase} from '../test/pg.mjs';
import {createPgRenderStore} from './render-store.mjs';
import {draft,studioTest as db} from '../test/memory-studio.mjs';
import {TOOL_DEFINITIONS} from '../project-tools.mjs';
import {createStudioTools} from '../studio-tools.mjs';

const zoom=(revision,id='c1',value=1.4,work)=>({operation:'zoom',clip_id:id,zoom:value,revision,...(work?{work}:{})});
const kit=({pg,m})=>({
 views:async()=>(await pg.db.query('SELECT project_id,revision,from_ms,to_ms FROM pd_views ORDER BY id')).rows.map(r=>[r.project_id,r.revision,r.from_ms,r.to_ms]),
 shown:async()=>(await pg.db.query('SELECT s.*,t.tool,t.client FROM pd_shown s JOIN pd_traces t ON t.id=s.trace_id ORDER BY trace_id')).rows,
 ends:async()=>(await pg.db.query('SELECT revision,left_open FROM pd_job_ends ORDER BY revision')).rows,
 act:async(p,a)=>m.change(p,{...a,revision:(await m.read(p)).revision})});

db('takes what was played from the page of the creator only',async s=>{
 const {start,stores,m,as}=s,{views,act}=kit(s);await start('p1');
 const tools=createStudioTools({stores,readBody:async r=>r.body,exists:async id=>id==='p1',send:(res,status,body)=>Object.assign(res,{status,body})});
 const put=async(spans,{id='p1',origin='http://studio',type='application/json',method='PUT'}={})=>{const res={};
  await tools({method,headers:{origin,'content-type':type},body:Buffer.from(JSON.stringify({spans}))},res,new URL('http://studio/api/studio-views?session='+id));return res.status};
 const span={revision:1,from_ms:0,to_ms:4000};
 expect(await put([span],{origin:'http://elsewhere'})).toBe(403);expect(await put([span],{method:'GET'})).toBe(403);expect(await put([span],{type:'text/plain'})).toBe(403);
 expect(await put([span],{id:'p9'})).toBe(404);
 for(const bad of [[{...span,revision:7}],[{...span,to_ms:0}],[{...span,from_ms:-1}],[{...span,from_ms:'0'}],'x',Array(51).fill(span)])expect(await put(bad),JSON.stringify(bad).slice(0,60)).toBe(400);
 expect(await views()).toEqual([]);
 // Playing on from where the last note ended is one stretch.
 expect(await put([span,{revision:1,from_ms:4010,to_ms:6000},{revision:1,from_ms:9000,to_ms:9500}])).toBe(200);expect(await put([{revision:1,from_ms:9500,to_ms:11000}])).toBe(200);
 expect(await views()).toEqual([['p1',1,0,6000],['p1',1,9000,11000]]);
 // No agent can write it: no tool names it, and what a viewer says it watched is not it.
 expect(TOOL_DEFINITIONS.filter(t=>/studio-views|pd_views|playback record/i.test(JSON.stringify(t)))).toEqual([]);
 await as('A')('edit_review',{action:'viewer_record',review_revision:0,revision:1,basis:'watched',observations:[{id:'o1',start_ms:0,end_ms:1000,kind:'question',text:'왜 멈췄지'}]});
 expect(await views()).toHaveLength(2);
 await act('p1',{type:'settings',channel:'',paused:true});expect(await put([span])).toBe(200);expect(await views()).toHaveLength(2);
});
db('keeps the block of memory as it was sent, and none for a blind call',async s=>{
 await s.known('p1','framing.zoom:+');
 const {start,as,byHand,settle,chat}=s,{shown,act}=kit(s);
 await start('p1','p2','p3');await as('A','p1')('timeline_edit',zoom(1));await byHand('p1',d=>{d.clips[0].zoom=1.8;return d});await settle('p1');
 const told=await as('B','p2')('skills_resolve',{intent:'첫 장면을 가깝게 보여주자'});
 const row=(await shown()).at(-1);expect(row).toMatchObject({project_id:'p2',tool:'skills_resolve',client:'B'});expect(row.block).toEqual(told.experience);
 // A point and the reactions behind it are no part of a block any more, so a block quotes none.
 expect(row.ids).toEqual([]);expect(Object.keys(row.block).sort()).toEqual(['last_job','note']);
 const n=(await shown()).length;
 await as('B','p2')('skills_resolve',{intent:'첫 장면을 가깝게 보여주자',blind_source:true});await as('B','p2')('project_read',{intent:'첫 장면',blind_source:true});
 await act('p3',{type:'settings',channel:'',paused:true});await as('B','p3')('skills_resolve',{intent:'첫 장면을 가깝게 보여주자'});
 expect(await shown()).toHaveLength(n);
 // The chat sends it too.
 const seen=[];await chat([{collaboration_intent:'discuss',reply:'네',actions:[]}],seen).runTurn('p2','첫 장면 이야기해 보자');
 const last=(await shown()).at(-1);expect(last).toMatchObject({tool:'pd_chat'});expect(JSON.stringify(seen[0].messages)).toContain(last.block.last_job.still_open[0]);
 // Removing a point leaves it: the block never quoted one. (What quotes a unit or a memory goes with it: experiences.test.mjs, memories.test.mjs.)
 const [point]=(await s.m.learned('p2')).weighed,n2=(await shown()).length;await act('p2',{type:'remove',id:point.id});expect(await shown()).toHaveLength(n2);
});
db('keeps how the job stood at a rendered revision, and at the latest one',async s=>{
 const {start,as,settle,m,byHand,pg}=s,{ends}=kit(s);
 await start('p1');await as('A')('timeline_edit',zoom(1));await settle();expect((await ends()).map(e=>e.revision)).toEqual([2]);
 await m.rendered('p1',2);await settle();
 await byHand('p1',d=>{d.clips[2].cues=[];return d});await settle();await byHand('p1',d=>{d.clips[1].cues=[];return d});await settle();
 // A save on top of a render that is still being made does not take how that revision stood.
 const now=await ends();expect(now.map(e=>e.revision)).toEqual([2,3,4]);
 expect(now[0].left_open.some(r=>r.what==='clips_without_captions')).toBe(false);expect(now[2].left_open.find(r=>r.what==='clips_without_captions')?.n).toBe(2);
 const old=()=>pg.db.query("UPDATE pd_job_ends SET at=at-interval '8 days'"),left=async()=>{await settle();return (await ends()).map(e=>e.revision)};
 const store=createPgRenderStore(pg.db),job=await store.create('alice',{projectId:'p1',label:'x',recipe:{},media:[],facts:{revision:3}});
 await old();expect(await left()).toEqual([2,3,4]);
 await store.cancel('alice',job.id);await old();expect(await left()).toEqual([2,4]);
});

// ---------------------------------------------------------------- the edit log: one record per step of work on a cut
const log=async(pg,more='')=>(await pg.db.query('SELECT * FROM pd_edit_log '+more+' ORDER BY video,revision')).rows;
const cutOf=(n,more={})=>({heading:'',clips:Array.from({length:n},(_,i)=>({contentId:'local/'+'a'.repeat(64)+'.mp4',id:'k'+i,startMs:i*5000,durationMs:4000,cues:[],...more}))});
db('leaves one record for every kind of change to a cut, whoever made it',async s=>{
 const {start,as,byHand,m,pg,stores}=s;await start('p1');
 const a=as('A','p1','grant-1');
 await a('skills_resolve',{intent:'가'.repeat(500)});
 await a('timeline_edit',zoom(1));                                                  // r2: a tool edit
 await byHand('p1',d=>{d.clips[0].zoom=1.8;return d});                               // r3: by hand
 await a('timeline_import',{revision:3,timeline:cutOf(3)});                          // r4: a whole cut
 await a('timeline_edit',{operation:'caption_direct',revision:4,lines:[{clip_id:'k0',start_ms:0,end_ms:900,text:'하나'}]});   // r5: captions
 await a('timeline_restore',{revision:2});                                           // r6: an earlier one again
 await byHand('p1',d=>structuredClone(d));                                           // r7: saved again as it was
 await m.sweep({open:true});
 const rows=await log(pg),revision=await stores.edits('timeline').version('p1');
 expect(rows.map(r=>r.revision)).toEqual(Array.from({length:revision},(_,i)=>i+1));
 expect(rows.map(r=>[r.maker,r.kind])).toEqual([['tool','edit'],['agent','edit'],['hand','hand'],['agent','import'],['agent','captions'],['agent','restore'],['hand','hand']]);expect(revision).toBe(7);expect(rows[6].changed.facts).toEqual([]);
 expect(rows[5]).toMatchObject({restored_to:2,tool:'timeline_restore'});
 // Who, over which connection, and what was asked: whole here, cut on the ledger.
 expect(rows[1]).toMatchObject({client:'A',mcp_grant:'grant-1',tool:'timeline_edit',operations:['zoom'],seen:null,blind:false,backfilled:false,measure:1});
 expect([...rows[1].asked].length).toBe(500);expect((await m.ledger('p1')).find(t=>t.revision_after===2).request.length).toBe(300);
 // What changed, where, and the edit as it then stood.
 expect(rows[1].changed.facts).toEqual([{subject:'framing.zoom:+',count:1}]);expect(rows[1]).toMatchObject({clips:['c1'],from_ms:0,to_ms:4000,parts:[{clip:'c1',was:{durationMs:4000},is:{zoom:1.4}}]});
 expect(rows[1].snapshot).toMatchObject({clips:3,captions:3,length_ms:12000});expect(rows[1].delta).toEqual({means:{'framing.zoom':.13}});
 expect(rows[2]).toMatchObject({answers:2,kindof:{genres:[],tone:''}});
});
db('keeps one record for the saves an agent makes in answer to one request',async s=>{
 const {start,as,byHand,m,pg,stores}=s;await start('p1');
 const a=as('A','p1','grant-1'),steps=async()=>(await log(pg,'WHERE revision>1')).map(r=>[r.maker,r.revision_before,r.revision,r.revisions]);
 let at=1;
 const edit=async(who=a,n=at)=>{at=(await who('timeline_edit',zoom(at,'c'+(1+n%3),1.1+n/20))).revision};
 // One request, ten saves and a caption pass: one step.
 await a('skills_resolve',{intent:'놀라는 장면 위주로 빠르게 정리해줘'});
 for(let i=0;i<10;i++)await edit();
 at=(await a('timeline_edit',{operation:'caption_direct',revision:at,lines:[{clip_id:'c1',start_ms:2000,end_ms:2900,text:'하나'}]})).revision;
 expect(await steps()).toEqual([['agent',1,12,11]]);
 // Another request is another step. So is another agent, and the creator's own hand.
 await a('skills_resolve',{intent:'자막을 더 크게 해줘'});await edit();await edit();
 expect(await steps()).toEqual([['agent',1,12,11],['agent',12,14,2]]);
 at=await byHand('p1',d=>{d.clips[0].zoom=1.9;return d});at=await byHand('p1',d=>{d.clips[1].zoom=1.9;return d});
 await edit();await edit(as('B','p1','grant-2'));
 expect(await steps()).toEqual([['agent',1,12,11],['agent',12,14,2],['hand',14,16,2],['agent',16,17,1],['agent',17,18,1]]);
 // Every cut of a step is still there, and the record says what the step did from its start to its end.
 await m.sweep({open:true});
 const [first,,hand]=await log(pg,'WHERE revision>1');
 expect(first).toMatchObject({client:'A',mcp_grant:'grant-1',asked:'놀라는 장면 위주로 빠르게 정리해줘',kind:'edit',measure:1,closed_at:expect.any(Date)});
 expect(first.operations).toEqual(['zoom','caption_direct']);expect(first.clips.sort()).toEqual(['c1','c2','c3']);expect(first.changed.facts.map(f=>f.subject)).toContain('framing.zoom:+');
 expect(first.snapshot).toMatchObject({clips:3});expect(hand).toMatchObject({answers:14,changed:{facts:[{subject:'framing.zoom:+',count:2}]}});
 expect(await stores.edits('timeline').version('p1')).toBe(18);
 // Rendering ends what is open: the next save of the same agent under the same request starts anew.
 await edit(as('B','p1','grant-2'));await m.rendered('p1',at);await edit(as('B','p1','grant-2'));
 expect((await steps()).slice(-2)).toEqual([['agent',17,19,2],['agent',19,20,1]]);
 // The same steps come out when the records are made afterwards from the cuts and the ledger.
 const was=(await steps()).slice(0,5);await pg.db.query('DELETE FROM pd_edit_log');await m.sweep({open:true});
 expect((await steps()).slice(0,5)).toEqual(was);expect((await log(pg)).every(r=>r.backfilled&&r.measure===1&&r.closed_at)).toBe(true);
});
db('finishes a step that a stop left open and unmeasured',async s=>{
 const {start,as,m,pg}=s;await start('p1');
 const a=as('A','p1','grant-1');let at=1;
 for(let i=0;i<3;i++)at=(await a('timeline_edit',zoom(at,'c1',1.2+i/10))).revision;
 // Still open, so nothing looks at it yet.
 await m.sweep();expect((await log(pg,'WHERE revision>1'))[0]).toMatchObject({revision_before:1,revision:4,revisions:3,measure:null,closed_at:null});
 // The process stopped here. Later the step is idle, and the sweep measures it as it stands.
 await pg.db.query("UPDATE pd_edit_log SET last_at=last_at-interval '6 minutes'");
 await m.sweep();expect((await log(pg,'WHERE revision>1'))[0]).toMatchObject({revisions:3,measure:1,parts:[{clip:'c1',was:{durationMs:4000},is:{zoom:1.4}}]});
 // It is over: what the same agent saves now is a new step.
 await a('timeline_edit',zoom(at,'c2'));expect((await log(pg,'WHERE revision>1')).map(r=>r.revisions)).toEqual([3,1]);
});
db('has the record of a change whose ledger line never arrived, and measures later what a crash left',async s=>{
 const {start,stores,m,pg}=s;await start('p1');
 const broken={...stores,pdMemory:()=>({...stores.pdMemory(),trace:async()=>{throw Error('down')}})};
 const {createProjectTools}=await import('../project-tools.mjs');
 const saved=await createProjectTools({home:s.home,stores:broken,readProjects:async()=>({sessions:[{sessionId:'p1',projectName:'Untitled'}]})}).call('timeline_edit',{project_id:'p1',...zoom(1)},{source:'mcp',author:'A'});
 expect(saved.status).toBe('saved');
 await pg.db.query('UPDATE pd_edit_log SET measure=NULL,changed=NULL,snapshot=NULL');
 await m.sweep({open:true});
 expect((await log(pg)).map(r=>[r.revision,r.maker,r.trace_id,r.measure,r.changed.facts.length])).toEqual([[1,'tool',null,1,0],[2,'tool',null,1,1]]);
});
db('notes what the creator had played before changing something by hand',async s=>{
 const {start,as,byHand,m,pg}=s;await start('p1');
 await m.viewed('p1',[{revision:1,from_ms:4200,to_ms:6400}]);
 await byHand('p1',d=>{d.clips[1].zoom=1.5;return d});await as('A')('timeline_edit',zoom(2,'c3'));
 // Three quarters of an hour later what was played then is no longer what they have in front of them.
 await m.sweep({open:true});await pg.db.query("UPDATE pd_views SET at=at-interval '45 minutes'");await byHand('p1',d=>{d.clips[1].zoom=1.6;return d});
 await m.sweep({open:true});
 expect((await log(pg,'WHERE revision>1')).map(r=>r.seen)).toEqual([{revision:1,clip_id:'c2',at_ms:6400,how:'played'},null,null]);
});
db('writes nothing while paused and makes those records when the pause ends',async s=>{
 const {start,as,byHand,m,pg}=s,{act}=kit(s);await start('p1');
 await act('p1',{type:'settings',channel:'',paused:true});
 await as('A')('timeline_edit',zoom(1));await byHand('p1',d=>{d.clips[0].zoom=1.8;return d});await m.sweep({open:true});
 expect((await log(pg)).map(r=>r.revision)).toEqual([1]);
 await act('p1',{type:'settings',channel:'',paused:false});await m.sweep({open:true});
 expect((await log(pg)).map(r=>[r.revision,r.maker,r.backfilled,r.measure])).toEqual([[1,'tool',false,1],[2,'agent',true,1],[3,'hand',true,1]]);
});
db('keeps every record when the ledger is trimmed, a point is removed or the video is deleted',async s=>{
 await s.known('p1','framing.zoom:+');
 const {start,as,byHand,settle,m,pg}=s,{act}=kit(s);await start('p1','p2');
 await as('A','p1')('timeline_edit',zoom(1));await byHand('p1',d=>{d.clips[0].zoom=1.8;return d});await settle('p1');await m.sweep({open:true});
 // Six thousand changes: the ledger keeps its thousand lines, the log all of them.
 await pg.db.query("INSERT INTO pd_traces(account_id,project_id,source,client,tool,revision_before,revision_after,outcome,judged_revision,parts,subjects,digested) SELECT 'alice','p1','mcp','A','t',n+9,n+10,'kept',99999,'[]','[]',true FROM generate_series(1,6000) n");
 await pg.db.query("INSERT INTO pd_edit_log(account_id,project_id,video,revision,revision_before,at,last_at,closed_at,measure) SELECT 'alice','p1','p1',n+10,n+9,now(),now(),now(),1 FROM generate_series(1,6000) n");
 await settle('p1');
 expect((await pg.db.query('SELECT (SELECT count(*)::int FROM pd_traces WHERE revision_after IS NOT NULL) AS lines,(SELECT count(*)::int FROM pd_edit_log) AS records')).rows[0]).toMatchObject({records:6004});
 expect((await pg.db.query('SELECT count(*)::int AS n FROM pd_traces')).rows[0].n).toBeLessThanOrEqual(1005);
 const before=JSON.stringify(await log(pg));
 const [point]=(await m.learned('p1')).weighed;await act('p1',{type:'remove',id:point.id});
 expect(JSON.stringify(await log(pg))).toBe(before);
 await m.clear('p1');
 const after=await log(pg,"WHERE video='p1'");expect(after).toHaveLength(6003);expect(new Set(after.map(r=>r.project_id))).toEqual(new Set(['']));
 expect(JSON.stringify(after.map(({project_id,...r})=>r))).toBe(JSON.stringify(JSON.parse(before).filter(r=>r.video==='p1').map(({project_id,...r})=>r)));
 // There is no way to make a project forget.
 await expect(act('p2',{type:'forget'})).rejects.toMatchObject({statusCode:400});
});
db('notes on the record when its revision was rendered, here or on the computer of the creator',async s=>{
 const {start,as,m,pg}=s;await start('p1');await as('A')('timeline_edit',zoom(1));
 await m.rendered('p1',2);
 const made=await pg.stores.auth.createGrant({accountId:'alice',clientId:'c1',clientName:'PC',userAgent:'x',scopes:['studio'],resource:'http://studio',source:'test'}),grant={id:made.id??made.grant?.id,accountId:'alice'},job=await pg.stores.renders.create('alice',{projectId:'p1',label:'x',recipe:{},media:[],facts:{revision:1}});
 await pg.stores.renders.claim(grant);await pg.stores.renders.finish(grant,job.id,{result:{name:'x.mp4'}});
 await expect.poll(async()=>(await log(pg)).map(r=>!!r.rendered_at)).toEqual([true,true]);
});
it('measures a cut the same way for a record as for a comparison, within its size',()=>{
 const c=(id,n,x={})=>({id,path:'uploads/f'+(n%30)+'.mp4',startMs:n*5000,durationMs:4000,cues:[{text:'가',startMs:0,endMs:1500}],...x});
 const a={version:1,heading:'',clips:[c('a',0),c('b',1,{zoom:1.4}),c('c',2)]},b={...a,clips:[c('a',0,{durationMs:1500}),c('b',1,{zoom:2})],fadeOutMs:800};
 const [x,y]=[cutMeasures(a),cutMeasures(b)];
 expect(cutFacts(a,b).map(f=>f.subject).sort()).toEqual(Object.keys(x).filter(k=>Math.abs(y[k]-x[k])>Math.max(x[k],y[k])*.1).map(k=>k+(y[k]>x[k]?':+':':-')).sort());
 expect(cutSnapshot(a).means).toEqual(Object.fromEntries(Object.entries(x).map(([k,v])=>[k,Math.round(v*100)/100])));
 expect(snapshotDelta(cutSnapshot(a),cutSnapshot(structuredClone(a)))).toEqual({});
 expect(snapshotDelta(cutSnapshot(a),cutSnapshot(b))).toMatchObject({clips:-1,length_ms:-6500,effects:{fade_ms:800}});
 const big={version:1,heading:'',clips:Array.from({length:400},(_,i)=>c('c'+i,i))},design={beats:Array.from({length:60},(_,i)=>({id:'beat-'+i,situation:'가'.repeat(80)}))};
 expect(Buffer.byteLength(JSON.stringify(cutSnapshot(big,design)))).toBeLessThanOrEqual(2000);
});
it('writes the edit log without any model',async()=>{
 const {readFile}=await import('node:fs/promises');
 for(const file of ['edit-log.mjs','../edit-facts.mjs'])expect(await readFile(new URL(file,import.meta.url),'utf8')).not.toMatch(/fetch|loadEndpoint|endpoint|apiKey/i);
});
db('marks the records of a video that was deleted before there were records, and measures on past a cut that cannot be read',async s=>{
 const {start,stores,m,as,pg}=s;
 await start('p1','p2');await as('A','p1','g1')('timeline_edit',zoom(1));
 await stores.conversations().append('p1',{role:'user',author:'creator',text:'p1에서 한 말'});
 await s.settle('p1');
 // As the server before this one left a deleted video: its cuts and messages, no record, no row of its own.
 await pg.db.query("DELETE FROM pd_edit_log WHERE video='p1'");
 for(const table of ['pd_traces','pd_reviews'])await pg.db.query('DELETE FROM '+table+" WHERE project_id='p1'");
 // A cut nobody can read, in a living video.
 await pg.db.query("ALTER TABLE edit_revisions DISABLE TRIGGER ALL");
 await pg.db.query(`UPDATE edit_revisions SET data='{"version":1,"clips":null}' WHERE project_id='p2' AND scope='timeline'`);
 await pg.db.query("ALTER TABLE edit_revisions ENABLE TRIGGER ALL");
 await stores.edits('timeline').save('p3',0,draft());await as('A','p3','g1')('timeline_edit',zoom(1));
 await m.sweep({open:true});await m.sweep({open:true});
 const rows=async()=>(await pg.db.query('SELECT video,project_id,revision,backfilled,measure IS NOT NULL AS measured FROM pd_edit_log ORDER BY video,revision')).rows.map(r=>[r.video,r.project_id,r.revision,r.backfilled,r.measured].join());
 expect(await rows()).toEqual(['p1,p1,1,true,true','p1,p1,2,true,true','p2,p2,1,false,true','p3,p3,1,false,true','p3,p3,2,false,true']);
 // Whoever knows which videos there are says so: the deleted one's records stay, marked as of a video that is gone.
 // Marking cannot be taken back, so one look is not enough: a list without the video twice, some time apart.
 const later=Date.now()+(GONE_AFTER+1)*60_000;
 expect(await m.known(['p2','p3'])).toBe(0);expect(await m.known(['p2','p3'])).toBe(0);expect((await rows()).slice(0,2)).toEqual(['p1,p1,1,true,true','p1,p1,2,true,true']);
 // Listed again in between: it was never gone, and the count starts over.
 expect(await m.known(['p1','p2','p3'])).toBe(0);expect(await m.known(['p2','p3'],{now:later})).toBe(0);
 expect(await m.known(['p2','p3'],{now:later+(GONE_AFTER+1)*60_000})).toBe(1);expect(await m.known(['p2','p3'],{now:later+(GONE_AFTER+2)*60_000})).toBe(0);expect(await m.known('p2')).toBe(false);
 expect((await rows()).slice(0,2)).toEqual(['p1,,1,true,true','p1,,2,true,true']);
});
db('never takes a list of videos that is empty or could not be read for "every video is gone"',async s=>{
 const {m,start,byHand,pg}=s;
 await start('p1','p2');await byHand('p1',d=>{d.clips[1].durationMs=3900;return d});await byHand('p2',d=>{d.clips[1].durationMs=3900;return d});await m.sweep({open:true});
 await pg.db.query("INSERT INTO pd_reviews(account_id,project_id) VALUES('alice','p1'),('alice','p2') ON CONFLICT DO NOTHING");
 await pg.db.query(`INSERT INTO pd_experiences(account_id,project_id,video,at,fact,gist,records,writer,backing) SELECT 'alice',p,p,now(),'x','x','[]','code','hand' FROM unnest(ARRAY['p1','p2']) p`);
 const state=async()=>[(await pg.db.query("SELECT DISTINCT project_id,video FROM pd_edit_log ORDER BY video")).rows.map(r=>r.project_id+'='+r.video).join(),(await pg.db.query('SELECT project_id,state FROM pd_experiences ORDER BY video')).rows.map(r=>r.project_id+':'+r.state).join()];
 const before=await state(),far=Date.now()+86_400_000;
 expect(before).toEqual(['p1=p1,p2=p2','p1:live,p2:live']);
 // An empty list, however often and however long: nothing.
 expect(await m.known([])).toBe(false);expect(await m.known([],{now:far})).toBe(false);expect(await state()).toEqual(before);
 // The worker's run with a list that is empty, that fails to be read, or that is no list.
 for(const listProjects of [async()=>[],async()=>{throw Error('unreadable')},()=>{throw Error('unreadable')},async()=>null]){
  const c=createCompactor({stores:{pdMemory:()=>m},listProjects,loadEndpoint:async()=>({baseUrl:'https://llm.example/v1',apiKey:'k',model:'x'}),fetchImpl:async()=>new Response('no',{status:500})});
  await c.run('p1');await c.run('p1');
  expect(await state()).toEqual(before);
 }
 expect((await pg.db.query("SELECT engine->'missing' AS missing FROM pd_reviews WHERE project_id=''")).rows[0]?.missing??{}).toEqual({});
 // The file itself: cut off in the middle, or not there, it fails instead of saying there are no videos.
 const dir=await mkdtemp(path.join(tmpdir(),'sessions-'));await mkdir(path.join(dir,'.vimax'));
 await expect(readSessionIds(dir)).rejects.toThrow();
 await writeFile(path.join(dir,'.vimax','sessions.json'),'{"sessions": {"p1": {"session_id"');await expect(readSessionIds(dir)).rejects.toThrow();
 await writeFile(path.join(dir,'.vimax','sessions.json'),'{"active_session_id":""}');await expect(readSessionIds(dir)).rejects.toThrow();
 // One odd record does not hide the others.
 await writeFile(path.join(dir,'.vimax','sessions.json'),JSON.stringify({sessions:{p1:{session_id:'p1',project_name:'a'},p2:{session_id:'p2',updated_at:5,project_name:'b'},p3:null}}));
 expect(await readSessionIds(dir)).toEqual(['p1','p2','p3']);
 await rm(dir,{recursive:true,force:true});
});
db('knows whose save it was when the note sent with it holds what cannot be stored',async s=>{
 const {start,as,pg}=s;await start('p1');
 expect((await as('A','p1','g1')('timeline_edit',zoom(1,'c1',1.4,{why:'a\u0000b',rejected:[{option:'x\u0000y'}]}))).status).toBe('saved');
 await expect.poll(async()=>(await pg.db.query("SELECT maker,why FROM pd_edit_log WHERE revision=2")).rows).toEqual([{maker:'agent',why:'ab'}]);
});
