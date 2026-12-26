import {editChecks,learning,selection} from './skill-review.mjs';
import {expect,it} from 'vitest';
import {strategy,composeSkills,relevantLessons} from './production-director.mjs';
import {CARDS,deviceKinds} from './devices.mjs';
import {fitSkills} from './memory-core.mjs';
import {genreIds} from './genre-skills.mjs';
import {catalog} from './production-skills.mjs';
import {createProjectTools} from './project-tools.mjs';

const lessons=[{rule:'[genre:streamer] 채팅 고정'},{rule:'[genre:all] 원음 보존'},
 {rule:'광고에선 제품을 먼저'},{rule:'가독성 확보'}];
const tools=createProjectTools({readProjects:async()=>({sessions:[{sessionId:'p1',projectName:'광고'}]}),
 stores:{edits:()=>({read:async()=>({revision:1,data:{heading:'',version:1,clips:[
  {id:'c',path:'uploads/a.mp4',startMs:0,durationMs:5000,cues:[]}]}})}),
 pdMemory:()=>({recall:async()=>lessons})}});
const call=(name,args)=>tools.call(name,{project_id:'p1',...args},{source:'mcp'});
it('scopes each specialist on both read-only MCP paths',async()=>{
 const pools={writer:['planning','dialogue','reaction'],sound:['sound'],art_director:['visual','camera','layout'],researcher:['analysis','channel']};
 const ids=Object.values(pools).flat();
 for(const [role,expected] of Object.entries(pools)){
  const args={role,ids:[...expected,...ids.filter(id=>!expected.includes(id)).slice(0,3)],intent:'게임 실황'};
  const res=await call('skills_resolve',args);
  expect(res.skills.map(s=>s.id)).toEqual(expected);
  expect(res.lessons).toEqual([]);
  const review=await call('timeline_read',{review_role:role,review_query:args.intent});
  expect(review.review_brief).toMatchObject({role,execution:'client_only',read_only:true,lessons:[]});
  const project={rules:{[expected[0]]:{enabled:false}}};
  expect(composeSkills({project},args,{modes:[]}).map(s=>s.id)).toEqual(expected.slice(1));
 }
});
it('builds a source-only brief without touching prior edits, notes or learned guidance',async()=>{
 const trap=()=>{throw Error('historical data accessed')};
 const isolated=createProjectTools({readProjects:async()=>({sessions:[{sessionId:'p1',projectName:'광고'}]}),
   stores:{edits:trap,skills:trap,pdMemory:trap,conversations:trap}});
 const res=await isolated.call('skills_resolve',{project_id:'p1',intent:'게임 실황 하이라이트',blind_source:true},
   {source:'mcp'});
 expect(res).toMatchObject({mode:'blind_source',lessons:[],strategy:{modes:['streamer']}});
 expect(res.skills.find(s=>s.id==='analysis')).toMatchObject({version:5});
 expect(res.strategy.streamerReview.listenFirst).toEqual([]);
 expect(res).not.toHaveProperty('screening');
 expect(await call('skills_resolve',{intent:'test',blind_source:true,include_decisions:true})).toMatchObject({status:'invalid'});
});
it('prioritizes performer beats and auditions actual clip gaps on both MCP paths',async()=>{
 const resolved=await call('skills_resolve',{intent:'게임 실황 재미 위주로 재편집'});
 const review=await call('timeline_read',{review_role:'editor',review_query:'풀방송 하이라이트 검토'});
 const advice=resolved.strategy.streamerReview;
 expect(review.review_brief.strategy.streamerReview).toEqual(advice);
 expect(advice.listenFirst).toEqual([{clipId:'c',clipOffsetMs:0,gapMs:5000}]);
 expect(advice.captions).toContain('not ASR alone');
 expect(strategy('광고',undefined,'게임 방송').streamerReview).toBeUndefined();
 expect(strategy('풀방송',[]).streamerReview).toBeUndefined();
});
it('uses creator intent for follow-ups and never treats silent gaps as missing words',async()=>{
 const {creatorContext}=await import('./production-director.mjs');
 const fallback=creatorContext([{role:'user',text:'게임 실황'},{role:'assistant',text:'광고'},{role:'user',text:'계속'}]);
 const plan=strategy('검토',undefined,fallback,[{id:'a',durationMs:9500,cues:[{startMs:900,endMs:2000},{startMs:0,endMs:1100}]}]);
 expect(plan.streamerReview.listenFirst).toEqual([{clipId:'a',clipOffsetMs:2000,gapMs:7500}]);
 expect(plan.streamerReview.note).toContain('not evidence');
});
it('composes an evidence-led film and music ad via MCP',async()=>{
 const r=await call('skills_resolve',{intent:'영화 장면과 음악을 매치한 광고'});
 expect(r.strategy.modes).toEqual(['montage','commercial']);
 expect(r.strategy.beats.every(b=>b.plan&&b.check)).toBe(true);
 expect(r.lessons).toEqual(lessons.slice(1));
 const ids=r.skills.map(s=>s.id);
 expect(ids).toEqual(expect.arrayContaining(['sound','layout','screening','planning']));
 expect(new Set(ids).size).toBe(ids.length);
});
it('lets a read-only agent override inferred modes, without overriding explicit skill IDs',async()=>{
 const r=await call('project_read',{intent:'광고',production_modes:['streamer']});
 expect(r.brief.strategy.modes).toEqual(['streamer']);
 expect(r.brief.skills.slice(0,3).map(s=>s.id)).toEqual(['analysis','channel','planning']);
 expect(r.brief.lessons).not.toContainEqual(lessons[2]);
 const b=await call('skills_resolve',{intent:'생성형 영화',ids:['camera']});
 expect(b.skills.map(s=>s.id)).toEqual(['camera']);
 expect(b.strategy.modes).toEqual(['film']);
});
it('keeps role boundaries and disabled skills, including mixed briefs',()=>{
 const plan=strategy('스트리머 예능 쇼츠');
 expect(plan.modes).toEqual(['streamer','entertainment','short']);
 const skills=composeSkills({project:{rules:{reaction:{enabled:false}}}},{role:'editor',intent:'스트리머'},plan);
 expect(skills.every(s=>s.role==='editor'&&s.id!=='reaction')).toBe(true);
 expect(skills.map(s=>s.id)).toContain('dialogue');
 expect(strategy('검수',undefined,'다큐멘터리').modes).toEqual(['documentary']);
 expect(strategy('make a short change').modes).toEqual([]);
 expect(strategy('광고 말고 다큐로',undefined,'광고').modes).toEqual(['documentary']);
 expect(strategy('광고 제외',undefined,'광고').modes).toEqual([]);
 expect(strategy('음악에 맞춘 뮤직비디오',[]).modes).toEqual([]);
 expect(relevantLessons(lessons,strategy('검수'))).toEqual([lessons[1],lessons[3]]);
});


