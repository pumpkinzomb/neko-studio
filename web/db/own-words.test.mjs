// What the creator said or wrote stays theirs. An agent's answers are kept as records: none of them joins, retires,
// turns, strengthens or brings back a sentence of the creator, and none of them counts as the creator reacting.
import {expect,it} from 'vitest';
import {studioTest as db} from '../test/memory-studio.mjs';
import {workNotes} from '../memory-core.mjs';

const zoom=(revision,id='c1',value=1.4,work)=>({operation:'zoom',clip_id:id,zoom:value,revision,...(work?{work}:{})});
const to=value=>d=>{d.clips[0].zoom=value;return d};
const QUIET='마지막 장면은 조용하게 끝내 주세요',LOUD='마지막 장면은 음악을 크게 틀어 주세요';
const kit=({as,start,settle,byHand,chat,m,pg})=>{
 const points=async p=>{const l=await m.learned(p);return [...l.weighed,...l.noticed]};
 return {points,find:async(p,text)=>(await points(p)).find(x=>x.line.join().includes(text)),
  act:async(p,a)=>m.change(p,{...a,revision:(await m.read(p)).revision}),
  say:async(p,quote,work={})=>{await chat([{collaboration_intent:'adjust',reply:'네',actions:[],work:{...work,said:[{quote,...work.said}]}}]).runTurn(p,quote);await settle(p)},
  reacted:async(p,value)=>{await start(p);await as('A',p)('timeline_edit',zoom(1));await byHand(p,to(value));await settle(p)},
  alive:async()=>(await pg.db.query("SELECT * FROM pd_lessons WHERE account_id='alice' AND valid_to IS NULL ORDER BY rule,id")).rows};
};
const PROJECTS=['p1','p2','p3','p4','p5','p6','p7','p8','p9','q1','q2','q3','u1'];

