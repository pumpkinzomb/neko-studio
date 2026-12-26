import assert from 'node:assert/strict';
import {studio,scripted,endpoint} from './core-fixture.mjs';
import {createPdChat} from '../pd-chat.mjs';
import {acceptUnits} from '../compaction.mjs';
import {experience} from '../experience.mjs';
import {retest} from '../plan-check.mjs';

const path='local/'+'a'.repeat(64)+'.mp4';
const beat=(id,role,start_ms,situation)=>({id,role,situation,state:'observed',source:{source_id:path,start_ms,end_ms:start_ms+2000,evidence:'watched'}});
const face=beat('face','reaction',6000,'얼굴이 굳는다');
const draft={starting_point:'footage',promise:'어두운 복도에서 무슨 일이 있었나',beats:[face]};
const plan={...draft,beats:[{...beat('hall','space',0,'빈 복도'),sound:'발소리'},beat('door','event',3000,'문이 열린다'),{...face,needs:['hall','door']}]};
const reflection={beat:'face',counter:'얼굴만 보면 문이 열린 것을 모른다',alternative:'복도, 문, 표정',reason:'발소리 뒤에 원인을 보여준다',test:'무엇이 놀라게 했는지 짚을 수 있는가'};
const film=(...starts)=>({version:1,clips:starts.map(startMs=>({id:'c'+startMs,path,startMs,durationMs:2000,cues:[{text:'조심해',startMs:0,endMs:500}]}))});
const action=args=>({collaboration_intent:'direct',actions:[{tool:'design_save',arguments:{revision:0,...args}}]});
const ok=(r,status='saved')=>{assert.equal(r.status,status,JSON.stringify(r).slice(0,400));return r};
const mark={source:'studio',author:'Studio'};
export function planningCases(test){
 const run=(name,fn)=>test(name,async()=>{
  const s=await studio({timeline:false});
  s.stores.sources={list:async()=>[path]};
  try{await fn(s)}finally{await s.done()}
 });
 run('chat revisits a first draft once, then both crafts see the saved plan before cutting',async s=>{
  const model=scripted(action({design:draft}),body=>{
   assert.match(body.messages.at(-1).content,/trigger/);
   assert.equal(s.stores.edits('design').version('p1'),0);
   return action({design:plan,reflection});
  },{collaboration_intent:'direct',actions:[],reply:'기획을 저장했어요'});
  await createPdChat({...s,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl}).runTurn('p1','공포 게임 장면 기획을 맡길게');
  assert.equal(model.requests.length,3);
  const saved=ok(await s.call('design_read'),'ok');
  assert.equal(saved.revision,1);
  assert.equal(saved.decision.initial.kind,'cause');
  assert.equal(saved.decision.first_record,'pd');
  assert.equal(saved.decision.choice,'revise');
  assert.deepEqual(saved.decision.order_before,['face']);
  assert.deepEqual(saved.decision.order_after,['hall','door','face']);
  assert.equal(saved.result.structure,'unverified');
  for(const role of ['writer','director']){
   const {continuity}=ok(await s.call('skills_resolve',{intent:'공포 게임',role}),'ok');
   assert.equal(continuity.planning.direction[0].sound,'발소리');
   assert.equal(continuity.planning.story[1].id,'door');
  }
 });
 run('an explicit draft check supplies the original without a second critique round',async s=>{
  const model=scripted({collaboration_intent:'direct',actions:[{tool:'design_read',arguments:{draft}}]},
   action({design:plan,reflection}),{collaboration_intent:'direct',actions:[],reply:'완료'});
  await createPdChat({...s,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl}).runTurn('p1','기획을 맡길게');
  assert.equal(model.requests.length,3);
  assert.equal((await s.call('design_read')).decision.choice,'revise');
 });
 run('contrast of two deaths needs a common event, but a portrait can keep a reaction',async s=>{
  const pair={...draft,beats:[face,beat('other','reaction',9000,'다른 표정')],threads:[{id:'same',kind:'contrast',plant:['face'],payoff:['other']}]};
  const check=ok(await s.call('design_read',{draft:pair}),'ok');
  assert.equal(check.challenge.kind,'contrast');
  const kept=ok(await s.call('design_save',{revision:0,initial:draft,design:draft,reflection:{...reflection,reason:'이 영상의 주제는 표정 변화다'}}));
  assert.equal(kept.decision.choice,'keep');
  assert.equal(kept.decision.first_record,'agent');
  assert.equal(s.stores.edits('timeline').version('p1'),0);
 });
 run('captioned event footage still counts, but a transcript cannot verify the image or grant authorship',async s=>{
  const weak={...plan,beats:plan.beats.map(b=>b.role==='event'?{...b,source:{...b.source,evidence:'asr'}}:b)};
  const preview=ok(await s.call('design_read',{draft:weak}),'ok');
  assert.equal(preview.challenge.kind,'evidence');
  assert.equal(preview.challenge.basis,'asr');
  assert.equal((await s.call('design_save',{revision:0,design:plan,initial:draft,reflection:{...reflection,first_record:'creator_sheet'}})).status,'invalid');
  ok(await s.call('design_save',{revision:0,design:plan,initial:draft,reflection}));
  s.stores.edits('timeline').save('p1',0,film(0,3000,6000));
  const report=await s.call('design_read');
  assert.equal(report.flow.role_ms.event,2000);
  assert.equal(report.result.structure,'covered');
  assert.equal(report.result.viewer,'unverified');
  assert.equal((await s.call('design_save',{revision:0,design:draft})).status,'conflict');
  assert.equal((await s.call('design_read')).decision.choice,'revise');
 });
 run('roleless sheet compares source observations without promoting a transcript into an event',async s=>{
  const bare={...plan,beats:plan.beats.map(({role,needs,...b},i)=>i===1?{...b,source:{...b.source,evidence:'asr'}}:b)};
  ok(await s.call('design_save',{revision:0,design:bare}));
  const note={kind:'observation',source_id:path,channel:'image',start_ms:3200,end_ms:3500,evidence:'frame',text:'hinge turns'};
  ok(await s.call('source_record',{revision:0,items:[{...note,id:'hinge'},{...note,id:'heard',channel:'speech',evidence:'asr',text:'different claim'}]}));
  const {challenge:q}=ok(await s.call('design_read'),'ok');
  assert.equal(q.kind,'mapping');
  assert.equal(q.promise,bare.promise);
  assert.deepEqual(q.unmapped,['hall','door','face']);
  assert.equal(q.beat,'door');
  assert.deepEqual(q.source_notes.map(x=>x.id),['hinge']);
  assert.equal(q.source_notes[0].relation,'overlaps');
  assert.equal(q.evidence.find(b=>b.beat==='door').role,undefined);
  const patch={beats:[{id:'hall',role:'space'},{id:'door',role:'event'},{id:'face',role:'reaction',needs:['door']}]};
  const held=ok(await s.call('design_save',{revision:1,patch}));
  assert.deepEqual(held.deferred.map(b=>b.beat),['door','face']);
  const {design}=await s.call('design_read');
  assert.deepEqual(design.beats.map(b=>b.role),['space',undefined,'reaction']);
  assert.equal(design.beats[2].needs,undefined);
  patch.beats[1].source=plan.beats[1].source;
  ok(await s.call('design_save',{revision:2,patch,reflection}));
  const after=await s.call('design_read');
  assert.equal(after.decision.choice,'revise');
  assert.equal(after.decision.initial.kind,'cause');
  assert.deepEqual(after.design.beats.map(b=>b.role),['space','event','reaction']);
  assert.deepEqual(after.design.beats[2].needs,['door']);
  assert.equal(s.stores.edits('timeline').version('p1'),0);
 });
 run('a delayed cause can earn its place, an excluded one is still flagged',async s=>{
  const [hall,door,reaction]=plan.beats;
  const cold={...plan,beats:[hall,reaction,door],opening:{kind:'cold_open',beat:'face'}};
  const preview=await s.call('design_read',{draft:cold});
  assert.deepEqual(preview.challenge.links.later,['door']);
  const saved=ok(await s.call('design_save',{revision:0,initial:cold,design:cold,reflection:{...reflection,reason:'The door reveal answers the opening question.'}}));
  assert.equal(saved.decision.choice,'keep');
  assert.equal(saved.decision.initial.beat,'face');
  ok(await s.call('design_save',{revision:1,patch:{beats:[{id:'door',reaction:{what:'drop'}}]}},mark));
  const current=await s.call('design_read');
  assert.deepEqual(current.challenge.links.excluded,['door']);
  assert.equal(current.challenge.evidence.find(b=>b.beat==='door').excluded,true);
 });
 run('a self-discovered issue survives a rewrite only as a project hypothesis in both chat and tools',async s=>{
  const test='unverified-local-hypothesis';
  ok(await s.call('design_save',{revision:0,design:plan,initial:draft,reflection:{...reflection,test}}));
  ok(await s.call('design_save',{revision:1,patch:{top:{promise:'New question'}}}));
  const again=ok(await s.call('design_read',{draft}),'ok');
  assert.equal(again.recheck.test,test);
  assert.equal(again.recheck.status,'unverified');
  assert.equal(again.recheck.design_revision,1);
  assert.equal(again.recheck.choice,'revise');
  assert.equal(again.decision,undefined);
  const elsewhere=await s.call('skills_resolve',{project_id:'p2',intent:'same request'});
  assert.equal(JSON.stringify(elsewhere).includes(test),false);
  const model=scripted(body=>{
   assert.ok(body.messages[1].content.includes(test));
   return {collaboration_intent:'direct',actions:[{tool:'design_save',arguments:{revision:2,design:draft}}]};
  },body=>{
   assert.ok(body.messages.at(-1).content.includes(test));
   return {collaboration_intent:'direct',actions:[{tool:'design_save',arguments:{revision:2,design:plan,reflection}}]};
  },{collaboration_intent:'direct',actions:[],reply:'done'});
  await createPdChat({...s,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl}).runTurn('p1','Replan');
  const now=await s.call('design_read');
  assert.equal(now.decision.design_revision,3);
  assert.equal(now.recheck.by,'pd');
  assert.equal(now.recheck.status,'unverified');
  assert.equal(now.recheck.test,reflection.test);
  assert.equal(now.result.viewer,'unverified');
  assert.equal(model.requests.length,3);
 });
 run('source spans, a viewer report and creator feedback are separate, revision-bound evidence',async s=>{
  ok(await s.call('design_save',{revision:0,initial:draft,design:plan,reflection}));
  const timeline=s.stores.edits('timeline');
  timeline.save('p1',0,film(6000));
  const read=async()=>ok(await s.call('design_read'),'ok');
  const missing=await read();
  assert.equal(missing.result.structure,'contradicted');
  assert.equal(retest(missing.decision,missing.result),undefined);
  const viewer=ok(await s.call('edit_review',{action:'viewer_record',revision:1,review_revision:0,basis:'watched',observations:[{id:'lost',kind:'confusion',text:'왜 놀란 거지?',start_ms:0,end_ms:1200}]}));
  const reveal=ok(await s.call('edit_compare',{viewer_id:viewer.id}),'ok');
  assert.equal(reveal.intent.source,'design');
  ok(await s.call('edit_review',{action:'intent_compare',review_revision:1,viewer_id:viewer.id,comparisons:[{scene:'face',result:'differs',observation_ids:['lost']}]}));
  assert.equal((await read()).result.review.counterevidence,true);
  ok(await s.call('design_save',{revision:1,patch:{beats:[{id:'face',reaction:{what:'change',text:'문이 안 보여'}}]}},mark));
  const response=await read();
  assert.equal(response.result.creator,'change');
  const question=retest(response.decision,response.result);
  assert.match(question,/contradicted/);
  const unit=acceptUnits([{from:['m1'],off:'원인이 보이지 않는다'}],{records:[{id:'m1',message:1,kind:'m',at:1,content:true,text:'문이 안 보여',sheet:{revision:2,beat:'face',what:'change',said:'문이 안 보여'}}]},{writer:'provider'})[0];
  assert.deepEqual(unit.records[0].sheet,{beat:'face',revision:2});
  assert.equal(unit.backing,'words');
  const memory={recall:async()=>[],experience:async()=>experience({here:[{id:'unit',line:unit.off_text,retest:question}]})};
  const second=await studio({timeline:false,memory});
  try{
   const args={intent:'공포 게임'};
   assert.doesNotMatch(JSON.stringify(await s.call('skills_resolve',args)),/Recheck \(/);
   assert.match(JSON.stringify((await second.call('skills_resolve',args)).experience),/Recheck \(/);
   // A controlled model makes its choice only from the actual recalled data in the first chat request.
   const nextPlan=async previous=>{
    const next=await studio({timeline:false,memory:previous});
    next.stores.sources={list:async()=>[path]};
    try{
     const model=scripted(body=>{
      const reminded=body.messages.some(m=>m.content.includes(question));
      return action({initial:draft,design:reminded?plan:draft,reflection});
     },{collaboration_intent:'direct',actions:[],reply:'완료'});
     await createPdChat({...next,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl}).runTurn('p1',args.intent);
     return (await next.call('design_read')).decision.choice;
    }finally{await next.done()}
   };
   assert.equal(await nextPlan(),'keep');
   assert.equal(await nextPlan(memory),'revise');
  }finally{await second.done()}
  timeline.save('p1',1,film(0,3000,6000));
  const after=await read();
  assert.equal(after.result.structure,'covered');
  assert.equal(after.result.viewer,'unverified');
  assert.match(retest(after.decision,after.result,missing.result),/placement changed by hand/);
  assert.equal(retest(after.decision,after.result,after.result),undefined);
  assert.equal(after.result.creator,undefined);
  assert.equal(after.result.review,undefined);
  assert.equal(retest(after.decision,after.result),undefined);
  const updated=ok(await s.call('design_save',{revision:2,design:plan,reflection}));
  assert.equal(updated.decision.first_record,'creator_sheet');
  assert.equal((await read()).design.beats.at(-1).reaction.text,'문이 안 보여');
  ok(await s.call('design_save',{revision:3,patch:{top:{promise:'다른 기획'}}}));
  assert.equal((await read()).decision,undefined);
 });
}
