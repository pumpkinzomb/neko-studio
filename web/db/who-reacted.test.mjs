// Only the creator's own reactions have a direction, one act is one reaction, and no video or save outweighs the
// rest. Agents and tools record; whatever they repeat, relay or do again moves nothing.
import {expect,it} from 'vitest';
import {clip,draft,studioTest as db} from '../test/memory-studio.mjs';
import {foldVideos,healthOf,inseparable,keepSources,sideOf,weightOf} from '../memory-engine.mjs';
import {editFacts,opposite} from '../edit-facts.mjs';
import {saveOpen} from '../open-version.mjs';
import {applyTimeline} from '../timeline.mjs';
import {splitClip} from '../src/manualModel.ts';

const day=n=>new Date(Date.now()-n*864e5).toISOString();
const zoom=(revision,id='c1',value=1.4,work)=>({operation:'zoom',clip_id:id,zoom:value,revision,...(work?{work}:{})});
const rows=async pg=>(await pg.db.query('SELECT * FROM pd_lessons WHERE valid_to IS NULL ORDER BY rule')).rows;
const Q='장면이 넘어가기 전에 한 박자 쉬어 주세요';
const says=async(chat,p,settle)=>{await chat([{collaboration_intent:'adjust',reply:'네',actions:[],work:{said:[{quote:Q}]}}]).runTurn(p,Q);await settle(p)};
const sided=async(m,p='p1')=>(await m.ledger(p)).flatMap(t=>t.reactions??[]).filter(r=>r.on.length);

// ---------------------------------------------------------------- 1. relayed words
db('gives words an agent passes on no say about what the creator said, for or against, however often',async({as,start,settle,chat,pg,m})=>{
 await start('p1','p2','p3','p4','q4','q5');await says(chat,'p1',settle);await says(chat,'p2',settle);
 const weight=async()=>(await rows(pg)).find(r=>r.rule.startsWith('장면이')).strength,before=await weight(),id=(await rows(pg)).find(r=>r.rule.startsWith('장면이')).id;
 const relay=async(p,said)=>{await as('Agent',p)('timeline_edit',zoom(1,'c1',1.4,{said:[said]}));await settle(p)};
 await relay('p3',{quote:Q});await relay('p4',{quote:Q});
 expect(await weight()).toBeCloseTo(before,2);
 await relay('q4',{quote:Q,stance:'avoid'});await relay('q5',{quote:'음악은 조금 더 조용하게 깔아 주세요',against:id});
 expect(await weight()).toBeCloseTo(before,2);
 const point=(await m.learned('u1')).weighed.find(w=>w.line[1].startsWith('장면이'));
 expect(point.reactions.map(r=>r.project).sort()).toEqual(['p1','p2']);
 expect(JSON.stringify((await m.experience('u1')).block)).not.toMatch(/against [1-9]|[1-9] against|spoke against/);
});
it('reads who a piece of evidence is from off the evidence itself',()=>{
 for(const s of [{kind:'reported',for:1},{kind:'contradicted',for:-1,seen:'relayed'},{kind:'statement',for:1,seen:'relayed'},{kind:'contradicted',key:'against:said:4:0',by:'Agent'}])expect(sideOf(s)).toBe(0);
 // Real words of the creator, and somebody's opinion of what they are against.
 expect(sideOf({kind:'contradicted',key:'against:4:0',by:'AI PD',for:-1,seen:'chat'})).toBe(0);expect(sideOf({kind:'statement'})).toBe(1);
});

