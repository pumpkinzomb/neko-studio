import {expect,it} from 'vitest';
import {freshDatabase,testDatabaseUrl} from './test/pg.mjs';
import {createProjectTools} from './project-tools.mjs';
import {createLocalStores} from './local-stores.mjs';
import {changedClips,clipDifferences,compareIntent,editDigest,observationIssue,renderExpectations,renderIdentity,renderScenes,renderVerdict} from './edit-review.mjs';
import {renderProof} from './review-state.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

const clip=(id,extra={})=>({id,path:'uploads/private.mp4',name:id,startMs:0,durationMs:2000,fit:true,focusX:.5,cues:[],...extra});
const draft=(...clips)=>({version:1,heading:'Test',clips});
const start=()=>draft(clip('a',{cues:[{startMs:500,endMs:1500,text:'hello'}]}),clip('b',{startMs:2000}),clip('c',{startMs:9000,muted:true}));
const ctx={projects:['p1'],scopes:['read','edit'],source:'mcp',author:'Editor'};
const plan={title:'T',goal:'Secret goal',scenes:[{id:'s1',seconds:3,intent:'hidden joke'},{id:'s2',seconds:3,intent:'late regret'}]};

async function studio(services={},memory){
 const home=await mkdtemp(path.join(tmpdir(),'edit-review-')),local=createLocalStores(home);
 const stores={...local,edits:local.edits,...(memory?{pdMemory:()=>memory}:{})};
 const tools=createProjectTools({home,stores,services,readProjects:async()=>({sessions:[{sessionId:'p1'}]})});
 local.edits('timeline').save('p1',0,start());
 return {local,tools,call:(name,args={},who=ctx)=>tools.call(name,{project_id:'p1',...args},who),
  timeline:()=>local.edits('timeline').read('p1'),done:async()=>{local.close();await rm(home,{recursive:true})}};
}
const step=(id,fields)=>({id,...fields});
const zoomB={revision:1,only_clips:['b'],steps:[step('z',{operation:'zoom',clip_id:'b',zoom:1.3})]};
const trimB={revision:1,steps:[step('t',{operation:'clip_trim',clip_id:'b',duration_ms:1200})]};

it('compares several alternatives of one revision without touching the timeline, then applies exactly one',async()=>{
 const s=await studio();
 try{
  const first=await s.call('edit_review',{action:'variant_save',review_revision:0,label:'Closer',edit_plan:zoomB});
  expect(first,first.reason).toMatchObject({status:'saved',review_revision:1,affected_clips:['b']});
  expect(await s.call('edit_review',{action:'variant_save',review_revision:0,label:'Late',edit_plan:trimB})).toEqual({status:'conflict',review_revision:1});
  expect((await s.call('edit_review',{action:'variant_save',review_revision:1,label:'Again',edit_plan:zoomB})).status).toBe('unchanged');
  const second=await s.call('edit_review',{action:'variant_save',review_revision:1,label:'Shorter',edit_plan:trimB});
  expect(second.status).toBe('saved');
  const view=await s.call('edit_compare');
  expect(view.variants.map(v=>[v.label,v.state,v.use,v.evidence.render])).toEqual([['Closer','ready','comparison_only','unverified'],['Shorter','ready','comparison_only','unverified']]);
  expect(view.variants[1]).toMatchObject({before:{duration_ms:6000,playback:'not_checked'},after:{duration_ms:5200},differences:[{clip:'b',fields:['trim']}]});
  expect(view.pairs).toEqual([{a:first.id,b:second.id,base_revision:1,duration_delta_ms:-800,differences:[{clip:'b',fields:['framing','trim']}]}]);
  expect(JSON.stringify(view)).not.toContain('private.mp4');
  expect(s.timeline()).toEqual({revision:1,data:start()});

  const {edit_plan,plan_id}=view.variants[0];
  expect(await s.call('timeline_edit',{operation:'workflow',revision:1,edit_plan,plan_id})).toMatchObject({status:'saved',revision:2});
  const later=await s.call('edit_compare');
  expect(later.variants[0]).toMatchObject({state:'applied',applied_revision:2});
  // The other alternative touched the same scene: reported, and refused rather than merged.
  expect(later.variants[1]).toMatchObject({state:'stale',changed_since:['b'],conflicts:['b']});
  const old=later.variants[1];
  expect((await s.call('timeline_edit',{operation:'workflow',revision:2,edit_plan:old.edit_plan,plan_id:old.plan_id})).status).toBe('conflict');
  expect(s.timeline().revision).toBe(2);
  expect((await s.call('edit_review',{action:'variant_remove',review_revision:2,variant_id:first.id})).status).toBe('saved');
  expect((await s.call('edit_compare')).variants).toHaveLength(1);
 }finally{await s.done()}
});

