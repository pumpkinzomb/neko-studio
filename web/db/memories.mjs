// Memories: sentences that experiences with the same diagnosis stand under (memory-merge.mjs), how much each holds
// where an agent is working (memory-weight.mjs), and a few of them per role (pd_pages). A merge is prepared and
// stored in the background, by the creator's provider or, when none is there, by a connected agent that asks for the
// material. Nothing in a reply waits for it, and a read that fails is left out.
import {CLAIM,labelOf,MERGE_AT,SITTING,WORKER_FRESH} from '../compaction.mjs';
import {createGone} from './gone.mjs';
import {AGENT_GIVEN,AGENT_MEMORIES,counting,experienceLine,MEMORY_CHARS,memoryLine,leadWith,MERGE_ASK,MERGE_DAILY,MERGE_GIVEN,MERGE_MEMORIES,MERGE_READ,PAIR_NEAR,planMerge,sentence} from '../memory-merge.mjs';
import {entriesOf,rulerSlowly,sayWeight,unsettled} from '../memory-weight.mjs';
import {sheetSaid} from '../pd-collaboration.mjs';
import {actWords} from '../record-lines.mjs';
import {restsOn} from '../memory-standing.mjs';

const PAGE_LINES=6,ROLE_LINES=3,LINE=240;
const clip=(text,max)=>{const s=[...text];return s.length>max?s.slice(0,max-1).join('')+'…':text};
const day=at=>new Date(at).toISOString().slice(0,10);
/** The same text for the same lines, whatever order the database keeps their keys in. */
const same=lines=>JSON.stringify((lines??[]).map(l=>[l.memory,l.crafts,l.label,l.text,l.from,l.videos]));
/** How many memories the creator's page lists. The creator's own sentences are always among them. */
export const PAGE_MEMORIES=40;
const SAY={ko:{creator:'나눈 이야기에서',told:'연결한 AI가 전한 말',model:'PD가 이해한 것',own:'제작자가 씀',did:'제작자가 직접',agent:'연결한 AI가 정리함',except:'예외',exceptTold:'예외 (연결한 AI가 전한 말)',other:'다르게 한 적',more:' 외',of:'다음의 예외',unlike:'다음과 다르게 한 적',
  many:'여러 종류의 영상에서',from:(name,n,hand)=>`${name?name+' ':''}${n}편에서${hand>=n?' 직접':hand?`, 그중 직접 ${hand}편`:''}`,rewrote:'제작자가 직접 고쳐 씀'},
 en:{creator:'from what the creator said',told:'passed on by an agent',model:'a reading',own:'written by the creator',did:'the creator, by hand',agent:'put together by an agent',except:'exception',exceptTold:'exception (passed on by an agent)',other:'done otherwise',more:' and others',of:'an exception to',unlike:'done otherwise than',
  many:'in several kinds of video',from:(name,n,hand)=>`in ${n} ${name||''} videos${hand>=n?', by hand':hand?`, ${hand} of them by hand`:''}`.replace(/\s+/g,' '),rewrote:'rewritten by the creator'}};
const sayOf=m=>SAY[m.lang==='en'?'en':'ko'];