// ---------------------------------------------------------------- 2. one long video
db('never lets a long video push the others out, however often it is worked on',async({as,start,settle,byHand,pg})=>{
 await start('p1');
 const sources=Array.from({length:12},(_,i)=>({key:'hand:v'+i+':r2:captions.on_screen:+',kind:'edited',project:'v'+i,for:1,at:day(30+i),genre:'',tone:'',seen:'cut'}));
 await pg.db.query("INSERT INTO pd_reviews(account_id,project_id) VALUES('alice','')");
 await pg.db.query("INSERT INTO pd_lessons(account_id,project_id,rule,scope,state,evidence,genres,strength,sources,origin) VALUES('alice','','x','creator','formed','{\"role\":\"text\",\"subject\":\"captions.on_screen:+\"}','{}',.8,$1,'hand')",[JSON.stringify(sources)]);
 const a=as('A'),read=async()=>(await rows(pg)).find(x=>x.evidence.subject?.startsWith('captions.on_screen'));let r=1;
 const round=async n=>{r=(await a('timeline_edit',zoom(r,'c1',1.1+(n%9)/10))).revision;r=await byHand('p1',d=>{for(const c of d.clips)for(const q of c.cues)q.endMs+=90;return d})};
 await round(0);await settle();const first=await read();
 for(let n=1;n<41;n++){await round(n);if(n%6===0)await settle()}
 for(let k=0;k<7;k++)await settle();
 const last=await read();
 expect(foldVideos(last.sources).length).toBe(13);expect(last.strength).toBeCloseTo(first.strength,2);expect(last.sources.length).toBeLessThanOrEqual(40);
});
it('keeps the last word of every video and what the creator said, and the weight that applied before it',()=>{
 const s=(key,project,more={})=>({key,project,kind:'edited',for:1,at:day(100-(more.n??0)),...more});
 const long=Array.from({length:60},(_,n)=>s('l'+n,'long',{n,...(n?{}:{before:.4})})),others=Array.from({length:45},(_,n)=>s('o'+n,'v'+n));
 const kept=keepSources([...others,...long,s('said','v0',{kind:'statement',at:day(900)}),{key:'r',project:'z',kind:'reported',for:1,at:day(0)}]);
 expect(new Set(kept.map(x=>x.project))).toEqual(new Set([...others.map(x=>x.project),'long']));
 expect(kept.filter(x=>x.project==='long')).toHaveLength(1);expect(kept.map(x=>x.key)).toContain('said');
 expect(kept.find(x=>x.project==='long').before).toBe(.4);
});

// ---------------------------------------------------------------- 3. only what changed, in that direction
const cues=[{text:'가나다라마',startMs:0,endMs:1500},{text:'바사아자차',startMs:2200,endMs:3600}],two=(more={})=>clip('c1',0,{cues,...more});
const names=(a,b)=>editFacts(a,b).map(f=>f.subject).sort();
it('claims a change only when that thing changed that way',()=>{
 const whole=draft(two(),clip('c2',1)),[x,y]=splitClip(two(),2000),[p,q]=splitClip(two(),3000);
 // A split shows nothing yet, not even through a caption that it cuts in two, and neither does joining it again.
 for(const parts of [[x,y],[p,q]]){expect(names(whole,draft(...parts,clip('c2',1)))).toEqual([]);expect(names(draft(...parts,clip('c2',1)),whole)).toEqual([])}
 // The halves apart, or one of them closer: another cut, but nothing was shortened and no caption went.
 expect(names(whole,draft(x,clip('c2',1),y))).toEqual(['clips.count:+']);
 expect(names(draft(x,y),draft(x,{...y,zoom:1.5}))).toEqual(['framing.zoom:+']);
 // Dropping the second half is a trim. Its caption went with the picture, which says nothing about captions.
 expect(names(whole,draft(x,clip('c2',1)))).toEqual(['clips.length:-']);
 expect(names(whole,draft(clip('c2',1)))).toEqual(['clips.count:-']);
 // A trim through a caption does not shorten the caption.
 expect(names(whole,draft({...two(),durationMs:3000,cues:[cues[0],{...cues[1],endMs:3000}]},clip('c2',1)))).toEqual(['clips.length:-']);
 // Speed alone, in whichever way its captions follow it.
 const fast=applyTimeline(whole,{type:'speed',clipId:'c1',rate:1.5});
 expect(names(whole,fast)).toEqual(['clips.speed:+']);expect(names(fast,whole)).toEqual(['clips.speed:-']);
 // What really changed is still seen: a caption taken out, held longer, or added on footage that stays.
 expect(names(whole,draft(two({cues:cues.slice(0,1)}),clip('c2',1)))).toEqual(['captions.count:-']);
 expect(names(whole,draft(two({cues:[{...cues[0],endMs:2100},cues[1]]}),clip('c2',1)))).toEqual(['captions.on_screen:+']);
 // A transition that left with its clip was not turned down.
 const joined=draft({...two(),join:{to:'c2',type:'fade',durationMs:300}},clip('c2',1));
 expect(names(joined,draft(two()))).toEqual(['clips.count:-']);expect(names(joined,draft(two(),clip('c2',1)))).toEqual(['transitions.count:-']);
 for(const [a,b] of [[whole,fast],[whole,draft(x,clip('c2',1))],[whole,draft(two({zoom:1.4}),clip('c2',1))]])expect(names(b,a)).toEqual(names(a,b).map(opposite).sort());
});
db('does not read a split by hand as wanting fewer captions',async({as,settle,byHand,pg,stores,m})=>{
 await stores.edits('timeline').save('p1',0,draft(two(),clip('c2',1),clip('c3',2)));
 await as('A')('timeline_edit',zoom(1,'c3'));await byHand('p1',d=>({...d,clips:[...splitClip(d.clips[0],2000),...d.clips.slice(1)]}));await settle();
 expect(await sided(m)).toEqual([]);expect((await rows(pg)).filter(r=>r.strength>0)).toEqual([]);
});