it('keeps a selective re-edit inside the selected scenes',async()=>{
 const s=await studio();
 try{
  const preview=edit_plan=>s.call('timeline_read',{edit_plan});
  expect(await preview(zoomB)).toMatchObject({status:'planned',only_clips:['b'],untouched_clips:2,affected_clips:['b']});
  const leak={...zoomB,steps:[...zoomB.steps,step('x',{operation:'speed',clip_id:'c',rate:2})]};
  expect(await preview(leak)).toMatchObject({status:'invalid',reason:'Plan changes scenes outside the selection: c'});
  expect(await preview({...zoomB,only_clips:['nope']})).toMatchObject({status:'invalid',reason:'Unknown selected scene'});
  // A selected scene may move; the order of all others is kept.
  const move={revision:1,only_clips:['c'],steps:[step('m',{operation:'clip_move',clip_id:'c',index:0})]};
  expect(await preview(move)).toMatchObject({status:'planned',affected_clips:expect.arrayContaining(['a','b','c'])});
 }finally{await s.done()}
});

it('expects from a render only what the draft promises',()=>{
 const d=draft(clip('a',{cues:[{startMs:0,endMs:900,text:'x',typography:{intro:'pop'}}]}),clip('b',{startMs:2000}),
  clip('c',{startMs:9000,muted:true}),clip('d',{muted:true}));
 d.overlays=[{lane:4,path:'uploads/song.mp3',at:6500,duration:500}];
 const e=renderExpectations(d);
 expect(e.cuts).toEqual([{at:2000,before:'a',after:'b',skip:'continuous_source'},{at:4000,before:'b',after:'c'},{at:6000,before:'c',after:'d'}]);
 expect(e.cues).toEqual([{clip:'a',index:0,at:0,end:900,animated:true}]);
 expect(e.audio.map(a=>a.expect)).toEqual(['sound','sound','silent','unknown']);
});