// ---------------------------------------------------------------- 1. an answer of an agent
db('keeps two sentences of the creator apart, whatever agents answer about them',async s=>{
 const {as,start,settle,pg}=s,{say,find,points}=kit(s);
 await start('p1','p2','p3');await say('p1',QUIET);await say('p2',LOUD);
 const [a,b]=[(await find('p3','조용')).id,(await find('p3','크게')).id].sort(),before=await points('p3');
 // Studio does not ask: no answer could change anything.
 expect((await as('Agent','p3')('skills_resolve',{intent:'마지막 장면 정리'})).memory_question).toBeUndefined();
 await pg.db.query("INSERT INTO pd_pairs(account_id,a,b,likeness,asked) VALUES('alice',$1,$2,.4,1) ON CONFLICT(account_id,a,b) DO UPDATE SET asked=1",[a,b]);
 for(const n of [1,2,3]){await as('Agent '+n,'p3')('timeline_edit',zoom(n,'c1',1+n/10,{pairs:[{a,b,answer:'same'}]}));await settle('p3')}
 expect(await points('p3')).toEqual(before);
 expect(before.map(p=>[p.counts[1],p.reactions.map(r=>r.project)]).sort()).toEqual([['1 video',['p1']],['1 video',['p2']]]);
},PROJECTS);
/** Everything a work note can carry, one or more cases each. The first test below fails when a field is added and not listed. */
const ANSWERS={
 'role':()=>({role:'editor'}),'why':()=>({why:'마지막 장면을 크게 끝내려고'}),'next':()=>({next:'음악을 더 크게'}),'model':()=>({model:'any'}),
 'rejected':()=>({rejected:[{option:QUIET,why:'지루하다'}]}),
 'used':({quiet,loud,close})=>({used:[quiet,loud,close]}),
 'said.quote':()=>({said:[{quote:QUIET}]}),
 'said.role':()=>({said:[{quote:QUIET,role:'sound'}]}),
 'said.stance':()=>({said:[{quote:QUIET,stance:'avoid'}]}),
 'said.against':({quiet})=>({said:[{quote:'엔딩은 폭죽처럼 요란하게',against:quiet}]}),
 'pairs.same':({quiet,loud,close})=>({pairs:[{a:quiet,b:loud,answer:'same'},{a:quiet,b:close,answer:'same'},{a:loud,b:close,answer:'same'}]}),
 'pairs.different':({quiet,loud})=>({pairs:[{a:quiet,b:loud,answer:'different'}]}),
 'pairs.conflict':({quiet,loud})=>({pairs:[{a:quiet,b:loud,answer:'conflict'}]}),
 'memory':()=>({memory:{note:'n1',units:[{from:['t1'],situation:'엔딩',off:LOUD,told:LOUD}]}}),
};
it('lists every answer an agent can give',()=>{
 const {said,pairs,...rest}=workNotes.properties;
 expect(Object.keys(ANSWERS).sort()).toEqual([...Object.keys(rest),...Object.keys(said.items.properties).map(k=>'said.'+k),...pairs.items.properties.answer.enum.map(k=>'pairs.'+k)].sort());
 expect(Object.keys(pairs.items.properties)).toEqual(['a','b','answer']);
});
db('takes every answer of an agent for a record: no point of the creator moves, joins, turns or goes',async s=>{
 await s.known('p3','framing.zoom:+');
 const {as,start,settle,pg,stores}=s,{say,find,alive,reacted,act}=kit(s);
 // Something said, something written, and something done.
 await start('p1','p2');await say('p1',QUIET);await say('p2','음악은 작게 시작하는 게 좋아요');
 await act('p2',{type:'approve',id:(await find('p2','작게')).id,rule:LOUD,scope:'creator'});await reacted('p3',1.8);
 await pg.db.query("UPDATE pd_lessons SET genres='{streamer}' WHERE valid_to IS NULL");await settle('p1');
 const ids={quiet:(await find('p1','조용')).id,loud:(await find('p1','크게')).id,close:(await find('p1','closer')).id},own=Object.values(ids);
 const held=async()=>(await alive()).filter(l=>own.includes(l.id)).map(({id,rule,state,stance,turned,scope,project_id,genres,strength,skill,sources})=>({id,rule,state,stance,turned,scope,project_id,genres,strength,skill,
  sources:sources.filter(x=>!['reported','contradicted','conflict'].includes(x.kind))}));
 const before=await held(),told=await Promise.all(own.map(async id=>(await find('u1',(before.find(l=>l.id===id)).rule.slice(0,8)))));
 expect(before).toHaveLength(3);
 for(const [a,b] of [[0,1],[0,2],[1,2]])await pg.db.query("INSERT INTO pd_pairs(account_id,a,b,likeness,asked) VALUES('alice',least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),.4,1) ON CONFLICT(account_id,a,b) DO UPDATE SET asked=1",[own[a],own[b]]);
 await start('p4');await stores.pdMemory().trace('p4',{source:'mcp',client:'x',tool:'skills_resolve',genres:['streamer','vlog'],request:'브이로그'});
 let r=1;
 for(const [name,work] of Object.entries(ANSWERS))for(const client of ['One','Two']){
  r=(await as(client,'p4')('timeline_edit',zoom(r,'c2',1+r/100,work(ids)))).revision;await settle('p4');
  expect({name,held:await held()}).toEqual({name,held:before});
 }
 expect(await Promise.all(own.map(async id=>(await find('u1',(before.find(l=>l.id===id)).rule.slice(0,8)))))).toEqual(told);
},PROJECTS);
db('lets the in-Studio AI PD link words of the creator to an earlier point, and not judge what they mean',async s=>{
 const {start,m}=s,{say,find,alive}=kit(s);
 await start('p1','p2','p3');await say('p1',QUIET);const {id}=await find('p1','조용');
 // The words are the creator's. That they speak against that point is the opinion of a model.
 await say('p2',LOUD,{said:{against:id}});await say('p3','색감은 너무 어둡게 하지 말아 주세요',{said:{stance:'avoid'}});
 expect((await alive()).map(l=>[l.rule,l.stance,l.strength]).sort()).toEqual([[LOUD,'use',.333],[QUIET,'use',.333],['색감은 너무 어둡게 하지 말아 주세요','use',.333]].sort());
 expect((await find('p1','조용')).counts).toEqual(['영상 1편','1 video']);
 // Both stay points of their own on the creator's page. The block for the next agent lists neither.
 expect(JSON.stringify((await m.experience('u1',{limit:3000})).block??{})).not.toMatch(/seen_so_far|said later/);
},PROJECTS);

