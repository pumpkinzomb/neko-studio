// Experiences: what happened in a stretch of work, compressed into a few units (compaction.mjs), and the short
// character of each video. This file reads the records of a project after its cursor, hands a due stretch to a
// writer under a claim, stores what is accepted of the answer, and reads it back for an agent or the creator.
// Nothing in a reply waits for any of it: stretches are prepared and stored in the background.
import {checkResult,retest} from '../plan-check.mjs';
import {createGone} from './gone.mjs';
import {randomUUID} from 'node:crypto';
import {acceptUnits,labelOf,ACCOUNT_DAILY,ASK,BACKOFF,CHARACTER_CHARS,characterText,CLAIM,codeUnits,COMPACT_AT,craftOf,DAILY,dueStretch,firstLine,GAP,hereLine,NOTE_CHARS,SITTING,STRETCH,WORKER_FRESH} from '../compaction.mjs';
import {jobFacts,opposite} from '../edit-facts.mjs';
import {mainGenre} from '../genre-skills.mjs';
import {samePrint,withoutCaptions,wordPrint} from '../memory-core.mjs';
import {sheetSaid} from '../pd-collaboration.mjs';
import {pickFacts,pickOf} from '../reactions.mjs';
import {actWords,deviceName,recordLine} from '../record-lines.mjs';
import {measureLog,STEP_IDLE} from './edit-log.mjs';
import {mediaIdFor} from '../media-id.mjs';

const ms=x=>x===null||x===undefined?null:new Date(x).getTime();
const JUDGING=['benchmark_read','benchmark_record','reference_compare'];
const VIEWED=['media_evidence','viewer_packet','screening_record'];
const EVIDENCE={asr:'받아쓰기',signal:'신호',frame:'프레임',listened:'들음',watched:'봄',reported:'전해 들음'};
const POLICY={every_line:'모든 대사',where_needed:'필요한 곳만',none:'없음'};
const short=(text,max)=>{const s=[...String(text??'').replace(/\s+/g,' ').trim()];return s.length>max?s.slice(0,max-1).join('')+'…':s.join('')};