// ---------------------------------------------------------------- 4. one act, one reaction
db('takes going back for one act, however many edits it takes back',async({as,start,settle,byHand,pg,m})=>{
 const ops=[zoom(1),{operation:'speed',clip_id:'c2',rate:1.5,revision:2},{operation:'clip_audio',clip_id:'c1',muted:true,revision:3},{operation:'fade',fade_out_ms:900,revision:4},{operation:'clip_trim',clip_id:'c3',start_ms:20_000,duration_ms:3000,revision:5}];
 await start('p1');for(const o of ops)expect((await as('A')('timeline_edit',o)).status).toBe('saved');
 await byHand('p1',()=>draft());await settle();
 const [flag,...more]=await sided(m);expect(more).toEqual([]);expect(flag.what).toBe('undone');expect(flag.on).toHaveLength(5);
 for(const r of (await rows(pg)).filter(r=>r.evidence.subject))for(const s of r.sources.filter(sideOf))expect([s.kind,s.share]).toEqual(['undone',1/6]);
});
db('credits a draft that is saved over newer agent edits with what the creator changed, and shares the rest',async({as,start,settle,stores,pg,m,known})=>{
 await known('p1','clips.length:-','clips.speed:-','sound.level:+');
 await start('p1');const a=as('A');await a('timeline_edit',zoom(1));
 const mine=(await stores.edits('timeline').read('p1')).data;mine.clips[2].durationMs=3000;
 await a('timeline_edit',{operation:'speed',clip_id:'c2',rate:1.5,revision:2});await a('timeline_edit',{operation:'clip_audio',clip_id:'c1',muted:true,revision:3});
 await saveOpen(stores,'p1',4,mine,2);await settle();
 expect(await sided(m)).toHaveLength(1);
 const by=Object.fromEntries((await rows(pg)).flatMap(r=>r.sources.filter(sideOf).map(s=>[r.evidence.subject.slice(0,-2),[s.kind,s.share??1]])));
 expect(by).toEqual({'clips.length':['edited',1],'clips.speed':['undone',1/3],'sound.level':['undone',1/3]});
});

