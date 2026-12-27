import {it,expect,afterEach} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalStores} from './local-stores.mjs';
import {createProjectTools} from './project-tools.mjs';
import {catalog,classify,history,prepare,profile,sequence,initialize} from './work-history.mjs';

const clean=[];
afterEach(()=>{while(clean.length)clean.pop()()});
function fixture(){
 const home=mkdtempSync(join(tmpdir(),'studio-history-')), stores=createLocalStores(home);
 clean.push(()=>{stores.close();rmSync(home,{recursive:true,force:true})});
 const sessions=[{sessionId:'a',projectName:'First'},{sessionId:'b',projectName:'Second'}];
 const tools=createProjectTools({home,stores,readProjects:async()=>({sessions}),services:{createProject:async()=> 'b'}});
 return {stores,sessions,tools};
}
const ctx={source:'mcp',author:'Editor'};
it('gives imported soundtracks a seekable source origin and preserves explicit offsets',async()=>{
 const {tools,stores}=fixture();
 const timeline={clips:[{contentId:'local/'+'a'.repeat(64)+'.mp4',durationMs:9000}],
  tracks:[{id:2,type:'audio',role:'overlay'}],
  overlays:[0,4000].map(at=>({lane:2,contentId:'local/'+'b'.repeat(64)+'.m4a',at,duration:4000,...(at?{sourceMs:550}:{} )}))};
 const result=await tools.call('timeline_import',{project_id:'a',revision:0,timeline},ctx);
 expect(result.status,JSON.stringify(result).slice(0,300)).toBe('saved');
 expect(stores.edits('timeline').read('a').data.overlays.map(x=>x.sourceMs)).toEqual([0,550]);
});
it('settles feedback once before switching and reads it by reference in the next plan',async()=>{
 const {tools,stores,sessions}=fixture();
 const create=args=>tools.call('project_create',{name:'Second',video_type:'film',...args},ctx);
 const proposal=await tools.call('conversation_append',{project_id:'a',revision:0,kind:'proposal',text:'Dance'},ctx);
 const m=await stores.conversations().append('a',{role:'user',author:'Creator',text:'The singer needs a different lead'});
 const decide=work=>tools.call('conversation_append',{project_id:'a',kind:'decision',text:'Hold this version',work},ctx);
 expect(await decide({})).toMatchObject({status:'invalid',feedback_id:m.id});
 expect((await create({})).status).toBe('invalid');
 expect((await create({transition:{source:'a',decision:proposal.id}})).status).toBe('invalid');
 const decision=await decide({feedback_id:m.id,proposal_id:proposal.id,why:'Wrong mood',next:'Try Harry'});
 const transition={source:'a',decision:decision.id};
 expect((await create({transition:{...transition,source:'missing'}})).status).toBe('invalid');
 expect((await create({transition})).handoff).toMatchObject({creator:m.text,reason:'Wrong mood'});
 expect((await history(stores,'a')).filter(e=>e.stage==='decision')).toHaveLength(1);
 const workflow=await profile(stores,'b');
 expect(workflow.transition).toEqual(transition);
 expect((await tools.continuity('b')).workflow.handoff.creator).toBe(m.text);
 stores.conversations().append('a',{role:'user',author:'Creator',text:'Actually keep the original'});
 expect((await create({transition})).status).toBe('invalid');
 expect(JSON.stringify(workflow)).not.toContain(m.text);
 const {gatherPlanning}=await import('./planning-research.mjs');
 const read=list=>gatherPlanning(stores,list,'b',workflow,'plan');
 expect((await read(sessions)).handoff.creator).toBe(m.text);
 expect((await read(sessions.slice(1))).handoff).toBeUndefined();
});
it('classifies existing work, rejects stale updates and ignores inaccessible sources',async()=>{
 const {stores,sessions}=fixture();
 expect(await catalog(stores,sessions)).toEqual({projects:[],types:[]});
 await classify(stores,'a','film-mv',0);
 await expect(classify(stores,'a','game',0)).rejects.toMatchObject({statusCode:409});
 await expect(prepare(stores,sessions,'game','a')).rejects.toMatchObject({statusCode:409});
 await expect(prepare(stores,sessions.slice(1),'film-mv','a')).rejects.toMatchObject({statusCode:404});
 await expect(prepare(stores,sessions,'film-mv','a')).rejects.toMatchObject({statusCode:409});
});
it('records proposals, reasoning, preserved cuts and a frozen sequence without copying the text',async()=>{
 const {stores,tools}=fixture();
 await classify(stores,'a','film-mv',0);
 const note=await tools.call('conversation_append',{project_id:'a',kind:'proposal',revision:0,text:'private material',work:{why:'movement',rejected:[{option:'other',why:'slow'}]}},ctx);
 expect(note.status).toBe('saved');
 stores.edits('timeline').save('a',0,{clips:[{}]});
 stores.edits('review').save('a',0,{cuts:[{label:'A',at:{scope:'timeline',revision:1}}]});
 const events=await history(stores,'a');
 expect(events.find(e=>e.stage==='plan')).toMatchObject({why:'movement',rejected:['other · slow']});
 expect(events.find(e=>e.stage==='timeline')).toMatchObject({clips:1,cuts:['A']});
 const result=await tools.call('project_create',{name:'Second',video_type:'film-mv',workflow_from:'a',independent:true},ctx);
 expect(result.workflow.steps).toEqual(['plan','timeline','review']);
 stores.edits('timeline').save('a',1,{clips:[]});
 expect((await profile(stores,'b')).steps).toEqual(result.workflow.steps);
 expect(JSON.stringify(stores.edits('workflow').read('b'))).not.toContain('private material');
 expect((await tools.continuity('b')).workflow.suggested_order).toEqual(result.workflow.steps);
 expect((await tools.call('projects_list',{blind_source:true},ctx)).projects[0]).not.toHaveProperty('video_type');
});
it('keeps the complete revision stream and groups only consecutive stages',async()=>{
 const {stores}=fixture();
 for(let i=0;i<103;i++)stores.edits('timeline').save('a',i,{clips:[]});
 const rows=await history(stores,'a');
 expect(rows.map(e=>e.revision)).toEqual(Array.from({length:103},(_,i)=>i+1));
 expect(sequence([...rows,{stage:'review'},rows[0]])).toEqual(['timeline','review','timeline']);
});
it('reports partial success after project creation if storage fails',async()=>{
 expect(await initialize({edits(){throw Error()}},'b',{type:'other'})).toEqual({workflowWarning:true});
});
it('requires specific formats before MCP creates anything and lists a new custom format',async()=>{
 const {stores,tools}=fixture();
 for(const video_type of [undefined,'  ','Other','미분류','기타','???']){
   const args={name:'Second',...(video_type===undefined?{}:{video_type})};
   expect((await tools.call('project_create',args,ctx)).status).toBe('invalid');
 }
 expect((await profile(stores,'b')).revision).toBe(0);
 expect((await tools.call('project_create',{name:'Second',video_type:' 공연  실황 ',independent:true},ctx)).workflow.type).toBe('공연 실황');
 expect((await tools.call('projects_list',{},ctx)).projects.find(p=>p.id==='b').video_type).toBe('공연 실황');
});