const channel=(status,rows=[])=>({status,checked:1,total:1,rows});
const good={duration:{status:'matched'},frames:channel('matched'),captions:channel('matched'),audio:channel('matched')};
it('passes only complete evidence for the identified file',()=>{
 expect(renderVerdict(good,'attached_print')).toBe('pass');
 expect(renderVerdict(good,'unverified')).toBe('unverified');
 expect(renderVerdict({...good,captions:channel('partial')},'attached_print')).toBe('unverified');
 expect(renderVerdict({...good,audio:channel('mismatch')},'unverified')).toBe('fail');
 expect(renderVerdict({},'attached_print')).toBe('unverified');
 const output={fps:30,resolution:1080,quality:'high'},hash='a'.repeat(64);
 const book={log:[{print:{hash,output,edit:editDigest(start(),output)}}]};
 expect(renderIdentity(book,hash,start())).toBe('attached_print');
 expect(renderIdentity(book,'b'.repeat(64),start())).toBe('unverified');
 expect(renderIdentity(book,hash,draft(clip('z')))).toBe('unverified');
 expect(renderScenes({...good,frames:channel('mismatch',[{at:1,before:'a',after:'b',status:'mismatch'}])})).toEqual([
  {clip:'a',mismatch:['frames'],unverified:[]},{clip:'b',mismatch:['frames'],unverified:[]}]);
 const print={hash,timelineRevision:2,output},pass={hash,verdict:'pass',identity:'attached_print',revision:2};
 const proof=(...renders)=>renderProof(renders,print);
 expect(proof(pass)).toBe('pass');
 expect(proof()).toBe('missing');
 expect(proof({...pass,hash:'b'.repeat(64)})).toBe('missing');
 for(const weak of [{verdict:'unverified'},{identity:'unverified'},{revision:1},{variant_id:'v-1',revision:undefined}])
  expect(proof(pass,{...pass,...weak})).toBe('unverified');
 expect(proof(pass,{...pass,verdict:'fail'})).toBe('fail');
 expect(proof({...pass,verdict:'fail'},{...pass,verdict:'unverified'})).toBe('unverified');
 expect(proof({...pass,verdict:'fail'},pass)).toBe('pass');
 expect(renderProof([pass],{hash})).toBe('unbound');
});
it('stores a render check against the right cut and says when none is possible',async()=>{
 const seen=[],cutHash='c'.repeat(64);
 const rows=[{clip:'a',index:0,at:500,end:1500,status:'mismatch',reason:'caption_timing'},{clip:'b',at:1,end:2,status:'matched'}];
 const s=await studio({compareExport:async(...args)=>{seen.push(args);return {status:'ok',hash:cutHash,result:{channels:{...good,captions:channel('mismatch',rows)}}}}});
 try{
  const check={action:'render_check',review_revision:0,name:'cut-one.mp4'};
  expect((await s.call('edit_review',check)).status).toBe('invalid');
  expect((await s.call('edit_review',{...check,revision:9})).status).toBe('not_found');
  const saved=await s.call('edit_review',{...check,revision:1});
  expect(saved).toMatchObject({status:'saved',verdict:'fail',identity:'unverified',scenes:[{clip:'a',mismatch:['captions']}]});
  expect(seen).toEqual([['p1','cut-one.mp4',renderExpectations(start())]]);
  const variant=await s.call('edit_review',{action:'variant_save',review_revision:1,label:'Shorter',edit_plan:trimB});
  await s.call('edit_review',{...check,review_revision:2,variant_id:variant.id});
  expect(seen[1][2].totalMs).toBe(5200);
  const view=await s.call('edit_compare');
  expect(view.variants[0].evidence.render).toBe('fail');
  expect(view.renders.map(r=>r.current)).toEqual([true,false]);
 }finally{await s.done()}
 const none=await studio();
 try{
  expect((await none.call('edit_review',{action:'render_check',review_revision:0,name:'cut-one.mp4',revision:1})).status).toBe('unavailable');
  expect((await none.call('edit_compare')).available.render_check).toBe(false);
 }finally{await none.done()}
});

