// The creator can rewrite and remove a single point, also one from another video. Neither is ever asked for.
import {expect,it} from 'vitest';
import {studioTest as db} from '../test/memory-studio.mjs';
import {learnedView,viewCounts} from '../experience.mjs';

const zoom=(revision,id='c1',value=1.4)=>({operation:'zoom',clip_id:id,zoom:value,revision});
const to=value=>d=>{d.clips[0].zoom=value;return d};
const SAID='마지막 장면은 조용히 끝내 주세요';
/** Points as the creator sees them in this video, and one action on the first one that fits. */
const panel=m=>{
 const points=async p=>{const l=await m.learned(p);return [...l.weighed,...l.noticed]},find=async(p,text)=>(await points(p)).find(x=>x.line.join().includes(text));
 return {points,find,act:async(p,a)=>m.change(p,{...a,revision:(await m.read(p)).revision})};
};
/** One video in which the creator set the zoom by hand, after an agent. */
const reacted=({as,start,byHand,settle})=>async(p,value)=>{await start(p);await as('A',p)('timeline_edit',zoom(1));await byHand(p,to(value));await settle(p)};

db('rewrites a point that comes from another video, for every video unless told otherwise',async s=>{
 await s.known('p1','framing.zoom:+');
 const {m,start,as}=s,{find,act,points}=panel(m);
 await reacted(s)('p1',1.8);await start('p2','p3');
 const p=await find('p2','closer');
 expect(p).toMatchObject({shared:true,quoted:false,scope:'creator'});
 await act('p2',{type:'approve',id:p.id,rule:'얼굴이 나오면 조금 더 가까이',scope:p.scope});
 const day=new Date().toISOString().slice(0,10);
 for(const v of ['p1','p2','p3'])expect(await points(v)).toEqual([expect.objectContaining({line:['얼굴이 나오면 조금 더 가까이','얼굴이 나오면 조금 더 가까이'],quoted:true,scope:'creator',written:day,counts:['',''],reactions:[expect.objectContaining({old:true,project:'p1',act:['직접 고침','you changed']})]})]);
 // The next agent reads the creator's words and no count of what was said about the sentence before.
 const {experience}=await as('B','p3')('skills_resolve',{intent:'얼굴 가까이'});
 expect(JSON.stringify(experience??{})).not.toMatch(/seen_so_far|in the creator's own words|against/);
 // Limited to the video it is written in: the others no longer see it.
 const now=await find('p3','얼굴이');await act('p3',{type:'approve',id:now.id,rule:'얼굴이 나오면 가까이',scope:'project'});
 expect([(await points('p1')).length,(await points('p2')).length,(await find('p3','얼굴이')).scope]).toEqual([0,0,'project']);
});
db('removes a point of another video for good: nothing read again and nothing done by hand afterwards makes it again',async s=>{
 await s.known('p1','framing.zoom:+');
 const {m,start,byHand,settle,pg,revision}=s,{find,act,points}=panel(m);
 await reacted(s)('p1',1.8);await reacted(s)('p2',1.9);await start('p3');
 expect((await find('p3','closer')).counts).toEqual(['영상 2편 중 2편','2 of 2 videos']);
 await act('p3',{type:'remove',id:(await find('p3','closer')).id});
 for(const v of ['p1','p2','p3'])expect(await points(v)).toEqual([]);
 // Everything from before is read again, twice, from every video: it stays gone.
 for(let i=0;i<2;i++){await pg.db.query("UPDATE pd_reviews SET digested='{}'");for(const v of ['p1','p2','p3'])await settle(v)}
 for(const v of ['p1','p2','p3'])expect(await points(v)).toEqual([]);
 // The creator does it again, in a video that had spoken before. That is told as what happened; a point of the thing changed is not made from it.
 expect(await revision('p1')).toBe(3);
 await byHand('p1',to(2.4));await settle('p1');
 for(const v of ['p1','p2','p3'])expect(await points(v)).toEqual([]);
 expect((await pg.db.query("SELECT 1 FROM pd_lessons WHERE valid_to IS NULL")).rowCount).toBe(0);
});
db('keeps what happened before a correction readable, objections as well, and nothing done afterwards against the sentence',async s=>{
 await s.known('p1','framing.zoom:+');
 const {m,settle}=s,{find,act}=panel(m);
 await reacted(s)('p1',1.8);await reacted(s)('p2',1.9);await reacted(s)('p3',1.2);
 const p=await find('p1','closer');expect(p.counts).toEqual(['영상 3편 중 2편, 1편은 다르게','2 of 3 videos, 1 went the other way']);
 await act('p1',{type:'approve',id:p.id,rule:'표정이 보일 때만 더 가까이',scope:p.scope});await settle('p1');
 const before=(await find('p1','표정')).reactions;
 expect(before.map(r=>[r.project,r.old,r.thing[1]])).toEqual([['p3',true,expect.stringContaining('wider')],['p2',true,expect.stringContaining('closer')],['p1',true,expect.stringContaining('closer')]]);
 // Afterwards by hand, either way: that is about the framing, told as what happened. The sentence says what it says, and no point is made beside it.
 await reacted(s)('p4',1.1);await s.byHand('p2',to(2.6));await settle('p2');
 const now=await find('p1','표정'),own=async()=>(await panel(m).points('p1')).find(x=>!x.written);
 expect(now.counts).toEqual(['','']);expect(now.reactions).toEqual(before);
 expect(await own()).toBeUndefined();
 // Reading everything again adds nothing to either.
 await s.pg.db.query("UPDATE pd_reviews SET digested='{}'");for(const v of ['p1','p2','p3','p4'])await settle(v);
 expect(await find('p1','표정')).toEqual(now);expect(await own()).toBeUndefined();
});
db('says that a point changed meanwhile, and refuses one that this account does not have',async s=>{
 await s.known('p1','framing.zoom:+');
 const {m,pg,start}=s,{find,act}=panel(m);
 await reacted(s)('p1',1.8);await start('p2');const p=await find('p2','closer');
 // Two windows on different videos: each has a current revision of its own.
 await act('p1',{type:'approve',id:p.id,rule:'먼저 고친 문장',scope:'creator'});
 for(const type of ['approve','remove'])await expect(act('p2',{type,id:p.id,rule:'나중 문장',scope:'creator'})).rejects.toMatchObject({statusCode:409});
 expect((await find('p2','먼저')).line[0]).toBe('먼저 고친 문장');
 await pg.stores.accounts.ensure('bob');const bob=panel(pg.stores.forAccount('bob').pdMemory());
 await expect(bob.act('p2',{type:'remove',id:(await find('p2','먼저')).id})).rejects.toMatchObject({statusCode:400});
 // Both work while recall is paused here.
 await act('p1',{type:'settings',channel:'',paused:true});await act('p1',{type:'approve',id:(await find('p1','먼저')).id,rule:'쉬는 동안 고친 문장',scope:'creator'});
 await act('p1',{type:'remove',id:(await find('p1','쉬는')).id});expect(await find('p1','쉬는')).toBeUndefined();
});
db('takes the words of a removed point out of everything memory keeps',async s=>{
 const {m,pg,start,chat,settle,as}=s,{find,act}=panel(m);
 await start('p1','p2');
 await chat([{collaboration_intent:'adjust',reply:'네',actions:[],work:{said:[{quote:SAID}]}}]).runTurn('p1',SAID);await settle('p1');
 const kept=async word=>(await pg.db.query("SELECT 'lesson' AS at FROM pd_lessons l WHERE l::text LIKE $1 UNION ALL SELECT 'episode' FROM pd_episodes e WHERE e::text LIKE $1 UNION ALL SELECT 'trace' FROM pd_traces t WHERE t.notes::text LIKE $1",['%'+word+'%'])).rows.map(r=>r.at);
 expect(new Set(await kept('조용히'))).toEqual(new Set(['lesson','episode','trace']));
 await act('p2',{type:'approve',id:(await find('p2','조용히')).id,rule:'로그인 장면은 넘어가기',scope:'creator'});await settle('p1');
 expect((await find('p1','로그인')).reactions).toEqual([expect.objectContaining({old:true,act:['직접 한 말','you said'],thing:['“'+SAID+'”','“'+SAID+'”']})]);
 await act('p2',{type:'remove',id:(await find('p2','로그인')).id});await settle('p1');await settle('p2');
 expect(await kept('조용히')).toEqual([]);expect(await kept('로그인')).toEqual([]);
 // The conversation in p1 stays the conversation of p1. What is told from memory, there and elsewhere, has none of it.
 const told=async p=>{const {continuity:c}=await as('B',p)('project_read',{intent:'이어서'});return JSON.stringify([c?.roles,await m.experience(p),await m.recall(p,'마지막 장면 조용히 로그인')])};
 for(const p of ['p1','p2'])expect(await told(p)).not.toMatch(/조용히|로그인/);
 expect(JSON.stringify(await as('B','p2')('project_read',{intent:'이어서'}))).not.toMatch(/조용히|로그인/);
 // Said once more: a new reaction, so it is there again.
 await chat([{collaboration_intent:'adjust',reply:'네',actions:[],work:{said:[{quote:SAID}]}}]).runTurn('p2',SAID);await settle('p2');
 expect((await find('p1','조용히')).reactions).toHaveLength(1);
});
it('counts for the creator without making a vote of it',()=>{
 const n=(f,a,both=0,quiet=0)=>viewCounts({for:f,against:a,both,quiet});
 expect([n(2,1),n(1,0),n(0,1),n(3,0,0,1),n(0,0,1),n(0,0)]).toEqual([['영상 3편 중 2편, 1편은 다르게','2 of 3 videos, 1 went the other way'],['영상 1편','1 video'],['영상 1편은 다르게','1 video went the other way'],
  ['영상 4편 중 3편, 1편은 말 없이','3 of 4 videos, 1 without a word'],['영상 1편은 양쪽 다','1 video went both ways'],['눈에 띄었고, 아직 반응 없음','noticed, no reaction yet']]);
});
it('says how far a point reaches, whatever its row says, and what somebody passed on',()=>{
 const row=(id,more)=>({id,project_id:'p1',rule:'말',scope:'project',state:'formed',origin:'creator',stance:'use',evidence:{},sources:[{key:'said:1:0',kind:'statement',project:'p1',at:'2026-12-01'}],...more});
 const of=item=>{const v=learnedView([item],{project:'p1'});return [...v.weighed,...v.noticed][0]};
 expect(of(row('a')).scope).toBe('creator');expect(of(row('b',{state:'approved'})).scope).toBe('project');expect(of(row('c',{state:'approved',scope:'channel'})).scope).toBe('channel');
 expect(of(row('d',{origin:'reported',sources:[{key:'said:1:0',kind:'reported',project:'p1',at:'2026-12-01'}]}))).toMatchObject({scope:'project',relayed:true});
 expect(of(row('e'))).not.toHaveProperty('relayed');
});
