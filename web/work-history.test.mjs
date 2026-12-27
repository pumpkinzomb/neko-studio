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
 const result=await tools.call('project_create',{name:'Second',video_type:'film-mv',workflow_from:'a'},ctx);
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
 expect((await tools.call('project_create',{name:'Second',video_type:' 공연  실황 '},ctx)).workflow.type).toBe('공연 실황');
 expect((await tools.call('projects_list',{},ctx)).projects.find(p=>p.id==='b').video_type).toBe('공연 실황');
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
