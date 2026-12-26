// The creator's reactions on PostgreSQL: what they do with a result becomes a flag on it, without words and
// without anybody reporting it.
import {expect,it} from 'vitest';
import {clip,draft,studioTest as db} from '../test/memory-studio.mjs';
import {addReaction,handRuns} from '../reactions.mjs';
import {sideOf} from '../memory-engine.mjs';

const zoom=(revision,id='c1',value=1.4,work)=>({operation:'zoom',clip_id:id,zoom:value,revision,...(work?{work}:{})});
const flags=async(m,p='p1')=>(await m.ledger(p)).filter(t=>t.reactions?.length).map(t=>[t.revision_after,t.reactions.map(r=>[r.what,r.seen,r.on])]);
const longer=(ms=900,text)=>d=>{for(const c of d.clips)for(const q of c.cues){q.endMs+=ms;if(text)q.text=text}return d};

it('finds what the creator saved between the work of agents',()=>{
 const at='2026-01-01T00:00:00Z',row=(revision,made=null)=>({revision,made,created_at:at});
 // Agent r2, creator r3 and r4, agent r5, a line that failed r6, creator r7.
 const list=[row(1,'hand'),row(2),row(3,'hand'),row(4,'hand'),row(5),row(6),row(7,'hand')];
 expect(handRuns(list,{spans:[[1,2],[4,5]]})).toEqual([{first:1,last:1,at},{first:3,last:4,at},{first:7,last:7,at}]);
 // Saved before saves were marked: a gap counts once agents had worked here, and never when it brought another version back.
 const old=[1,2,3,4,5,6].map(r=>row(r,'before'));
 expect(handRuns(old,{spans:[[2,3]],not:new Set([5])}).map(r=>r.first)).toEqual([4,6]);
 expect(handRuns(old,{spans:[]})).toEqual([]);
 const grown=addReaction(addReaction([],{what:'edited',ref:'r2→r3',on:[]}),{what:'edited',ref:'r2→r4',on:['a:+']});
 expect(grown).toEqual([{what:'edited',ref:'r2→r4',on:['a:+']}]);
});
db('notes what the creator changed by hand, in kinds and counts and without a word of it',async({as,start,settle,byHand,m,pg})=>{
 await start('p1');
 const a=as('Any client');
 expect((await a('timeline_edit',zoom(1))).status).toBe('saved');
 await byHand('p1',longer(900,'열쇠는 엄마한테 비밀이야'));
 await byHand('p1',d=>{d.clips[1].durationMs=2500;return d});
 await a('timeline_edit',zoom(4,'c3',1.2));await settle();
 const [,first]=(await m.ledger('p1')).filter(t=>t.revision_after);
 const edits=first.reactions.filter(r=>r.what==='edited');
 expect(edits).toHaveLength(1);
 expect(edits[0]).toMatchObject({seen:'cut',ref:'r2→r4',counts:{'captions.on_screen:+':3,'clips.length:-':1},kinds:{captions:3,trim:1}});
 expect(edits[0].on.slice().sort()).toEqual(['captions.length:-','captions.on_screen:+','clips.length:-']);
 expect(JSON.stringify((await pg.db.query('SELECT subjects,reactions FROM pd_traces')).rows)).not.toMatch(/열쇠|비밀/);
 expect(first.subjects).toEqual([{subject:'framing.zoom:+',count:1}]);
 // Read again, nothing is noted twice.
 const before=await flags(m);await settle();expect(await flags(m)).toEqual(before);
});
db('calls it undone when the creator puts the earlier cut back, in the editor or under a reply',async({as,start,settle,byHand,chat,stores,m})=>{
 await start('p1','p2');
 await as('A')('timeline_edit',zoom(1));
 await byHand('p1',d=>{delete d.clips[0].zoom;return d});await settle();
 expect(await flags(m)).toEqual([[2,[['undone','cut',['framing.zoom:-']]]]]);
 const c=chat([{collaboration_intent:'direct',reply:'',actions:[{tool:'timeline_edit',arguments:{...zoom(1),revision:1}}]},{collaboration_intent:'direct',reply:'당겼어요.',actions:[]}]);
 const {messages}=await c.runTurn('p2','알아서 첫 장면 살려줘');
 expect((await c.restore('p2',messages[1].id,2)).status).toBe('saved');await settle('p2');
 expect((await flags(m,'p2'))[0][1]).toContainEqual(['undone','cut',['framing.zoom:-']]);
 expect(await stores.edits('timeline').version('p2')).toBe(3);
});
db('never takes the work of an agent, a restore of an agent or a failed ledger line for the hand of the creator',async({as,start,settle,m,pg})=>{
 await start('p1');
 const a=as('A');
 for(let r=1;r<6;r++)await a('timeline_edit',zoom(r,'c1',1+r/10));
 await a('timeline_restore',{revision:1});
 // The line of one edit got lost.
 await pg.db.query("DELETE FROM pd_traces WHERE revision_after=4");
 await settle();
 expect((await flags(m)).flatMap(([,f])=>f).filter(([w])=>['edited','undone'].includes(w))).toEqual([]);
});
db('waits for a ledger line that is still on its way instead of dropping the edit behind it',async({as,start,settle,byHand,m,stores,pg})=>{
 await start('p1');
 const {data}=await stores.edits('timeline').read('p1');
 data.clips[0].zoom=1.4;await stores.edits('timeline').save('p1',1,data);
 await byHand('p1',longer());await settle();
 await m.trace('p1',{source:'mcp',client:'A',tool:'timeline_edit',operations:['zoom'],revisionBefore:1,revisionAfter:2});
 await settle();
 expect(await flags(m)).toEqual([[2,[['edited','cut',['captions.on_screen:+']]]]]);
});
db('reads gaps of older projects, and leaves out what came before any agent',async({as,start,settle,byHand,m,pg})=>{
 await start('p1');
 await byHand('p1',longer(300));
 await as('A')('timeline_edit',zoom(2));await byHand('p1',longer());
 await pg.db.query('ALTER TABLE edit_revisions DISABLE TRIGGER ALL');
 await pg.db.query("UPDATE edit_revisions SET made='before'");
 await settle();
 expect(await flags(m)).toEqual([[3,[['edited','cut',['captions.on_screen:+']]]]]);
});
db('records renders and messages without a side, and learns nothing while paused',async({as,start,settle,byHand,stores,m,pg})=>{
 await start('p1','p2');
 await as('A')('timeline_edit',zoom(1));
 await pg.db.query("INSERT INTO render_jobs(id,account_id,project_id,label,recipe,media,status,created_at,updated_at) VALUES('0123456789abcdef','alice','p1','x','{}','[]','done',$1,$1)",[Date.now()+1000]);
 await settle();
 expect(await flags(m)).toEqual([[2,[['rendered','cut',[]]]]]);
 await as('A','p2')('timeline_edit',zoom(1));
 await m.change('p2',{type:'settings',revision:0,channel:'',paused:true});
 await byHand('p2',longer());await settle('p2');
 await m.change('p2',{type:'settings',revision:1,channel:'',paused:false});await settle('p2');
 expect(await flags(m,'p2')).toEqual([]);
});
db('does not read another whole cut as a choice about captions or clips',async({as,start,settle,byHand,m})=>{
 await start('p1');
 await as('A')('timeline_edit',zoom(1));
 await byHand('p1',()=>({...draft(),clips:['x','y','z'].map((id,i)=>clip(id,i,{path:'uploads/other.mp4',durationMs:900}))}));await settle();
 expect((await flags(m)).flatMap(([,f])=>f)).toEqual([['edited','cut',[]]]);
});

