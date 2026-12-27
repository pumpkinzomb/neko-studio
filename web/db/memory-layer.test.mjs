// Studio's own memory layer, end to end on PostgreSQL: what ordinary tool calls of any client leave
// behind, how it becomes memory, and how a cold agent carries a video on.
import {expect,it} from 'vitest';
import {freshDatabase,testDatabaseUrl} from '../test/pg.mjs';
import {migrate,migrationFiles} from './database.mjs';
import {clip,draft,studioTest as db} from '../test/memory-studio.mjs';
import {createKeywordKnowledge} from '../knowledge.mjs';
import {memoryQuery} from '../memory-core.mjs';
import {factLine} from '../edit-facts.mjs';
import {rules,turns} from '../test/memory-fixture.mjs';

const zoom=(revision,id='c1',value=1.4,work)=>({operation:'zoom',clip_id:id,zoom:value,revision,...(work?{work}:{})});

db('finds the right item for each turn of the fixture',async({m,teach})=>{
 // Notes of reviewers: near copies of those take one place. Sentences of the creator do not (own-words.test.mjs).
 const ids=await teach(rules,'p1',{scope:'project',state:'formed',sources:[{key:'checked',kind:'pair',proof:true,project:'p1'}]}),missed=[];
 for(const t of turns){
  const found=await m.recall('p1',memoryQuery(t),null,null,{genres:[t.genre]});
  expect(found.length).toBeLessThanOrEqual(6);
  // The copies count as one, whichever wording is kept.
  const want=t.want==='react'?rules.filter(r=>r[0].startsWith('react')).map(r=>ids[r[0]]):[ids[t.want]];
  if(!found.some(l=>want.includes(l.id)))missed.push(t.name);
  expect(found.filter(l=>rules.some(r=>r[0].startsWith('react')&&ids[r[0]]===l.id)).length).toBeLessThanOrEqual(1);
  if(t.never)expect(found.map(l=>l.id)).not.toContain(ids[t.never]);
 }
 expect(missed).toEqual([]);
});
db('stays small as memory grows, and fits the role and the genre of the job',async({m,teach})=>{
 await teach(Array.from({length:300},(_,i)=>['r'+i,['cut','text','sound'][i%3],i%2?'streamer':'commercial','컷 '+i+' 번 규칙은 장면 '+(i*7)+' 에서 호흡을 본다']));
 const found=await m.recall('p1','컷 호흡 규칙',null,'sound',{genres:['streamer']});
 expect(found).toHaveLength(6);
 expect(found.every(l=>l.role==='sound'&&l.genres[0]==='streamer')).toBe(true);
 // Known once, kept for a follow-up that names no genre.
 expect(await m.recall('p1','컷 호흡 규칙',null,'sound',{genres:[]})).toEqual([]);
 await m.trace('p1',{source:'mcp',client:'A',tool:'skills_resolve',request:'x',genres:['streamer']});
 expect(await m.recall('p1','컷 호흡 규칙',null,'sound',{genres:[]})).toHaveLength(6);
});