// ---------------------------------------------------------------- 5. the health check
const seen=(n,agrees,size=.5)=>Array.from({length:7},(_,i)=>({key:n+':'+i,project:'v'+n,kind:'edited',for:agrees?1:-1,before:size,at:day(50-n)}));
it('judges its weights by videos, and never by one of them',()=>{
 // Seven things in one save are one video.
 expect(healthOf([1,2,3].flatMap(n=>seen(n,n<3)))).toMatchObject({videos:3,state:'too_few'});
 // A long agreement and then a change of mind, once or three times: the weights did foresee the most.
 for(const turns of [1,3])expect(healthOf(Array.from({length:24+turns},(_,n)=>seen(n,n<24,.3+n/50)).flat()).state).toBe('rises');
 // Large weights that are wrong more often than right say nothing, and one video more or less does not decide it.
 const noise=n=>Array.from({length:n},(_,i)=>seen(i,i%5<2,.2+i/99)).flat();
 expect(healthOf(noise(40)).state).toBe('flat');expect(healthOf(noise(41)).state).toBe('flat');
 // The video that tips it does not decide it. Only another one after it can.
 const edge=[...Array.from({length:10},(_,n)=>seen(n,true,.2)),...Array.from({length:12},(_,n)=>seen(10+n,n<6,.5+n/50))];
 expect(healthOf(edge.slice(0,21).flat()).state).toBe('rises');expect(healthOf(edge.flat()).state).toBe('rises');expect(healthOf([...edge,seen(22,false,.9)].flat()).state).toBe('flat');
});
db('keeps what was seen so far when one save goes the other way on everything',async({as,start,settle,byHand,pg,m})=>{
 await start('p1');await pg.db.query("INSERT INTO pd_reviews(account_id,project_id) VALUES('alice','')");
 const before=[undefined,.333,.5];
 for(const s of ['captions.on_screen:+','clips.speed:+','framing.zoom:+','sound.level:+','ending.fade:+','clips.length:+','captions.length:+'])await pg.db.query("INSERT INTO pd_lessons(account_id,project_id,rule,scope,state,evidence,genres,strength,sources,origin) VALUES('alice','',$1,'creator','formed',$2,'{}',.6,$3,'hand')",
  [s,{role:'text',subject:s},JSON.stringify([0,1,2].map(i=>({key:'hand:v'+i+':r2:'+s,kind:'edited',project:'v'+i,for:1,at:day(4-i),genre:'',tone:'',seen:'cut',...(before[i]?{before:before[i]}:{})})))]);
 await as('A')('timeline_edit',zoom(1));
 await byHand('p1',d=>{for(const c of d.clips){c.muted=true;c.rate=.8;c.zoom=1;c.durationMs-=2200;for(const q of c.cues){q.endMs=600;q.text='짧게요'}}return d});await settle();
 expect((await pg.db.query("SELECT engine FROM pd_reviews WHERE project_id=''")).rows[0].engine.health.state).toBe('too_few');
 // Too few to judge is not the same as foreseeing nothing: the order on the creator's page stays.
 expect((await m.learned('p1')).flat).toBeUndefined();
});