// ---------------------------------------------------------------- 2. what the creator wrote is what the point means
db('never tells an agent to avoid what the creator wrote, however the point read before',async s=>{
 await s.known('p1','framing.zoom:+');
 const {m,pg}=s,{find,act,reacted,points}=kit(s),TEXT='얼굴은 멀리서 넓게 보여 주기';
 await reacted('p1',1.8);await act('p1',{type:'approve',id:(await find('p1','closer')).id,rule:TEXT,scope:'creator'});
 for(const p of ['p2','p3','p4']){
  await reacted(p,1.1);
  expect(await m.recall('u1',TEXT)).toEqual(expect.arrayContaining([expect.objectContaining({rule:TEXT,stance:'use',seen:expect.objectContaining({for:1,against:0})})]));
 }
 const mine=await find('p1','얼굴은');expect(mine.counts).toEqual(['','']);expect(mine.reactions.map(r=>[r.old,r.thing[1]])).toEqual([[true,'closer framing, zoomed in']]);
 // What they did by hand afterwards is told as what happened. It makes no point of the thing changed beside their sentence.
 expect((await points('p1')).filter(p=>!p.written)).toEqual([]);
 // Reading everything again does not bring the earlier reading back.
 await pg.db.query("UPDATE pd_reviews SET digested='{}'");for(const p of ['p1','p2','p3','p4'])await s.settle(p);
 expect(await find('p1','얼굴은')).toEqual(mine);expect((await points('p1')).filter(p=>!p.written)).toEqual([]);
},PROJECTS);
db('reads a point that was rewritten before this version by its words as well',async s=>{
 await s.known('p1','framing.zoom:+');
 const {m,pg,settle}=s,{reacted,find}=kit(s),TEXT='얼굴은 멀리서 넓게 보여 주기';
 await reacted('p1',1.8);
 await pg.db.query("UPDATE pd_lessons SET rule=$1,state='approved',scope='creator',stance='avoid',sources=sources||$2::jsonb WHERE valid_to IS NULL",[TEXT,JSON.stringify([{key:'taught:x',kind:'taught',project:'p1',at:new Date().toISOString()}])]);
 expect(await m.recall('u1',TEXT)).toMatchObject([{rule:TEXT,stance:'use'}]);
 await settle('p1');await reacted('p2',1.1);await reacted('p3',1.1);
 expect(await m.recall('u1',TEXT)).toEqual(expect.arrayContaining([expect.objectContaining({rule:TEXT,stance:'use',seen:expect.objectContaining({against:0})})]));
 expect((await find('p1','얼굴은')).written).toBeTruthy();
},PROJECTS);
db('changes only the reach of a point whose words stay, and keeps what is behind it',async s=>{
 await s.known('p1','framing.zoom:+');
 const {m}=s,{find,act,reacted,points}=kit(s);
 await reacted('p1',1.8);await reacted('p2',1.9);
 const p=await find('p1','closer');await act('p1',{type:'approve',id:p.id,rule:p.line[0],scope:'project'});
 const now=await find('p1','closer');
 expect({...now,id:0,scope:0}).toEqual({...p,id:0,scope:0,shared:false,before:[p.id]});expect(now.scope).toBe('project');expect(await points('u1')).toEqual([]);
 // It is still measured: later reactions there count for or against it.
 await act('p1',{type:'approve',id:now.id,rule:p.line[1],scope:'creator'});await reacted('p3',1.1);
 expect((await find('u1','closer')).counts[1]).toBe('2 of 3 videos, 1 went the other way');
 expect((await m.recall('u1','closer framing'))[0].stance).toBe('use');
},PROJECTS);
db('says which point took the place of one that was rewritten elsewhere',async s=>{
 await s.known('p1','framing.zoom:+');
 const {reacted,find,act}=kit(s);
 await reacted('p1',1.8);const first=(await find('p1','closer')).id;
 await act('p1',{type:'approve',id:first,rule:'첫 문장으로 고침',scope:'creator'});const second=(await find('p1','첫 문장')).id;
 await act('p1',{type:'approve',id:second,rule:'둘째 문장으로 고침',scope:'creator'});
 expect((await find('p1','둘째')).before).toEqual([first,second]);
},PROJECTS);