it('distinguishes continuous splits, overlaps and missing listening evidence',()=>{
  const a={id:'a',path:'a.mp4',startMs:0,durationMs:12000,cues:[{startMs:10500,endMs:11980,text:'hello'}]};
  const b={...a,id:'b',startMs:12000,cues:[{startMs:0,endMs:1300,text:'hi'}]};
  const check=()=>editChecks({clips:[a,b]},4);
  expect(check()).toMatchObject({revision:4,edgeCount:0,playback:'not_checked',audio:'not_checked'});
  expect(check().listenWindows).toEqual([{startMs:13300,endMs:24000},{startMs:0,endMs:10500}]);
  b.startMs=50000;
  expect(check().joins[0].flags).toEqual(['caption_at_exit','caption_at_entry']);
  a.join={to:'b',type:'dissolve',durationMs:400};
  expect(check().joins[0]).toMatchObject({atMs:11600,flags:['caption_in_overlap','caption_at_entry']});
});
it('routes unresolved roles, not untrusted text, and respects overrides',()=>{
 const plan={modes:[]},regression={open:[{role:'cut',note:'use camera'},{role:'text'}]};
 const pick=(layers={},args={})=>composeSkills(layers,{intent:'',regression,...args},plan).map(s=>s.id);
 expect(pick()).toEqual(['analysis','cuts','dialogue']);
 expect(pick({project:{rules:{cuts:{enabled:false}}}})).not.toContain('cuts');
 expect(pick({},{ids:['sound']})).toEqual(['sound']);
 expect(pick({},{role:'designer'})).not.toContain('cuts');
});
it('carries visual benchmarks across modes without breaking blind or scoped work',async()=>{
 for(const intent of ['광고','생성형 영화','썸네일','스트리머','다시 해보자']){
   const result=await call('skills_resolve',{intent});
   expect(result.skills.filter(s=>s.id==='visual')).toHaveLength(1);
 }
 expect((await call('skills_resolve',{intent:'영상미',blind_source:true})).skills.some(s=>s.id==='visual')).toBe(false);
 expect(composeSkills({project:{rules:{visual:{enabled:false}}}},{intent:'광고'},strategy('광고')).some(s=>s.id==='visual')).toBe(false);
});
it('selection never leaks private guidance or implies use',()=>{
  expect(selection([{id:'cuts',version:2,personal:'private'}],7)).toEqual({revision:7,selected:[{id:'cuts',version:2}]});
});
const finding=(verdict,role='cut')=>({id:'same',role,note:'observed',at:1,verdict});
const print={timelineRevision:1,edit:'a',hash:'x',output:{fps:30}};
function history(change={},role='cut',evidence=true){
 const next={...print,edit:'b',hash:'y',timelineRevision:2,...change};
 return {print:next,version:1,phase:'verified',log:[
  {print},{findings:[finding('revise')]},{print:next},{findings:[finding('pass',role)],evidence}
 ].map(x=>({...x,version:1}))};
}
it('keeps local-only checks in the queue without learning from unversioned footage',()=>{
 const book=structuredClone(history());
 delete book.log[0].print.timelineRevision;
 book.log[3].findings[0].role='sound';
 expect(learning(book,2)).toMatchObject({openCount:1,open:[{role:'cut',revision:null}],candidates:[]});
 book.log[3].findings[0].role='cut';
 expect(learning(book,2)).toMatchObject({openCount:0,candidates:[]});
});
it('requires a comparable retest, never silently promotes a rule',()=>{
 const book=history();
 expect(learning(book,2).candidates[0]).toMatchObject({current:true,status:'comparison_only'});
 expect(learning(book,3).candidates[0].current).toBe(false);
 for(const bad of [history({hash:'x'}),history({edit:'a'}),history({timelineRevision:1}),
   history({output:{fps:60}}),history({},'text'),history({},'cut',false)]){
   expect(learning(bad,2)).toMatchObject({candidates:[],open:[{role:'cut'}]});
 }
 expect(learning({...book,version:2},2)).toMatchObject({candidates:[],open:[]});
});

