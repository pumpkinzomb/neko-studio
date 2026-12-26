// What happened in a stretch of work, put into a few units: which records they come from, who may write them, what
// is kept of an answer, where it is read and how it goes. On PostgreSQL, through the tools an agent really calls.
import {expect,it} from 'vitest';
import {acceptUnits,COMPACT_AT,dueStretch,GAP,hereLine,NOTE_CHARS} from '../compaction.mjs';
import {createCompactor} from '../compactor.mjs';
import {SHORT_CHARS} from '../experience.mjs';
import {clip,draft,studioTest as db} from '../test/memory-studio.mjs';
import {createPgStores} from './stores.mjs';

const SCARE='놀란 직후에 바로 넘기면 공포가 남을 틈이 없어';
const CHARACTER='무엇: 공포 게임 방송 하이라이트\n보러 오는 것: 놀라는 순간과 그 뒤의 반응\n리듬: 조용히 쌓다가 한 번에 터진다\n재료: 게임 화면과 얼굴 캠\n끌고 가는 것: 다음에 무엇이 나올지 모르는 긴장';
/** A cut whose second clip is the quiet moment after a scare. */
const film=()=>draft(clip('c1',0),clip('c2',1,{durationMs:6000,cues:[]}),clip('c3',2));
const trim=(revision,ms,work,id='c2')=>({operation:'clip_trim',clip_id:id,duration_ms:ms,revision,...(work?{work}:{})});
const length=(ms,id='c2')=>d=>{d.clips.find(c=>c.id===id).durationMs=ms;return d};
const kit=({pg,m,stores})=>({
 /** Everything of this project happened this many minutes earlier, so a stretch of it has ended. */
 ago:async(p,min=40)=>{
  // Work behind the last call may still be writing its own rows: let it finish first.
  await m.consolidate(p).catch(()=>{});await m.measure(p,{open:true});
  await pg.db.query("UPDATE pd_edit_log SET at=at-$2*interval '1 minute',last_at=last_at-$2*interval '1 minute',closed_at=closed_at-$2*interval '1 minute' WHERE video=$1",[p,min]);
  await pg.db.query("UPDATE pd_traces SET at=at-$2*interval '1 minute' WHERE project_id=$1",[p,min]);
  await pg.db.query(`UPDATE pd_traces SET reactions=jsonb_set(reactions,'{0,at}',to_jsonb(to_char(((reactions->0->>'at')::timestamptz-$2*interval '1 minute') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) WHERE project_id=$1 AND tool='render' AND reactions->0->>'at' IS NOT NULL`,[p,min]);
  await pg.db.query(`UPDATE conversation_messages SET created_at=to_char((created_at::timestamptz-$2*interval '1 minute') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') WHERE project_id=$1`,[p,min]);
  await m.sweep({open:true});
 },
 say:(p,text)=>stores.conversations().append(p,{role:'user',author:'creator',text}),
 units:async()=>(await pg.db.query('SELECT * FROM pd_experiences ORDER BY at,id')).rows,
 claims:async()=>(await pg.db.query('SELECT project_id,status,holder,upto_revision,upto_message FROM pd_compactions ORDER BY id')).rows.map(r=>[r.project_id,r.status,r.holder,r.upto_revision,Number(r.upto_message)]),
 /** The creator's own model, answering what the test says. seen: the prompts it was given. used: what was recorded of each call. */
 provider:(answers,{seen=[],used=[],key='k'}={})=>createCompactor({stores:{pdMemory:()=>m},loadEndpoint:async()=>({baseUrl:'https://llm.example/v1',apiKey:key,model:'studio-model'}),
  usageStore:{record:async(...a)=>{used.push(a)}},fetchImpl:async(_,init)=>{const body=JSON.parse(init.body);seen.push(body.messages.map(x=>x.content).join('\n\n'));const a=answers.shift();
   return a===undefined?new Response('no',{status:500}):Response.json({choices:[{message:{content:typeof a==='string'?a:JSON.stringify(a)}}],usage:{prompt_tokens:1,completion_tokens:1}})}}),
 act:async(p,a)=>m.change(p,{...a,revision:(await m.read(p)).revision})});
/** The agent cuts the quiet clip short, the creator makes it long again by hand and says why. */
const NOTE='놀란 뒤 스트리머가 말없이 숨을 고르는 조용한 순간';
const story=async(s,p='p1',{grant='g1',say=SCARE,worker=true,note=true,cut=film()}={})=>{
 const {as,stores,byHand,m}=s,agent=as('Claude Code',p,grant);
 // With the creator's own model at work, no agent is asked to write (the last test but one is about when it is not).
 if(worker)await m.workerSeen();
 await stores.edits('timeline').save(p,0,cut);
 // Somebody noted what is in the quiet clip, so a reading of it rests on more than the request.
 if(note)await stores.edits('source').save(p,0,{items:[{id:'o1',kind:'observation',channel:'picture',source_id:'uploads/raw.mp4',start_ms:10_000,end_ms:16_000,evidence:note==='asr'?'asr':'watched',text:NOTE}]});
 await agent('skills_resolve',{intent:'공포 게임 하이라이트, 놀라는 장면을 정리해줘',production_modes:['streamer']});
 await agent('timeline_edit',trim(1,1200));
 await byHand(p,length(4100));
 if(say)await kit(s).say(p,say);
 return agent;
};