export function createExperiences(db,account,{hold,unsend}){
 const where='account_id=$1 AND project_id=$2';
 const print=text=>wordPrint(text,account);
 const cutAt=async(q,id,revision)=>{
  if(!Number.isSafeInteger(revision)||revision<1)return null;
  const row=(await q.query("SELECT data::text AS data FROM edit_revisions WHERE account_id=$1 AND scope='timeline' AND project_id=$2 AND revision=$3",[account,id,revision])).rows[0];
  return row?JSON.parse(row.data):null;
 };
 const latest=async(q,id,scope)=>{
  const row=(await q.query('SELECT revision,data::text AS data FROM edit_revisions WHERE account_id=$1 AND scope=$2 AND project_id=$3 ORDER BY revision DESC LIMIT 1',[account,scope,id])).rows[0];
  return row?{revision:row.revision,data:JSON.parse(row.data)}:{revision:0,data:null};
 };
 /** Where the compressed part of a project ends: three counters that only move forward. */
 async function cursorOf(q,id){
  const {rows:[r]}=await q.query("SELECT upto_revision,upto_message,upto_at FROM pd_compactions WHERE "+where+" AND what='compact' AND status='done' ORDER BY id DESC LIMIT 1",[account,id]);
  return {revision:r?.upto_revision??0,message:Number(r?.upto_message??0),at:ms(r?.upto_at)};
 }
 /**
  * When this version came to the database. What lay before is kept as records and is never handed to a writer: units
  * are made from work done since, a little at a time.
  */
 let since;
 // A read that fails is not kept and is no date: until it is known when this version began, everything counts as from before it and nothing is due.
 const released=q=>since??=q.query("SELECT applied_at FROM schema_additions WHERE name LIKE '017\\_%'").then(r=>r.rows[0]?.applied_at?.getTime()??Infinity,()=>{since=undefined;return Infinity});
 const renders=async(q,id)=>(await q.query(`SELECT (facts::jsonb->>'revision')::int AS revision,to_timestamp(coalesce(finished_at,updated_at)/1000.0) AS at FROM render_jobs WHERE account_id=$1 AND project_id=$2 AND status='done' AND facts::jsonb->>'revision' ~ '^[0-9]+$'
   UNION ALL SELECT substr(reactions->0->>'ref',2)::int,(reactions->0->>'at')::timestamptz FROM pd_traces WHERE account_id=$1 AND project_id=$2 AND source='studio' AND tool='render' AND reactions->0->>'ref' ~ '^r[0-9]+$'`,[account,id])).rows
  .map(r=>({revision:r.revision,at:ms(r.at)})).sort((a,b)=>a.at-b.at);
 /** A mark on the idea sheet with its place: the row as it stood in the version of the sheet the creator had marked. */
 async function rowOf(q,id,m,captions){
  const {beat,what,revision}=m.meta.sheet,{rows:[row]}=Number.isSafeInteger(revision)?await q.query("SELECT data::text AS data FROM edit_revisions WHERE account_id=$1 AND scope='design' AND project_id=$2 AND revision=$3",[account,id,revision]):{rows:[]};
  const b=row&&JSON.parse(row.data).beats?.find(x=>x.id===beat),said=withoutCaptions(sheetSaid(m),captions);
  return {beat,what,revision,...(said?{said}:{}),...(b?.situation?{situation:b.situation}:{}),...(b?.source?.end_ms!==undefined?{source:{start_ms:b.source.start_ms,end_ms:b.source.end_ms}}:{})};
 }
 /**
  * The records of a project after `from` (and up to `upto`), oldest first: changes by agents and tools (t), what the
  * creator did by hand or took back (h), the version they went with (c), what they said in the Studio chat (m),
  * renders (r). context: an agent's change from before `from` that a hand record here answers; it is shown, not counted.
  */
 async function recordsOf(q,id,from,upto){
  const key=[account,id],to=upto??{revision:2**31-1,message:Number.MAX_SAFE_INTEGER,at:null},start=await released(q);
  const COLS='l.revision,l.revision_before,l.revisions,l.last_at,l.closed_at,l.measure,l.maker,l.kind,l.client,l.mcp_grant,l.asked,l.why,l.trace_id,l.changed,l.parts,l.clips,l.seen,t.role';
  // No more than a writer can be given at once, and no cut is read: a record is what the log already measured.
  const rows=(await q.query(`SELECT ${COLS} FROM pd_edit_log l LEFT JOIN pd_traces t ON t.id=l.trace_id
    WHERE l.account_id=$1 AND l.project_id=$2 AND l.video=$2 AND NOT l.blind AND NOT l.backfilled AND l.revision>$3 AND l.revision<=$4 ORDER BY l.revision LIMIT $5`,[...key,from.revision,to.revision,STRETCH*2])).rows;
  // One row of the log is one modification: every save of one maker for one request. t ids name its latest cut.
  const records=[],context=[],edit=r=>({id:'t'+r.revision,kind:'t',revision:r.revision,before:r.revision_before,saves:r.revisions,at:ms(r.last_at),maker:r.maker,client:r.client,grant:r.mcp_grant,asked:r.asked,why:r.why,trace:r.trace_id?Number(r.trace_id):undefined,
   role:r.role??'',undo:r.kind==='restore',facts:r.changed?.facts??[],devices:r.changed?.devices??[],kinds:r.changed?.kinds??{},parts:r.parts??[],clips:r.clips??[]});
  for(const r of rows){
   // A modification still going on, or not measured yet, is not a record: it and what follows wait.
   if(r.measure===null||!r.closed_at&&Date.now()-ms(r.last_at)<STEP_IDLE*60_000)break;
   if(r.kind==='switch')continue;
   // A save by no agent in which nothing measured moved, such as the first one of a video, tells a writer nothing.
   if(r.maker==='tool'&&!r.asked&&!r.changed?.facts?.length&&!r.changed?.devices?.length&&!r.parts?.length)continue;
   if(r.kind==='hand'&&r.maker==='hand'){
    const [first,last,at]=[r.revision_before+1,r.revision,ms(r.last_at)],facts=r.changed?.facts??[],devices=r.changed?.devices??[],ids=r.clips??[],placed=devices.filter(v=>v.op!=='add').map(v=>v.id);
    if(!ids.length&&!facts.length&&!devices.length)continue;
    // The agent's change this answers, when it lies behind the cursor: shown so that the fact can say what was there.
    // A device on a layer touches no clip: then it is the edit that placed it.
    const {rows:[was]}=ids.length||placed.length?await q.query(`SELECT ${COLS} FROM pd_edit_log l LEFT JOIN pd_traces t ON t.id=l.trace_id
      WHERE l.account_id=$1 AND l.video=$2 AND l.revision<$3 AND l.maker<>'hand' AND l.kind NOT IN ('switch','import') AND NOT l.blind AND (l.clips && $4::text[] OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(l.changed->'devices','[]')) v WHERE v->>'id'=ANY($5::text[])))
      ORDER BY EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(l.changed->'devices','[]')) v WHERE v->>'id'=ANY($5::text[])) DESC,l.revision DESC LIMIT 1`,[...key,first,ids.slice(0,40),placed]):{rows:[]};
    if(was&&was.revision<=from.revision&&!context.some(c=>c.revision===was.revision))context.push({...edit(was),context:true});
    records.push({id:'h'+last,kind:'h',what:'edited',first,last,saves:r.revisions,at,on:facts.map(f=>f.subject),counts:Object.fromEntries(facts.map(f=>[f.subject,f.count])),kinds:r.changed?.kinds??{},facts,devices,
     parts:r.parts??[],clips:ids,...(was?{answers:'t'+was.revision}:{})});
    continue;
   }
   // The button that takes an edit back saves without a ledger line: that is the creator's own act.
   if(r.kind==='restore'&&r.maker!=='agent'&&r.maker!=='pd')records.push({...edit(r),id:'h'+r.revision,kind:'h',what:'undone',first:r.revision,last:r.revision,on:(r.changed?.facts??[]).map(f=>f.subject),counts:Object.fromEntries((r.changed?.facts??[]).map(f=>[f.subject,f.count]))});
   else records.push(edit(r));
  }
  const film=await latest(q,id,'timeline'),captions=(film.data?.clips??[]).flatMap(c=>(c.cues??[]).map(x=>x.text));
  // Words about a benchmark or a reference cut are judgements of those: they are no record of this work.
  for(const m of (await q.query(`SELECT m.id,m.text,m.meta::jsonb AS meta,m.meta::jsonb->'seen' AS seen,m.created_at,(SELECT a.meta::jsonb FROM conversation_messages a WHERE a.account_id=m.account_id AND a.project_id=m.project_id AND a.id>m.id ORDER BY a.id LIMIT 1) AS answer
    FROM conversation_messages m WHERE m.account_id=$1 AND m.project_id=$2 AND m.role='user' AND m.id>$3 AND m.id<=$4 AND m.created_at::timestamptz>to_timestamp($5::float8/1000) ORDER BY m.id LIMIT $6`,[...key,from.message,to.message,start,STRETCH*2])).rows)
   if(!(m.answer?.source==='pd'&&(m.answer.evaluated||(m.answer.tools??[]).some(x=>JUDGING.includes(x)))))records.push({id:'m'+m.id,kind:'m',message:Number(m.id),at:ms(m.created_at),text:withoutCaptions(m.text,captions),seen:m.seen,...(m.meta?.sheet?{sheet:await rowOf(q,id,m,captions)}:{})});
  const all=await renders(q,id),inside=at=>at>start&&(from.at===null||at>from.at)&&(to.at===null||at<=to.at);
  for(const [i,r] of all.entries())if(inside(r.at)&&!all.slice(0,i).some(x=>x.revision===r.revision))records.push({id:'r'+r.revision,kind:'r',revision:r.revision,at:r.at});
  // Which version the creator went with, of those they had opened themselves.
  const review=(await latest(q,id,'review')).data,pick=pickOf({turns:review?.turns,active:review?.active,renders:all.map(r=>({revision:r.revision,at:new Date(r.at).toISOString()}))});
  if(pick&&inside(ms(pick.at))){
   const [chosen,...others]=await Promise.all([pick.revision,...pick.over].map(r=>cutAt(q,id,r)));
   if(chosen&&others.every(Boolean)){const {facts}=pickFacts(chosen,others);records.push({id:'c'+pick.revision,kind:'c',revision:pick.revision,at:ms(pick.at),on:facts.map(f=>f.subject),counts:Object.fromEntries(facts.map(f=>[f.subject,f.count??1]))})}
  }
  const order={t:0,h:1,m:2,c:3,r:4};
  records.sort((a,b)=>a.at-b.at||order[a.kind]-order[b.kind]);
  return {records,context,captions,film};
 }
 /** What was in the clips a record changed, from what Studio already holds: a plan note, two notes of the footage and the lines spoken, per clip. */
 function contentOf(record,{film,design,source,id}){
  const lines=[];
  let known=false;
  for(const clip of (record.clips??[]).slice(0,4)){
   const c=film.data?.clips?.find(x=>x.id===clip);
   if(!c)continue;
   const [from,to]=[c.startMs,c.startMs+c.durationMs*(c.rate??1)],names=[c.path,mediaIdFor(id,c.path)];
   const beat=(design?.beats??[]).find(b=>b.source&&names.includes(b.source.source_id)&&(b.source.start_ms===undefined||b.source.start_ms<to&&b.source.end_ms>from))??null;
   if(beat){lines.push(`  ${clip} 기획 메모(${EVIDENCE[beat.source.evidence]??'메모'}): ${short(beat.situation,80)}`);known=true}
   // What somebody noted of the original footage there. A transcript is a line of the film, not a note of what is in it.
   for(const o of (source?.items??[]).filter(o=>o.kind==='observation'&&o.evidence!=='asr'&&names.includes(o.source_id)&&o.start_ms<to&&o.end_ms>from&&o.text).slice(0,2)){
    lines.push(`  ${clip} 원본 메모(${EVIDENCE[o.evidence]??'메모'}): ${short(o.text,80)}`);known=true;
   }
   const said=(c.cues??[]).map(q=>q.text).join(' / ');
   if(said)lines.push(`  ${clip} (영상 속 대사, 자료) ${short(said,100)}`);
  }
  // A device on a layer changes no clip. What was planned or seen there is known by its row or by the footage.
  for(const v of (record.devices??[]).slice(0,4)){
   const s=v.source,over=(from,to)=>from===undefined||from<s.end_ms&&to>s.start_ms,name=deviceName(v.kind);
   const beat=(design?.beats??[]).find(b=>b.id===v.beat)??(s&&(design?.beats??[]).find(b=>b.source?.source_id===s.id&&over(b.source.start_ms,b.source.end_ms)));
   if(beat){lines.push(`  ${name} 기획 메모(${EVIDENCE[beat.source?.evidence]??'메모'}): ${short(beat.situation,80)}${beat.viewer?' / 보는 사람에게: '+short(beat.viewer,80):''}`);known=true}
   const seen=s&&(source?.items??[]).find(o=>o.kind==='observation'&&o.evidence!=='asr'&&o.source_id===s.id&&o.text&&over(o.start_ms,o.end_ms));
   if(seen){lines.push(`  ${name} 원본 메모(${EVIDENCE[seen.evidence]??'메모'}): ${short(seen.text,80)}`);known=true}
  }
  // known: something says what is in a clip. The lines spoken there alone do not.
  return Object.assign(lines,{known});
 }
 const settings=async q=>({...(await q.query("SELECT engine FROM pd_reviews WHERE account_id=$1 AND project_id=''",[account])).rows[0]?.engine});
 // What the creator removed, whichever table it was in (gone.mjs).
 const {prints}=createGone(account,print);
 /**
  * The genre a video was last matched to, from its ledger. The video's own row holds what the latest call matched,
  * and a call that names no genre leaves only a tone there: 'tension' is that tone (genre-skills.mjs mainGenre).
  */
 const MATCHED=video=>`(SELECT g FROM pd_traces t, unnest(t.genres) g WHERE t.account_id=$1 AND t.project_id=${video} AND g<>'tension' ORDER BY t.id DESC LIMIT 1)`;
 const genreOf=async(q,id)=>(await q.query(`SELECT ${MATCHED('$2')} AS matched,(SELECT genres FROM pd_reviews WHERE ${where}) AS genres`,[account,id])).rows.map(r=>r.matched||mainGenre(r.genres))[0]||'';
 /**
  * The creator's other described videos of this matched genre, newest first. The genre is the main one of what was
  * matched, wherever it stands among a video's genres: a tone matched beside it must not hide it.
  */
 const described=async(q,id,genre)=>(await q.query(`SELECT c.project_id,c.text,c.craft,s.genres,${MATCHED('c.project_id')} AS matched FROM pd_characters c JOIN pd_reviews s USING(account_id,project_id)
   WHERE c.account_id=$1 AND c.project_id<>$2 AND c.text<>'' AND NOT s.paused ORDER BY c.at DESC LIMIT 40`,[account,id])).rows.filter(r=>(r.matched||mainGenre(r.genres))===genre);
 /**
  * The craft a project's work belongs to: its character's, or one for its matched genre and tone until somebody has
  * described it. kin: until then, the crafts of the creator's described videos of the same matched genre. A video
  * that has just begun is taken to be like those, so what happened in them is not told as from another kind of video;
  * its own character, once written, says which of them it is like.
  */
 async function craftFor(q,id,kind){
  const {rows:[c]}=await q.query('SELECT craft,text FROM pd_characters WHERE '+where,[account,id]);
  // kind: the genre and tone the call at hand matched, which the video's own row may not hold yet.
  const {rows:[job]}=await q.query('SELECT genres,tone FROM pd_reviews WHERE '+where,[account,id]),genre=kind?.genre||await genreOf(q,id),fallback=craftOf(account,genre??'',kind?.tone||(job?.tone??''));
  if(c?.text)return {id:c.craft,name:firstLine(c.text),described:true,kin:[]};
  const kin=genre?[...new Set((await described(q,id,genre)).map(r=>r.craft))]:[];
  return {...(c?{id:c.craft,name:fallback.name}:fallback),described:false,kin};
 }
 /** Characters of the creator's three most recent videos of the same matched genre, for the writer to say which this is like. */
 async function alike(q,id){
  const genre=await genreOf(q,id);
  return genre?(await described(q,id,genre)).slice(0,3):[];
 }
 /** What a writer reads before the lines: the edit as it stands, where it started, and what is known of the video. */
 async function headerOf(q,id,stretch){
  const {rows:[job]}=await q.query('SELECT genres,tone FROM pd_reviews WHERE '+where,[account,id]);
  const {rows:logs}=await q.query(`(SELECT revision,snapshot,asked,kindof,maker FROM pd_edit_log WHERE account_id=$1 AND video=$2 AND snapshot IS NOT NULL AND maker IN ('agent','pd') ORDER BY revision LIMIT 1)
    UNION ALL (SELECT revision,snapshot,asked,kindof,maker FROM pd_edit_log WHERE account_id=$1 AND video=$2 AND snapshot IS NOT NULL ORDER BY revision DESC LIMIT 1)`,[account,id]);
  const [first,last]=[logs[0]?.snapshot,logs.at(-1)?.snapshot],sec=x=>(Math.round(x/100)/10)+'초',say=s=>s&&`길이 ${sec(s.length_ms)}, 컷 ${s.clips}개, 컷 길이 중간 ${sec(s.pace?.median??0)}, 자막 분당 ${s.text?.captions_per_min??0}개`;
  const design=(await latest(q,id,'design')).data,character=(await q.query('SELECT text FROM pd_characters WHERE '+where,[account,id])).rows[0]?.text;
  const {rows:[asked]}=await q.query("SELECT asked FROM pd_edit_log WHERE account_id=$1 AND video=$2 AND asked<>'' ORDER BY revision DESC LIMIT 1",[account,id]);
  const craft=await craftFor(q,id);
  // Where the creator's other videos of this kind stood when they were rendered. Evidence for the writer: it is not shown to anyone.
  const {rows:landed}=craft.described?await q.query(`SELECT DISTINCT ON (l.video) l.snapshot FROM pd_edit_log l JOIN pd_characters c ON c.account_id=l.account_id AND c.project_id=l.video LEFT JOIN pd_reviews s ON s.account_id=l.account_id AND s.project_id=l.video
    WHERE l.account_id=$1 AND c.craft=$2 AND l.video<>$3 AND l.rendered_at IS NOT NULL AND NOT l.blind AND l.snapshot IS NOT NULL AND NOT coalesce(s.paused,false) ORDER BY l.video,l.rendered_at DESC`,[account,craft.id,id]):{rows:[]};
  const range=pick=>{const v=landed.map(r=>pick(r.snapshot)).filter(Number.isFinite);return [Math.min(...v),Math.max(...v)]};
  const others=await alike(q,id);
  return {design,lines:[
   last&&'지금 이 편집: '+say(last),
   logs.length>1&&logs[0].revision!==logs[1].revision&&say(first)!==say(last)&&'에이전트가 처음 둔 편집: '+say(first),
   landed.length>=2&&`참고(판단 자료일 뿐 목표가 아님): 이 종류 영상 ${landed.length}편은 렌더 때 컷 길이 중간 ${range(s=>s.pace?.median).map(sec).join('–')}, 자막 분당 ${range(s=>s.text?.captions_per_min).join('–')}개였다`,
   character&&'영상의 성격(지난 것):\n'+character,
   asked?.asked&&'요청: '+short(asked.asked,200),
   (job?.genres?.length||job?.tone)&&'장르: '+[...(job.genres??[]),job.tone].filter(Boolean).join(', '),
   logs.at(-1)?.kindof?.skills?.length&&'스킬: '+logs.at(-1).kindof.skills.join(', '),
   design?.promise&&'보는 사람에게 한 약속: '+short(design.promise,160),
   design?.beats?.length&&'기획한 장면: '+design.beats.slice(0,8).map(b=>short(b.situation,40)).join(' / '),
   design?.captions?.policy&&'자막 방침: '+POLICY[design.captions.policy]+(design.captions.note?' ('+short(design.captions.note,80)+')':''),
   (list=>list.length&&'기획한 연출: '+list.slice(0,8).join(', ')+(list.length>8?' 외 '+(list.length-8)+'개':''))((design?.beats??[]).flatMap(b=>(b.devices??[]).map(v=>deviceName(v.kind)+'('+b.id+')'))),
   stretch.film.data&&(f=>`편집 수치: 클립 ${f.clips}개, 자막 ${f.captions}개, ${f.seconds}초`)(jobFacts(stretch.film.data)),
   ...others.map(o=>`앞선 영상 [${o.project_id}]의 성격:\n${o.text}`)].filter(Boolean),offered:others.map(o=>o.project_id)};
 }
 const paused=async(q,id)=>!!(await q.query('SELECT paused FROM pd_reviews WHERE '+where,[account,id])).rows[0]?.paused;
 const expire=q=>q.query("UPDATE pd_compactions SET status='dropped' WHERE account_id=$1 AND status='claimed' AND expires_at<now()",[account]);
 const upTo=(from,taken)=>({revision:Math.max(from.revision,...taken.map(r=>r.kind==='t'?r.revision:r.kind==='h'?r.last:0)),message:Math.max(from.message,...taken.map(r=>r.message??0)),at:Math.max(from.at??0,...taken.map(r=>r.at))});
 /**
  * The due stretch of a project, read without the lock: nothing a reply needs waits while records are gathered.
  * choose(due, found) may take a part of it from its start, or nothing. Returns {from, found, taken} or null.
  */
 async function due(id,choose=s=>s){
  if((await settings(db)).experiences===false||await paused(db,id))return null;
  if((await db.query("SELECT 1 FROM pd_compactions WHERE "+where+" AND what='compact' AND status='claimed' AND expires_at>now()",[account,id])).rowCount)return null;
  const from=await cursorOf(db,id),found=await recordsOf(db,id,from),all=dueStretch(found.records),taken=all&&choose(all,found);
  return taken?.length?{from,found,taken}:null;
 }
 /** Claims what `due` found, under the lock: only if the project still stands where it stood then. Returns the claim id or null. */
 async function claim(q,id,holder,{from,taken},note){
  await q.query("INSERT INTO pd_reviews(account_id,project_id) VALUES($1,$2),($1,'') ON CONFLICT DO NOTHING",[account,id]);
  if(await paused(q,id))return null;
  await expire(q);
  if((await q.query("SELECT 1 FROM pd_compactions WHERE "+where+" AND what='compact' AND status='claimed'",[account,id])).rowCount)return null;
  const now=await cursorOf(q,id),upto=upTo(from,taken);
  if(now.revision!==from.revision||now.message!==from.message||now.at!==from.at)return null;
  const {rows:[row]}=await q.query(`INSERT INTO pd_compactions(account_id,project_id,status,holder,from_revision,from_message,from_at,upto_revision,upto_message,upto_at,expires_at,note)
    VALUES($1,$2,'claimed',$3,$4,$5,$6,$7,$8,$9,now()+$10*interval '1 minute',$11) RETURNING id`,[account,id,holder,from.revision,from.message,from.at===null?null:new Date(from.at),upto.revision,upto.message,new Date(upto.at),CLAIM,note?JSON.stringify(note):null]);
  return Number(row.id);
 }
 /**
  * Stores what is accepted of an answer to a claim, and moves the cursor. Nothing is stored when the claim is not
  * this holder's any more, the project is paused, or the cursor is not where the stretch began.
  */
 /** The name of its kind of video changed or went: no unit and no block that was sent goes on saying the old one. */
 async function renamed(q,id,name){
  const {rows}=await q.query("UPDATE pd_experiences SET craft_name=$3 WHERE account_id=$1 AND video=$2 AND craft_name<>$3 AND state<>'removed' RETURNING id",[account,id,name]);
  if(rows.length)await unsend(q,rows.map(r=>r.id));
 }
 const store=(claimId,holder,{units,character,objected=[],named=[],unchecked=false,writer,client='',grant=''})=>db.tx(async q=>{
  await hold(q);
  const {rows:[c]}=await q.query("SELECT * FROM pd_compactions WHERE id=$1 AND account_id=$2 AND what='compact' FOR UPDATE",[claimId,account]);
  if(!c||c.status!=='claimed'||c.holder!==holder)return 0;
  const id=c.project_id,drop=async()=>{await q.query("UPDATE pd_compactions SET status='dropped' WHERE id=$1",[claimId]);return 0};
  const now=await cursorOf(q,id);
  if(c.expires_at<new Date()||await paused(q,id)||now.revision!==c.from_revision||now.message!==Number(c.from_message)||now.at!==ms(c.from_at))return drop();
  const stretch=await recordsOf(q,id,{revision:c.from_revision,message:Number(c.from_message),at:ms(c.from_at)},{revision:c.upto_revision,message:Number(c.upto_message),at:ms(c.upto_at)});
  const design=(await latest(q,id,'design')).data,source=(await latest(q,id,'source')).data;
  // Only the provider was given what was in the clips; an agent's own viewing is `media` below.
  if(writer==='provider')for(const r of [...stretch.records,...stretch.context??[]])if(contentOf(r,{film:stretch.film,design,source,id}).known)r.content=true;
  // Looked at the picture or the sound since this stretch began, also after its last record: an agent that comes back looks first.
  const media=writer==='agent'&&!!grant&&(await q.query('SELECT 1 FROM pd_traces WHERE '+where+' AND mcp_grant=$3 AND tool=ANY($4::text[]) AND at>coalesce($5,to_timestamp(0)) LIMIT 1',[account,id,grant,VIEWED,c.from_at])).rowCount>0;
  // The character first: what is formed in this run belongs to the craft it names.
  let text=writer==='provider'?characterText(character?.text,stretch.captions):'';
  // What the creator removed does not come back as a line of what kind of video this is (gone.mjs).
  if(text){const gone=await prints(q),was=x=>{const p=print(x);return p.length>0&&gone.some(g=>samePrint(g,p))};if(text.split('\n').some(l=>was(l.replace(/^[^:]+:\s*/,''))))text=''}
  if(text){
   const {rows:[mine]}=await q.query('SELECT craft,pinned FROM pd_characters WHERE '+where,[account,id]);
   if(!mine?.pinned){
    await renamed(q,id,firstLine(text));
    const like=typeof character.like==='string'&&(await alike(q,id)).find(o=>o.project_id===character.like);
    await q.query(`INSERT INTO pd_characters(account_id,project_id,text,craft,like_project) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(account_id,project_id) DO UPDATE SET text=excluded.text,craft=excluded.craft,like_project=excluded.like_project,at=now()`,[account,id,text,like?like.craft:mine?.craft&&!character.like?mine.craft:randomUUID(),like?like.project_id:null]);
   }
  }
  const craft=await craftFor(q,id),rows=writer==='code'?[]:acceptUnits(units,stretch,{writer,client,grant,objected:new Set(objected),named:new Set(named),prints:await prints(q),print,captions:stretch.captions,craft,media,unchecked});
  // An agent's answer of which nothing can be kept leaves the stretch for whoever reads it next.
  if(writer==='agent'&&!rows.length)return 0;
  // What the creator's hand did is never passed by because a writer left it out: code keeps it, without a reading.
  // The provider was asked to leave plain fixes out, so only where no model read the stretch.
  if(writer!=='provider')rows.push(...codeUnits(stretch,rows,{craft,words:writer==='code'}));
  for(const r of rows)await q.query(`INSERT INTO pd_experiences(account_id,project_id,video,at,craft,craft_name,stage,situation,generic,fact,gist,acts,off_text,told,brought,reading,looked,once,tally,records,writer,client,backing,state,lang)
    VALUES($1,$2,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)`,[account,id,new Date(r.at),r.craft,r.craft_name,r.stage,r.situation,r.generic,r.fact,r.gist,JSON.stringify(r.acts),r.off_text,r.told,r.brought,
    r.reading,r.looked,r.once,r.tally,JSON.stringify(r.records),r.writer,r.client,r.backing,r.state,r.lang??'ko']);
  await q.query("UPDATE pd_compactions SET status='done',note=NULL WHERE id=$1",[claimId]);
  return rows.length;
 });
 /**
  * An experience is spent when it rested on a point the creator removed, at the time it was removed. Being under the
  * same call, message or hand edit is not enough, since each can hold several wishes: it also has to be about the same
  * thing. For a measured point that is the thing its hand moved; for a point in words, about the same words.
  */
 async function spent(q){
  const {rows:gone}=await q.query("SELECT sources,valid_to,evidence->'gone' AS gone,coalesce(evidence->>'subject',evidence->>'was') AS subject FROM pd_lessons WHERE account_id=$1 AND state='rejected' AND valid_to IS NOT NULL",[account]);
  const points=[];
  for(const g of gone){
   const p={traces:new Set(),messages:new Set(),hands:[],subject:g.subject,prints:(g.gone??[]).filter(x=>Array.isArray(x)&&x.length)};
   for(const s of g.sources??[]){
    if(s.void||s.at&&new Date(s.at)>g.valid_to)continue;
    if(Number.isSafeInteger(s.trace))p.traces.add(s.trace);
    if(Number.isSafeInteger(s.message))p.messages.add(s.message);
    const hand=/^hand:(.+):r(\d+)(?::|$)/.exec(s.key??'');
    if(hand)p.hands.push([hand[1],Number(hand[2])+1]);
   }
   if(p.traces.size||p.messages.size||p.hands.length)points.push(p);
  }
  if(!points.length)return [];
  const {rows}=await q.query("SELECT id,video,records,acts,off_text,told,brought FROM pd_experiences WHERE account_id=$1 AND state<>'removed'",[account]);
  return rows.filter(e=>{
   const mine=e.records.filter(r=>!r.context),under=points.filter(p=>mine.some(r=>p.traces.has(r.trace)||p.messages.has(r.message)||r.first&&p.hands.some(([video,n])=>video===e.video&&r.first<=n&&n<=r.last)));
   if(!under.length)return false;
   let words;
   return under.some(p=>p.subject?(e.acts??[]).some(a=>a.subject===p.subject||a.subject===opposite(p.subject))
    :p.prints.length>0&&(words??=[e.off_text,e.told,e.brought].filter(Boolean).map(print).filter(x=>x.length)).some(x=>p.prints.some(g=>samePrint(g,x))));
  }).map(e=>e.id);
 }
 /** Takes the words of these experiences away and keeps only enough to know the same wish again. Sent blocks that quoted them go. */
 async function wipe(q,ids){
  if(!ids.length)return;
  const {rows}=await q.query("SELECT id,off_text,told,brought FROM pd_experiences WHERE account_id=$1 AND id=ANY($2::uuid[]) AND state<>'removed'",[account,ids]);
  for(const e of rows)await q.query("UPDATE pd_experiences SET state='removed',gone=$3,off_text='',told='',brought='',situation='',fact='',gist='' WHERE account_id=$1 AND id=$2",
   [account,e.id,JSON.stringify([e.off_text,e.told,e.brought].filter(Boolean).map(print).filter(p=>p.length))]);
  await unsend(q,ids);
 }
 /**
  * Experiences an agent working on `id` may be told of, newest first. In another video only what says something there:
  * a reading, a telling, or a measured thing the creator moved. A plain fix with nothing behind it stays where it was made.
  */
 async function eligible(q,id,{limit=200}={}){
  if(await paused(q,id))return [];
  const {rows}=await q.query(`SELECT e.* FROM pd_experiences e LEFT JOIN pd_reviews s ON s.account_id=e.account_id AND s.project_id=e.project_id
    WHERE e.account_id=$1 AND (e.video=$2 AND e.project_id=$2 AND e.state IN ('live','unchecked') AND NOT e.tally
      OR e.state IN ('live','final') AND e.backing IN ('hand','words','told') AND NOT e.once AND NOT e.tally AND NOT coalesce(s.paused,false)
        AND (e.off_text<>'' OR e.told<>'' OR jsonb_array_length(e.acts)>0))
    ORDER BY e.at DESC LIMIT $3`,[account,id,limit]);
  const used=new Set(await spent(q));
  // The hand wins, wherever it is recorded: a telling counts for nothing once the creator's hand moved the same thing
  // the other way in that video after the edit the telling is about. The edit log knows, whether or not a unit was made.
  const told=rows.filter(e=>e.backing==='told'&&e.acts.length);
  const {rows:hands}=told.length?await q.query(`SELECT l.video,l.revision,array(SELECT jsonb_array_elements(coalesce(l.changed->'facts','[]'))->>'subject') AS subjects FROM pd_edit_log l
    WHERE l.account_id=$1 AND l.maker='hand' AND NOT l.blind AND l.video=ANY($2::text[])`,[account,[...new Set(told.map(e=>e.video))]]):{rows:[]};
  const beaten=e=>{const after=Math.max(0,...e.records.map(r=>r.revision??0));return hands.some(h=>h.video===e.video&&h.revision>after&&e.acts.some(a=>h.subjects.includes(opposite(a.subject))))};
  return rows.filter(e=>!used.has(e.id)&&!(e.backing==='told'&&beaten(e)));
 }
 return {cursorOf,recordsOf,spent,wipe,craftFor,
  /** A worker with the creator's key is running: until this is ten minutes old, agents are not asked to compress. */
  workerSeen:()=>db.query(`INSERT INTO pd_reviews(account_id,project_id,engine) VALUES($1,'',jsonb_build_object('worker_at',now())) ON CONFLICT(account_id,project_id) DO UPDATE SET engine=coalesce(pd_reviews.engine,'{}')||excluded.engine`,[account]),
  /**
   * For the provider: claims the due stretch of this project, or of the one that has waited longest, and returns
   * {claim, project, header, lines, offered} for the writer, or null when nothing is due.
   */
  async takeStretch(id,{projects}={}){
   // A little at a time: so many runs a day for the whole account, whatever the number of videos.
   if((await db.query("SELECT count(*)::int AS n FROM pd_compactions WHERE account_id=$1 AND what='compact' AND holder='provider' AND status IN ('done','failed') AND at>now()-interval '1 day'",[account])).rows[0].n>=ACCOUNT_DAILY)return null;
   // Other videos whose work since their cursor has ended: the one that has waited longest first. Only among the
   // videos the caller knows to exist; without that list, only the one at hand.
   const others=Array.isArray(projects)?(await db.query(`WITH c AS (SELECT DISTINCT ON (project_id) project_id,upto_revision,upto_message FROM pd_compactions WHERE account_id=$1 AND what='compact' AND status='done' ORDER BY project_id,id DESC),
      w AS (SELECT l.video,max(l.last_at) AS at,count(*) AS n FROM pd_edit_log l LEFT JOIN c ON c.project_id=l.video WHERE l.account_id=$1 AND l.project_id=l.video AND NOT l.backfilled AND NOT l.blind AND l.revision>coalesce(c.upto_revision,0) GROUP BY l.video
       UNION ALL SELECT m.project_id,max(m.created_at::timestamptz),count(*) FROM conversation_messages m LEFT JOIN c ON c.project_id=m.project_id WHERE m.account_id=$1 AND m.role='user' AND m.id>coalesce(c.upto_message,0)
        AND m.created_at::timestamptz>to_timestamp($4::float8/1000) GROUP BY m.project_id)
     SELECT w.video FROM w LEFT JOIN pd_reviews s ON s.account_id=$1 AND s.project_id=w.video WHERE w.video<>$2 AND w.video=ANY($3::text[]) AND NOT coalesce(s.paused,false)
     GROUP BY w.video HAVING max(w.at)<now()-$5*interval '1 minute' OR sum(w.n)>=$6 ORDER BY max(w.at) LIMIT 8`,[account,id,projects,await released(db),GAP,COMPACT_AT])).rows.map(r=>r.video):[];
   for(const project of [id,...others]){
    // A run that failed waits, longer each time, and is tried again: its stretch is never passed over.
    const {rows:[bad]}=await db.query(`SELECT count(*)::int AS n,max(at) AS at FROM pd_compactions WHERE ${where} AND what='compact' AND holder='provider' AND status='failed'
      AND id>coalesce((SELECT max(id) FROM pd_compactions WHERE ${where} AND what='compact' AND status='done'),0)`,[account,project]);
    if(bad.n&&Date.now()-ms(bad.at)<Math.min(BACKOFF*2**(bad.n-1),24*60)*60_000)continue;
    if((await db.query("SELECT count(*)::int AS n FROM pd_compactions WHERE "+where+" AND what='compact' AND holder='provider' AND status IN ('done','failed') AND at>now()-interval '1 day'",[account,project])).rows[0].n>=DAILY)continue;
    await measureLog(db,account,{project,limit:200});
    const found=await due(project);
    if(!found)continue;
    const claimId=await db.tx(async q=>{await hold(q);return claim(q,project,'provider',found)});
    if(!claimId)continue;
    const stretch={...found.found,records:found.taken,context:found.found.context.filter(c=>found.taken.some(r=>r.answers===c.id))},head=await headerOf(db,project,stretch);
    const source=(await latest(db,project,'source')).data,told=[...stretch.context,...stretch.records].map(r=>[r,contentOf(r,{film:stretch.film,design:head.design,source,id:project})]);
    const lines=told.flatMap(([r,content])=>[recordLine(r),...content]);
    // known: the records with something that says what is in their clips. A reading that rests on none of them has only the creator's words.
    return {claim:claimId,project,header:head.lines,lines,offered:head.offered,ids:stretch.records.map(r=>r.id),known:told.filter(([,content])=>content.known).map(([r])=>r.id)};
   }
   return null;
  },
  storeUnits:(claimId,answer)=>store(claimId,'provider',{...answer,writer:'provider'}),
  /** A provider run that failed. Its stretch stays where it is and is tried again later (takeStretch). */
  failStretch:(claimId,error)=>db.tx(async q=>{
   await hold(q);
   return (await q.query("UPDATE pd_compactions SET status='failed',error=$3 WHERE id=$1 AND account_id=$2 AND status='claimed'",[claimId,account,String(error??'').replace(/\0/g,'').slice(0,200)])).rowCount>0;
  }),
  /**
   * Prepares an invitation for the agent behind `grant`, when a stretch that holds its own edits is due and no
   * provider is there to take it. In the background: nothing of this runs inside a reply. The claim covers exactly the
   * records the note shows, from the start of the stretch. Where what lies before the agent's own edit does not fit,
   * code keeps that part itself (what the creator's hand did and said, without a reading), so the next note reaches it.
   */
  async prepareNote(id,grant){
   if(!grant)return null;
   await measureLog(db,account,{project:id,limit:200});
   const engine=await settings(db),worker=engine.worker_at&&Date.now()-Date.parse(engine.worker_at)<WORKER_FRESH*60_000;
   let note,mine=false;
   const found=await due(id,(all,got)=>{
    const newest=all.at(-1),own=all.findIndex(r=>r.kind==='t'&&r.grant===grant);
    if(own<0)return null;
    if(worker&&!(newest.kind==='t'&&newest.maker==='agent'&&Date.now()-newest.at<GAP*60_000))return null;
    const build=shown=>({records:[...got.context.filter(c=>shown.some(r=>r.answers===c.id)),...shown].map(r=>recordLine(r,{most:2})),ask:ASK});
    const fits=shown=>JSON.stringify({id:'n000000',...build(shown)}).length<=NOTE_CHARS;
    let n=0;
    while(n<all.length&&fits(all.slice(0,n+1)))n++;
    // Its own edit is not among what fits: that part is kept by code, and no note is made of it.
    if(n&&n<=own)return all.slice(0,n);
    mine=true;
    if(!n){
     // At least one line, shortened to fit.
     n=1;note=build(all.slice(0,1));
     while(JSON.stringify({id:'n000000',...note}).length>NOTE_CHARS&&note.records.some(l=>l.length>40)){const i=note.records.findIndex(l=>l.length===Math.max(...note.records.map(x=>x.length)));note.records[i]=short(note.records[i],note.records[i].length-20)}
    }else note=build(all.slice(0,n));
    return all.slice(0,n);
   });
   if(!found)return null;
   const claimId=await db.tx(async q=>{await hold(q);return claim(q,id,mine?grant:'code',found,mine?note:null)});
   if(!claimId)return null;
   if(mine)return claimId;
   await store(claimId,'code',{units:[],writer:'code'});
   return this.prepareNote(id,grant);
  },
  /** The invitation prepared for this connection, once a sitting. Only reads what was prepared. Its hour starts when it is offered. */
  offerNote:(id,grant)=>!grant?null:db.tx(async q=>{
   const {rows:[c]}=await q.query(`UPDATE pd_compactions SET offered_at=now(),expires_at=now()+$5*interval '1 minute' WHERE id=(SELECT id FROM pd_compactions WHERE ${where} AND what='compact' AND status='claimed' AND holder=$3 AND note IS NOT NULL AND offered_at IS NULL AND expires_at>now()
      AND NOT EXISTS (SELECT 1 FROM pd_compactions o WHERE o.account_id=$1 AND o.holder=$3 AND o.offered_at>now()-$4*interval '1 hour') ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id,note`,[account,id,grant,SITTING,CLAIM]);
   return c?{id:'n'+c.id,...c.note}:null;
  }),
  /** An agent's answer to its invitation, from work.memory. Anything that does not fit stores nothing and says nothing. */
  async answerNote(grant,memory,client=''){
   const claimId=Number(/^n(\d+)$/.exec(String(memory?.note??''))?.[1]);
   if(!grant||!Number.isSafeInteger(claimId)||!Array.isArray(memory?.units)||JSON.stringify(memory).length>4000)return 0;
   return store(claimId,grant,{units:memory.units,writer:'agent',client,grant});
  },
  /**
   * The experiences nearest to what is asked about: [{id, line, record}] for experience.mjs, at most `most`. This
   * craft first; one from another craft says that it has not come up in videos like this one.
   */
  async here(id,{query=[],most=2,kind}={}){
   const rows=await eligible(db,id);
   if(!rows.length)return [];
   const craft=await craftFor(db,id,kind),parts=query.map(p=>p.text).filter(Boolean).slice(0,6);
   let scored;
   if(parts.length){
    const {rows:near}=await db.query(`SELECT e.id,(SELECT max(word_similarity(p,concat_ws(' ',e.craft_name,e.stage,e.situation,e.gist,e.off_text,e.told))) FROM unnest($3::text[]) p)::float8 AS score FROM pd_experiences e WHERE e.account_id=$1 AND e.id=ANY($2::uuid[])`,[account,rows.map(r=>r.id),parts]);
    const by=new Map(near.map(n=>[n.id,n.score]));
    scored=rows.map(e=>({e,score:by.get(e.id)??0})).filter(x=>x.score>.08);
   }else scored=rows.filter(e=>e.video===id).map(e=>({e,score:0}));
   const mine=e=>e.craft===craft.id||craft.kin.includes(e.craft);
   // What the creator did or said comes before what an agent passed on about the same moment, however new that is.
   const own=e=>e.backing!=='told';
   const selected=scored.sort((a,b)=>mine(b.e)-mine(a.e)||own(b.e)-own(a.e)||b.score-a.score||b.e.at-a.e.at).slice(0,most);
   // Only an already eligible, cited creator response can carry a question. No separate memory index.
   return Promise.all(selected.map(async({e})=>{
    const item={id:e.id,line:hereLine(e,{here:e.video===id,elsewhere:!mine(e)}),hand:e.records.filter(r=>r.first).map(r=>'hand:'+e.video+':r'+(r.first-1))};
    if(!mine(e)||e.video===id||e.project_id!==e.video||!['words','hand'].includes(e.backing))return item;
    const hand=e.records.findLast(r=>!r.context&&r.first&&r.last);
    if(!hand&&!e.records.some(r=>r.sheet))return item;
    const {revision,data}=await latest(db,e.video,'design'),trial=data?._trial;
    if(!trial)return item;
    const marked=trial.feedback&&e.records.some(r=>r.sheet?.revision===revision&&r.sheet.beat===trial.beat);
    if(!marked&&(!hand||hand.first-1<=trial.base_revision))return item;
    const cut=await latest(db,e.video,'timeline'),media=path=>mediaIdFor(e.video,path);
    const was=hand?.last===cut.revision&&hand.first-1>trial.base_revision?await cutAt(db,e.video,hand.first-1):null;
    if(!marked&&!was)return item;
    const before=was&&checkResult(data,trial,{revision:hand.first-1,data:was},media);
    const result=checkResult(data,trial,cut,media);
    if(!marked)delete result.creator;
    const question=retest(trial,result,before);
    return question?{...item,retest:question}:item;
   }));
  },
  /** For the creator's page: the character of this video, and what happened, newest first. */
  async page(id){
   const {rows:[c]}=await db.query('SELECT text,pinned FROM pd_characters WHERE '+where,[account,id]),used=new Set(await spent(db));
   const {rows}=await db.query(`SELECT e.* FROM pd_experiences e LEFT JOIN pd_reviews s ON s.account_id=e.account_id AND s.project_id=e.project_id
     WHERE e.account_id=$1 AND e.state IN ('live','unchecked','final') AND (e.video=$2 OR e.backing IN ('hand','words','told') AND NOT e.once AND NOT e.tally AND NOT coalesce(s.paused,false)) ORDER BY e.at DESC LIMIT 20`,[account,id]);
   return {character:c?{text:c.text,pinned:c.pinned}:null,
    happened:rows.filter(e=>!used.has(e.id)).map(e=>({id:e.id,here:e.video===id,at:e.at.toISOString().slice(0,10),craft:e.craft_name,situation:e.situation,gist:e.gist,fact:e.fact,acts:actWords(e.acts),
     // basis: whose reading it is, in a word, for a page that says it in its own words. Which client passed something on is not shown.
     basis:!e.off_text?'none':e.reading==='creator'?e.looked==='notes'?'both':'words':e.reading==='told'?'told':'reading',reading:e.off_text,told:e.told,brought:e.brought,tally:e.tally,once:e.once,backing:e.backing}))};
  },
  /** Removing one experience: its words go, a print of them stays. */
  removeExperience:(q,id)=>wipe(q,[id]),
  async rewriteCharacter(q,id,text){
   const craft=await craftFor(q,id);
   const kept=[...text].slice(0,CHARACTER_CHARS).join(''),{rows:[job]}=await q.query('SELECT genres,tone FROM pd_reviews WHERE '+where,[account,id]);
   await renamed(q,id,kept?firstLine(kept):craftOf(account,mainGenre(job?.genres)??'',job?.tone??'').name);
   await q.query(`INSERT INTO pd_characters(account_id,project_id,text,craft,pinned) VALUES($1,$2,$3,$4,true) ON CONFLICT(account_id,project_id) DO UPDATE SET text=excluded.text,pinned=true,at=now()`,[account,id,kept,craft.described||(await q.query('SELECT 1 FROM pd_characters WHERE '+where,[account,id])).rowCount?craft.id:randomUUID()]);
  },
  /** The video is deleted: what happened in it and what it was stay with the account, final. */
  async keep(q,id){
   await q.query("UPDATE pd_experiences SET project_id='',state=CASE state WHEN 'live' THEN 'final' ELSE state END WHERE "+where,[account,id]);
   await q.query('UPDATE pd_characters SET deleted_at=now() WHERE '+where,[account,id]);
  },
  /** What could not be tidied when it happened. */
  async tidy(q){
   await wipe(q,await spent(q));
   await expire(q);
   // A video deleted while the server before this one was running: what it left is kept as from a deleted video.
   await q.query(`UPDATE pd_experiences e SET project_id='',state=CASE state WHEN 'live' THEN 'final' ELSE state END WHERE e.account_id=$1 AND e.project_id<>'' AND NOT EXISTS (SELECT 1 FROM pd_reviews s WHERE s.account_id=$1 AND s.project_id=e.project_id)`,[account]);
   await q.query(`UPDATE pd_characters c SET deleted_at=now() WHERE c.account_id=$1 AND c.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM pd_reviews s WHERE s.account_id=$1 AND s.project_id=c.project_id)`,[account]);
  },
 };
}