const observations=[{id:'o1',start_ms:200,end_ms:900,kind:'expectation',text:'someone hides something'},{id:'o2',start_ms:3500,end_ms:4500,kind:'confusion',text:'why sad?'}];
it('hides the intent until the viewer has committed, then compares it scene by scene',async()=>{
 const s=await studio({},{read:async()=>({book:{plan,log:[]}})});
 try{
  const packet=await s.call('timeline_read',{blind_viewer:true});
  expect(JSON.stringify(packet)).not.toMatch(/Secret|hidden|regret/);
  expect(JSON.stringify(await s.call('edit_compare'))).not.toMatch(/Secret|hidden joke|regret/);
  const record={action:'viewer_record',review_revision:0,revision:1,basis:'watched',observations};
  expect((await s.call('edit_review',record,{...ctx,source:'pd'})).status).toBe('forbidden');
  expect((await s.call('edit_review',{...record,observations:[{...observations[0],start_ms:7000,end_ms:8000}]})).status).toBe('invalid');
  const saved=await s.call('edit_review',record);
  expect(JSON.stringify(saved)).not.toMatch(/Secret/);
  const revealed=await s.call('edit_compare',{viewer_id:saved.id});
  expect(revealed.intent).toMatchObject({goal:'Secret goal',scenes:[{scene:'s1',nearby:['o1']},{scene:'s2',nearby:['o2']}]});
  const compare=(comparisons,review_revision=1)=>s.call('edit_review',{action:'intent_compare',review_revision,viewer_id:saved.id,comparisons});
  expect((await compare([{scene:'s1',result:'matched'}])).reason).toContain('Cite');
  expect((await compare([{scene:'s1',result:'matched',observation_ids:['zz']}])).reason).toContain('Unknown');
  expect(await compare([{scene:'s1',result:'matched',observation_ids:['o1']}])).toMatchObject({status:'saved',comparison:'unverified'});
  expect(await compare([{scene:'s1',result:'matched',observation_ids:['o1']},{scene:'s2',result:'differs',observation_ids:['o2']}],2)).toMatchObject({comparison:'differs'});
  const view=await s.call('edit_compare');
  expect(view.viewers[0]).toMatchObject({observations:2,isolation:'reported',current:true,comparison:{status:'differs',outdated:false}});
  expect((await s.call('edit_compare',{viewer_id:saved.id})).viewer.observations).toEqual(observations);
 }finally{await s.done()}
});
it('never calls caption timing alone a match',()=>{
 const intent={scenes:[{scene:'s1'}]},rows=[{scene:'s1',result:'matched',observation_ids:['o1']}];
 expect(compareIntent(intent,{basis:'caption_timing',observations},rows).comparison.status).toBe('unverified');
 expect(compareIntent(intent,{basis:'watched',observations},rows).comparison.status).toBe('matched');
 expect(observationIssue([observations[0],observations[0]],9000)).toContain('unique');
 expect(changedClips(start(),start())).toEqual([]);
 expect(clipDifferences(start(),draft(...start().clips.slice(1)))).toEqual([{clip:'a',fields:['removed']},{clip:'b',fields:['order']}]);
});
it('needs edit scope to save and has no ordering requirement',async()=>{
 const s=await studio();
 try{
  const save={action:'variant_save',review_revision:0,label:'x',edit_plan:trimB};
  expect((await s.call('edit_review',save,{...ctx,scopes:['read']})).status).toBe('forbidden');
  expect((await s.call('edit_review',{...save,variant_id:'v-000000000000'})).status).toBe('invalid');
  // Editing works with no alternative, viewer or render check in sight.
  const direct=await s.call('timeline_read',{edit_plan:trimB});
  expect((await s.call('timeline_edit',{operation:'workflow',revision:1,edit_plan:trimB,plan_id:direct.plan_id})).status).toBe('saved');
 }finally{await s.done()}
});
it.skipIf(!testDatabaseUrl)('rebuilds alternatives from PostgreSQL, isolated per account',async()=>{
 const pg=await freshDatabase();
 try{
  for(const a of ['alice','bobby'])await pg.stores.accounts.ensure(a);
  const open=a=>{
   const stores=pg.stores.forAccount(a);
   const tools=createProjectTools({home:tmpdir(),stores,readProjects:async()=>({sessions:[{sessionId:'p1'}]})});
   return {stores,call:(name,args={})=>tools.call(name,{project_id:'p1',...args},ctx)};
  };
  const alice=open('alice'),bob=open('bobby');
  for(const x of [alice,bob])await x.stores.edits('timeline').save('p1',0,start());
  await alice.call('edit_review',{action:'variant_save',review_revision:0,label:'Closer',edit_plan:zoomB});
  const view=await alice.call('edit_compare');
  expect(view.variants[0]).toMatchObject({state:'ready',label:'Closer'});
  expect((await bob.call('edit_compare')).variants).toEqual([]);
  const {edit_plan,plan_id}=view.variants[0];
  expect((await alice.call('timeline_edit',{operation:'workflow',revision:1,edit_plan,plan_id})).status).toBe('saved');
  expect((await alice.call('edit_compare')).variants[0].state).toBe('applied');
 }finally{await pg.drop()}
});