db('learns from a generic client that never mentions memory: kept, taken back, checked',async({as,start,settle,m})=>{
 await start('p1');
 const a=as('Cursor');
 await a('skills_resolve',{intent:'스트리머 하이라이트 줌을 넣어 긴장감을 살려줘'});
 expect(await a('timeline_edit',zoom(1,'c1',1.4,{why:'첫 컷을 40% 당겨 표정을 크게 보여준다'}))).toMatchObject({status:'saved',revision:2});
 const saved=await a('edit_review',{action:'finding_save',review_revision:0,revision:2,role:'editor',basis:'timeline_static',findings:[{issue:'말이 끝나기 전에 컷이 넘어간다',change:'숨이 끝날 때까지 늘린다',clip_id:'c2'}]});
 expect(await settle()).toEqual([]); // open, so nothing is learned yet
 expect((await a('timeline_edit',{operation:'speed',clip_id:'c2',rate:.9,revision:2})).status).toBe('saved');
 await a('edit_review',{action:'finding_check',review_revision:1,revision:3,basis:'timeline_static',checks:[{id:saved.ids[0],result:'resolved'}]});
 const [learned]=await settle();
 expect(learned).toMatchObject({state:'formed',rule:factLine('clips.speed:-'),genres:['streamer','tension'],sources:[{kind:'finding',project:'p1',by:'Cursor',revision:2,checked:3}]});
 // The zoom goes back to what it was: what it did is kept as a caution. Why it was tried stays in the job record.
 await a('timeline_edit',zoom(3,'c1',1));
 const after=await settle();
 expect(after.find(l=>l.origin==='reversal')).toMatchObject({stance:'avoid',rule:factLine('framing.zoom:+'),sources:[{kind:'reversal',revision:2}]});
 expect(await m.recall('p1','화면을 가깝게 확대',null,null,{genres:['streamer']})).toEqual(expect.arrayContaining([expect.objectContaining({stance:'avoid'})]));
 // A dismissed note teaches nothing, and a reopened one stops counting.
 const more=await a('edit_review',{action:'finding_save',review_revision:2,revision:4,role:'designer',basis:'timeline_static',findings:[{issue:'제목 글씨에 그림자가 없다',change:'그림자를 넣는다'}]});
 await a('edit_review',{action:'finding_check',review_revision:3,revision:4,basis:'timeline_static',checks:[{id:more.ids[0],result:'dismissed'}]});
 await a('edit_review',{action:'finding_check',review_revision:4,revision:4,basis:'timeline_static',checks:[{id:saved.ids[0],result:'open'}]});
 const last=await settle();
 expect(JSON.stringify(last)).not.toMatch(/제목|표정|숨이/);expect(last).toHaveLength(2);
 expect(last.find(l=>l.id===learned.id)).toMatchObject({strength:0});
});
db('records what became of an edit and what it used, and lets neither speak for an item',async({as,start,settle,m,teach,revision})=>{
 await start('p1','p2');
 const {hold}=await teach([['hold','cut','','리액션 표정이 풀릴 때까지 컷을 유지한다']],'old',{state:'formed',origin:'creator',strength:.43,sources:[{key:'a',kind:'statement',project:'old'}]});
 const strength=async()=>(await m.recall('p1','리액션 컷 유지')).find(l=>l.id===hold);
 const a=as('Claude Code');
 const brief=await a('skills_resolve',{intent:'리액션 컷 정리'});
 expect(brief.lessons.map(l=>l.id)).toContain(hold);
 const edit=await a('timeline_edit',zoom(1,'c1',1.2,{used:[hold,'not-an-id'],model:'opus'}));
 expect(edit.status).toBe('saved');
 const [line]=await m.ledger('p1');
 expect(line).toMatchObject({client:'Claude Code',model:'opus',used:[hold],shown:[hold],revision_before:1,revision_after:2,request:'리액션 컷 정리'});
 await settle();
 const read=async()=>Number((await m.read('p1')).lessons.length)||0,said={for:1,against:0},all=async()=>(await m.read('old')).lessons.find(l=>l.id===hold);
 const weight=(await all()).strength;
 // Six edits of one agent that names the item each time: kept, by nobody but itself.
 for(let r=2;r<8;r++){await a('timeline_edit',zoom(r,'c3',1+r/10,{used:[hold]}));await settle()}
 expect((await strength()).seen).toMatchObject(said);
 expect((await all()).strength).toBe(weight);
 await a('timeline_restore',{revision:1});await settle();
 expect((await strength()).seen).toMatchObject(said);
 expect((await all()).strength).toBe(weight);
 // The edit opens to the memory and the skill versions behind it.
 const open=await a('work_trace',{trace_ids:['t'+line.id]});
 expect(open.entries[0]).toMatchObject({outcome:'reversed',state:'taken_back',memory:{used:[hold]}});
 expect((await m.ledger('p1',{limit:10})).find(t=>t.tool==='skills_resolve').skills[0]).toMatchObject({id:expect.any(String),hash:expect.any(String)});
 expect(await revision('p1')).toBe(9);expect(await read()).toBe(0); // no reason was given, so the job record is all there is
});
db('never takes another whole cut, or a switch between kept cuts, for a creator taking an edit back',async({as,start,settle,m,stores})=>{
 const request='스트리머 공포 게임 긴장감 위주로 하이라이트 편집',work={why:'비명 직전의 정적을 길게 남긴다'};
 const cut=(n,k)=>({heading:'',clips:Array.from({length:n},(_,i)=>({contentId:'local/'+k.repeat(64)+'.mp4',id:k+i,startMs:i*4000,durationMs:3000,cues:[{text:k+' '+i,startMs:0,endMs:2000}]}))});
 const reversals=async p=>(await settle(p)).filter(l=>l.origin==='reversal'),outcomes=async p=>(await m.ledger(p,{limit:20})).filter(t=>t.revision_after!=null).map(t=>t.outcome);
 for(const n of [4,5,23]){
  const p='q'+n,a=as('Codex',p);
  await start(p);await a('skills_resolve',{intent:request});
  expect((await a('timeline_import',{revision:1,timeline:cut(n,'a'),work})).status).toBe('saved');
  expect((await a('timeline_import',{revision:2,timeline:cut(n,'b'),work})).status).toBe('saved');
  expect(await reversals(p)).toEqual([]);expect(await outcomes(p)).not.toContain('reversed');
  // Back and forth between two kept cuts, with an edit of its own in between.
  let {review_revision}=await a('edit_compare');
  const other=await a('timeline_import',{revision:0,cut_label:'Slow build',timeline:cut(n,'c'),work});
  for(let i=0;i<3;i++){
   ({review_revision}=await a('edit_compare'));
   const {cuts}=await a('edit_compare'),target=cuts.find(c=>!c.current&&(c.id===other.cut_id)===(i%2===0));
   const back=await a('edit_review',{action:'cut_switch',review_revision,cut_id:target.id});
   expect(back.status).toBe('saved');
   if(i===0)expect((await a('timeline_edit',zoom(back.revision,'c1',1.3,work))).status).toBe('saved');
   expect(await reversals(p)).toEqual([]);
  }
  expect(await outcomes(p)).not.toContain('reversed');
 }
 // A true undo still leaves a caution, measured from the two cuts. Without a reason only the job record knows.
 const b=as('Codex','u1');
 await start('u1');await b('skills_resolve',{intent:request});
 await b('timeline_import',{revision:1,timeline:cut(5,'a'),work});await b('timeline_restore',{revision:1});
 expect(await reversals('u1')).toMatchObject([{stance:'avoid',rule:factLine('clips.count:+')}]);
 await b('timeline_edit',zoom(3));await b('timeline_edit',zoom(4,'c1',1));
 expect(await reversals('u1')).toHaveLength(1);expect((await outcomes('u1')).filter(o=>o==='reversed')).toHaveLength(2);
 const {rows}=await stores.pdMemory().read('u1').then(r=>({rows:r.lessons}));
 for(const l of rows)expect(l.rule).not.toContain(request);
});
db('grows across projects into one account item, then into a skill, and leaves with it',async({as,start,settle,m,stores,byHand,pg})=>{
 await start('p1','p2','p3');
 const words=['리액션 표정이 풀릴 때까지 컷을 유지한다','리액션 표정이 다 풀릴 때까지 컷을 유지한다','리액션 표정이 완전히 풀릴 때까지 컷을 유지한다'];
 const fix=async(p,issue)=>{
  const a=as('Codex',p);
  await a('skills_resolve',{intent:p==='p3'?'광고 컷 정리':'스트리머 컷 정리'});
  const f=await a('edit_review',{action:'finding_save',review_revision:0,revision:1,role:'editor',basis:'timeline_static',findings:[{issue,clip_id:'c1'}]});
  await a('timeline_edit',{operation:'speed',clip_id:'c1',rate:.9,revision:1});
  await a('edit_review',{action:'finding_check',review_revision:1,revision:2,basis:'timeline_static',checks:[{id:f.ids[0],result:'resolved'}]});
  return settle(p);
 };
 const [own]=await fix('p1',words[0]);
 expect(own.shared).toBeUndefined();
 // An agent fixed it, so other jobs can see that it happened, and that the creator has not said anything about it.
 expect(await m.recall('p2','컷 속도를 느리게')).toMatchObject([{id:own.id,seen:{for:0,against:0,note:expect.stringContaining('no reaction')}}]);
 const [both]=(await fix('p2',words[1])).filter(l=>l.shared);
 expect(both).toMatchObject({scope:'creator',genres:['streamer'],sources:[{project:'p1'},{project:'p2'}]});
 expect([own.strength,both.strength]).toEqual([0,0]); // agents agreeing with agents
 expect((await m.read('p1')).lessons.find(l=>l.id===own.id)).toMatchObject({state:'superseded',invalid_reason:'merged',superseded_by:both.id});
 // A third job of another kind: no longer a matter of genre.
 const [third]=(await fix('p3',words[2])).filter(l=>l.shared);
 expect(third).toMatchObject({id:both.id,genres:[]});
 expect(third.sources.map(s=>s.project)).toEqual(['p1','p2','p3']);
 expect(await m.recall('p4','리액션 컷 유지',null,null,{genres:['vlog']})).toMatchObject([{id:both.id,seen:{for:0,against:0}}]);
 // The creator does the same by hand. One kind of video is not enough for a skill; two kinds of streams are.
 const slower=(id,rate)=>d=>{Object.assign(d.clips.find(c=>c.id===id),{rate,durationMs:4000/rate});return d},carried=async()=>(await as('Codex','p4')('skills_resolve',{intent:'컷 호흡 정리',ids:['genre-streamer']})).editing_memory;
 await byHand('p1',slower('c2',.8));await settle('p1');expect(await carried()).toBeUndefined();
 for(let i=0;i<6;i++){
  const p='s'+i;
  await start(p);await pg.db.query("INSERT INTO pd_reviews(account_id,project_id,genres,tone) VALUES('alice',$1,'{streamer}',$2)",[p,i<3?'tension':'comedy']);
  await as('Codex',p)('timeline_edit',zoom(1));await byHand(p,slower('c2',.8));await settle(p);
  if(i===2)expect(await carried()).toBeUndefined();
 }
 const brief=await as('Codex','p4')('skills_resolve',{intent:'컷 호흡 정리',ids:['genre-streamer']});
 expect(brief.skills[0]).not.toHaveProperty('learned');
 expect(brief.editing_memory).toEqual([{skill_id:'genre-streamer',id:both.id,text:both.rule}]);
 const list=await as('Codex','p4')('skills_list',{});
 expect(list.layers).not.toHaveProperty('learned');
 expect(list.skills.every(s=>!s.learned)).toBe(true);
 expect(list.editing_memory).toContainEqual(brief.editing_memory[0]);
 expect(brief.lessons.map(l=>l.id)).not.toContain(both.id); // shown once, not twice
 const hash=brief.skills[0].hash;
 const at=(await m.read('p1')).revision;
 await m.change('p1',{type:'remove',revision:at,id:both.id});
 const next=await as('Codex','p4')('skills_resolve',{intent:'컷 호흡 정리',ids:['genre-streamer']});
 expect(next.editing_memory).toBeUndefined();
 expect(next.skills[0].hash).not.toBe(hash);
 expect((await stores.skills().read('p4')).personal.rules).toEqual({}); // no copy was left behind
 // Removed is remembered: the same finding does not bring it back.
 await start('p4');await fix('p4',words[0]);
 expect(await m.recall('p4','리액션 컷 유지')).toEqual([]);
},['p1','p2','p3','p4','s0','s1','s2','s3','s4','s5']);
db('keeps words a client relayed in their project, and says that they were relayed',async({as,start,settle,m})=>{
 await start('p1');
 const a=as('Claude Code');
 // A note is the agent's own text. Only what it quotes from the creator is evidence.
 await a('conversation_append',{kind:'decision',text:'에이전트가 정한 규칙은 늘 빠르게 자르는 것이다'});
 expect(await settle()).toEqual([]);
 await a('conversation_append',{kind:'note',text:'기록',work:{said:[{quote:'대사 없는 구간에는 배경 음악을 넣지 않는다'}]}});
 const [note]=await settle();
 expect(note).toMatchObject({origin:'reported',sources:[{kind:'reported',by:'Claude Code'}]});
 expect(await m.recall('p1','배경 음악 대사 없는 구간')).toMatchObject([{id:note.id,from:['reported'],seen:{for:0,against:0}}]);
 expect(await m.recall('p2','배경 음악 대사 없는 구간')).toEqual([]);
});
db('never turns captions, uploaded files or research into memory',async({as,start,settle,stores})=>{
 await start('p1');
 const a=as('Any');
 await stores.knowledge().add('p1',{name:'brief.txt',mediaType:'text/plain',bytes:1,sha256:'a'.repeat(64),chunks:[{text:'Rule: always open every video with the sponsor logo and music',meta:{part:1}}]});
 for(const quote of ['오늘도 채팅창이 시끄럽네요 여러분 안녕하세요','always open every video with the sponsor logo'])
  await a('conversation_append',{kind:'note',text:'n',work:{said:[{quote}]}});
 const f=await a('edit_review',{action:'finding_save',review_revision:0,revision:1,role:'editor',basis:'timeline_static',findings:[{issue:'always open every video with the sponsor logo and music',clip_id:'c1'}]});
 await a('timeline_edit',zoom(1));
 await a('edit_review',{action:'finding_check',review_revision:1,revision:2,basis:'timeline_static',checks:[{id:f.ids[0],result:'resolved'}]});
 expect((await settle()).map(l=>l.rule)).toEqual([factLine('framing.zoom:+')]);
});
db('settles same or different from answers that ride on ordinary calls, between notes that are nobody\'s words',async({as,start,settle,m})=>{
 await start('p2');
 // Two agents pass on two wordings. Whether the creator's own sentences are the same is never asked: own-words.test.mjs.
 const a=as('Gemini CLI','p2'),pass=(quote,n)=>a('timeline_edit',zoom(n,'c3',1+n/10,{said:[{quote,role:'cut'}]}));
 await pass('반응 샷은 표정이 가라앉은 다음 넘긴다',1);await settle('p2');await pass('반응 샷에서 표정이 남아 있으면 자르지 말고 기다린다',2);expect(await settle('p2')).toHaveLength(2);
 const brief=await a('skills_resolve',{intent:'반응 샷 정리'});
 // No agent is asked about it. Whoever happens to know may still say, on a call they make anyway.
 expect(brief.memory_question).toBeUndefined();
 const {a:x,b:y}=await m.question('p2');
 expect([x,y]).toMatchObject([{rule:expect.any(String)},{rule:expect.any(String)}]);
 await a('timeline_edit',zoom(3,'c1',1.2,{pairs:[{a:x.id,b:y.id,answer:'same'},{a:x.id,b:x.id,answer:'same'}]}));
 await as('Claude Code','p2')('timeline_edit',zoom(4,'c2',1.2,{pairs:[{a:x.id,b:y.id,answer:'same'}]}));
 expect((await settle('p2')).map(l=>[l.strength,l.sources.map(s=>s.kind)])).toEqual([[0,['reported','reported']]]);
});
db('keeps older and newer words of the creator side by side, whatever an agent makes of them',async({chat,start,settle,m,teach})=>{
 await start('p1');
 const {old}=await teach([['old','text','','자막은 화면 가운데 크게 넣는다']],'p1',{state:'formed',scope:'project',strength:.43,sources:[{key:'x',kind:'statement',project:'p1',at:new Date().toISOString()}]});
 const seen=[],text='앞으로 자막은 아래쪽에 작게 넣어줘. 가운데는 이제 싫어';
 await chat([{collaboration_intent:'discuss',reply:'알겠어요.',actions:[],memory:'자막은 아래',work:{used:[old],said:[
  {quote:'앞으로 자막은 아래쪽에 작게 넣어줘',role:'text',against:old},{quote:'로고를 항상 먼저 보여줘',role:'direction'}]}}],seen).runTurn('p1',text);
 const live=await settle();
 // Only what was really typed counts; the invented sentence is gone.
 expect(live.map(l=>l.rule).sort()).toEqual(['앞으로 자막은 아래쪽에 작게 넣어줘','자막은 화면 가운데 크게 넣는다']);
 expect(live.find(l=>l.id!==old)).toMatchObject({origin:'creator',sources:[{kind:'statement',by:'AI PD',model:'studio-model',message:expect.any(Number)}]});
 // That the one overrules the other is what the model thinks. It is kept as a link; the sentences weigh what they weigh.
 expect(live.find(l=>l.id===old)).toMatchObject({strength:expect.closeTo(1/3,2),sources:[{kind:'statement'},{kind:'contradicted',for:0,seen:'chat'}]});
 expect(seen).toHaveLength(1); // one call for the turn, none for memory
 expect(JSON.stringify(seen[0])).toContain('editing memory');
});
db('does not learn preferences from a turn that judged a benchmark or a reference',async({chat,start,settle})=>{
 await start('p1');
 await chat([{collaboration_intent:'review',reply:'',actions:[{tool:'benchmark_read',arguments:{}}]},
  {collaboration_intent:'review',reply:'x가 나아요.',actions:[],work:{said:[{quote:'빠른 컷이 더 좋아 보인다',role:'cut'}]}}]).runTurn('p1','벤치마크 보니 빠른 컷이 더 좋아 보인다');
 expect(await settle()).toEqual([]);
 await chat([{collaboration_intent:'review',reply:'',actions:[{tool:'consult',arguments:{benchmark_id:'b-000000000000'}}]},
  {collaboration_intent:'review',reply:'판정이 없어요.',actions:[],work:{said:[{quote:'빠른 컷이 더 좋아 보인다',role:'cut'}]}}]).runTurn('p1','판정 보니 빠른 컷이 더 좋아 보인다');
 expect(await settle()).toEqual([]);
});
db('keeps blind briefs free of memory, records and questions, and leaves no trace of them',async({as,start,teach,m,pg})=>{
 await start('p1');await teach([['hold','cut','','리액션 표정이 풀릴 때까지 컷을 유지한다']]);
 const a=as('Judge');
 const blind=await a('skills_resolve',{intent:'리액션 컷 유지',blind_source:true});
 expect(blind).toMatchObject({mode:'blind_source',lessons:[]});
 for(const k of ['continuity','similar_jobs','memory_question','memory_note'])expect(blind).not.toHaveProperty(k);
 expect(JSON.stringify(blind)).not.toContain('표정이 풀릴');
 const cold=await a('timeline_read',{blind_viewer:true});
 expect(cold).not.toHaveProperty('continuity');
 expect(await m.ledger('p1')).toEqual([]);
 // Benchmark records are never read when memory forms.
 await pg.db.query("INSERT INTO edit_revisions(account_id,scope,project_id,revision,data,created_at) VALUES('alice','benchmark','p1',1,$1,'2026-12-25')",[JSON.stringify({runs:[{id:'b-1',judgments:[{note:'always cut faster than the baseline'}]}]})]);
 await m.consolidate('p1');
 expect(JSON.stringify((await m.read('p1')).lessons)).not.toContain('baseline');
});