// ---------------------------------------------------------------- 3. removed
db('does not take a removed sentence back from an agent, in any video and in about the same words',async s=>{
 const {as,start,settle,m,pg}=s,{say,find,act,points}=kit(s);
 await start('p1','p2','p3');await say('p1',QUIET);
 // One agent had passed it on in another video before.
 await as('Agent','p3')('timeline_edit',zoom(1,'c1',1.2,{said:[{quote:QUIET}]}));await settle('p3');expect(await points('p3')).not.toHaveLength(0);
 await act('p2',{type:'remove',id:(await find('p2','조용')).id});for(const p of ['p1','p2','p3'])await settle(p);
 expect(await points('p3')).toEqual([]);
 for(const p of ['p1','p2'])for(const [n,quote] of [QUIET,'마지막 장면은 조용하게 끝내주세요!','마지막 장면은 꼭 조용하게 끝내 주세요'].entries()){
  await as('Agent',p)('timeline_edit',zoom(n+1,'c1',1.2+n/10,{said:[{quote}]}));await settle(p);
  expect([quote,await points(p),(await m.recall(p,QUIET)).filter(l=>l.rule.includes('조용'))]).toEqual([quote,[],[]]);
 }
 expect((await pg.db.query("SELECT count(*)::int n FROM pd_lessons l WHERE l::text LIKE '%조용%'")).rows[0].n).toBe(0);
 // Something else can still be passed on, and the creator can say it again.
 await as('Agent','p1')('timeline_edit',zoom(4,'c1',2,{said:[{quote:'자막은 노란색으로 통일해 주세요'}]}));await settle('p1');expect(await find('p1','노란색')).toMatchObject({relayed:true});
 await say('p2',QUIET);expect((await find('p1','조용')).counts[1]).toBe('1 video');
},PROJECTS);

// ---------------------------------------------------------------- 4. relayed words are nobody coming back
db('does not take words an agent passes on for the creator reacting, for any purpose',async s=>{
 const {as,start,settle,pg,m}=s,{reacted,alive}=kit(s);
 await reacted('p1',1.8);await start('p2');const b=as('B','p2');
 await b('timeline_edit',zoom(1));let r=2;
 for(let i=0;i<10;i++)r=(await b('timeline_edit',zoom(r,'c2',1.3+i/50,{said:[{quote:'색은 '+'가나다라마바사아자차'[i].repeat(5)+' 느낌으로 해 주세요'}]}))).revision;
 await settle('p2');await settle('p2');await pg.db.query("UPDATE pd_reviews SET engine=engine-'tuned_at' WHERE project_id=''");await settle('p2');
 expect((await m.ledger('p2')).flatMap(t=>t.reactions??[])).toEqual([]);
 expect((await alive()).flatMap(l=>l.sources).filter(x=>x.kind==='followed')).toEqual([]);
 const {rows:[{engine}]}=await pg.db.query("SELECT engine FROM pd_reviews WHERE project_id=''");expect(engine.talk).toBeLessThanOrEqual(.67);
},PROJECTS);