// ---------------------------------------------------------------- what they add up to
const live=async(m,p)=>(await m.read(p)).lessons.filter(l=>!l.valid_to);
const item=async(pg,subject)=>(await pg.db.query("SELECT * FROM pd_lessons WHERE valid_to IS NULL AND evidence->>'subject' LIKE $1||'%'",[subject])).rows;
db('weighs what the creator does by hand, the same whether a client reports anything or not',async({as,start,settle,byHand,m,pg,known})=>{
 await known('p1','captions.on_screen:+');
 await start('p1','p2');
 const chatty={role:'editor',why:'표정을 크게',model:'x',said:[],used:[]};
 for(const [p,work] of [['p1',undefined],['p2',chatty]]){
  await as(work?'Reports':'Silent client',p)('timeline_edit',zoom(1,'c1',1.4,work));await byHand(p,longer());await settle(p);
 }
 const [row,...more]=await item(pg,'captions.on_screen');
 expect(more).toEqual([]);
 expect(row.sources.map(({project,kind,for:f,seen,share})=>({project,kind,f,seen,share}))).toEqual([{project:'p1',kind:'edited',f:1,seen:'cut'},{project:'p2',kind:'edited',f:1,seen:'cut'}]);
 expect(row).toMatchObject({origin:'hand',project_id:'',strength:expect.closeTo(.5,2)});
 // The second reaction keeps the weight that applied before it.
 expect(row.sources.map(s=>s.before)).toEqual([undefined,expect.closeTo(1/3,2)]);
});
db('changes nothing when agents agree with themselves or the creator stays silent',async({as,start,settle,m,pg})=>{
 await start('p1','p2');
 for(const p of ['p1','p2']){
  const a=as('A',p);
  for(let r=1;r<8;r++)await a('timeline_edit',zoom(r,'c1',1+r/10));
  await pg.stores.forAccount('alice').conversations().append(p,{role:'user',author:'Studio',text:'다음은 뭐야'});
  await settle(p);
 }
 expect(await live(m,'p1')).toEqual([]);
 expect((await pg.db.query("SELECT engine FROM pd_reviews WHERE project_id=''")).rows[0].engine).toMatchObject({rate:expect.closeTo(.5,3),health:{state:'too_few'}});
});
db('keeps both ways of one thing in one row, and lets silence only slow the fading',async({as,start,settle,byHand,m,pg,known})=>{
 await known('p1','captions.on_screen:+');
 await start('p1','p2','p3');
 const shorter=d=>{for(const c of d.clips)for(const q of c.cues)q.endMs-=700;return d};
 await as('A')('timeline_edit',zoom(1));await byHand('p1',longer());await settle('p1');
 await as('A','p2')('timeline_edit',zoom(1));await byHand('p2',shorter);await settle('p2');
 let [row,...more]=await item(pg,'captions.on_screen');
 expect(more).toEqual([]);expect(row.sources.map(s=>s.for)).toEqual([1,-1]);expect(row.strength).toBeLessThan(.05);
 // An agent does it too and the creator comes back without a word: noted, and no side.
 await as('A','p3')('timeline_edit',{operation:'caption_direct',revision:1,lines:['c1','c2'].map(clip_id=>({clip_id,cue_index:0,start_ms:0,end_ms:2600,text:'오늘도 채팅창이 시끄럽네요 여러분 안녕하세요'}))});
 await pg.db.query("INSERT INTO render_jobs(id,account_id,project_id,label,recipe,media,status,created_at,updated_at) VALUES('0123456789abcdef','alice','p3','x','{}','[]','done',$1,$1)",[Date.now()+1000]);
 await settle('p3');
 [row]=await item(pg,'captions.on_screen');
 expect(row.sources.at(-1)).toMatchObject({kind:'followed',project:'p3',way:1});expect(row.strength).toBeLessThan(.05);
});
db('files a reaction under the kind the video has now, and writes nothing when nothing happened',async({as,start,settle,byHand,pg,known})=>{
 await known('p1','captions.on_screen:+');
 await start('p1');
 await as('A')('skills_resolve',{intent:'브이로그 정리'});await as('A')('timeline_edit',zoom(1));await byHand('p1',longer());await settle();
 expect((await item(pg,'captions.on_screen'))[0].sources[0].genre).toBe('vlog');
 await as('A')('skills_resolve',{intent:'광고 제품 홍보 영상'});await settle();
 const [row]=await item(pg,'captions.on_screen');expect(row.sources[0].genre).toBe('commercial');
 const version=async()=>(await pg.db.query('SELECT xmin::text FROM pd_lessons UNION ALL SELECT xmin::text FROM edit_revisions')).rows.map(r=>r.xmin).join();
 const before=await version();await settle();expect(await version()).toBe(before);
});
db('recomputes what was learned before reactions were recorded, and keeps every text',async({as,start,settle,pg,m})=>{
 await start('p1','p2');
 const at='2026-11-01T00:00:00Z',add=(project,rule,sources,more={})=>pg.db.query("INSERT INTO pd_reviews(account_id,project_id) VALUES('alice',$1) ON CONFLICT DO NOTHING",[project]).then(()=>pg.db.query(`INSERT INTO pd_lessons(account_id,project_id,rule,scope,state,evidence,genres,strength,stats,sources,origin,stance) VALUES('alice',$1,$2,$3,$4,$5,'{}',.9,$6,$7,$8,$9)`,
  [project,rule,more.scope??'project',more.state??'formed',{role:'text',...(more.subject?{subject:more.subject}:{})},{kept:5,shown:30},JSON.stringify(sources),more.origin??'finding',more.stance??'use']));
 await add('p1','captions stay on screen longer',[{key:'finding:p1:f1:captions.on_screen:+',kind:'finding',basis:'watched',project:'p1',at}],{subject:'captions.on_screen:+'});
 await add('p2','captions stay on screen shorter',[{key:'pair:p2:1:captions.on_screen:-',kind:'pair',signed:true,proof:true,project:'p2',at}],{subject:'captions.on_screen:-'});
 await add('p1','taken back zoom',[{key:'undone:4:framing.zoom:+',kind:'reversal',project:'p1',at}],{subject:'framing.zoom:+',origin:'reversal',stance:'avoid'});
 await add('p1','내가 직접 쓴 규칙',[{key:'taught:1',kind:'taught',project:'p1',at},...Array.from({length:3},(_,i)=>({key:'f'+i,kind:'finding',project:'q'+i,at}))],{state:'approved',scope:'creator',origin:'creator'});
 await add('p1','클라이언트가 전한 말',[{key:'said:9:0',kind:'reported',backed:true,project:'p1',at}],{origin:'reported'});
 const texts=async()=>(await pg.db.query('SELECT rule FROM pd_lessons ORDER BY 1')).rows.map(r=>r.rule),before=await texts();
 await settle('p1');
 const after=await texts();for(const t of before)expect(after).toContain(t);
 const by=Object.fromEntries((await pg.db.query('SELECT * FROM pd_lessons WHERE valid_to IS NULL')).rows.map(r=>[r.rule,r]));
 // The signed-off fix is the only side anybody took on captions, and it is against the longer ones.
 const [captions]=await item(pg,'captions.on_screen');
 const way=captions.evidence.subject.endsWith('+')?1:-1;
 expect(captions.sources.map(s=>[s.kind,sideOf(s)*way||0]).sort()).toEqual([['finding',0],['pair',-1]]);
 expect(captions.strength).toBeCloseTo(.33,1);
 expect(by['taken back zoom'].strength).toBe(0);
 expect(by['내가 직접 쓴 규칙']).toMatchObject({state:'approved',strength:expect.closeTo(.33,1)});
 expect(by['클라이언트가 전한 말'].strength).toBe(0);
});