it('keeps direct edits working with pending feedback and links only supported quotes',async()=>{
 const {stores,tools}=fixture();
 stores.edits('timeline').save('a',0,{version:1,heading:'',clips:[{id:'c1',path:'uploads/a.mp4',startMs:0,durationMs:4000,cues:[]}]});
 const msg=stores.conversations().append('a',{role:'user',author:'Creator',text:'Hold the reaction. Keep the title.'});
 const edit=(revision,work)=>tools.call('timeline_edit',{project_id:'a',operation:'zoom',clip_id:'c1',zoom:1+revision/10,revision,...(work?{work}:{})},ctx);
 expect((await edit(1)).status).toBe('saved');
 expect((await edit(2,{said:[{quote:'Something else'}]})).status).toBe('saved');
 expect((await edit(3,{said:[{quote:'Hold the reaction'},{quote:'Keep the title'}]})).status).toBe('saved');
 expect((await history(stores,'a')).filter(e=>e.requestId===msg.id).map(e=>e.id)).toEqual(['timeline-4']);
});

it('keeps one decision per change, links proposals and restores and omits ordinary chat',async()=>{
 const {stores,tools}=fixture();
 const message=stores.conversations(),cut=stores.edits('timeline');
 const call=(name,args)=>tools.call(name,{project_id:'a',...args},ctx);
 const base={version:1,heading:'Original',clips:[{id:'c1',path:'uploads/raw.mp4',startMs:0,durationMs:4000,cues:[]}]};
 cut.save('a',0,base);
 const input=message.append('a',{role:'user',author:'Creator',text:'Let this movement finish'});
 message.append('a',{role:'assistant',author:'PD',text:'unrelated chat'});
 const proposal=message.append('a',{role:'assistant',author:'PD',text:'Hold until the turn ends',meta:{stage:'proposal',workflow:{requestId:input.id}}});
 const result=await call('timeline_edit',{operation:'title',revision:1,text:'Turn',work:{proposal_id:proposal.id,why:'More time'}});
 expect(result.status).toBe('saved');
 message.append('a',{role:'assistant',author:'PD',text:'Duplicated reply',meta:{revisionAfter:2}});
 const rollback=await call('timeline_restore',{revision:1,current_revision:2,work:{request:'Go back',why:'Lost the reaction'}});
 expect(rollback.status).toBe('saved');
 message.append('a',{role:'note',author:'PD',text:'Duplicate restore',meta:{kind:'restore',restoredFrom:1,revisionAfter:3}});
 const {events}=await call('work_trace',{decisions:true});
 expect(events).toHaveLength(4);
 expect(events.find(e=>e.stage==='plan')).toMatchObject({request:input.text,followups:['timeline-2']});
 expect(events.find(e=>e.id==='timeline-2')).toMatchObject({proposal:'msg-'+proposal.id,revertedBy:'timeline-3',why:'More time'});
 expect(events.find(e=>e.stage==='rollback')).toMatchObject({before:2,restoredFrom:1,revision:3,why:'Lost the reaction',reportedRequest:'Go back'});
 expect(JSON.stringify(events)).not.toMatch(/unrelated chat|Duplicat/);
 expect(JSON.stringify(cut.list('a'))).not.toContain('Lost the reaction');
 expect((await call('conversation_append',{kind:'withdrawn',text:'cancel',work:{proposal_id:input.id}})).status).toBe('invalid');
});