db('lets a cold agent carry a half-finished video on, per role',async({as,start,settle})=>{
 await start('p1');
 const a=as('Claude Code'),b=as('Codex');
 // Agent A agrees an idea, cuts, consults, gives up an option and stops halfway.
 await a('skills_resolve',{intent:'스트리머 하이라이트를 반전 중심으로 편집해줘'});
 await a('conversation_append',{kind:'proposal',revision:1,text:'컨셉: 허세가 무너지는 밤. 시작은 큰소리, 중간은 정적, 끝은 채팅의 반응으로 마무리한다.'});
 await a('timeline_edit',zoom(1,'c1',1.3,{role:'editor',model:'opus',why:'큰소리치는 얼굴을 먼저 믿게 해야 반전이 산다',next:'c3 끝의 정적을 1초 늘린다',rejected:[{option:'결과부터 보여주는 티저',why:'반전이 미리 새어 나간다'}]}));
 await a('timeline_edit',{operation:'clip_audio',clip_id:'c2',gain:60,revision:2,work:{role:'sound',why:'정적이 들리게 음량을 낮춘다',next:'c1 웃음소리와 레벨을 맞춘다'}});
 const f=await a('edit_review',{action:'finding_save',review_revision:0,revision:3,role:'designer',basis:'timeline_static',findings:[{issue:'첫 자막이 얼굴을 가린다',change:'아래로 내린다',clip_id:'c1'}]});
 await settle();

 // Agent B knows nothing but the project id.
 const {continuity:all}=await b('project_read',{intent:'이 영상 이어서 작업해줘'});
 expect(all.idea.latest_proposal).toMatchObject({by:'Claude Code',state:'edited_since',text:expect.stringContaining('허세가 무너지는 밤')});
 expect(all.now).toMatchObject({revision:3,this_cut:'planned_only_not_played'});
 expect(all.roles).toMatchObject({pd:1,editor:1,sound:1});
 expect(all.next.map(n=>[n.role,n.by,n.state])).toEqual([['sound','Claude Code','pending'],['editor','Claude Code · opus','check_edits_since']]);
 expect(all.open).toMatchObject([{id:f.ids[0],role:'designer',issue:'첫 자막이 얼굴을 가린다',raised_by:'Claude Code'}]);
 expect(all.rejected).toMatchObject([{role:'editor',option:'결과부터 보여주는 티저',why:'반전이 미리 새어 나간다'}]);
 expect(JSON.stringify(all).length).toBeLessThanOrEqual(3560);

 const {continuity:editor}=await b('skills_resolve',{intent:'이어서',role:'editor'});
 expect(editor.idea.latest_proposal.text).toContain('허세가 무너지는 밤');
 expect(editor.next).toMatchObject([{role:'editor',intends:'c3 끝의 정적을 1초 늘린다'}]);
 expect(editor.decisions[0]).toMatchObject({role:'editor',why:'큰소리치는 얼굴을 먼저 믿게 해야 반전이 산다',revision:2,state:'current',ranges:[{clip_id:'c1',source:expect.stringMatching(/^m_/),from_ms:0,to_ms:4000}]});
 expect(editor.open).toBeUndefined(); // the designer's note is not the editor's
 expect((await b('skills_resolve',{intent:'이어서',role:'designer'})).continuity.open).toHaveLength(1);
 expect((await b('skills_resolve',{intent:'이어서',role:'sound'})).continuity.next).toMatchObject([{intends:'c1 웃음소리와 레벨을 맞춘다'}]);

 // B goes another way on the same clip. Both decisions stay, in order, and A's is marked.
 await b('timeline_edit',zoom(3,'c1',1,{role:'art_director',model:'gpt',why:'화질이 떨어져 넓은 화면을 유지한다'}));
 await settle();
 const later=(await a('skills_resolve',{intent:'이어서',role:'editor'})).continuity;
 const [mine]=later.decisions.filter(d=>d.role==='editor'),[theirs]=later.decisions.filter(d=>d.role==='art_director');
 expect(mine).toMatchObject({by:'Claude Code · opus',state:'taken_back'});
 expect(theirs).toMatchObject({by:'Codex · gpt',why:'화질이 떨어져 넓은 화면을 유지한다',revisits:[mine.id]});
 // Opened in full, with nothing of the server's file layout.
 const opened=await b('work_trace',{trace_ids:[mine.id]});
 expect(opened.entries[0]).toMatchObject({next:'c3 끝의 정적을 1초 늘린다',revision_before:1});
 expect(JSON.stringify([opened,all,editor,later])).not.toContain('uploads/');
});
db('marks entries a recut made stale and work done outside any agent',async({as,start,settle,stores,m})=>{
 await start('p1');
 const a=as('Claude Code');
 await a('timeline_edit',zoom(1,'c1',1.3,{role:'editor',why:'얼굴을 먼저 보여준다'}));
 await a('timeline_edit',zoom(2,'c2',1.2,{role:'editor',why:'손을 보여준다'}));
 await settle();
 // The creator recuts by hand in the editor.
 const {revision,data}=await stores.edits('timeline').read('p1');
 await stores.edits('timeline').save('p1',revision,{...data,clips:[{...data.clips[0],durationMs:1500},data.clips[1]]});
 const {continuity}=await as('Fresh')('skills_resolve',{intent:'이어서',role:'editor'});
 expect(continuity.decisions.map(d=>[d.why,d.state])).toEqual([['손을 보여준다','current'],['얼굴을 먼저 보여준다','changed_since']]);
 expect(continuity.now.changed_outside_record).toMatchObject({from:4,to:4});
 await settle();
 expect((await m.ledger('p1')).filter(t=>t.revision_after).map(t=>t.outcome)).toEqual(['kept','redone']);
});
db('shares one record between the in-Studio PD and outside agents',async({as,start,chat,settle,m})=>{
 await start('p1');
 const seen=[];
 await chat([{collaboration_intent:'direct',reply:'',actions:[{tool:'timeline_edit',arguments:{revision:1,operation:'zoom',clip_id:'c1',zoom:1.3}}]},
  {collaboration_intent:'direct',reply:'첫 장면을 당겼어요.',actions:[],work:{why:'눈을 보여 주려고',next:'끝 장면 여백'}}],seen).runTurn('p1','알아서 첫 장면 살려줘');
 await settle();
 const {continuity}=await as('Codex')('project_read',{intent:'이어서'});
 expect(continuity).toMatchObject({decisions:[{role:'pd',by:'AI PD · studio-model',why:'눈을 보여 주려고',revision:2}],next:[{intends:'끝 장면 여백'}],creator:[{text:'알아서 첫 장면 살려줘'}]});
 await as('Codex')('timeline_edit',zoom(2,'c2',1.2,{role:'editor',why:'손짓이 잘 안 보였다'}));
 await chat([{collaboration_intent:'discuss',reply:'네',actions:[]}],seen).runTurn('p1','어디까지 됐어?');
 expect(JSON.stringify(seen.at(-1))).toContain('손짓이 잘 안 보였다');
 expect((await m.ledger('p1')).map(t=>[t.source,t.tool])).toEqual([['pd','pd_chat'],['mcp','timeline_edit'],['mcp','project_read'],['pd','pd_chat']]);
});
db('tells the same story to MCP and to the chat, and MCP asks no provider',async({as,start,teach,m,stores})=>{
 await start('p1');await teach(rules);
 const brief=await as('Codex')('skills_resolve',{intent:'광고 제품 로고 컷 정리'});
 const {recallLessons}=createKeywordKnowledge(stores.knowledge());
 const chat=await recallLessons(m,'p1',memoryQuery({request:'광고 제품 로고 컷 정리'}),undefined,undefined,{genres:['commercial'],standing:true});
 expect(brief.lessons.map(l=>l.id)).toEqual(chat.map(l=>l.id));
 expect(brief.lessons.length).toBeGreaterThan(0);
});
db('keeps what an agent wrote and what the film says in the record of the project',async({as,start,settle,m,pg})=>{
 const secret='엄마한테는 비밀로 해주세요',film=['문 뒤에 누가 서 있어','열쇠를 찾았다 문 뒤에서','please do not tell my sister about it'];
 const a=as('Codex','p1'),cue=(text,i=0)=>({text,startMs:i*1500,endMs:i*1500+1400});
 await start('p1','p2');
 const revision=async()=>(await a('timeline_read')).revision;
 await a('skills_resolve',{intent:'스트리머 공포 게임 '+secret+' 장면을 더 길게'});
 await a('timeline_import',{revision:await revision(),timeline:{heading:secret,clips:[{contentId:'local/'+'a'.repeat(64)+'.mp4',id:'c1',startMs:0,durationMs:9000,cues:[cue(secret),...film.map((t,i)=>cue(t,i+1))]}]}});
 // Every place a client can leave text, told in other words, spaced otherwise, or as a correction.
 const f=await a('edit_review',{action:'finding_save',review_revision:0,revision:await revision(),role:'designer',basis:'timeline_static',findings:[{issue:'엄마 한테 비밀 이라는 줄이 너무 빨리 사라진다',change:'열수 라고 고친다',clip_id:'c1'}]});
 await a('timeline_edit',{revision:await revision(),operation:'caption_direct',lines:[{clip_id:'c1',cue_index:0,start_ms:0,end_ms:900,text:'열수'}],work:{why:'문뒤에 부분을 열수 로 고쳤다',next:secret,rejected:[{option:film[2],why:film[0]}],said:[{quote:'항상 '+secret+' 처럼 짧게 써줘'}]}});
 await a('edit_review',{action:'finding_check',review_revision:1,revision:await revision(),basis:'timeline_static',checks:[{id:f.ids[0],result:'resolved'}]});
 await a('conversation_append',{kind:'decision',text:'열쇠를 열수로 고친 이유는 소리가 그렇게 들려서다'});
 await a('timeline_edit',{revision:await revision(),operation:'zoom',clip_id:'c1',zoom:1.5,work:{why:'열쇠 를 크게 보이려고'}});
 await a('timeline_edit',{revision:await revision(),operation:'zoom',clip_id:'c1',zoom:1});
 const learned=await settle('p1');
 expect(learned.map(l=>[l.origin,l.stance,l.rule]).sort()).toEqual([['finding','use',factLine('captions.on_screen:-')],['finding','use',factLine('captions.length:-')],['reported','use','항상 … 처럼 짧게 써줘'],['reversal','avoid',factLine('framing.zoom:+')]].sort());
 const words=[secret,'비밀','열쇠','열수','문 뒤','문뒤','sister'],{rows:episodes}=await pg.db.query('SELECT * FROM pd_episodes');
 for(const w of words)expect(JSON.stringify([learned,episodes]),w).not.toContain(w);
 // The project itself still knows why, for whoever goes on with it.
 expect(JSON.stringify(await m.ledger('p1'))).toContain('열쇠 를 크게 보이려고');
 // Rows from before this rule, also ones that were already shared or carried by a skill.
 for(const [project,scope,skill] of [['p1','project',null],['p1','creator',null],['','creator','cuts']])
  await pg.db.query("INSERT INTO pd_lessons(account_id,project_id,rule,scope,state,evidence,genres,strength,sources,origin,skill) VALUES('alice',$1,$2,$3,'formed','{\"role\":\"cut\",\"scene\":\"비밀\"}','{}',.9,$4,'review',$5)",[project,'컷을 열쇠 장면에서 늦춘다 '+scope,scope,JSON.stringify([{key:'k'+project+scope,kind:'pair',proof:true,project:'p1',scene:'비밀'}]),skill]);
 await start('p3');
 const b=as('Other','p2'),reach=JSON.stringify([await b('skills_resolve',{intent:'스트리머 공포 게임 컷을 늦춘다',ids:['cuts']}),await b('project_read',{intent:'스트리머 컷을 열쇠'}),await m.recall('p2','컷을 열쇠 장면에서 늦춘다')]);
 for(const w of words)expect(reach.replaceAll('컷을 열쇠\"',''),w).not.toContain(w);
 expect(reach).toContain('similar_jobs');
});
db('says it in the words of the creator once Studio has checked them',async({as,chat,start,settle,m})=>{
 await start('p1','p2');
 const words='리액션 표정이 풀릴 때까지 컷을 유지해줘';
 await as('Codex')('conversation_append',{kind:'note',text:'n',work:{said:[{quote:'리액션 표정이 풀릴때까지, 컷을 유지해 줘',role:'cut'}]}});
 const [relayed]=await settle();
 expect(relayed).toMatchObject({origin:'reported'});expect(await m.recall('p2',words)).toEqual([]);
 await chat([{collaboration_intent:'discuss',reply:'네',actions:[],work:{said:[{quote:words,role:'cut'}]}}]).runTurn('p1',words);
 const [own]=await settle();
 expect(own).toMatchObject({origin:'creator',rule:words,sources:[{kind:'reported'},{kind:'statement'}]});
 expect((await m.read('p1')).lessons.find(l=>l.id===relayed.id)).toMatchObject({state:'superseded',superseded_by:own.id});
});
db('keeps what the creator said and leaves a line of the film in it with the film',async({chat,start,settle,m,stores,pg})=>{
 await start('p2','p3');
 const line='엄마한테는 비밀로 해주세요',advice='자막은 항상 크게 해줘',film={...draft(),clips:[clip('c1',0,{cues:[{text:line,startMs:0,endMs:1500}]})]};
 await stores.edits('timeline').save('p1',0,film);
 const say=async(p,quote)=>{await chat([{collaboration_intent:'discuss',reply:'네',actions:[],work:{said:[{quote,role:'text'}]}}]).runTurn(p,quote);return settle(p)};
 expect(await say('p1','엄마 한테는 비밀로 해 주세요 '+advice)).toMatchObject([{origin:'creator',rule:'… '+advice,sources:[{kind:'statement'}]}]);
 // The same sentence in projects where nobody can know that it is a caption.
 for(const [p,n] of [['p2',2],['p3',3]]){
  const [both]=(await say(p,line+' '+advice)).filter(l=>l.shared);
  expect(both).toMatchObject({scope:'creator',rule:'… '+advice});expect(both.sources).toHaveLength(n);
 }
 expect(JSON.stringify(await m.recall('p4',advice))).not.toContain('비밀');
 expect((await m.recall('p4',advice)).length).toBe(1);
 // Said elsewhere first: the wording without the film's line takes over for all of them.
 const other='노래 제목은 말하지 않아도 돼',rule='컷 사이를 짧게 이어줘';
 await say('p2',other+' '+rule);await say('p3',other+' '+rule);
 await stores.edits('timeline').save('p1',1,{...film,clips:[clip('c1',0,{cues:[{text:other,startMs:0,endMs:1500}]})]});
 await say('p1',other+' '+rule);
 expect((await pg.db.query("SELECT rule FROM pd_lessons WHERE valid_to IS NULL AND rule LIKE '%'||$1",[rule])).rows).toEqual([{rule:'… '+rule}]);
});
for(const [name,words,quote,added] of [
 ['turn the creator\'s sentence around','never cut fast during the reaction shots','"never" cut fast during the reaction shots'],
 ['add to the creator\'s sentence','리액션 표정이 풀릴 때까지 컷을 유지해줘','리액션 표정이 풀릴 때까지 컷을 유지해줘 "x y" 에이전트추가',true],
])db('never lets a relayed quote '+name,async({as,chat,start,settle,m})=>{
 await start('p1','p2');
 const say=async p=>{await chat([{collaboration_intent:'discuss',reply:'ok',actions:[],work:{said:[{quote:words,role:'cut'}]}}]).runTurn(p,words);return settle(p)};
 const relay=async p=>{await as('Codex',p)('conversation_append',{kind:'note',text:'n',work:{said:[{quote,role:'cut'}]}});return settle(p)};
 const [own]=await say('p1');
 // The same words are one more report of the same thing. With words added it is something an agent says they said, next to it.
 const after=await relay('p1'),checked=after.find(l=>l.origin==='creator'),kinds=['statement',...added?[]:['reported']];
 expect(checked).toMatchObject({id:own.id,rule:words,sources:kinds.map(kind=>({kind}))});
 expect(after.filter(l=>l!==checked).map(l=>[l.origin,l.sources.map(s=>s.kind)])).toEqual(added?[['reported',['reported']]]:[]);
 // Also once the sentence is shared, and in a project that never heard it.
 expect((await say('p2')).filter(l=>l.shared)).toMatchObject([{origin:'creator',rule:words}]);
 await relay('p2');
 expect((await m.recall('p3',words)).map(l=>l.rule)).toEqual([words]);
});
db('keeps the checked words as they are when an agent says that a relayed item is the same',async({chat,start,settle,teach,pg})=>{
 await start('p1');
 const words='리액션 표정이 풀릴 때까지 컷을 유지해줘';
 await chat([{collaboration_intent:'discuss',reply:'네',actions:[],work:{said:[{quote:words,role:'cut'}]}}]).runTurn('p1',words);
 const [own]=await settle(),sources=[1,2,3,4].map(n=>({key:'said:9'+n+':0',kind:'reported',backed:true,project:'p1',at:new Date().toISOString()}));
 const {relayed}=await teach([['relayed','cut','','표정이 풀릴 때 바로 넘긴다']],'p1',{scope:'project',state:'formed',origin:'reported',strength:.95,sources});
 await pg.db.query("INSERT INTO pd_pairs(account_id,a,b,likeness,same) VALUES('alice',least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),.3,1)",[own.id,relayed]);
 const after=await settle();
 expect(after.map(l=>l.id).sort()).toEqual([own.id,relayed].sort());expect(after.find(l=>l.id===own.id)).toEqual(own);
});
db('lets the checked words of the creator refine a relayed sentence',async({as,chat,start,settle,m})=>{
 await start('p1');
 const words='노래 제목은 말하지 않아도 돼 컷 사이를 짧게 이어줘',said='"노래 제목은 말하지 않아도 돼" 컷 사이를 짧게 이어줘';
 await as('Codex')('conversation_append',{kind:'note',text:'n',work:{said:[{quote:words,role:'cut'}]}});
 const [relayed]=await settle();expect(relayed).toMatchObject({origin:'reported',rule:words});
 await chat([{collaboration_intent:'discuss',reply:'네',actions:[],work:{said:[{quote:said,role:'cut'}]}}]).runTurn('p1',said);
 const [own,...rest]=await settle();
 expect(rest).toEqual([]);expect(own).toMatchObject({origin:'creator',rule:'… 컷 사이를 짧게 이어줘',sources:[{kind:'reported'},{kind:'statement'}]});
 expect((await m.read('p1')).lessons.find(l=>l.id===relayed.id)).toMatchObject({state:'superseded',superseded_by:own.id});
});
db('answers an edit of a cut with 1,500 captions in about the time it takes without memory',async({as,start,stores,m})=>{
 await start('p1');
 const words='밤 문 열쇠 복도 소리 채팅 여러분 뒤에 누가 있어 잠깐 봤어 정말 이쪽 빨리'.split(' '),line=(i,n)=>Array.from({length:9},(_,k)=>words[(i*7+k*3+n)%words.length]+(i*k%97)).join(' ');
 const cues=n=>Array.from({length:1500},(_,i)=>({text:line(i,i%50===0?n:0),startMs:i*400,endMs:i*400+390})),film=n=>({version:1,heading:'Long',clips:[{...clip('c1',0),durationMs:600_000,cues:cues(n)}]});
 let at=await stores.edits('timeline').version('p1');
 for(let n=0;n<22;n++)at=(await stores.edits('timeline').save('p1',at,film(n))).revision;
 const a=as('Codex'),times=[];
 for(let n=0;n<6;n++){
  const from=performance.now(),r=await a('timeline_edit',{revision:at,operation:'zoom',clip_id:'c1',zoom:1.1+n/10,work:{why:'표정을 더 가까이 보여준다'}});
  times.push(Math.round(performance.now()-from));expect(r.status).toBe('saved');at=r.revision;
 }
 // Several times what it takes on an idle machine, and far below what reading every caption cost.
 expect(Math.max(...times),times.join()).toBeLessThan(700);
 await m.consolidate('p1');
});
db('looks up similar jobs as records',async({as,start,settle})=>{
 await start('p1','p2');
 const a=as('Codex');
 await a('skills_resolve',{intent:'스트리머 공포 게임 하이라이트, 놀라는 순간 중심'});
 await a('timeline_edit',zoom(1));await a('timeline_edit',zoom(2,'c2'));await settle();
 const {similar_jobs}=await as('Codex','p2')('skills_resolve',{intent:'스트리머 공포 게임에서 놀라는 순간 모아줘'});
 expect(similar_jobs).toMatchObject([{project:'p1',genres:['streamer','tension'],edits:2,kept:1,reversed:0}]);
 expect((await as('Codex','p2')('skills_resolve',{intent:'광고 가격표 정리'})).similar_jobs).toBeUndefined();
});
db('keeps account experience when a project goes',async({m,teach,pg})=>{
 const {wide}=await teach([['wide','cut','','리액션 표정이 풀릴 때까지 컷을 유지한다']],'p1');
 await teach([['own','cut','','이 영상만 컷을 빠르게 넘긴다']],'p1',{scope:'project'});
 await teach([['shared','sound','','말이 나오면 배경 음악을 낮춘다']],'',{state:'formed',sources:[{key:'1',kind:'pair',proof:true,project:'p1'},{key:'2',kind:'pair',proof:true,project:'p2'}]});
 await m.clear('p1');
 expect((await m.recall('p3','리액션 컷 유지')).map(l=>l.id)).toEqual([wide]);
 expect(await m.recall('p3','영상만 컷 빠르게 넘긴다').then(r=>r.map(l=>l.rule))).not.toContain('이 영상만 컷을 빠르게 넘긴다');
 // "This video only" was the creator's decision about where it is read, not about how long it is kept: deleting the
 // video deletes no point. It stays with the account and is read in no other video.
 expect((await pg.db.query("SELECT project_id,scope,state,rule<>'' AS worded FROM pd_lessons WHERE rule LIKE '이 영상만%'")).rows).toEqual([{project_id:'',scope:'project',state:'approved',worded:true}]);
 // Deleting the other video too takes nothing from what both showed.
 await m.clear('p2');
 expect((await pg.db.query("SELECT sources FROM pd_lessons WHERE rule LIKE '말이%'")).rows[0].sources.map(s=>s.project)).toEqual(['p1','p2']);
});
db('learns nothing while paused',async({as,start,settle,m})=>{
 await start('p1');await m.change('p1',{type:'settings',revision:0,channel:'',paused:true});
 const a=as('Codex');
 const f=await a('edit_review',{action:'finding_save',review_revision:0,revision:1,role:'editor',basis:'timeline_static',findings:[{issue:'말끝이 잘린다',change:'끝을 늘린다',clip_id:'c1'}]});
 await a('timeline_edit',zoom(1));
 await a('edit_review',{action:'finding_check',review_revision:1,revision:2,basis:'timeline_static',checks:[{id:f.ids[0],result:'resolved'}]});
 expect(await settle()).toEqual([]);
});
it.skipIf(!testDatabaseUrl)('carries approved lessons over with their text, and weighs them by what is behind them',async()=>{
 const pg=await freshDatabase({migrated:false});
 try{
  // The schema as it was before this change, with what a creator had taught in it.
  await pg.db.query('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  for(const f of migrationFiles().filter(f=>f.version<12)){await pg.db.query(f.sql);await pg.db.query('INSERT INTO schema_migrations(version,name) VALUES($1,$2)',[f.version,f.name])}
  await pg.stores.accounts.ensure('alice');
  await pg.db.query("INSERT INTO pd_reviews(account_id,project_id,semantic) VALUES('alice','p1',true)");
  const add=(rule,state,scope,evidence,replaces=null)=>pg.db.query("INSERT INTO pd_lessons(account_id,project_id,rule,state,scope,evidence,replaces) VALUES('alice','p1',$1,$2,$3,$4,$5) RETURNING id",[rule,state,scope,evidence,replaces]).then(r=>r.rows[0].id);
  const e={version:1,scene:'s1',role:'cut',before:3,after:5,oldAt:1.25,at:2,signoff:6};
  const old=await add('컷을 길게','superseded','creator',e);
  const kept=await add('[genre:streamer] 리액션 컷을 유지한다','approved','creator',{...e,proof:'render_check'},old);
  await add('늦은 컷 → 맞는 컷','candidate','project',{...e,scene:'s2',proof:'render_check'});
  await pg.db.query("INSERT INTO pd_vectors VALUES('alice','p1',$1,'m','[1,0,0,0,0,0,0,0]')",[kept]);
  await pg.db.query("INSERT INTO pd_skill_sets(account_id,project_id,revision,rules) VALUES('alice','',1,$1)",[{cuts:{guidance:'내가 쓴 지침'}}]);
  expect(await migrate(pg.db)).toEqual(['012_memory_layer.sql','013_alternative_cuts.sql','014_reactions.sql','015_engine_records.sql','016_edit_log.sql','017_experiences.sql','018_memories.sql','019_memory_lead.sql','020_workflow.sql']);
  const stores=pg.stores.forAccount('alice'),m=stores.pdMemory();
  const check=async()=>{
   expect(await m.recall('p9','리액션 컷',null,null,{genres:['streamer']})).toMatchObject([{id:kept,seen:{for:1,against:0},from:expect.arrayContaining(['taught'])}]);
   expect(await m.recall('p9','리액션 컷',null,null,{genres:['commercial']})).toEqual([]);
   expect((await m.recall('p1','맞는 컷')).map(l=>l.rule)).toContain('늦은 컷 → 맞는 컷');
  };
  await check();
  await m.consolidate('p1');await check();
  const rows=(await m.read('p1')).lessons;
  expect(rows).toHaveLength(3);
  expect(rows.find(l=>l.id===old)).toMatchObject({superseded_by:kept,invalid_reason:'corrected'});
  expect(rows.find(l=>l.id===kept).sources.map(s=>s.key)).toContain('pair:p1:1:5:s1:cut:1250');
  expect((await stores.skills().read()).personal.rules.cuts.guidance).toBe('내가 쓴 지침');
  // The project goes; what was taught for all work stays, with its vector.
  await m.clear('p1');
  expect(await m.recall('p9','리액션 컷',null,null,{genres:['streamer']})).toHaveLength(1);
  expect((await pg.db.query('SELECT project_id FROM pd_vectors')).rows).toEqual([{project_id:''}]);
 }finally{await pg.drop()}
},60_000);
db('keeps a point known from one video when that video is deleted',async({m,start,as,byHand,chat,settle,pg,known})=>{
 await known('p1','framing.zoom:+');
 const learned=async()=>(await pg.db.query("SELECT rule,evidence ? 'subject' AS measured FROM pd_lessons WHERE valid_to IS NULL ORDER BY rule")).rows;
 for(const p of ['p1']){
  await start(p);await as('A',p)('timeline_edit',zoom(1));await byHand(p,d=>{d.clips[0].zoom=1.8;return d});
  await chat([{collaboration_intent:'discuss',reply:'네',actions:[],work:{said:[{quote:'마지막 장면은 조용하게 끝내줘'}]}}]).runTurn(p,'마지막 장면은 조용하게 끝내줘');
  await as('A',p)('conversation_append',{kind:'note',text:'n',work:{said:[{quote:'자막은 노란색으로 통일해 주세요'}]}});await settle(p);
  const known=(await m.learned('p3')).weighed;expect(known).toHaveLength(2);
  await m.clear(p);
  if(p==='p1'){
   expect((await m.learned('p3')).weighed.map(x=>x.line)).toEqual(known.map(x=>x.line));
   expect((await m.recall('p3','마지막 장면')).map(l=>l.rule)).toContain('마지막 장면은 조용하게 끝내줘');
   // What only an agent passed on never left its video. It is not deleted with it, and is still read nowhere else.
   expect((await learned()).map(r=>r.rule).join()).toContain('노란색');
   expect(JSON.stringify([await m.learned('p3'),await m.recall('p3','자막 노란색 통일')])).not.toContain('노란색');
  }
 }
});