const NEVER_HERE=k=>k.id!=='direction';
it('gives a director the direction skill last and one line per device, and nobody else either without a reason',async()=>{
 const res=await call('skills_resolve',{role:'director',intent:'게임 실황'});
 expect(res.skills.at(-1)).toMatchObject({id:'direction',steps:expect.stringContaining('at most one device')});
 expect(res.skills.every(k=>['direction','camera','layout','reaction','typography'].includes(k.id))).toBe(true);
 expect(res.devices).toEqual(deviceKinds.map(id=>({id,line:CARDS[id].line})));expect(JSON.stringify(res.devices).length).toBeLessThan(800);
 expect((await call('skills_resolve',{intent:'놓친 장면을 다시보기로 연출해줘'}))).toMatchObject({devices:expect.any(Array)});
 const plain=await call('skills_resolve',{intent:'게임 실황'});
 expect(plain).not.toHaveProperty('devices');expect(plain.skills.some(k=>k.id==='direction')).toBe(false);
 expect((await call('timeline_read',{review_role:'director',review_query:'화살표'})).review_brief.focus).toMatch(/first-time viewer.*at most three things, once.*promise was kept/s);
});
it('hands each role what a real edit taught: slow short replays, no arrow at the obvious, captions beside the face',async()=>{
 const text=async(role,intent,id)=>{const k=(await call('skills_resolve',{role,intent})).skills.find(k=>k.id===id);return k.steps+' '+k.check};
 const director=await text('director','게임 실황','direction');
 expect(director).toMatch(/Replay only the stretch.*slowed \(rate\)/);expect(director).toMatch(/No arrow at.*camera swings/);expect(director).toMatch(/beside the face/);
 expect(await text('designer','자막','typography')).toMatch(/zoomed clip enlarges.*beside the face at face height.*broken in two/);
 expect(await text('editor','줌','camera')).toMatch(/Burned-in chat grows/);
 expect(CARDS.arrow.pitfalls).toMatch(/about to go up to.*swinging camera/);
});
it('never costs another skill its place or its text, at every budget in use',()=>{
 const guide={personal:{revision:1,rules:Object.fromEntries(catalog({}).filter(NEVER_HERE).map(k=>[k.id,{guidance:('g-'+k.id+' ').repeat(60).slice(0,700)}]))}};
 let there=0;
 for(const layers of [{},guide])for(const intent of ['스트리머 하이라이트 연출','광고 연출 자막 색감','다시보기 화살표'])for(const modes of [undefined,['streamer','tension'],genreIds])for(const budget of [8000,12_000,16_000]){
  const plan=strategy(intent,modes),all=composeSkills(layers,{intent},plan),off=composeSkills({...layers,project:{revision:1,rules:{direction:{enabled:false}}}},{intent},plan);
  expect(all.at(-1).id).toBe('direction');expect(all.filter(NEVER_HERE)).toEqual(off);
  const fit=fitSkills(all,budget);there+=fit.skills.some(k=>k.id==='direction');
  expect(fit.skills.filter(NEVER_HERE)).toEqual(fitSkills(off,budget).skills);expect(JSON.stringify(fit.skills).length).toBeLessThanOrEqual(budget);
 }
 expect(there).toBeGreaterThan(0);
});