// ---------------------------------------------------------------- medium findings
db('keeps the ledger bounded: only reactions with a side outlive it',async({as,start,settle,pg})=>{
 await start('p1');await as('A')('timeline_edit',zoom(1));
 const old=(n,flags,edit)=>pg.db.query("INSERT INTO pd_traces(account_id,project_id,source,client,tool,operations,revision_before,revision_after,outcome,judged_revision,parts,subjects,reactions,digested) SELECT 'alice','p1','mcp','A',CASE WHEN $3 THEN 'timeline_edit' ELSE 'skills_resolve' END,'{}',1,CASE WHEN $3 THEN 1 END,'kept',99,'[]','[]',$1::jsonb,true FROM generate_series(1,$2::int)",[JSON.stringify(flags),n,!!edit]);
 await old(3,[{what:'edited',on:['framing.zoom:+'],at:day(9),seen:'cut',ref:'r1→r2'}],true);await old(1500,[{what:'moved_on',on:[],at:day(9),seen:'cut',ref:'t1'}]);
 await settle();
 expect((await pg.db.query('SELECT count(*)::int n FROM pd_traces')).rows[0].n).toBeLessThanOrEqual(1005);
 expect((await pg.db.query("SELECT count(*)::int n FROM pd_traces WHERE jsonb_path_exists(reactions,'$[*].on[0]')")).rows[0].n).toBe(3);
});
db('does not take an agent that asks again for the creator coming back',async({as,start,settle,byHand,pg,m,stores,known})=>{
 await known('p1','framing.zoom:+');
 await start('p1','p2');await as('A')('timeline_edit',zoom(1));await byHand('p1',d=>{d.clips[0].zoom=1.8;return d});await settle('p1');
 const b=as('B','p2');await b('timeline_edit',zoom(1));await pg.db.query("UPDATE pd_traces SET at=at-interval '11 minutes' WHERE project_id='p2'");
 await b('skills_resolve',{intent:'다음 단계 점검'});await settle('p2');
 const flags=async()=>(await m.ledger('p2')).flatMap(t=>t.reactions??[]).map(r=>r.what),followed=async()=>(await rows(pg)).flatMap(r=>r.sources).filter(s=>s.kind==='followed').length;
 expect(await flags()).toEqual([]);expect(await followed()).toBe(0);
 // The creator writes in Studio: that is somebody coming back.
 await stores.conversations().append('p2',{role:'user',author:'creator',text:'좋아요, 다음 장면 볼까요?'});await settle('p2');
 expect(await flags()).toEqual(['moved_on']);expect(await followed()).toBe(1);
});
it('says "cannot separate" only while two things went the same way every time',()=>{
 const s=(p,f)=>({key:p+f,event:'pick:'+p,kind:'chose',project:p,for:f,share:1/3,at:day(1)}),of=(...lists)=>inseparable(lists.map((sources,i)=>({id:'abc'[i],sources}))).map(l=>l.map(i=>i.id));
 expect(of([s('p',1),s('q',-1)],[s('p',1),s('q',1)])).toEqual([]);
 expect(of([s('p',1),s('q',1)],[s('p',1),s('q',1)])).toEqual([['a','b']]);
 // Written the other way round, but together every time.
 expect(of([s('p',1),s('q',-1)],[s('p',-1),s('q',1)])).toEqual([['a','b']]);
});
db('writes any number of points in one statement',async({as,start,settle,byHand,pg,m})=>{
 await start('p1');await pg.db.query("INSERT INTO pd_reviews(account_id,project_id) VALUES('alice','')");
 const sources=JSON.stringify([{key:'k',kind:'statement',project:'v',at:day(3)}]);
 await pg.db.query("INSERT INTO pd_lessons(account_id,project_id,rule,scope,state,evidence,genres,strength,sources,origin) SELECT 'alice','','rule number '||n,'creator','formed','{\"role\":\"cut\"}','{}',0,$1,'creator' FROM generate_series(1,300) n",[sources]);
 await as('A')('timeline_edit',zoom(1));await byHand('p1',d=>{d.clips[0].zoom=1.8;return d});await settle();
 // Every row changes at once: the weights are taken away and have to be worked out again.
 await pg.db.query('UPDATE pd_lessons SET strength=0');
 const tx=pg.db.tx,writes=[];
 pg.db.tx=work=>tx.call(pg.db,q=>work(new Proxy(q,{get:(t,k)=>k==='query'?(text,...rest)=>{if(/^\s*(INSERT INTO|UPDATE|DELETE FROM)\s+pd_lessons/i.test(text))writes.push(text.slice(0,60));return t.query(text,...rest)}:t[k]})));
 try{await m.consolidate('p1')}finally{pg.db.tx=tx}
 expect((await pg.db.query('SELECT count(*)::int n FROM pd_lessons WHERE strength>0')).rows[0].n).toBeGreaterThan(299);
 expect(writes.length,writes.join('\n')).toBe(1);
});