export function createMemories(db,account,{hold,unsend,xp,print}){
 const settings=async q=>({...(await q.query("SELECT engine FROM pd_reviews WHERE account_id=$1 AND project_id=''",[account])).rows[0]?.engine});
 // What the creator removed, whichever table it was in (gone.mjs).
 const {prints,guard}=createGone(account,print);
 /** The creator's recorded messages an experience cites, for quotes to be found in. */
 async function withSaid(q,rows){
  const ids=[...new Set(rows.flatMap(e=>(e.records??[]).map(r=>r.message).filter(Number.isSafeInteger)))];
  const by=new Map(ids.length?(await q.query("SELECT id,text,meta::jsonb AS meta FROM conversation_messages WHERE account_id=$1 AND role='user' AND id=ANY($2::bigint[])",[account,ids])).rows
   // Of a mark on the idea sheet only what the creator wrote: the line of a tap is Studio's and settles nothing.
   .map(r=>[Number(r.id),r.meta?.sheet?sheetSaid(r):r.text]):[]);
  return rows.map(e=>({...e,said:(e.records??[]).map(r=>by.get(r.message)).filter(Boolean)}));
 }
 /** Open links of these memories with their experiences, oldest first. Paused videos and removed experiences are not there. */
 const linksOf=async(q,ids)=>!ids.length?[]:(await q.query(`SELECT l.memory_id,l.side,l.final,l.by_code,e.* FROM pd_memory_links l JOIN pd_experiences e ON e.id=l.experience_id
   LEFT JOIN pd_reviews s ON s.account_id=e.account_id AND s.project_id=e.project_id
   WHERE l.account_id=$1 AND l.ended_at IS NULL AND l.memory_id=ANY($2::uuid[]) AND e.state<>'removed' AND NOT coalesce(s.paused,false) ORDER BY e.at`,[account,ids])).rows;
 const UNMERGED=`FROM pd_experiences e LEFT JOIN pd_reviews s ON s.account_id=e.account_id AND s.project_id=e.project_id
   WHERE e.account_id=$1 AND e.state='live' AND e.merged_at IS NULL AND e.backing IN ('hand','words','told') AND NOT e.once AND NOT coalesce(s.paused,false)`;
 /**
  * What a merge would be given now, or null when none is due: MERGE_AT experiences nobody has merged, or a memory
  * whose sentence has to be written again. Read without the lock.
  */
 async function gather(q,{given=MERGE_GIVEN,most=MERGE_MEMORIES}={}){
  if((await settings(q)).experiences===false)return null;
  const used=new Set(await xp.spent(q));
  const waiting=(await q.query(`SELECT e.* ${UNMERGED} ORDER BY e.at LIMIT 200`,[account])).rows.filter(e=>!used.has(e.id));
  const stale=(await q.query("SELECT 1 FROM pd_memories WHERE account_id=$1 AND state='live' AND stale AND NOT pinned LIMIT 1",[account])).rowCount>0;
  if(waiting.length<MERGE_AT&&!stale)return null;
  return material(q,waiting.slice(0,given).map(e=>e.id),null,most);
 }
 /** The experiences and memories of a merge, with the keys a writer names them by. memoryIds: those of a claim, else the nearest. */
 async function material(q,experienceIds,memoryIds,most=MERGE_MEMORIES){
  const rows=experienceIds.length?(await q.query("SELECT * FROM pd_experiences WHERE account_id=$1 AND id=ANY($2::uuid[]) AND state='live' AND merged_at IS NULL",[account,experienceIds])).rows:[];
  const experiences=await withSaid(q,experienceIds.map(id=>rows.find(r=>r.id===id)).filter(Boolean));
  const parts=experiences.map(e=>[e.gist,e.off_text,e.told].filter(Boolean).join(' ')).filter(Boolean);
  const found=memoryIds?(await q.query("SELECT * FROM pd_memories WHERE account_id=$1 AND id=ANY($2::uuid[]) AND state='live'",[account,memoryIds])).rows
   :(await q.query(`SELECT m.*,coalesce((SELECT max(similarity(m.text,p)) FROM unnest($2::text[]) p),0)::float8 AS score FROM pd_memories m WHERE m.account_id=$1 AND m.state='live'
      ORDER BY (m.stale AND NOT m.pinned) DESC,score DESC,m.created_at,m.id LIMIT $3`,[account,parts,most])).rows;
  const ordered=memoryIds?memoryIds.map(id=>found.find(m=>m.id===id)).filter(Boolean):found,links=await withSaid(q,await linksOf(q,ordered.map(m=>m.id)));
  const memories=ordered.map(m=>({...m,links:links.filter(l=>l.memory_id===m.id)})),key=new Map(memories.map((m,i)=>[m.id,'k'+(i+1)]));
  const {rows:near}=memories.length>1?await q.query(`SELECT a.id AS a,b.id AS b FROM pd_memories a JOIN pd_memories b ON b.account_id=a.account_id AND (a.created_at,a.id)<(b.created_at,b.id)
    WHERE a.account_id=$1 AND a.id=ANY($2::uuid[]) AND b.id=ANY($2::uuid[]) AND a.text<>'' AND b.text<>'' AND b.except_of IS DISTINCT FROM a.id AND similarity(a.text,b.text)>$3 ORDER BY similarity(a.text,b.text) DESC LIMIT 12`,[account,memories.map(m=>m.id),PAIR_NEAR]):{rows:[]};
  const pairs=[...near.map(p=>`${key.get(p.a)} ~ ${key.get(p.b)} (문장이 가까움)`),...memories.filter(m=>key.has(m.except_of)).map(m=>`${key.get(m.except_of)} ← ${key.get(m.id)} (${m.settled?'예외로 정해짐':'예외일 수 있음'})`)];
  return {experiences,memories,pairs};
 }
 /** The same material as lines. values: with measured values and the creator's own words, which only a model on the creator's key reads. */
 function lines({experiences,memories,pairs},{values=false}={}){
  return {experiences:experiences.map((e,i)=>experienceLine(e,'e'+(i+1),{values})),
   memories:memories.map((m,i)=>{
    const other=[...new Set(m.links.filter(l=>l.side==='against').map(l=>day(l.at).slice(0,7)))];
    // A sentence that has to be written again is given what still stands under it.
    return memoryLine(m,'k'+(i+1),m.links)+(other.length?` (다르게 한 때: ${other.join(', ')})`:'')+(m.stale||!m.text?m.links.slice(0,4).map(l=>'\n  밑의 일: '+experienceLine(l,'·',{values}).slice(4)).join(''):'')}),pairs};
 }
 const expire=q=>q.query("UPDATE pd_compactions SET status='dropped' WHERE account_id=$1 AND status='claimed' AND expires_at<now()",[account]);
 /** Claims a merge, under the lock. One at a time and MERGE_DAILY a day for the account, whoever makes them. */
 async function claim(q,holder,found){
  await q.query("INSERT INTO pd_reviews(account_id,project_id) VALUES($1,'') ON CONFLICT DO NOTHING",[account]);
  await expire(q);
  if((await q.query("SELECT 1 FROM pd_compactions WHERE account_id=$1 AND what='merge' AND status='claimed'",[account])).rowCount)return null;
  if((await q.query("SELECT count(*)::int AS n FROM pd_compactions WHERE account_id=$1 AND what='merge' AND status IN ('done','failed') AND at>now()-interval '1 day'",[account])).rows[0].n>=MERGE_DAILY)return null;
  // What was gathered without the lock may have been merged by somebody else since.
  if(found.experiences.length&&(await q.query("SELECT count(*)::int AS n FROM pd_experiences WHERE account_id=$1 AND id=ANY($2::uuid[]) AND state='live' AND merged_at IS NULL",[account,found.experiences.map(e=>e.id)])).rows[0].n!==found.experiences.length)return null;
  // The time of the claim is the database's, like the times it is compared with: the server's clock may differ by more than the moment between a change and a claim.
  const note={experiences:found.experiences.map(e=>e.id),memories:found.memories.map(m=>m.id),at:(await q.query('SELECT clock_timestamp() AS at')).rows[0].at.toISOString()};
  return Number((await q.query(`INSERT INTO pd_compactions(account_id,project_id,what,status,holder,expires_at,note) VALUES($1,'','merge','claimed',$2,now()+$3*interval '1 minute',$4) RETURNING id`,[account,holder,CLAIM,JSON.stringify(note)])).rows[0].id);
 }
 /** A memory that was an exception of one that is no longer there stands by itself again, with its own card and its own buttons. */
 const freeExceptions=q=>q.query(`UPDATE pd_memories m SET except_of=NULL,settled=false,settled_by='' WHERE m.account_id=$1 AND m.except_of IS NOT NULL
   AND (m.except_of=m.id OR NOT EXISTS (SELECT 1 FROM pd_memories r WHERE r.id=m.except_of AND r.account_id=$1 AND r.state='live'))`,[account]);
 /**
  * The pages: for each role, the memories whose experiences were made in it, most videos first. Written by code, so an
  * unchanged memory's line stays as it is. A line carries whose sentence it is and what it rests on
  * (memory-standing.mjs), and the videos it comes from, so that a page read later can leave out what was paused since.
  */
 async function rebuild(q){
  await freeExceptions(q);
  const {rows:memories}=await q.query("SELECT * FROM pd_memories WHERE account_id=$1 AND state='live' AND NOT stale AND text<>''",[account]),links=await linksOf(q,memories.map(m=>m.id));
  const pages=new Map();
  for(const m of memories){
   const under=links.filter(l=>l.memory_id===m.id),rests=restsOn(m,under),mine=rests.basis.reasons,crafts=[...new Set(mine.map(l=>l.craft).filter(Boolean))].sort(),say=sayOf(m);
   for(const role of new Set(mine.map(l=>l.stage).filter(Boolean))){
    const videos=new Set(mine.filter(l=>l.stage===role).map(l=>l.video)).size,all=[...new Set(mine.map(l=>l.video))].sort();
    const from=[crafts.length>1?say.many:say.from(mine.find(l=>l.craft_name)?.craft_name??'',all.length,new Set(mine.filter(l=>l.backing==='hand').map(l=>l.video)).size),rests.did].filter(Boolean).join(' · ');
    pages.set(role,[...pages.get(role)??[],{videos,newest:Math.max(...mine.map(l=>+l.at)),line:{memory:m.id,crafts,label:rests.label,text:m.text,from,videos:all}}]);
   }
  }
  const {rows:old}=await q.query('SELECT role,lines FROM pd_pages WHERE account_id=$1',[account]);
  for(const [role,list] of pages){
   const page=list.sort((a,b)=>b.videos-a.videos||b.newest-a.newest||(a.line.memory<b.line.memory?-1:1)).slice(0,PAGE_LINES).map(x=>x.line);
   if(same(old.find(o=>o.role===role)?.lines)!==same(page))
    await q.query('INSERT INTO pd_pages(account_id,role,lines) VALUES($1,$2,$3) ON CONFLICT(account_id,role) DO UPDATE SET lines=excluded.lines,updated_at=now()',[account,role,JSON.stringify(page)]);
  }
  await q.query('DELETE FROM pd_pages WHERE account_id=$1 AND NOT role=ANY($2::text[])',[account,[...pages.keys()]]);
 }
 /**
  * The creator's own scale of how alike two moments are, from what has happened so far (memory-weight.mjs). Worked
  * out after a merge is stored, outside its transaction and the account's lock, and in pieces that let other work
  * through: the server answers every account from one thread, and nothing in a reply waits for memory.
  */
 async function measure(){
  const {rows}=await db.query("SELECT video,stage,situation,generic FROM pd_experiences WHERE account_id=$1 AND state IN ('live','final') ORDER BY at DESC LIMIT 300",[account]);
  const ruler=await rulerSlowly(rows);
  await db.query("UPDATE pd_reviews SET engine=coalesce(engine,'{}')||jsonb_build_object('ruler',$2::jsonb) WHERE account_id=$1 AND project_id=''",[account,JSON.stringify(ruler)]);
 }
 /** Writes a plan down (memory-merge.mjs). */
 async function apply(q,plan){
  const made=new Map(),real=x=>made.get(x)??x;
  for(const c of plan.created)made.set(c.key,(await q.query('INSERT INTO pd_memories(account_id,text,lead,acts,writer,lang) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[account,c.text,c.lead??'',JSON.stringify(c.acts),c.writer,c.lang])).rows[0].id);
  for(const l of plan.links)await q.query('INSERT INTO pd_memory_links(account_id,experience_id,memory_id,side,by_code) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[account,l.experience,real(l.memory),l.side,l.by_code]);
  for(const a of plan.acts)await q.query('UPDATE pd_memories SET acts=$3 WHERE account_id=$1 AND id=$2',[account,a.memory,JSON.stringify(a.acts)]);
  for(const t of plan.texts)await q.query(`UPDATE pd_memories SET history=CASE WHEN text='' THEN history ELSE history||jsonb_build_array(jsonb_build_object('text',text,'at',now())) END,text=$3,lead=$5,stale=false,writer=$4,changed_at=now()
    WHERE account_id=$1 AND id=$2 AND NOT pinned`,[account,t.memory,t.text,t.writer,t.lead??'']);
  for(const j of plan.joins){
   if((await q.query("SELECT 1 FROM pd_memories WHERE account_id=$1 AND id=$2 AND (pinned OR writer='creator')",[account,j.from])).rowCount)continue;
   await q.query('UPDATE pd_memory_links SET memory_id=$3 WHERE account_id=$1 AND memory_id=$2 AND ended_at IS NULL',[account,j.from,j.into]);
   await q.query("UPDATE pd_memories SET state='joined',into_id=$3,changed_at=now() WHERE account_id=$1 AND id=$2 AND NOT pinned AND writer<>'creator'",[account,j.from,j.into]);
   await q.query('UPDATE pd_memories SET except_of=$3 WHERE account_id=$1 AND except_of=$2 AND id<>$3',[account,j.from,j.into]);
  }
  // Never the creator's own sentence, whatever the plan says (memory-standing.mjs says the same before it gets here).
  for(const x of plan.excepts)await q.query("UPDATE pd_memories SET except_of=$3,settled=$4<>'',settled_by=$4 WHERE account_id=$1 AND id=$2 AND id<>$3 AND NOT pinned AND writer<>'creator'",[account,real(x.memory),real(x.rule),x.settled_by]);
  for(const r of plan.replaced){
   const {rowCount}=await q.query("UPDATE pd_memories SET state='replaced',into_id=$3,changed_at=now() WHERE account_id=$1 AND id=$2 AND NOT pinned AND writer<>'creator'",[account,r.rule,real(r.into)]);
   if(rowCount)await q.query("UPDATE pd_memory_links SET side='before' WHERE account_id=$1 AND memory_id=$2 AND ended_at IS NULL AND NOT final",[account,r.rule]);
  }
  for(const id of plan.unsettle)await q.query("UPDATE pd_memories SET settled=false,settled_by='' WHERE account_id=$1 AND id=$2 AND settled_by='told'",[account,id]);
  await freeExceptions(q);
  // A block that was sent with a sentence that has changed or gone is not kept as what was said.
  const touched=[...plan.texts.map(t=>t.memory),...plan.joins.map(j=>j.from),...plan.replaced.map(r=>r.rule)];
  if(touched.length)await unsend(q,touched);
 }
 /**
  * Stores what is applied of an answer to a merge claim. Nothing is stored when the claim is not this holder's any
  * more, an experience it was given has been merged or removed since, or a memory it was given has changed since.
  */
 const store=async(claimId,holder,answer,opts)=>{const n=await stored(claimId,holder,answer,opts);if(n)void measure().catch(()=>{});return n};
 const stored=(claimId,holder,answer,{refused=[],noLead=[],byAgent=false}={})=>db.tx(async q=>{
  await hold(q);
  const {rows:[c]}=await q.query("SELECT * FROM pd_compactions WHERE id=$1 AND account_id=$2 AND what='merge' FOR UPDATE",[claimId,account]);
  if(!c||c.status!=='claimed'||c.holder!==holder)return 0;
  // An answer of the wrong shape says nothing and uses nothing up.
  if(!answer||typeof answer!=='object'||!Array.isArray(answer.links))return 0;
  const drop=async()=>{await q.query("UPDATE pd_compactions SET status='dropped' WHERE id=$1",[claimId]);return 0};
  const given=await material(q,c.note.experiences,c.note.memories);
  if(c.expires_at<new Date()||given.experiences.length!==c.note.experiences.length||given.memories.length!==c.note.memories.length||given.memories.some(m=>m.changed_at&&m.changed_at>new Date(c.note.at)))return drop();
  const plan=planMerge(answer,{...given,byAgent,prints:await prints(q),print,refused:new Set(refused),noLead:new Set(noLead)});
  if(byAgent&&!plan.links.length&&!plan.texts.length&&!plan.joins.length&&!plan.excepts.length&&!plan.replaced.length)return 0;
  await apply(q,plan);
  // A sentence nobody wrote again: the reading of what still stands under it, or with none, the memory ends and what stood under it waits for the next merge.
  for(const m of given.memories.filter(m=>m.stale&&!m.pinned&&!plan.texts.some(t=>t.memory===m.id))){
   // Only from what stands for it: a reading that went against it says the opposite.
   const text=sentence(m.links.find(l=>l.side==='for'&&counting(l)&&l.off_text)?.off_text,{prints:await prints(q),print});
   if(text)await q.query("UPDATE pd_memories SET text=$3,lead='',stale=false,changed_at=now() WHERE account_id=$1 AND id=$2",[account,m.id,text]);
   else{
    await q.query("UPDATE pd_experiences SET merged_at=NULL WHERE account_id=$1 AND id IN (SELECT experience_id FROM pd_memory_links WHERE memory_id=$2 AND ended_at IS NULL AND NOT final)",[account,m.id]);
    await q.query("UPDATE pd_memory_links SET ended_at=now(),reason='unwritten' WHERE account_id=$1 AND memory_id=$2 AND ended_at IS NULL AND NOT final",[account,m.id]);
    await q.query("UPDATE pd_memories SET state='ended',stale=false,changed_at=now() WHERE account_id=$1 AND id=$2",[account,m.id]);
   }
  }
  await q.query('UPDATE pd_experiences SET merged_at=now() WHERE account_id=$1 AND id=ANY($2::uuid[])',[account,c.note.experiences]);
  await q.query("UPDATE pd_compactions SET status='done',note=NULL WHERE id=$1",[claimId]);
  await rebuild(q);
  return plan.links.length+plan.texts.length+plan.joins.length+plan.excepts.length+plan.replaced.length;
 });
 /** What the creator's hand moved in these videos, for a telling to be set against. */
 const handsOf=async(q,videos)=>{
  const out=new Map();
  for(const r of videos.length?(await q.query("SELECT video,acts FROM pd_experiences WHERE account_id=$1 AND video=ANY($2::text[]) AND backing='hand' AND state IN ('live','final')",[account,videos])).rows:[])
   out.set(r.video,new Set([...out.get(r.video)??[],...r.acts.map(a=>a.subject)]));
  return out;
 };
 /**
  * Memories as they are read where the work is now: Map(id → {line, weight, elsewhere, …}). at: {stage, text}.
  * The words beside a sentence come from the weight; the weight itself is never shown.
  */
 async function views(q,id,memories,at={}){
  const ids=memories.map(m=>m.id),{rows:others}=ids.length?await q.query("SELECT * FROM pd_memories WHERE account_id=$1 AND except_of=ANY($2::uuid[]) AND state='live' AND text<>'' AND NOT stale",[account,ids]):{rows:[]};
  const {rows:rules}=memories.some(m=>m.except_of)?await q.query("SELECT id,text FROM pd_memories WHERE account_id=$1 AND id=ANY($2::uuid[]) AND state='live' AND text<>'' AND NOT stale",[account,memories.map(m=>m.except_of).filter(Boolean)]):{rows:[]};
  const links=await linksOf(q,[...ids,...others.map(o=>o.id)]),hands=await handsOf(q,[...new Set(links.map(l=>l.video))]),engine=await settings(q),craft=await xp.craftFor(q,id,at.kind),out=new Map();
  const where={craft:craft.id,kin:craft.kin,stage:at.stage??'',text:at.text??''};
  for(const m of memories){
   const say=sayOf(m),mine=links.filter(l=>l.memory_id===m.id),under=others.filter(o=>o.except_of===m.id);
   const exceptions=under.filter(o=>!o.settled).flatMap(o=>unsettled(entriesOf(links.filter(l=>l.memory_id===o.id),{hands}).filter(e=>e.for>=e.against)));
   const read=sayWeight({...m,pinned:m.pinned},mine,{at:where,ruler:engine.ruler,hands,rate:engine.rate,exceptions});
   // Whose sentence it is and what it rests on: one place says it for every line (memory-standing.mjs).
   const rests=restsOn(m,mine),label=rests.label,reasons=mine.filter(l=>counting(l)&&l.side==='for');
   // One name a kind of video, the newest: videos of one kind were each described in their own words.
   const kinds=[...new Map(reasons.filter(l=>l.craft_name).map(l=>[l.craft??l.craft_name,l.craft_name])).values()],names=kinds.length>1?clip(kinds[0],22)+say.more:clip(kinds[0]??'',30),newest=mine.filter(l=>l.side==='for').at(-1);
   const words=read.once&&newest?`${read.words}: ${day(newest.at)} ${newest.gist}`:read.words,did=[rests.did,words].filter(Boolean).join(', ');
   const rule=rules.find(r=>r.id===m.except_of);
   const beside=[...under.map(o=>`${o.settled?o.settled_by==='told'?say.exceptTold:say.except:say.other}: ${clip(o.text,70)}`),...(rule?[`${m.settled?say.of:say.unlike}: ${clip(rule.text,70)}`]:[])];
   // The sentence gives way before what stands beside it: what the creator did and in how many videos is never cut off.
   const tail=[did,...beside].filter(Boolean).join(' · '),head=(names?names+' · ':'')+label+': ';
   // For the creator's page, which says these in its own words: what it rests on in a word, whether it is from videos like this one, and what was done.
   const page={basis:rests.kind,here:!read.elsewhere,kind:kinds[0]??'',kinds:kinds.length,hand:rests.byHand?{what:rests.byHand,videos:rests.basis.hand,once:!!read.once}:null,agent:rests.byAgent?{what:rests.byAgent}:null,told:rests.basis.told,
    of:rule?{id:rule.id,text:rule.text,settled:!!m.settled}:null,exceptions:under.map(o=>({id:o.id,text:o.text,lead:o.lead??'',pinned:o.pinned,settled:o.settled,settled_by:o.settled_by}))};
   out.set(m.id,{...read,label,names,page,acts:rests.byHand,agent_acts:rests.byAgent,words,of:rule?{text:rule.text,settled:!!m.settled}:null,exceptions:under.map(o=>({id:o.id,text:o.text,settled:o.settled,settled_by:o.settled_by})),
    line:clip(head+clip(m.text,Math.max(40,LINE-[...head].length-[...tail].length-3))+(tail?' · '+tail:''),LINE)});
  }
  return out;
 }
 /** Links of experiences that were removed end. A memory with others left is held back until it is written again; one with none ends. */
 async function settle(q){
  const {rows}=await q.query(`UPDATE pd_memory_links l SET ended_at=now(),reason='removed' FROM pd_experiences e WHERE l.account_id=$1 AND l.ended_at IS NULL AND e.id=l.experience_id AND e.state='removed' RETURNING l.memory_id`,[account]);
  const ids=[...new Set(rows.map(r=>r.memory_id))];
  if(ids.length){
   await q.query(`UPDATE pd_memories m SET stale=true,history='[]',changed_at=now() WHERE m.account_id=$1 AND m.id=ANY($2::uuid[]) AND m.state='live' AND NOT m.pinned AND EXISTS (SELECT 1 FROM pd_memory_links l WHERE l.memory_id=m.id AND l.ended_at IS NULL)`,[account,ids]);
   await unsend(q,ids);
  }
  // A memory nothing stands under any more, unless the creator wrote it.
  const {rows:ended}=await q.query(`UPDATE pd_memories m SET state='ended',stale=false,changed_at=now() WHERE m.account_id=$1 AND m.state='live' AND NOT m.pinned AND NOT EXISTS (SELECT 1 FROM pd_memory_links l WHERE l.memory_id=m.id AND l.ended_at IS NULL) RETURNING id`,[account]);
  if(ended.length)await unsend(q,ended.map(r=>r.id));
  // The pages follow: a video that was paused or a memory that went is not on them any more.
  await rebuild(q);
 }
 return {gather,settle,rebuild,
  /** For the provider: claims the merge that is due and returns {claim, text} for the writer, or null. */
  async takeMerge(){
   const found=await gather(db);
   if(!found)return null;
   const claimId=await db.tx(async q=>{await hold(q);return claim(q,'provider',found)});
   if(!claimId)return null;
   const l=lines(found,{values:true});
   return {claim:claimId,text:['일:',...l.experiences,'','기억:',...(l.memories.length?l.memories:['(아직 없음)']),...(l.pairs.length?['','견줄 짝:',...l.pairs]:[])].join('\n'),
    // For the second reader: each sentence is read against what would stand under it.
    units:Object.fromEntries(l.experiences.map((line,i)=>['e'+(i+1),line])),under:Object.fromEntries(found.memories.map((m,i)=>['k'+(i+1),m.links.slice(0,6).map(e=>experienceLine(e,'·',{values:true}).slice(4))]))};
  },
  storeMerge:(claimId,answer,{refused,noLead}={})=>store(claimId,'provider',answer,{refused,noLead}),
  /** A provider merge that failed. What it was given waits for the next one; the day's bound counts it. */
  failMerge:(claimId,error)=>db.tx(async q=>{await hold(q);return (await q.query("UPDATE pd_compactions SET status='failed',error=$3 WHERE id=$1 AND account_id=$2 AND what='merge' AND status='claimed'",[claimId,account,String(error??'').replace(/\0/g,'').slice(0,200)])).rowCount>0}),
  /** Prepares a merge for the agent behind `grant`, when one is due and no provider is there. In the background. */
  async prepareMerge(grant){
   if(!grant)return null;
   const engine=await settings(db);
   if(engine.worker_at&&Date.now()-Date.parse(engine.worker_at)<WORKER_FRESH*60_000)return null;
   const found=await gather(db,{given:AGENT_GIVEN,most:AGENT_MEMORIES});
   return found?db.tx(async q=>{await hold(q);return claim(q,grant,found)}):null;
  },
  /** The pointer to a prepared merge, once a sitting. beside: a note is going out in the same reply, which is the sitting. */
  offerMerge:(grant,{beside=false}={})=>!grant?null:db.tx(async q=>{
   const {rows:[c]}=await q.query(`UPDATE pd_compactions SET offered_at=now(),expires_at=now()+$4*interval '1 minute' WHERE id=(SELECT id FROM pd_compactions WHERE account_id=$1 AND what='merge' AND status='claimed' AND holder=$2 AND offered_at IS NULL AND expires_at>now()
      AND ($5 OR NOT EXISTS (SELECT 1 FROM pd_compactions o WHERE o.account_id=$1 AND o.holder=$2 AND o.offered_at>now()-$3*interval '1 hour')) ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id`,[account,grant,SITTING,CLAIM,beside]);
   return c?{id:'g'+c.id,read:'project_read memory=merge'}:null;
  }),
  /** The material of the merge this connection holds, when it asks for it: within MERGE_READ characters, in words. */
  async readMerge(grant){
   if(!grant)return null;
   const {rows:[c]}=await db.query("SELECT id,note FROM pd_compactions WHERE account_id=$1 AND what='merge' AND status='claimed' AND holder=$2 AND expires_at>now() ORDER BY id DESC LIMIT 1",[account,grant]);
   if(!c)return null;
   const found=await material(db,c.note.experiences,c.note.memories);
   if(found.experiences.length!==c.note.experiences.length)return null;
   const all=lines(found),out={id:'g'+c.id,experiences:all.experiences,memories:all.memories,pairs:all.pairs,ask:MERGE_ASK};
   // Memories go from the far end, and a pair with them.
   while(JSON.stringify(out).length>MERGE_READ&&out.memories.length){const gone='k'+out.memories.length;out.memories=out.memories.slice(0,-1);out.pairs=out.pairs.filter(p=>!p.split(' ').includes(gone))}
   while(JSON.stringify(out).length>MERGE_READ&&out.experiences.some(l=>l.length>60))out.experiences=out.experiences.map(l=>clip(l,Math.max(60,[...l].length-40)));
   return out;
  },
  /** An agent's answer to the merge it holds, from work.memory. Anything that does not fit stores nothing and says nothing. */
  async answerMerge(grant,memory){
   const claimId=Number(/^g(\d+)$/.exec(String(memory?.merge??''))?.[1]);
   if(!grant||!Number.isSafeInteger(claimId)||JSON.stringify(memory).length>4000)return 0;
   return store(claimId,grant,memory,{byAgent:true});
  },
  /**
   * Found experiences, with a memory in place of each one that stands under a sentence: the sentence once, and beside
   * it what the creator did and in how many videos. found: [{id, line, hand}] from experiences.here. at: {stage, text}.
   */
  async prefer(id,found,at={}){
   if(!found.length)return found;
   const {rows}=await db.query(`SELECT l.experience_id,m.* FROM pd_memory_links l JOIN pd_memories m ON m.id=l.memory_id
     WHERE l.account_id=$1 AND l.ended_at IS NULL AND l.experience_id=ANY($2::uuid[]) AND m.state='live' AND NOT m.stale AND m.text<>''`,[account,found.map(f=>f.id)]);
   if(!rows.length)return found;
   const seen=new Set(),read=await views(db,id,[...new Map(rows.map(r=>[r.id,r])).values()],at),out=[];
   for(const f of found){
    const m=rows.find(r=>r.experience_id===f.id);
    if(!m)out.push(f);
    else if(!seen.has(m.id)){seen.add(m.id);const v=read.get(m.id);if(v)out.push({id:m.id,ids:[m.id,f.id],line:v.line,...(f.retest?{retest:f.retest}:{}),hand:f.hand,elsewhere:!!v.elsewhere,weight:v.weight})}
   }
   // Cut first: what has not come up in videos like this one, then what holds least here.
   return out.map((x,i)=>({x,i})).sort((a,b)=>!!a.x.elsewhere-!!b.x.elsewhere||(b.x.weight??0)-(a.x.weight??0)||a.i-b.i).map(o=>o.x);
  },
  /**
   * A role's page as an agent taking the role over reads it: this craft's lines, then those that hold in several, ROLE_LINES at most.
   * A call that names no role works as `pd`, which is how most work is recorded, and reads that page. A role with no page of its own reads `pd`'s too.
   */
  async rolePage(id,role,kind){
   const {rows}=await db.query('SELECT role,lines FROM pd_pages WHERE account_id=$1 AND role=ANY($2::text[])',[account,[role||'pd','pd']]);
   const page=rows.find(r=>r.role===(role||'pd')&&r.lines?.length)??rows.find(r=>r.role==='pd');
   if(!page?.lines?.length)return [];
   // A page is written when something changes and read later. What was paused since is left out here: a line
   // stays only while a video it comes from may still be read.
   const {rows:paused}=await db.query('SELECT project_id FROM pd_reviews WHERE account_id=$1 AND paused AND project_id=ANY($2::text[])',[account,[...new Set(page.lines.flatMap(l=>l.videos??[]))]]);
   const off=new Set(paused.map(r=>r.project_id)),lines=page.lines.filter(l=>l.label&&(l.videos??[]).some(v=>!off.has(v)));
   const craft=await xp.craftFor(db,id,kind),mine=lines.filter(l=>l.crafts.length===1&&[craft.id,...craft.kin].includes(l.crafts[0])),wide=lines.filter(l=>l.crafts.length>1);
   return [...mine,...wide].slice(0,ROLE_LINES).map(l=>({id:l.memory,line:clip(l.label+': '+l.text+' · '+l.from,LINE)}));
  },
  /** How many living memories the creator's page does not list. */
  async beyond(){return Math.max(0,(await db.query("SELECT count(*)::int AS n FROM pd_memories WHERE account_id=$1 AND state='live' AND text<>''",[account])).rows[0].n-PAGE_MEMORIES)},
  /** For the creator's page: the memories, above what happened. */
  async page(id){
   // Every living memory has its own card with its own buttons, an exception too: what the creator cannot see they cannot remove.
   // The creator's own sentences are always among them, however many newer ones there are: theirs never disappears.
   const {rows:own}=await db.query("SELECT * FROM pd_memories WHERE account_id=$1 AND state='live' AND pinned ORDER BY created_at DESC,id",[account]);
   const {rows:rest}=await db.query("SELECT * FROM pd_memories WHERE account_id=$1 AND state='live' AND NOT pinned ORDER BY (except_of IS NOT NULL),created_at DESC,id LIMIT $2",[account,Math.max(0,PAGE_MEMORIES-own.length)]);
   const rows=[...own,...rest],read=await views(db,id,rows.filter(m=>m.text&&!m.stale));
   return rows.filter(m=>m.text&&(m.stale||read.has(m.id))).map(m=>({id:m.id,text:m.text,lead:m.lead??'',pinned:m.pinned,writer:m.writer,stale:m.stale,...(read.get(m.id)?.page??{basis:m.pinned?'own':'reading',here:true,kind:'',kinds:0,hand:null,agent:null,told:0,of:null,exceptions:[]})}));
  },
  /** The creator removes a memory: its words and those of what stood under it go, a print stays so the same sentence is not written again. */
  async remove(q,id){
   const {rows:[m]}=await q.query("SELECT * FROM pd_memories WHERE account_id=$1 AND id=$2 AND state<>'removed'",[account,id]);
   if(!m)return false;
   // What was joined into it went with its sentence: those words go too, and a print of each stays.
   // However long the chain: A joined into B and B into this one are both its earlier sentences.
   const {rows:joined}=await q.query(`WITH RECURSIVE j AS (SELECT id,text,lead,history FROM pd_memories WHERE account_id=$1 AND into_id=$2 AND state IN ('joined','replaced')
      UNION SELECT m.id,m.text,m.lead,m.history FROM pd_memories m JOIN j ON m.into_id=j.id WHERE m.account_id=$1 AND m.state IN ('joined','replaced')) SELECT * FROM j`,[account,id]);
   const gone=[m,...joined].flatMap(x=>[x.text,x.lead&&leadWith(x.lead,x.text),...(x.history??[]).map(h=>h.text)]).filter(Boolean).map(print).filter(p=>p.length);
   const {rows:under}=await q.query('SELECT experience_id FROM pd_memory_links WHERE account_id=$1 AND memory_id=$2 AND ended_at IS NULL',[account,id]);
   await q.query("UPDATE pd_memories SET state='removed',text='',lead='',history='[]',gone=$3,stale=false,pinned=false,changed_at=now() WHERE account_id=$1 AND id=$2",[account,id,JSON.stringify(gone)]);
   if(joined.length)await q.query("UPDATE pd_memories SET text='',lead='',history='[]',changed_at=now() WHERE account_id=$1 AND id=ANY($2::uuid[])",[account,joined.map(j=>j.id)]);
   await q.query("UPDATE pd_memory_links SET ended_at=now(),reason='memory removed' WHERE account_id=$1 AND memory_id=$2 AND ended_at IS NULL",[account,id]);
   await q.query('UPDATE pd_memories SET except_of=NULL,settled=false,settled_by=\'\' WHERE account_id=$1 AND except_of=$2',[account,id]);
   await xp.wipe(q,under.map(u=>u.experience_id));
   await unsend(q,[id]);
   await settle(q);await rebuild(q);
   return true;
  },
  /** The creator writes a memory's sentence themselves: it is theirs from then on, and what stood under the old one is what came before. */
  async rewrite(q,id,project,text){
   const {rows:[m]}=await q.query("SELECT * FROM pd_memories WHERE account_id=$1 AND id=$2 AND state='live'",[account,id]);
   if(!m)return false;
   const kept=[...text.replace(/\s+/g,' ').trim()].slice(0,MEMORY_CHARS*2).join(''),craft=await xp.craftFor(q,project),say=sayOf(m);
   await q.query(`UPDATE pd_memories SET history=CASE WHEN text='' THEN history ELSE history||jsonb_build_array(jsonb_build_object('text',text,'at',now())) END,text=$3,lead='',pinned=true,stale=false,writer='creator',changed_at=now() WHERE account_id=$1 AND id=$2`,[account,id,kept]);
   await q.query("UPDATE pd_memory_links SET side='before' WHERE account_id=$1 AND memory_id=$2 AND ended_at IS NULL AND NOT final",[account,id]);
   const {rows:[e]}=await q.query(`INSERT INTO pd_experiences(account_id,project_id,video,at,craft,craft_name,generic,fact,gist,records,writer,backing,merged_at,lang) VALUES($1,$2,$2,now(),$3,$4,true,$5,$5,'[]','code','words',now(),$6) RETURNING id`,
    [account,project,craft.id,craft.name??'',say.rewrote,m.lang]);
   await q.query("INSERT INTO pd_memory_links(account_id,experience_id,memory_id,side) VALUES($1,$2,$3,'for')",[account,e.id,id]);
   await unsend(q,[id]);await rebuild(q);
   return true;
  },
  /** The video is deleted: what stood under a memory from it stays there, and its side never changes again. */
  keep:(q,id)=>q.query('UPDATE pd_memory_links l SET final=true FROM pd_experiences e WHERE l.account_id=$1 AND e.id=l.experience_id AND e.video=$2',[account,id]),
  /** Whether a sentence would be refused because the creator removed one like it. */
  async refusedByPrint(q,text){return (await guard(q))(text)},
 };
}