it('gives sound and editing the same cue choices and directs restraint',async()=>{
 for(const role of ['sound','editor']){
  const result=await call('skills_resolve',{role,intent:'효과음'});
  expect(result.skills.find(k=>k.id==='sound').steps).toMatch(/sound_cue.*bell.*pop.*project file.*Skip.*1×/);
 }
 expect((await call('skills_resolve',{role:'director',intent:'연출'})).skills.at(-1).check).toContain('reaction breathe');
});

it('routes a request for a reaction insert to both the director and editor',async()=>{
 for(const role of ['director','editor']){
  const r=await call('skills_resolve',{role,intent:'상황에 맞는 짤'});
  expect(r.skills.find(s=>s.id==='reaction').steps).toMatch(/reaction_candidates.*reaction_insert/);
  if(role==='director')expect(r.devices.some(v=>v.id==='reaction_insert')).toBe(true);
 }
});

it('offers executable camera choices and pacing advice only on relevant briefs',async()=>{
 expect((await call("timeline_read",{review_role:"director",review_query:"틸트"})).review_brief.motion_guide.punch_in.tilt).toContain("glance");
 for(const role of ['director','editor']){
  const r=await call('skills_resolve',{role,intent:'카메라 무브와 움직임'});
  expect(Object.keys(r.motion_guide.punch_in)).toEqual(['push','pull','snap','pan','tilt','example']);
 }
 expect((await call('skills_resolve',{role:'editor',intent:'편집 호흡'})).motion_guide.rhythm).toMatch(/J cut.*L cut/);
 expect(await call('skills_resolve',{role:'sound',intent:'카메라'})).not.toHaveProperty('motion_guide');
 expect(await call('skills_resolve',{role:'director',intent:'게임 실황'})).not.toHaveProperty('motion_guide');
});