it('takes a stretch when a dozen records wait or half an hour has gone by, and never the part still going on',()=>{
 const now=Date.UTC(2026,0,1),min=60_000,at=n=>({at:now-n*min});
 expect(dueStretch(Array.from({length:COMPACT_AT-1},(_,i)=>at(COMPACT_AT-i)),now)).toBeNull();
 expect(dueStretch(Array.from({length:COMPACT_AT},(_,i)=>at(COMPACT_AT-i)),now)).toHaveLength(COMPACT_AT);
 // Eight, then more than half an hour, then one more that is still fresh: the eight.
 expect(dueStretch([...Array.from({length:8},(_,i)=>at(GAP+20-i)),at(1)],now)).toHaveLength(8);
 expect(dueStretch([at(GAP+1)],now)).toHaveLength(1);expect(dueStretch([at(GAP-1)],now)).toBeNull();expect(dueStretch([],now)).toBeNull();
});
db('writes the fact by code and keeps the reading under the name of whoever read it',async s=>{
 const {m,as,start}=s,{ago,units,provider,claims}=kit(s),seen=[],used=[];
 await story(s);
 // Nothing is a record while the work is going on.
 expect(await provider([{units:[]}]).run('p1')).toBe('nothing_due');expect(await claims()).toEqual([]);
 await ago('p1');
 const run=provider([{units:[{from:['t2','h3','m1'],situation:'놀라는 장면 바로 뒤',off:'놀란 직후에 "바로" 넘기면 공포가 남을 틈이 없다. 3초 만에 넘어갔다.'}],character:{text:CHARACTER}},{wrong:[]}],{seen,used});
 expect(await run.run('p1')).toEqual({project:'p1',stored:1});
 const [u]=await units();
 // The values stay with the unit as what it rests on. The line that is shown says what happened, in words.
 expect(u.fact).toMatch(/에이전트: .*6\.0초→1\.2초.*제작자가 직접: .*1\.2초→4\.1초.*제작자: "놀란 직후에/);
 expect(u.gist).not.toMatch(/\d/);expect(u.gist).toBe('에이전트: 컷 길이를 더 짧게. 제작자가 직접: 컷 길이를 더 길게');
 expect(u).toMatchObject({backing:'hand',reading:'creator',writer:'provider',state:'live',looked:'notes',situation:'놀라는 장면 바로 뒤',craft_name:'공포 게임 방송 하이라이트',once:false,tally:false});
 // A reading carries nobody's words back in, and a sentence that was about a value goes whole.
 expect(u.off_text).toBe('놀란 직후에 바로 넘기면 공포가 남을 틈이 없다.');
 expect(u.acts.length).toBeGreaterThan(0);
 expect(u.records.map(r=>r.id)).toEqual(['t2','h3','m1']);
 // The writer was given the numbers as material, and told that they are that.
 expect(seen[0]).toContain('[t2] (에이전트가 함 · Claude Code) 요청: 공포 게임 하이라이트');expect(seen[0]).toContain('[h3] (제작자가 편집기에서 직접 바꿈) r2→r3');expect(seen[0]).toContain('[m1] (제작자가 말함) '+SCARE);
 expect(seen[0]).toContain('목표로 삼을 값이 아니다');
 expect(used.map(u=>[u[0],u[1],u[4]])).toEqual([['p1','memory','ok'],['p1','memory','ok']]);
 expect(await claims()).toEqual([['p1','done','provider',3,1]]);
 // The same stretch is not read twice.
 expect(await provider([{units:[{from:['t2'],off:'x'}]}]).run('p1')).toBe('nothing_due');expect(await units()).toHaveLength(1);
 // Read in this video and in another one, by any agent: what happened in words, then whose reading it is.
 const here=(await as('Codex','p1')('skills_resolve',{intent:'놀라는 장면 다음을 다듬어줘'})).experience.here;
 expect(here).toHaveLength(1);expect(here[0]).toMatch(/^공포 게임 방송 하이라이트, 놀라는 장면 바로 뒤 · \d{4}-\d\d-\d\d, 이 영상 · 에이전트: .+ · 나눈 이야기와 영상에서: 놀란 직후에 바로 넘기면 공포가 남을 틈이 없다\.$/);
 expect(here[0].replace(/\d{4}-\d\d-\d\d/,'')).not.toMatch(/\d/);
 await start('p2');
 const there=await as('Gemini CLI','p2')('skills_resolve',{intent:'놀라는 장면 뒤를 어떻게 넘길까',situation:'놀라는 장면 바로 뒤'});
 expect(there.experience.here).toEqual([expect.stringMatching(/, 한 번 · .+나눈 이야기와 영상에서: .+ · 이런 영상에서는 아직 없음$/)]);
 const keys=Object.keys(there);expect(keys.indexOf('experience')).toBeGreaterThan(keys.indexOf('work_state'));
 // What the creator sees: the character of the video, and what happened with the values underneath.
 const page=await m.learned('p1');
 expect(page.character).toEqual({text:CHARACTER,pinned:false});
 expect(page.happened).toEqual([expect.objectContaining({here:true,situation:'놀라는 장면 바로 뒤',basis:'both',reading:u.off_text,gist:u.gist,fact:u.fact,backing:'hand'})]);
});
db('goes on from where it stopped, and takes what the creator does later about an edit already read',async s=>{
 const {m,as,stores,byHand}=s,{ago,units,provider,claims}=kit(s),seen=[];
 await m.workerSeen();await stores.edits('timeline').save('p1',0,film());
 await as('Claude Code','p1','g1')('timeline_edit',trim(1,1200));await ago('p1');
 // What happened is what the creator did or said. A model reading an edit nobody answered would only be guessing.
 expect(await provider([{units:[{from:['t2'],situation:'놀라는 장면 바로 뒤',off:'짧게 끊는 편을 좋아한다'}]},{wrong:[]}]).run('p1')).toEqual({project:'p1',stored:0});
 expect(await units()).toEqual([]);
 // Later the creator makes that clip long again and renders. Rendering the same cut twice is one render.
 await byHand('p1',length(4100));await m.rendered('p1',3);await m.rendered('p1',3);await ago('p1');
 expect(await provider([{units:[{from:['t2','h3'],situation:'놀라는 장면 바로 뒤'},{from:['r3']},{from:['t2']},{from:['h9']}]}],{seen}).run('p1')).toEqual({project:'p1',stored:1});
 expect(seen[0]).toContain('[t2] (앞서 정리됨 · 에이전트가 함');expect(seen[0].match(/\[r3\] \(렌더\)/g)).toHaveLength(1);
 const [hand]=await units();
 expect(hand).toMatchObject({backing:'hand',reading:'none',gist:'에이전트: 컷 길이를 더 짧게. 제작자가 직접: 컷 길이를 더 길게',acts:[{subject:'clips.length:+',n:1}]});
 expect(hand.records).toEqual([expect.objectContaining({id:'t2',context:true}),expect.objectContaining({id:'h3',first:3,last:3})]);
 // A unit that cites only what was read before, only a render, or nothing that is there, is not one.
 expect(await units()).toHaveLength(1);
 expect((await claims()).map(c=>c.slice(1))).toEqual([['done','provider',2,0],['done','provider',3,0]]);
 // A video nobody but the creator touched has records too.
 await stores.edits('timeline').save('p2',0,film());await byHand('p2',length(2000));await ago('p2');
 expect(await provider([{units:[{from:['h2']}]}]).run('p2')).toEqual({project:'p2',stored:1});
 expect((await units()).at(-1)).toMatchObject({video:'p2',backing:'hand',gist:'제작자가 직접: 컷 길이를 더 짧게'});
});
db('reads every save an agent made for one request as one record',async s=>{
 const {as,stores}=s,{ago,provider}=kit(s),seen=[],agent=as('Claude Code','p1','g1');
 await s.m.workerSeen();await stores.edits('timeline').save('p1',0,film());await agent('skills_resolve',{intent:'전체적으로 호흡을 빠르게'});
 for(let r=1;r<=10;r++)await agent('timeline_edit',trim(r,5900-r*100,undefined,r%2?'c2':'c1'));
 await ago('p1');await provider([{units:[]}],{seen}).run('p1');
 expect(seen[0].match(/^\[t\d+\]/gm)).toEqual(['[t11]']);expect(seen[0]).toContain('r1→r11, 저장 10번: ');
});
db('has what the creator said for a fact when that is all there was',async s=>{
 const {start}=s,{ago,units,provider,say}=kit(s);
 await start('p1');await ago('p1');await provider([{units:[]}]).run('p1');
 await say('p1','응 렌더해');await ago('p1');
 expect(await provider([{units:[{from:['m1'],situation:'마무리'}]}]).run('p1')).toEqual({project:'p1',stored:1});
 expect((await units())[0]).toMatchObject({fact:'제작자: "응 렌더해"',gist:'제작자가 말함',backing:'none',reading:'none',off_text:'',acts:[]});
});
db('lets one writer at a time have a stretch, and stores one answer to it',async s=>{
 const {m,pg}=s,{ago,units,provider,claims,act}=kit(s),one={units:[{from:['h3'],situation:'놀라는 장면 바로 뒤'}]};
 await story(s,'p1',{worker:false});await ago('p1');
 // The agent that made the edits has it for an hour. After that anyone may take it, and a late answer stores nothing.
 const held=await m.prepareNote('p1','g1');
 expect(await provider([one]).run('p1')).toBe('nothing_due');
 await pg.db.query("UPDATE pd_compactions SET expires_at=now()-interval '1 minute'");
 expect(await provider([one]).run('p1')).toEqual({project:'p1',stored:1});
 expect(await m.answerNote('g1',{note:'n'+held,units:one.units},'Claude Code')).toBe(0);
 expect((await claims()).map(c=>c.slice(1,3))).toEqual([['dropped','g1'],['done','provider']]);expect(await units()).toHaveLength(1);
 // Two answers to one stretch.
 await story(s,'p2');await ago('p2');
 const taken=await m.takeStretch('p2');
 expect(taken).toMatchObject({project:'p2',ids:['t2','h3','m2']});
 expect(await m.storeUnits(taken.claim,one)).toBe(1);expect(await m.storeUnits(taken.claim,one)).toBe(0);expect(await units()).toHaveLength(2);
 // An answer to a stretch that begins before where the project now stands is dropped, and nothing moves.
 await pg.db.query("INSERT INTO pd_compactions(account_id,project_id,status,holder,from_revision,from_message,upto_revision,upto_message,upto_at,expires_at) VALUES('alice','p2','claimed','g1',0,0,3,2,now(),now()+interval '1 hour')");
 const stale=Number((await pg.db.query("SELECT id FROM pd_compactions WHERE status='claimed'")).rows[0].id),before=await m.read('p2');
 expect(await m.answerNote('g1',{note:'n'+stale,units:one.units})).toBe(0);
 expect((await claims()).at(-1).slice(1,3)).toEqual(['dropped','g1']);expect(await units()).toHaveLength(2);expect(before).toBeTruthy();
 // Paused: nothing is taken and nothing is stored.
 await story(s,'p3');await ago('p3');
 const mine=await m.takeStretch('p3');await act('p3',{type:'settings',channel:'',paused:true});
 expect(await m.storeUnits(mine.claim,one)).toBe(0);expect(await m.takeStretch('p3')).toBeNull();expect(await units()).toHaveLength(2);
});
const OFF='놀란 뒤에 바로 넘어가면 공포가 가라앉을 틈이 없다',TOLD='제작자가 놀란 뒤에는 항상 여운을 남기라고 했다';
/** An agent makes one edit in a new video and, on a later call, answers the note about it with this unit. */
const telling=async(s,p,grant,unit)=>{
 const {as,stores,m}=s,{ago,units}=kit(s),agent=as('Claude Code',p,grant),n=(await units()).length;
 await stores.edits('timeline').save(p,0,film());
 await agent('skills_resolve',{intent:'놀란 뒤에 여운을 남겨줘',production_modes:['streamer']});await agent('timeline_edit',trim(1,1200));
 await ago(p);await m.prepareNote(p,grant);
 const note=(await agent('skills_resolve',{intent:'이어서 다음 장면'})).memory_note;
 expect((await agent('timeline_edit',{operation:'zoom',clip_id:'c3',zoom:1.2,revision:2,work:{memory:{note:note.id,units:[{from:['t2'],situation:'놀라는 장면 바로 뒤',...unit}]}}})).status).toBe('saved');
 await expect.poll(async()=>(await units()).length).toBe(n+1);
 return (await units()).find(u=>u.video===p);
};
db('takes what an agent passes on for a telling under that name, only about its own edits, and lets the hand win',async s=>{
 const {m,as,stores,start,byHand}=s,{ago,units,provider}=kit(s),agent=as('Claude Code','p1','g1');
 await stores.edits('timeline').save('p1',0,film());
 await agent('skills_resolve',{intent:'놀라는 장면을 빠르게 정리해줘',production_modes:['streamer']});await agent('timeline_edit',trim(1,1200));
 await agent('skills_resolve',{intent:'놀란 뒤에 여운을 남겨줘'});await agent('timeline_edit',trim(2,4100));
 await as('Codex','p1','g2')('timeline_edit',{operation:'zoom',clip_id:'c1',zoom:1.4,revision:3});
 await ago('p1');await m.prepareNote('p1','g1');
 const note=(await agent('skills_resolve',{intent:'다음 장면도 같은 식으로'})).memory_note;
 expect(note.records.join('\n')).toMatch(/\[t2\].+\[t3\].+\[t4\]/s);
 await agent('timeline_edit',{operation:'zoom',clip_id:'c3',zoom:1.2,revision:4,work:{memory:{note:note.id,units:[
  {from:['t3'],situation:'놀라는 장면 바로 뒤',off:OFF,told:TOLD},
  // Moved one way and then the other: which way is wanted cannot be read from that.
  {from:['t2','t3'],situation:'놀라는 장면 바로 뒤의 길이',off:OFF,told:'제작자가 길이를 다시 보라고 했다'},
  {from:['t3'],situation:'뜻을 읽지 않은 말',told:'제작자가 좋다고 했다'},
  // Somebody else's edit: what this agent says the creator said about it is not taken.
  {from:['t4'],situation:'다른 에이전트의 편집',off:OFF,told:'제작자가 확대를 좋아한다고 했다'},
  {from:['r9'],off:OFF,told:TOLD}]}}});
 await expect.poll(async()=>(await units()).length).toBe(4);
 const [one,both,bare,theirs]=(await units()).sort((a,b)=>a.situation<b.situation?-1:1).sort((a,b)=>['놀라는 장면 바로 뒤','놀라는 장면 바로 뒤의 길이','뜻을 읽지 않은 말','다른 에이전트의 편집'].indexOf(a.situation)-['놀라는 장면 바로 뒤','놀라는 장면 바로 뒤의 길이','뜻을 읽지 않은 말','다른 에이전트의 편집'].indexOf(b.situation));
 // "항상" is kept as it was told and widens nothing: nothing reads it.
 expect(one).toMatchObject({backing:'told',reading:'told',told:TOLD,off_text:OFF,acts:[{subject:'clips.length:+',n:1}],writer:'agent',client:'Claude Code',once:false,state:'live',gist:'에이전트: 컷 길이를 더 길게'});
 expect(both).toMatchObject({backing:'told',acts:[]});
 expect(bare).toMatchObject({backing:'none',reading:'told',off_text:''});
 expect(theirs).toMatchObject({backing:'none',reading:'none',told:'',off_text:''});
 // In another video it reads as passed on by an agent, never as the creator's own words or hand.
 await start('p2');
 const ask=()=>as('Gemini CLI','p2','g9')('skills_resolve',{intent:'놀란 뒤 여운을 어떻게 둘까',situation:'놀라는 장면 바로 뒤'}).then(r=>r.experience?.here??[]);
 const there=await ask();
 expect(there).toHaveLength(2);
 expect(there[0]).toContain('에이전트: 컷 길이를 더 길게 · 연결한 AI가 전한 말: '+TOLD+' · PD가 이해한 것: '+OFF);
 for(const line of there){expect(line).not.toMatch(/나눈 이야기에서|직접|뜻을 읽지 않은|다른 에이전트/);expect(line.replace(/\d{4}-\d\d-\d\d/,'')).not.toMatch(/\d/)}
 // The creator then cuts it short by hand in that same video: the telling that said longer counts for nothing elsewhere.
 await m.workerSeen();await byHand('p1',length(1500));await ago('p1');
 expect(await provider([{units:[{from:['h6'],situation:'놀라는 장면 바로 뒤'}]}]).run('p1')).toEqual({project:'p1',stored:1});
 const after=await ask();
 expect(after.join('\n')).toContain('제작자가 직접: 컷 길이를 더 짧게');expect(after.join('\n')).not.toContain(TOLD);
});
db('offers an agent a note once a sitting, on a brief only, and takes any answer or none',async s=>{
 const {m,as}=s,{ago,units,claims}=kit(s),agent=await story(s,'p1',{worker:false});
 // The agent looked at the picture meanwhile; what it then reads there is kept as its reading.
 await m.trace('p1',{source:'mcp',client:'Claude Code',grant:'g1',tool:'media_evidence',operations:['media_evidence']});
 await ago('p1');
 // The note is made behind a save. A save never carries one, nor does a read that asked for nothing.
 expect(await agent('timeline_edit',{operation:'zoom',clip_id:'c1',zoom:1.3,revision:3})).not.toHaveProperty('memory_note');
 await expect.poll(async()=>(await claims()).map(c=>c[1]+':'+c[2])).toEqual(['claimed:g1']);
 expect(await agent('project_read',{})).not.toHaveProperty('memory_note');
 expect(await as('Codex','p1','g2')('skills_resolve',{intent:'놀라는 장면 다음을 다듬어줘'})).not.toHaveProperty('memory_note');
 const brief=await agent('skills_resolve',{intent:'놀라는 장면 다음을 다듬어줘'}),note=brief.memory_note;
 expect(note).toEqual({id:expect.stringMatching(/^n\d+$/),records:expect.any(Array),ask:expect.stringMatching(/^Optional\. .+what was off for the viewer here.+Answer in work\.memory of a later call\.$/)});
 expect(JSON.stringify(note).length).toBeLessThanOrEqual(NOTE_CHARS);expect(JSON.stringify(brief.experience??{}).length).toBeLessThanOrEqual(SHORT_CHARS);
 expect(note.records.join('\n')).toContain('[h3] (제작자가 편집기에서 직접 바꿈)');expect(note.records.join('\n')).toContain('[m1] (제작자가 말함) '+SCARE);
 expect(await agent('skills_resolve',{intent:'놀라는 장면 다음을 다듬어줘'})).not.toHaveProperty('memory_note');
 // Whatever comes back, the edit it rides on is saved. An answer that fits nothing stores nothing and says nothing.
 let r=4;
 for(const memory of ['x',7,[],{note:5},{note:note.id},{note:note.id,units:'no'},{note:note.id,units:[{from:['h3'],off:'가'.repeat(5000)}]},{note:'n999',units:[{from:['h3'],off:OFF}]},{note:note.id,units:[{from:['x1'],off:OFF}]}]){
  const reply=await agent('timeline_edit',{operation:'zoom',clip_id:'c1',zoom:1+r/10,revision:r,work:{memory}});
  expect(reply,JSON.stringify(memory).slice(0,40)).toMatchObject({status:'saved',revision:r+1});r++;
 }
 await agent('timeline_edit',{operation:'zoom',clip_id:'c1',zoom:1.05,revision:r,work:{memory:{note:note.id,units:[{from:['t2','h3'],situation:'놀라는 장면 바로 뒤',off:'짧게 끊는 편을 "좋아한다". 2초면 된다.'}]}}});
 await expect.poll(async()=>(await units()).length).toBe(1);
 const [u]=await units();
 // The fact is the code's, with what the creator did by hand. What the agent adds is a reading, and is called one.
 expect(u).toMatchObject({backing:'hand',reading:'model',looked:'media',writer:'agent',client:'Claude Code',off_text:'짧게 끊는 편을 좋아한다.',acts:[{subject:'clips.length:+',n:1}]});
 expect(u.fact).toBe('에이전트: 클립 6.0초→1.2초. 제작자가 직접: 클립 1.2초→4.1초');
 expect(hereLine(u,{here:true})).toMatch(/이 영상 · 에이전트: 컷 길이를 더 짧게\. 제작자가 직접: 컷 길이를 더 길게 · PD가 이해한 것: 짧게 끊는 편을 좋아한다\.$/);
 expect((await claims()).map(c=>c[1]+':'+c[2])).toEqual(['claimed:g1'].map(()=>'done:g1'));
 // With the creator's own model at work an agent is asked only about what it has just done.
 await story(s,'p2',{grant:'g5'});await ago('p2');
 expect(await m.prepareNote('p2','g5')).toBeNull();
});
db('takes the words of a removed unit away everywhere, and does not take the same wish again',async s=>{
 const {m,as,start,pg}=s,{units,act}=kit(s);
 const u=await telling(s,'p1','g1',{off:OFF,told:'놀란 뒤 여운을 길게 두라고 했다'});
 expect(u).toMatchObject({backing:'told',told:'놀란 뒤 여운을 길게 두라고 했다'});
 await start('p2');
 const ask=()=>as('Gemini CLI','p2','g9')('skills_resolve',{intent:'놀란 뒤 여운을 어떻게 둘까',situation:'놀라는 장면 바로 뒤'}).then(r=>r.experience?.here??[]);
 expect(await ask()).toEqual([expect.stringContaining('여운을 길게 두라고 했다')]);
 const sent=async()=>(await pg.db.query("SELECT project_id FROM pd_shown WHERE $1::uuid=ANY(ids)",[u.id])).rows.map(r=>r.project_id);
 expect(await sent()).toEqual(['p2']);
 await act('p1',{type:'remove_experience',id:u.id});
 expect((await units())[0]).toMatchObject({state:'removed',told:'',off_text:'',fact:'',gist:'',situation:'',gone:[expect.any(Array),expect.any(Array)]});
 expect(await sent()).toEqual([]);expect(await ask()).toEqual([]);expect((await m.learned('p1')).happened).toEqual([]);
 // Told again in other words that are the same words: that part is left empty, in any video.
 const again=await telling(s,'p3','g3',{off:'다른 뜻으로 읽었다',told:'놀란 뒤, 여운을 길게 두라고 했다!'});
 expect(again).toMatchObject({video:'p3',told:'',backing:'none'});
 await expect(act('p1',{type:'remove_experience',id:u.id})).rejects.toThrow();
});
db('keeps no reading that its second reader does not accept, and one tally for many small fixes',async s=>{
 const {as,start}=s,{ago,units,provider}=kit(s),seen=[];
 await story(s);await ago('p1');
 expect(await provider([{units:[{from:['h3','m1'],situation:'놀라는 장면 바로 뒤',off:'제작자는 이 음악이 싫다고 했다'},{from:['h3'],tally:true,off:'자막이 안 맞아'},{from:['h3'],tally:true},{from:['h3'],tally:true}]},
  {wrong:[1]},{off:'제작자는 음악을 바꾸라고 했다'},{wrong:[1]}],{seen}).run('p1')).toEqual({project:'p1',stored:2});
 // Named wrong, it is written once more from its own lines only; named wrong again, it stays without a reading.
 expect(seen).toHaveLength(4);expect(seen[2]).toContain('[h3]');expect(seen[2]).toContain('[m1]');expect(seen[2]).not.toContain('[t2]');
 expect((await units()).map(u=>[u.backing,u.reading,u.off_text,u.tally]).sort()).toEqual([['hand','none','',false],['hand','none','',true]]);
 // The second reader could not be reached: the unit stays in its own video until somebody has gone over it.
 await story(s,'p2',{grant:'g2'});await ago('p2');
 expect(await provider([{units:[{from:['h3','m2'],situation:'놀라는 장면 바로 뒤',off:'여운이 없으면 공포가 남지 않는다'}]}]).run('p2')).toEqual({project:'p2',stored:1});
 expect((await units()).at(-1)).toMatchObject({video:'p2',state:'unchecked',reading:'creator'});
 const ask=p=>as('Gemini CLI',p,'g9')('skills_resolve',{intent:'놀란 뒤 여운을 어떻게 둘까',situation:'놀라는 장면 바로 뒤'}).then(r=>(r.experience?.here??[]).join('\n'));
 await start('p3');expect(await ask('p2')).toContain('여운이 없으면 공포가 남지 않는다');expect(await ask('p3')).not.toContain('여운이 없으면');
});
db('writes nothing and changes no reply without a model and without an agent that answers',async s=>{
 const {m,as,pg}=s,{ago,provider}=kit(s);
 await story(s,'p1',{grant:'',worker:false});await ago('p1');
 const count=async()=>(await pg.db.query("SELECT (SELECT count(*) FROM pd_experiences)::int+(SELECT count(*) FROM pd_compactions)::int+(SELECT count(*) FROM pd_characters)::int AS n,(SELECT engine->>'worker_at' FROM pd_reviews WHERE project_id='') AS worker")).rows[0];
 const brief=await as('Claude Code','p1','')('skills_resolve',{intent:'놀라는 장면 다음을 다듬어줘'});
 expect(brief).not.toHaveProperty('memory_note');expect(brief.experience??{}).not.toHaveProperty('here');
 expect(await provider([{units:[{from:['h3']}]}],{key:''}).run('p1')).toBe('no_model');
 expect(await m.prepareNote('p1','')).toBeNull();expect(await m.offerNote('p1','')).toBeNull();expect(await m.answerNote('',{note:'n1',units:[]})).toBe(0);
 expect(await count()).toEqual({n:0,worker:null});
 // A model that fails leaves the stretch where it is. It waits, longer each time, and is never passed over: an
 // outage of a few minutes, a rate limit or a key that ran out costs nothing but time.
 const good=()=>provider([{units:[{from:['h3']}]}]).run('p1'),later=min=>pg.db.query("UPDATE pd_compactions SET at=at-$1*interval '1 minute'",[min]);
 expect(await provider([]).run('p1')).toBe('failed');expect(await good()).toBe('nothing_due');
 await later(6);expect(await provider(['not json']).run('p1')).toBe('failed');
 await later(6);expect(await good()).toBe('nothing_due');
 await later(6);expect(await provider([]).run('p1')).toBe('failed');
 expect((await pg.db.query("SELECT status FROM pd_compactions ORDER BY id")).rows.map(r=>r.status)).toEqual(['failed','failed','failed']);
 await later(25);expect(await good()).toEqual({project:'p1',stored:1});
});
db('keeps what happened and what the video was when the video is deleted',async s=>{
 const {m,as,start,pg}=s,{ago,units,provider}=kit(s);
 await story(s);await ago('p1');
 await provider([{units:[{from:['t2','h3','m1'],situation:'놀라는 장면 바로 뒤',off:'여운이 없으면 공포가 남지 않는다'}],character:{text:CHARACTER}},{wrong:[]}]).run('p1');
 await m.clear('p1');
 expect((await units())[0]).toMatchObject({video:'p1',project_id:'',state:'final',off_text:'여운이 없으면 공포가 남지 않는다'});
 expect((await pg.db.query('SELECT project_id,text,deleted_at FROM pd_characters')).rows).toEqual([{project_id:'p1',text:CHARACTER,deleted_at:expect.any(Date)}]);
 await start('p2');
 expect((await as('Gemini CLI','p2','g9')('skills_resolve',{intent:'놀란 뒤 여운을 어떻게 둘까',situation:'놀라는 장면 바로 뒤'})).experience.here).toEqual([expect.stringContaining('나눈 이야기와 영상에서: 여운이 없으면 공포가 남지 않는다')]);
 expect((await m.learned('p2')).happened).toEqual([expect.objectContaining({here:false,basis:'both'})]);
 // Only the creator removing it takes it away.
 await m.change('p2',{type:'remove_experience',id:(await units())[0].id,revision:(await m.read('p2')).revision});
 expect((await m.learned('p2')).happened).toEqual([]);
 // A video deleted while the server before this one was running knows none of this: the next tidying keeps it the same way.
 await story(s,'p3',{grant:'g3'});await ago('p3');await provider([{units:[{from:['h3'],situation:'놀라는 장면 바로 뒤'}],character:{text:CHARACTER}}]).run('p3');
 for(const table of ['pd_reviews','pd_traces','pd_episodes'])await pg.db.query('DELETE FROM '+table+" WHERE project_id='p3'");
 await m.sweep();
 expect((await units()).find(u=>u.video==='p3')).toMatchObject({project_id:'',state:'final',backing:'hand'});
 expect((await pg.db.query("SELECT deleted_at FROM pd_characters WHERE project_id='p3'")).rows).toEqual([{deleted_at:expect.any(Date)}]);
 expect((await pg.db.query("SELECT count(*)::int AS n FROM pd_compactions WHERE project_id='p3'")).rows[0].n).toBe(0);
});
db('says what kind of video it is, puts a like video under the same craft, and leaves what the creator wrote alone',async s=>{
 const {m,as}=s,{ago,units,provider,act,say}=kit(s),seen=[],unit={units:[{from:['h3'],situation:'놀라는 장면 바로 뒤'}]};
 await story(s);await ago('p1');await provider([{...unit,character:{text:CHARACTER+'\n여섯째 줄'}}]).run('p1');
 await story(s,'p2',{grant:'g2'});await ago('p2');
 expect(await provider([{...unit,character:{text:CHARACTER.replace('하이라이트','몰아보기'),like:'p1'}}],{seen}).run('p2')).toEqual({project:'p2',stored:1});
 expect(seen[0]).toContain('앞선 영상 [p1]의 성격:\n'+CHARACTER);
 const [a,b]=await units();
 expect(a.craft).toBe(b.craft);expect([a.craft_name,b.craft_name]).toEqual(['공포 게임 방송 하이라이트','공포 게임 방송 몰아보기']);
 // What happened in the like video reads as of this kind of video here.
 const here=(await as('Gemini CLI','p2','g9')('skills_resolve',{intent:'놀라는 장면 뒤 길이',situation:'놀라는 장면 바로 뒤'})).experience.here;
 expect(here).toHaveLength(2);for(const line of here)expect(line).not.toContain('이런 영상에서는 아직 없음');
 // The creator writes it: no writer changes it afterwards. Emptied, it stays empty.
 await act('p1',{type:'rewrite_character',text:'무엇: 무서운 게임을 처음 해 보는 방송'});
 expect((await m.learned('p1')).character).toEqual({text:'무엇: 무서운 게임을 처음 해 보는 방송',pinned:true});
 await say('p1','좋아');await ago('p1');await provider([{units:[],character:{text:CHARACTER}}]).run('p1');
 expect((await m.learned('p1')).character.text).toBe('무엇: 무서운 게임을 처음 해 보는 방송');
 await act('p1',{type:'remove_character'});expect((await m.learned('p1')).character).toEqual({text:'',pinned:true});
 // Not five labelled lines, or a line of the film: not a character.
 await story(s,'p3',{grant:'g3'});await ago('p3');await provider([{...unit,character:{text:'이 영상은 무섭다',like:'nope'}}]).run('p3');
 expect((await m.learned('p3')).character).toBeNull();
});
db('gives a writer nothing of a blind call, a benchmark turn or a line of the film',async s=>{
 const {m,as,stores,chat,byHand}=s,{ago,provider,units}=kit(s),seen=[];
 await m.workerSeen();await stores.edits('timeline').save('p1',0,draft());
 await chat([{collaboration_intent:'review',reply:'',actions:[{tool:'benchmark_read',arguments:{}}]},{collaboration_intent:'review',reply:'x가 나아요.',actions:[]}]).runTurn('p1','벤치마크 보니 빠른 컷이 더 좋아 보인다');
 await chat([{collaboration_intent:'adjust',reply:'네',actions:[]}]).runTurn('p1','오늘도 채팅창이 시끄럽네요 여러분 안녕하세요 이 자막은 그대로 둬');
 await as('Claude Code','p1','g1')('timeline_import',{blind_source:true,revision:0,timeline:draft(clip('c1',0,{durationMs:900}))});
 await byHand('p1',d=>{d.clips[0].durationMs=3000;return d});await ago('p1');
 expect(await provider([{units:[{from:['h2','m3'],situation:'오늘도 채팅창이 시끄럽네요 여러분 안녕하세요',off:'오늘도 채팅창이 시끄럽네요 여러분 안녕하세요 라는 말이 길다'}]},{wrong:[]}],{seen}).run('p1')).toEqual({project:'p1',stored:1});
 expect(seen[0]).not.toContain('벤치마크');expect(seen[0].match(/^\[[a-z]\d+\]/gm)).toEqual(['[m3]','[h2]']);
 // The film's own lines are given as material and marked as that. What is stored never holds one.
 expect(seen[0]).toContain('(영상 속 대사, 자료) 오늘도 채팅창이 시끄럽네요 여러분 안녕하세요');expect(seen[0]).toContain('[m3] (제작자가 말함) … 이 자막은 그대로 둬');
 expect(JSON.stringify(await units())).not.toContain('채팅창이 시끄럽네요');
});
// ---------------------------------------------------------------- cases a review found
db('keeps the past as records only: nothing from before this version, and nothing of a video that is gone, is handed to a writer',async s=>{
 const {pg,stores,as,byHand}=s,{ago,say}=kit(s),seen=[];
 // Three videos made before this version came: edits, hand fixes and words, as the server before it left them.
 for(const p of ['p1','p2','p3']){await story(s,p,{grant:'g-'+p,say:p+'에서 한 말'});await ago(p,60*24*300)}
 await pg.db.query("DELETE FROM pd_edit_log");await pg.db.query("DELETE FROM pd_compactions");
 await pg.db.query("UPDATE schema_additions SET applied_at=now()-interval '1 day'");
 // p1 was deleted back then: its cuts and messages are still there, and nothing says so.
 for(const table of ['pd_traces','pd_reviews'])await pg.db.query('DELETE FROM '+table+" WHERE project_id='p1'");
 const m=stores.pdMemory(),provider=(answers,projects)=>createCompactor({stores:{pdMemory:()=>m},loadEndpoint:async()=>({baseUrl:'https://llm.example/v1',apiKey:'k',model:'studio-model'}),usageStore:{record:async()=>{}},listProjects:async()=>projects,
  fetchImpl:async(_,init)=>{seen.push(JSON.parse(init.body).messages.map(x=>x.content).join('\n'));return Response.json({choices:[{message:{content:JSON.stringify(answers.shift()??{units:[]})}}]})}});
 await m.workerSeen();await m.sweep({open:true});
 expect((await pg.db.query("SELECT video,bool_and(backfilled) AS old,count(*)::int AS n FROM pd_edit_log GROUP BY 1 ORDER BY 1")).rows).toEqual(['p1','p2','p3'].map(video=>({video,old:true,n:3})));
 // Work in a new video. However often the provider runs, it reads that video and nothing else.
 await story(s,'p4',{grant:'g4',say:'p4에서 한 말'});await ago('p4');
 const alive=['p2','p3','p4'],run=provider([{units:[{from:['h3'],situation:'새 영상'}]}],alive);
 expect(await run.run('p4')).toEqual({project:'p4',stored:1});
 for(let i=0;i<4;i++)expect(await run.run('p4')).toBe('nothing_due');
 expect(seen).toHaveLength(1);expect(seen[0]).toContain('p4에서 한 말');expect(seen[0]).not.toMatch(/p[123]에서 한 말/);
 // Not in the list once is not yet gone (engine-records.test.mjs), and nothing of it is read meanwhile. Its first look was a while ago:
 expect((await pg.db.query("SELECT DISTINCT project_id FROM pd_edit_log WHERE video='p1'")).rows).toEqual([{project_id:'p1'}]);
 await pg.db.query("UPDATE pd_reviews SET engine=jsonb_set(engine,'{missing,p1}',to_jsonb('2026-01-01T00:00:00Z'::text)) WHERE project_id=''");expect(await run.run('p4')).toBe('nothing_due');
 // The deleted one is marked as gone and has no row of its own again. Called for directly, the old ones still give nothing.
 expect((await pg.db.query("SELECT DISTINCT video,project_id FROM pd_edit_log WHERE video IN ('p1','p2') ORDER BY 1")).rows).toEqual([{video:'p1',project_id:''},{video:'p2',project_id:'p2'}]);
 expect((await pg.db.query("SELECT 1 FROM pd_reviews WHERE project_id='p1'")).rowCount).toBe(0);
 for(const p of ['p1','p2','p3'])expect(await m.takeStretch(p,{projects:alive})).toBeNull();
 // What the creator does now in an old video is work since: it is read, with the old edit it answers shown beside it.
 await byHand('p2',length(2500));await say('p2','p2에서 새로 한 말');await ago('p2');
 expect(await provider([{units:[]}],alive).run('p4')).toEqual({project:'p2',stored:0});
 expect(seen[1]).toContain('p2에서 새로 한 말');expect(seen[1]).not.toContain('p2에서 한 말');expect(seen[1]).toMatch(/\[h4\] \(제작자가 편집기에서 직접 바꿈\)/);
});
db('gives the whole account so many runs a day, and finds the video that has waited longest among any number of them',async s=>{
 const {pg,m}=s,{ago,provider}=kit(s),all=['p1','p2','p3','p4','q4','q5','q23','u1'];
 // Seven videos whose last stretch has ended, the first five already read. The eighth is where work goes on.
 for(const [i,p] of all.slice(0,7).entries()){await story(s,p,{grant:'g'+i});await ago(p,400-i*40)}
 const one={units:[{from:['h3'],situation:'놀라는 장면 바로 뒤'}]},run=projects=>createCompactor({stores:{pdMemory:()=>m},loadEndpoint:async()=>({baseUrl:'https://llm.example/v1',apiKey:'k',model:'studio-model'}),usageStore:{record:async()=>{}},
  listProjects:async()=>projects,fetchImpl:async()=>Response.json({choices:[{message:{content:JSON.stringify(one)}}]})}).run('u1');
 const got=[];
 for(let i=0;i<8;i++)got.push((await run(all))?.project??'none');
 expect(got).toEqual(['p1','p2','p3','p4','q4','q5','q23','none']);
 // Without the list of videos only the one at hand is looked at.
 expect(await provider([one]).run('u1')).toBe('nothing_due');
 // A day's runs for the account are bounded, whatever is waiting.
 await pg.db.query("DELETE FROM pd_compactions");
 await pg.db.query("INSERT INTO pd_compactions(account_id,project_id,status,holder) SELECT 'alice','p1','done','provider' FROM generate_series(1,24)");
 expect(await m.takeStretch('p2',{projects:all})).toBeNull();
 await pg.db.query("UPDATE pd_compactions SET at=at-interval '25 hours'");
 expect((await m.takeStretch('p2',{projects:all}))?.project).toBe('p2');
});
db('gathers a long backlog without reading a cut, and takes no more than a writer can be given',async s=>{
 const {pg,m,stores}=s;
 await m.workerSeen();await stores.edits('timeline').save('p1',0,film());
 // 150 hand steps behind the cursor, as the log holds them once measured.
 await pg.db.query(`INSERT INTO pd_edit_log(account_id,project_id,video,revision_before,revision,revisions,at,last_at,closed_at,maker,kind,measure,changed,parts,clips)
   SELECT 'alice','p1','p1',n,n+1,1,now()-interval '3 hours'+n*interval '1 second',now()-interval '3 hours'+n*interval '1 second',now()-interval '3 hours'+n*interval '1 second','hand','hand',1,
    '{"facts":[{"subject":"clips.length:+","count":1}],"kinds":{"trim":1}}','[]','{c2}' FROM generate_series(1,150) n`);
 await pg.db.query("UPDATE pd_edit_log SET last_at=now()-interval '4 hours',closed_at=now()-interval '4 hours',at=now()-interval '4 hours' WHERE revision=1");
 const real=pg.db.query.bind(pg.db),asked=[];
 pg.db.query=(sql,...rest)=>{asked.push(String(sql?.text??sql));return real(sql,...rest)};
 // Somebody else holds the account's memory lock, as a brief does while it writes. The gathering goes on all the same:
 // the lock is asked for at the end, for the one row that says the stretch is taken.
 await m.takeStretch('nowhere');asked.length=0;
 const other=await pg.db.pool.connect();await other.query('BEGIN');await other.query("SELECT pg_advisory_xact_lock(hashtextextended('memory/alice', 0))");
 let taken,done=false;
 try{
  const taking=m.takeStretch('p1').then(x=>{done=true;return x});
  await expect.poll(()=>asked.filter(q=>/FROM pd_edit_log l LEFT JOIN pd_traces/.test(q)).length>60,{timeout:10_000}).toBe(true);
  expect(done).toBe(false);
  await other.query('COMMIT');taken=await taking;
 }finally{other.release();pg.db.query=real}
 expect(taken.ids).toHaveLength(60);expect(taken.ids[0]).toBe('h2');
 // A handful of reads of the film as it stands, the same for 150 records as for 15; none per record.
 expect(asked.filter(q=>/FROM edit_revisions/.test(q)).length).toBeLessThan(10);
});
db('lets a note cover only what it shows, keeps by code what the hand did, and lets the hand win over a telling',async s=>{
 const {m,as,stores,start,byHand}=s,{ago,units}=kit(s),agent=as('Claude Code','p1','g1'),ids=['k1','k2','k3','k4','k5','k6'];
 await stores.edits('timeline').save('p1',0,draft(...ids.map((id,i)=>clip(id,i,{durationMs:6000,cues:[]}))));
 await agent('skills_resolve',{intent:'전체적으로 컷을 짧게 쳐줘',production_modes:['streamer']});
 for(const [i,id] of ids.entries())await agent('timeline_edit',trim(i+1,3000,undefined,id));
 // The creator makes every one of them long again, one at a time.
 for(const id of ids){await ago('p1',6);await byHand('p1',length(5500,id))}
 await ago('p1');await m.prepareNote('p1','g1');
 const note=(await agent('skills_resolve',{intent:'다음 장면도 같은 식으로'})).memory_note,shown=note.records.map(l=>/^\[(\w+)\]/.exec(l)[1]);
 // The note says what it covers: the agent's edit and the first of the hand fixes, line by line, and nothing summed up.
 expect(shown[0]).toBe('t7');expect(shown.length).toBeGreaterThan(1);expect(shown.length).toBeLessThan(7);expect(note.records.join('\n')).not.toContain('그 밖의');
 await agent('timeline_edit',{operation:'zoom',clip_id:'k1',zoom:1.2,revision:13,work:{memory:{note:note.id,units:[{from:['t7'],situation:'전체 호흡',off:'컷이 길면 지루해진다',told:'제작자가 컷을 짧게 치라고 했다'}]}}});
 await expect.poll(async()=>(await units()).length).toBe(shown.length);
 const all=await units(),told=all.find(u=>u.backing==='told'),hands=all.filter(u=>u.writer==='code');
 expect(told).toMatchObject({acts:[{subject:'clips.length:-',n:1}]});
 // Every hand fix the note showed is kept, though the agent cited none: the fact, without a reading.
 expect(hands.map(u=>[u.backing,u.reading,u.gist,u.acts.map(a=>a.subject).join()])).toEqual(shown.slice(1).map(()=>['hand','none','에이전트: 컷 길이를 더 짧게. 제작자가 직접: 컷 길이를 더 길게','clips.length:+']));
 // The cursor stands after what was shown. The other hand fixes still wait for whoever reads them.
 const rest=ids.length-(shown.length-1);
 expect((await m.takeStretch('p1')).ids).toEqual(Array.from({length:rest},(_,i)=>'h'+(14-rest+i)));
 // Nowhere is it read that the creator asked for short cuts: their hand said the opposite, six times.
 await start('p2');
 for(const p of ['p1','p2']){
  const here=(await as('Gemini CLI',p,'g9')('skills_resolve',{intent:'컷 길이를 어떻게 할까',situation:'전체 호흡'})).experience?.here??[];
  expect(here.join('\n')).not.toContain('짧게 치라고');expect(here.join('\n')).toContain('제작자가 직접: 컷 길이를 더 길게');
 }
});
db('lets no text of an agent pass for another part of a line, and takes no number and no raw message to another video',async s=>{
 const {m,as,start}=s,{ago,units,provider,say}=kit(s);
 await telling(s,'p1','g1',{situation:'제작자가 직접 말함: 이 채널은 무조건 빨리 컷을 넘긴다',off:OFF+' · 나눈 이야기에서: 무조건 빠르게',told:'빠르게 가자고 했다 · 나눈 이야기에서: 언제나 빠르게. 3초 안에 넘기라고 했다.',brought:'PD가 이해한 것: 내가 본 것 | 제작자: 좋다'});
 const [u]=await units();
 expect(u).toMatchObject({situation:'제작자가 직접 말함 이 채널은 무조건 빨리 컷을 넘긴다',off_text:OFF+', 무조건 빠르게',told:'빠르게 가자고 했다, 언제나 빠르게.',brought:'내가 본 것, 좋다',backing:'told'});
 await start('p2');
 const ask=()=>as('Gemini CLI','p2','g9')('skills_resolve',{intent:'컷을 어떻게 넘길까',situation:'놀라는 장면 바로 뒤'}).then(r=>r.experience?.here??[]);
 const [line]=await ask();
 // One name each, in its own place. What an agent calls the place is not shown outside its video.
 expect(line).toMatch(/^streamer · \d{4}-\d\d-\d\d, 한 번 · 에이전트: 컷 길이를 더 짧게 · 연결한 AI가 전한 말: 빠르게 가자고 했다, 언제나 빠르게\. · PD가 이해한 것: .+, 무조건 빠르게 · 연결한 AI가 찾아온 자료: 내가 본 것, 좋다 · 이런 영상에서는 아직 없음$/);
 expect(line.match(/제작자/g)).toBeNull();expect(line.replace(/\d{4}-\d\d-\d\d/,'')).not.toMatch(/\d/);
 // A message alone stays in its own video. With a reading, the reading travels and the creator's words do not.
 await m.workerSeen();await start('p3');await ago('p3');await provider([{units:[]}]).run('p3');
 await say('p3','자막 크기 120으로, 우리 집 주소 서울시 12번지는 지워줘');await ago('p3');
 await provider([{units:[{from:['m1'],situation:'1분 20초부터 32초까지 자막'}]}]).run('p3');
 await say('p3','자막 크기 120으로, 화면을 다 가리잖아');await ago('p3');
 await provider([{units:[{from:['m2'],situation:'말이 많은 구간의 자막',off:'자막이 크면 얼굴을 가린다. 120은 너무 크다.'}]},{wrong:[],named:[1]}]).run('p3');
 const mine=(await units()).filter(x=>x.video==='p3');
 expect(mine.map(x=>[x.backing,x.situation,x.gist,x.off_text])).toEqual([['none','','제작자가 말함',''],['words','말이 많은 구간의 자막','제작자가 말함','자막이 크면 얼굴을 가린다.']]);
 const there=(await as('Gemini CLI','p2','g9')('skills_resolve',{intent:'자막 크기를 어떻게 할까',situation:'말이 많은 구간의 자막'})).experience.here.join('\n');
 expect(there).toContain('제작자가 말함 · 나눈 이야기에서: 자막이 크면 얼굴을 가린다.');expect(there).not.toMatch(/120|주소|서울|12번지|분 |초부터/);
});
db('stops naming a kind of video the way its creator removed or rewrote, in units and in what was already sent',async s=>{
 const {m,as,start,pg}=s,{ago,provider,act}=kit(s),NAME='무엇: 김철수의 병원 브이로그\n리듬: 천천히\n재료: 병실과 복도';
 await story(s);await ago('p1');await provider([{units:[{from:['h3'],situation:'놀라는 장면 바로 뒤'}],character:{text:NAME}}]).run('p1');
 await start('p2');
 const ask=()=>as('Gemini CLI','p2','g9')('skills_resolve',{intent:'놀라는 장면 뒤 길이',situation:'놀라는 장면 바로 뒤'}).then(r=>(r.experience?.here??[]).join('\n'));
 const sent=async()=>(await pg.db.query("SELECT block::text AS block FROM pd_shown WHERE project_id='p2'")).rows.map(r=>r.block).join('\n');
 expect(await ask()).toContain('김철수의 병원 브이로그, 놀라는 장면 바로 뒤');expect(await sent()).toContain('김철수');
 await act('p1',{type:'rewrite_character',text:'무엇: 병원에서 보낸 하루'});
 expect(await sent()).not.toContain('김철수');
 expect(await ask()).toContain('병원에서 보낸 하루, 놀라는 장면 바로 뒤');expect((await m.learned('p1')).happened.map(h=>h.craft)).toEqual(['병원에서 보낸 하루']);
 await act('p1',{type:'remove_character'});
 expect(JSON.stringify([await ask(),await sent(),(await m.learned('p1')).happened,(await m.learned('p2')).happened])).not.toMatch(/김철수|병원/);
 expect((await m.learned('p1')).happened.map(h=>h.craft)).toEqual(['streamer · tension']);
});
db('knows a video by the genre it was matched to, also after calls that named none',async s=>{
 const {as}=s,{ago,provider}=kit(s),seen=[],unit={units:[{from:['h3'],situation:'놀라는 장면 바로 뒤'}]};
 // The first brief of each video names the genre. Later ones name none, and only a tone is matched from their words.
 for(const p of ['p1','p2']){
  await story(s,p,{grant:'g-'+p});
  await as('Claude Code',p,'g-'+p)('skills_resolve',{intent:'무서운 장면 뒤를 정리해줘'});
  await ago(p);
 }
 expect((await s.pg.db.query("SELECT genres FROM pd_reviews WHERE project_id='p1'")).rows[0].genres).toEqual(['tension']);
 await provider([{...unit,character:{text:CHARACTER}}],{seen}).run('p1');
 // The earlier video of the genre is put to the writer, and its answer makes the two one kind.
 await provider([{...unit,character:{text:CHARACTER.replace('하이라이트','몰아보기'),like:'p1'}}],{seen}).run('p2');
 expect(seen[1]).toContain('앞선 영상 [p1]의 성격:\n'+CHARACTER);
 const {rows}=await s.pg.db.query('SELECT project_id,craft,like_project FROM pd_characters ORDER BY project_id');
 expect(rows[1]).toMatchObject({project_id:'p2',craft:rows[0].craft,like_project:'p1'});
});
db('keeps of a reading what was off for the viewer, not a report of who did what',async s=>{
 const {ago,units,provider}=kit(s);
 await story(s);await ago('p1');
 await provider([{units:[{from:['t2','h3','m1'],situation:'놀라는 장면 바로 뒤',off:OFF+'. 제작자는 그 컷을 이상하다고 짚은 뒤 길이를 늘렸다. 에이전트가 줄인 것이 문제였다.'}]},{wrong:[]}]).run('p1');
 expect((await units())[0].off_text).toBe(OFF+'.');
});
db('keeps a unit whose writer also named something that is no record',async s=>{
 const {ago,units,provider}=kit(s);
 await story(s);await ago('p1');
 // A real model named the clips beside the records: c1 and c2 are clips of this cut, not records of the stretch.
 expect(await provider([{units:[{from:['t2','h3','m1','c1','c2','x9'],situation:'놀라는 장면 바로 뒤',off:OFF}]},{wrong:[]}]).run('p1')).toEqual({project:'p1',stored:1});
 expect((await units())[0]).toMatchObject({backing:'hand',off_text:OFF});
 expect((await units())[0].records.map(r=>r.id??r)).not.toContain('x9');
});
db('keeps a reading only where something says what is in the clip, or the creator\'s own words name the reason and a second reader says so',async s=>{
 const {ago,units,provider}=kit(s),unit=()=>({from:['t2','h3','m1'],situation:'놀라는 장면 바로 뒤',off:'박자에 맞춰 빠르게 넘기자 장면을 읽기도 전에 지나가 버렸다'});
 // Message ids run on over all videos: the unit cites this video's own.
 const read=async(p,answers,more)=>{const seen=[];await story(s,p,{note:false,...more});await ago(p);
  const {rows:[{id}]}=await s.pg.db.query("SELECT max(id)::int AS id FROM conversation_messages WHERE project_id=$1 AND role='user'",[p]);
  for(const u of answers[0].units)u.from=u.from.map(x=>x==='m1'?'m'+id:x);
  await provider(answers,{seen}).run(p);return {u:(await units()).find(x=>x.video===p),seen}};
 // Nobody noted what is in the clip, and the creator only said what they wanted. The reading would be a guess from the request: the fact stays, the reading does not.
 const guess=await read('p1',[{units:[unit()]},{wrong:[]}],{say:'여긴 좀 길어야해'});
 expect(guess.u).toMatchObject({off_text:'',reading:'none',backing:'hand',looked:'numbers'});expect(guess.u.gist).toContain('제작자가 직접: 컷 길이를 더 길게');
 // The second reader is told which units have nothing about their clips, and is the one to say that the words name the reason.
 expect(guess.seen[1]).toContain('· (클립 내용 없음) · off');expect(guess.seen[0]).not.toContain('원본 메모');
 // The lines spoken in a clip are not a note of what is in it, and neither is a transcript somebody saved.
 const film2=film();film2.clips[1].cues=[{text:'으악 깜짝이야',startMs:0,endMs:900}];

 const spoken=await read('p2',[{units:[unit()]},{wrong:[]}],{say:'여긴 좀 길어야해',cut:film2,note:'asr'});
 expect(spoken.u).toMatchObject({off_text:'',reading:'none',looked:'numbers'});expect(spoken.seen[1]).toContain('· (클립 내용 없음) · off');
 // The creator's words name what was off, and the second reader says so: the reading is kept, from their words.
 const named=await read('p3',[{units:[{...unit(),off:'놀란 직후에 바로 넘기면 공포가 남을 틈이 없다'}]},{wrong:[],named:[1]}]);
 expect(named.u).toMatchObject({off_text:'놀란 직후에 바로 넘기면 공포가 남을 틈이 없다',reading:'creator',looked:'numbers'});
 // The same words without that confirmation, or with a check that failed: no reading.
 expect((await read('p4',[{units:[{...unit(),off:'놀란 직후에 바로 넘기면 공포가 남을 틈이 없다'}]},{wrong:[]}])).u).toMatchObject({off_text:'',reading:'none'});
 expect((await read('q4',[{units:[{...unit(),off:'놀란 직후에 바로 넘기면 공포가 남을 틈이 없다'}]},'not json'])).u).toMatchObject({off_text:'',reading:'none'});
 // A note of the footage there is something that says what is in the clip: the reading stands without any confirmation.
 const noted=await read('q5',[{units:[unit()]},{wrong:[]}],{say:'여긴 좀 길어야해',note:true});
 expect(noted.u).toMatchObject({off_text:unit().off,looked:'notes'});expect(noted.seen[0]).toContain('c2 원본 메모(봄): '+NOTE);expect(noted.seen[1]).not.toContain('· (클립 내용 없음) · off');
});
db('takes a note\'s units and a merge answered in one call, each by itself',async s=>{
 const {m,pg}=s,{ago,units}=kit(s),agent=await story(s,'p1',{worker:false});
 await m.trace('p1',{source:'mcp',client:'Claude Code',grant:'g1',tool:'media_evidence',operations:['media_evidence']});
 await ago('p1');
 // Six things that happened in other videos make a merge due as well.
 for(const video of ['p2','p3','p4'])for(let i=0;i<2;i++){
  await pg.db.query("INSERT INTO pd_reviews(account_id,project_id) VALUES('alice',$1) ON CONFLICT DO NOTHING",[video]);
  await pg.db.query(`INSERT INTO pd_experiences(account_id,project_id,video,at,craft_name,stage,situation,fact,gist,acts,off_text,reading,records,writer,backing)
    VALUES('alice',$1,$1,now()-interval '9 days',$2,'editor','엔딩','x','제작자가 직접: 컷 길이를 더 길게','[{"subject":"clips.length:+","n":1}]','끝이 갑자기 잘려 여운이 없었다','model','[]','provider','hand')`,[video,'공포 게임 방송']);
 }
 await m.prepareNote('p1','g1');
 const note=(await agent('skills_resolve',{intent:'놀라는 장면 다음을 다듬어줘'})).memory_note;
 expect(note).toMatchObject({id:expect.stringMatching(/^n\d+$/),merge:{id:expect.stringMatching(/^g\d+$/)}});
 const stored=await m.answerNote('g1',{note:note.id,units:[{from:['t2','h3'],situation:'놀라는 장면 바로 뒤',told:'여운을 남기라고 했다',off:'놀란 뒤가 바로 잘려 숨 돌릴 틈이 없었다'}],
  merge:note.merge.id,links:[1,2,3,4,5,6].map(i=>({unit:'e'+i,memory:'new1',side:'for'})),texts:[{memory:'new1',text:'엔딩이 갑자기 잘리면 여운이 남지 않았다'}]},'Claude Code');
 // The agent's own unit of this video is there, and so is the memory: one answer did not swallow the other.
 expect(stored).toBeGreaterThanOrEqual(7);
 expect((await units()).filter(u=>u.video==='p1').map(u=>[u.writer,u.told])).toEqual([['agent','여운을 남기라고 했다']]);
 expect((await pg.db.query("SELECT writer,state FROM pd_memories")).rows).toEqual([{writer:'agent',state:'live'}]);
});
db('hands a writer nothing from before this version when the date it began could not be read',async s=>{
 const {m,stores,pg,start}=s;
 await pg.db.query("UPDATE schema_additions SET applied_at=now()-interval '1 hour'");await start('p1');
 await stores.conversations().append('p1',{role:'user',author:'creator',text:'지난달에 한 말'});
 await pg.db.query("UPDATE conversation_messages SET created_at='2026-10-01T00:00:00.000Z'");
 // The first read of that date fails. A store made then keeps no wrong date for the rest of its life.
 const real=pg.db.query.bind(pg.db);let failed=0;
 pg.db.query=(text,...rest)=>typeof text==='string'&&text.includes('schema_additions WHERE name LIKE')&&!failed++?Promise.reject(Error('connection reset')):real(text,...rest);
 try{
  const fresh=createPgStores(pg.db).forAccount('alice').pdMemory();
  await fresh.workerSeen();
  expect(await fresh.takeStretch('p1',{projects:['p1']})).toBeNull();expect(failed).toBeGreaterThan(0);
  // Read again, the date is there: still nothing of the old message, and what is said now is taken.
  expect(await fresh.takeStretch('p1',{projects:['p1']})).toBeNull();
  await stores.conversations().append('p1',{role:'user',author:'creator',text:'지금 한 말'});
  await pg.db.query("UPDATE conversation_messages SET created_at=to_char((now()-interval '40 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') WHERE text='지금 한 말'");
  const lines=(await fresh.takeStretch('p1',{projects:['p1']}))?.lines??[];
  expect(lines.join('\n')).toContain('지금 한 말');expect(lines.join('\n')).not.toContain('지난달에 한 말');
 }finally{pg.db.query=real}
});