it('keeps discarded proposals available as evidence but out of reusable steps',async()=>{
 const {stores,tools}=fixture();
 const note=(kind,text,proposal_id)=>tools.call('conversation_append',{project_id:'a',kind,text,...(kind==='proposal'?{revision:0}:{}),...(proposal_id?{work:{proposal_id}}:{})},ctx);
 const first=await note('proposal','A');
 const second=await note('proposal','B',first.id);
 await note('withdrawn','Wrong direction',second.id);
 const events=await history(stores,'a');
 expect(events.map(e=>e.disposition)).toEqual(['revised','withdrawn',undefined]);
 expect(sequence(events)).toEqual([]);
});

it('keeps type choices personal and only lists projects after a meaningful event',async()=>{
 const {stores,sessions}=fixture();
 await classify(stores,'a','뮤직 다큐',0);
 await classify(stores,'b','기록 영화',0);
 const db=stores.conversations();
 db.append('a',{role:'user',author:'Me',text:'hello'});
 db.append('a',{role:'assistant',author:'PD',text:'hello'});
 db.append('a',{role:'note',author:'PD',text:'ordinary note'});
 expect(await catalog(stores,sessions)).toEqual({projects:[],types:['뮤직 다큐','기록 영화']});
 expect(await catalog(stores,sessions.slice(1))).toEqual({projects:[],types:['기록 영화']});
 db.append('a',{role:'note',author:'PD',text:'plan',meta:{kind:'proposal'}});
 expect((await catalog(stores,sessions)).projects.map(p=>p.id)).toEqual(['a']);
 stores.edits('source').save('b',0,{items:[{}]});
 expect((await catalog(stores,sessions)).projects.map(p=>p.id)).toEqual(['a','b']);
});