// ---------------------------------------------------------------- 5. an edit does not wait for memory
db('saves the line of an edit while memory is being worked out',async s=>{
 const {start,m,pg,stores}=s;await start('p1');await stores.pdMemory().trace('p1',{source:'mcp',client:'A',tool:'skills_resolve',request:'공포 게임 방송'});
 let open;const free=new Promise(r=>{open=r});
 // As form() holds it: the lock of the account and the row of the project.
 const busy=pg.db.tx(async q=>{await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',['memory/alice']);await q.query("SELECT 1 FROM pd_reviews WHERE account_id='alice' FOR UPDATE");await free});
 await new Promise(r=>setTimeout(r,200));
 const line=m.trace('p1',{source:'mcp',client:'A',tool:'timeline_edit',operations:['zoom'],revisionBefore:1,revisionAfter:2,request:'공포 게임 방송'});
 const first=await Promise.race([line.then(()=>'saved'),new Promise(r=>setTimeout(()=>r('waiting'),3000))]);
 open();await busy;await line;expect(first).toBe('saved');
},PROJECTS);

// ---------------------------------------------------------------- sentences that look alike
const PAIRS=[['make the cuts faster','make the cuts slower'],['배경음악은 작게 깔아 주세요','배경음악은 크게 깔아 주세요'],['자막을 더 오래 보여줘','자막을 더 짧게 보여줘'],
 ['마지막 장면은 조용하게 끝내줘','첫 장면은 조용하게 끝내줘']];
for(const pair of PAIRS)db('keeps these two sentences apart: '+pair.join(' / '),async s=>{
 const {start,m}=s,{say,points,alive}=kit(s),texts=[...pair].sort();
 await start('p1','p2','p3','p4');
 // In one video, and across videos.
 for(const [a,b,seen] of [['p1','p1','p4'],['p2','p3','p4']]){
  await say(a,pair[0]);await say(b,pair[1]);
  const kept=await alive();
  expect(kept.map(l=>l.rule)).toEqual(texts);
  expect((await points(seen)).map(p=>p.line.join()).filter(l=>pair.some(x=>l.includes(x)))).toHaveLength(2);
  for(const query of pair)expect((await m.recall(seen,query)).map(l=>l.rule).sort()).toEqual(texts);
  expect((await m.recall(seen,'예고편',null,null,{standing:true})).map(l=>l.rule).sort()).toEqual(texts);
 }
 // Each sentence keeps what was said for it, and nothing of the other.
 expect((await alive()).map(l=>l.sources.map(x=>x.project).sort())).toEqual(texts.map(t=>t===pair[0]?['p1','p2']:['p1','p3']));
},PROJECTS);
db('joins a sentence said again with other spaces and punctuation',async s=>{
 const {start,m}=s,{say,alive}=kit(s);
 await start('p1','p2','p3');await say('p1','마지막 장면은 조용하게 끝내줘');await say('p2','마지막장면은, 조용하게 끝내 줘!');
 const kept=await alive();
 expect(kept.map(l=>l.sources.map(x=>x.project))).toEqual([['p1','p2']]);
 expect(await m.recall('p3','마지막 장면')).toHaveLength(1);
},PROJECTS);
db('does not take two sentences for one because the same place of them is left out',async s=>{
 const {start}=s,{say,alive}=kit(s);
 await start('p1','p2');
 await say('p1','마지막 장면은 "아주 조용하게" 끝내줘');await say('p2','마지막 장면은 "신나고 크게" 끝내줘');
 expect((await alive()).map(l=>[l.rule,l.sources.length])).toEqual([['마지막 장면은 … 끝내줘',1],['마지막 장면은 … 끝내줘',1]]);
 // The very same words are still the same, although only what is around the gap was kept.
 await say('p2','마지막 장면은 "아주 조용하게" 끝내줘.');
 expect((await alive()).map(l=>l.sources.length).sort()).toEqual([1,2]);
},PROJECTS);
