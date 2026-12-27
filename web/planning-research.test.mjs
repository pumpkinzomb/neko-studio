import {expect,it} from 'vitest';
import {createPlanningSearch,previousWork,gatherPlanning,planningIntent} from './planning-research.mjs';
import {createPdChat} from './pd-chat.mjs';
import {studio,scripted,endpoint} from './test/core-fixture.mjs';
import {classify,history} from './work-history.mjs';

const demo={id:'abcdefghijk',title:'Reference',channel:'Demo',excerpt:'Opening sample'};
const sample=async()=>[200,{items:[demo]}];
const sessions=[{sessionId:'p1'},{sessionId:'p2'}];
const setup=async()=>{
 const searches=[];
 const search=async q=>{searches.push(q.topic);return sample()};
 const s=await studio({timeline:false,services:{planningSearch:createPlanningSearch(search,Date.now,search)}});
 for(const p of sessions)await classify(s.stores,p.sessionId,'영화 MV',0);
 const chat=s.stores.conversations();
 const input=chat.append('p2',{role:'user',author:'Creator',text:'비공개 말씀: 자막을 읽기 힘들어.'});
 const proposal=chat.append('p2',{role:'assistant',author:'PD',text:'Change the title card',meta:{stage:'proposal',workflow:{requestId:input.id}}});
 const cuts=s.stores.edits('timeline');
 cuts.save('p2',0,{clips:[]});
 cuts.save('p2',1,{clips:[]},{decision:{proposalId:proposal.id,operation:'title'}});
 cuts.save('p2',2,{clips:[]},{decision:{restoredFrom:1,why:'Lost context'}});
 return {...s,searches};
};
it('uses the linked creator request for technique research, without leaking the request to search',async()=>{
 const s=await setup();
 try{
   const r=await s.tools.planning('p1','영상 기획');
   expect(r.prior[0].cases[0]).toMatchObject({feedback:'비공개 말씀: 자막을 읽기 힘들어.',stage:'rollback',restoredFrom:1});
   expect(s.searches).toHaveLength(2);expect(s.searches[1]).toContain('자막');
   expect(JSON.stringify(s.searches)).not.toMatch(/비공개|Secret/);
   expect(r.public_research.items).toHaveLength(1);
   const cmp=await s.call('design_read',{draft:{starting_point:'idea',beats:[{id:'first',situation:'A door',state:'planned'}]}});
   expect(cmp.challenge.comparison.prior[0].cases[0].reason).toBe('Lost context');
   const blind=await s.call('project_read',{intent:'영상 기획',blind_source:true});
   expect(JSON.stringify(blind)).not.toMatch(/Lost context|비공개/);
 }finally{await s.done()}
});
it('passes evidence to the PD before the first proposal, preserves references but does not copy prior chat',async()=>{
 const s=await setup();
 try{
   const response={collaboration_intent:'discuss',stage:'proposal',actions:[],reply:'자막 길이를 다시 확인할게요.'};
   const model=scripted(response);
   await createPdChat({...s,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl}).runTurn('p1','영상을 기획해줘');
   const prompt=JSON.stringify(model.requests[0].messages);
   expect(prompt).toContain('Lost context');expect(prompt).toContain('metadata_only');expect(prompt).toContain('비공개 말씀');
   const rows=await history(s.stores,'p1');
   expect(rows.find(x=>x.stage==='plan').research.references).toHaveLength(1);
   expect(JSON.stringify(rows)).not.toContain('비공개 말씀');
 }finally{await s.done()}
});
it('separates current evidence from history, respects pause, unrelated types and offline planning',async()=>{
 const s=await setup();
 try{
  const ctx={type:'영화 MV'};
  const paused={...s.stores,pdMemory:()=>({read:async id=>({paused:id==='p2'})})};
  expect(await previousWork(paused,sessions,'p1',ctx)).toEqual([]);
  expect(await previousWork(s.stores,sessions,'p1',{type:'other'})).toEqual([]);
  expect((await gatherPlanning(s.stores,sessions,'p1',ctx,'블라인드 기획',s.services.planningSearch)).status).toBe('blind');
  expect((await s.tools.planning('p1','검색 없이 기획')).public_research.status).toBe('off');
  expect(s.searches).toHaveLength(0);expect(planningIntent('자막 크기만 키워줘')).toBe(false);
 }finally{await s.done()}
});

it('uses a creator sheet correction exactly once, even when no workflow was selected',async()=>{
 const s=await setup();
 try{
  const note='자막을 2초간 남겨줘';
  s.stores.edits('design').save('p2',0,{beats:[]});
  s.stores.conversations().append('p2',{role:'user',author:'Creator',text:note,meta:{sheet:{revision:1,beat:'open',what:'change'}}});
  const r=await s.tools.planning('p1','기획');
  expect(r.prior[0].cases.some(c=>c.feedback===note&&c.beat==='open')).toBe(true);
  expect((await history(s.stores,'p2')).filter(e=>e.request===note)).toHaveLength(1);
 }finally{await s.done()}
});
it('compares the same draft with and without past evidence and never changes the draft on a lookup',async()=>{
 const s=await setup();
 try{
  const draft={starting_point:'idea',beats:[{id:'first',situation:'A door',state:'planned'}]};
  const aided=await s.call('design_read',{draft});
  const cold=await studio({timeline:false});
  try{
   const baseline=await cold.call('design_read',{draft});
   const {comparison,...same}=aided.challenge;
   expect(same).toEqual({...baseline.challenge,comparison:undefined});
   expect(comparison.prior[0].cases[0].stage).toBe('rollback');
   expect(JSON.stringify(baseline)).not.toContain('Lost context');
   expect(s.stores.edits('design').version('p1')).toBe(0);
  }finally{await cold.done()}
 }finally{await s.done()}
});

it('separates public examples from technique results and never counts a duplicated hit twice',async()=>{
 const search=createPlanningSearch(sample,Date.now,async()=>{throw Error('offline')});
 const result=await search('영화 MV','기획',['가독성 좋은 자막']);
 expect(result.items).toHaveLength(1);
 expect(result.missing).toEqual(['technique_search']);
 expect(result.method).toBe('영상 자막 가독성 편집');
 expect((await search('영화 MV','검색 없이 기획')).status).toBe('off');
});
it('revisits an unexpected proposal before saving it, leaving ordinary small edits alone',async()=>{
 const s=await setup();
 try{
  const model=scripted({collaboration_intent:'discuss',stage:'proposal',actions:[],reply:'Unsupported draft'},
    {collaboration_intent:'discuss',stage:'proposal',actions:[],reply:'Revised proposal'});
  await createPdChat({...s,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl}).runTurn('p1','이런 느낌으로 가면 어때?');
  expect(model.requests).toHaveLength(2);
  expect(JSON.stringify(model.requests[1].messages)).toContain('metadata_only');
  expect((await history(s.stores,'p1')).filter(x=>x.stage==='plan').map(x=>x.text)).toEqual(['Revised proposal']);
 }finally{await s.done()}
});
