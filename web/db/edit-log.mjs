// The edit log: one durable record per step of work on a cut (016_edit_log.sql). A step is a run of consecutive
// saves of one video by the same maker answering the same ask; an agent that answers one request with twelve saves
// leaves one row. Written in three steps so that a record can never be missing and no save waits for measuring:
// a row with the revision in the transaction that saves it, who it was and whether it goes on the step before when
// the ledger line arrives, and what changed from the start of the step to its end once the step is closed or idle.
// Code writes all of it. A row is never deleted; the one row that goes is the provisional one of a save that turns
// out to continue a step, in the transaction that extends that step by it.
import {isDeepStrictEqual} from 'node:util';
import {clipParts,cutSnapshot,MEASURE,snapshotDelta} from '../edit-facts.mjs';
import {changedClips} from '../edit-review.mjs';
import {changeKinds,subjectsOf,swapped} from '../reactions.mjs';
import {changedDevices} from '../devices.mjs';
import {mediaIdFor} from '../media-id.mjs';
import {arrangeTimeline} from '../timeline.mjs';

const line=(x,max)=>String(x??'').replace(/\0/g,'').replace(/\s+/g,' ').trim().slice(0,max);
/** Minutes without a save after which a step is over, whoever made it. Hand-set. */
export const STEP_IDLE=5;
/** Minutes before a hand edit in which what the creator played counts as what they had in front of them. Hand-set. */
const PLAYED=30;
const CAPTIONS=['caption_pass','caption_direct','subtitles','captions','caption'];
export const kindOfEdit=(tool,operations=[])=>tool==='timeline_import'?'import':tool==='timeline_restore'?'restore':tool==='local_captions'||operations.some(o=>CAPTIONS.includes(o))?'captions':'edit';
/** Kinds of saves that can go on with the step before. A whole new cut, a cut brought back and another version begin their own. */
const GROWS=['edit','captions'];
const within=(a,b)=>Math.abs(new Date(b)-new Date(a))<STEP_IDLE*60_000;
const close=(q,account,project,at,below)=>q.query('UPDATE pd_edit_log SET closed_at=$3 WHERE account_id=$1 AND video=$2 AND closed_at IS NULL AND ($4::int IS NULL OR revision<$4)',[account,project,at,below??null]);
export const closeSteps=(q,account,project)=>close(q,account,project,new Date());

/**
 * Step 1, inside the transaction that saves the revision. A save by hand goes on with the creator's open step; any
 * other save gets a row of its own until its ledger line says whose it is. A paused project writes nothing; the fill
 * makes the rows later. alone: no other document was saved with it (a version switch saves the review document too).
 */
export async function logSave(q,account,project,{revision,base,at,hand,alone=true}){
 if((await q.query('SELECT 1 FROM pd_reviews WHERE account_id=$1 AND project_id=$2 AND paused',[account,project])).rowCount)return;
 const {rows:[prev]}=await q.query('SELECT seq,revision,maker,kind,last_at,closed_at FROM pd_edit_log WHERE account_id=$1 AND video=$2 ORDER BY revision DESC LIMIT 1 FOR UPDATE',[account,project]);
 if(prev&&prev.revision>=revision)return;
 if(hand&&alone&&prev&&!prev.closed_at&&prev.maker==='hand'&&prev.kind==='hand'&&prev.revision===revision-1&&within(prev.last_at,at))
  return q.query('UPDATE pd_edit_log SET revision=$2,revisions=revisions+1,last_at=$3,measure=NULL WHERE seq=$1',[prev.seq,revision,at]);
 // Somebody else goes on, or the creator does after an agent: what stood open is over.
 if(prev&&!prev.closed_at&&(hand||prev.maker==='hand'||!alone))await close(q,account,project,at);
 await q.query(`INSERT INTO pd_edit_log(account_id,project_id,video,revision,revision_before,base,at,last_at,maker,kind,closed_at) VALUES($1,$2,$2,$3,$3-1,$4,$5,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
  [account,project,revision,Number.isSafeInteger(base)?base:null,at,hand?'hand':'tool',hand?'hand':'edit',alone?null:at]);
}

/**
 * Step 2, with the ledger line: who it was, with what, and what they were asked. The saves of this line become one
 * row; when the step before is still open and is the same maker answering the same ask, they go on with it instead.
 * t: as trace() takes it.
 */
export async function logTrace(q,account,project,t,traceId){
 if(!Number.isSafeInteger(t.revisionAfter))return;
 const before=t.revisionBefore??t.revisionAfter-1,operations=(t.operations??[]).slice(0,12).map(o=>line(o,40)),kind=kindOfEdit(t.tool,operations),maker=t.source==='pd'?'pd':'agent';
 const {rows:mine}=await q.query("SELECT seq,revision,revision_before,revisions,at,last_at,kind,closed_at FROM pd_edit_log WHERE account_id=$1 AND video=$2 AND revision>$3 AND revision<=$4 AND maker='tool' ORDER BY revision FOR UPDATE",[account,project,before,t.revisionAfter]);
 if(!mine.length)return;
 const row=mine.at(-1),first=mine[0],seen=t.messageId&&t.source==='pd'?(await q.query("SELECT meta::jsonb->'seen' AS seen FROM conversation_messages WHERE account_id=$1 AND project_id=$2 AND id=$3",[account,project,t.messageId])).rows[0]?.seen:null;
 // A call that saved several revisions is one change.
 if(mine.length>1)await q.query('DELETE FROM pd_edit_log WHERE seq=ANY($1::bigint[])',[mine.slice(0,-1).map(r=>r.seq)]);
 const mineKind=row.kind==='switch'||kind==='edit'&&row.kind==='restore'?row.kind:kind,asked=line(t.request,1000),why=line(t.why,600),client=line(t.client,80),grant=line(t.grant,80);
 const kindof={...(t.skills?.length?{skills:t.skills.slice(0,8).map(s=>line(s?.id??s,48))}:{}),...(t.intent?{intent:line(t.intent,40)}:{})};
 const {rows:[prev]}=await q.query('SELECT seq,revision,maker,client,mcp_grant,asked,message_id,kind,blind,last_at,closed_at,operations,why FROM pd_edit_log WHERE account_id=$1 AND video=$2 AND revision=$3 FOR UPDATE',[account,project,first.revision_before]);
 const goesOn=prev&&!prev.closed_at&&!row.closed_at&&prev.maker===maker&&prev.client===client&&prev.mcp_grant===grant&&prev.asked===asked&&(maker!=='pd'||String(prev.message_id??'')===String(t.messageId??''))
  &&GROWS.includes(prev.kind)&&GROWS.includes(mineKind)&&prev.blind===!!t.blind&&within(prev.last_at,first.at);
 if(goesOn){
  await q.query('DELETE FROM pd_edit_log WHERE seq=$1',[row.seq]);
  await q.query(`UPDATE pd_edit_log SET revision=$2,revisions=revisions+$3,last_at=$4,operations=$5,trace_id=$6,why=$7,kind=CASE WHEN kind=$8 THEN kind ELSE 'edit' END,measure=NULL,kindof=coalesce(kindof,'{}')||$9::jsonb WHERE seq=$1`,
   [prev.seq,row.revision,t.revisionAfter-before,row.last_at,[...new Set([...prev.operations,...operations])].slice(0,12),traceId,prev.why&&why&&!prev.why.includes(why)?line(prev.why+' / '+why,600):prev.why||why,mineKind,JSON.stringify(kindof)]);
  return;
 }
 if(prev&&!prev.closed_at)await close(q,account,project,first.at,first.revision_before+1);
 await q.query(`UPDATE pd_edit_log SET revision_before=$2,revisions=$3,at=$4,maker=$5,client=$6,model=$7,mcp_grant=$8,tool=$9,operations=$10,kind=$11,trace_id=$12,message_id=$13,asked=$14,why=$15,
   restored_to=coalesce($16,restored_to),blind=$17,seen=coalesce($18::jsonb,seen),kindof=coalesce(kindof,'{}')||$19::jsonb,closed_at=CASE WHEN $11=ANY($20::text[]) THEN closed_at ELSE coalesce(closed_at,last_at) END,measure=NULL WHERE seq=$1`,
  [row.seq,before,t.revisionAfter-before,first.at,maker,client,line(t.model,60),grant,line(t.tool,40),operations,mineKind,traceId,t.messageId??null,asked,why,Number.isSafeInteger(t.restoredTo)?t.restoredTo:null,!!t.blind,
   seen?JSON.stringify({...seen,how:'chat'}):null,JSON.stringify(kindof),GROWS]);
}

/**
 * Step 3: compares the cut before a step with the cut it left, for every step that is over (closed, or idle for
 * STEP_IDLE minutes) and was not measured since it last grew. Returns how many it did. project: only that one.
 * open: also steps that may still grow; they are measured again if they do.
 */
export async function measureLog(db,account,{project,limit=50,open=false}={}){
 const {rows}=await db.query(`SELECT seq,video,project_id,revision,revision_before,revisions,at,maker,kind,base FROM pd_edit_log WHERE account_id=$1 AND measure IS NULL AND ($2::text IS NULL OR video=$2)
   AND ($4 OR closed_at IS NOT NULL OR last_at<now()-$5*interval '1 minute') ORDER BY video,revision LIMIT $3`,[account,project??null,limit,open,STEP_IDLE]);
 const cuts=new Map(),cut=async(video,revision)=>{
  const key=video+'\n'+revision;
  if(revision>0&&!cuts.has(key))cuts.set(key,(await db.query("SELECT data::text AS data FROM edit_revisions WHERE account_id=$1 AND scope='timeline' AND project_id=$2 AND revision=$3",[account,video,revision])).rows[0]);
  const row=cuts.get(key);
  return row?JSON.parse(row.data):null;
 };
 const docs=new Map(),doc=async(video,scope)=>{
  const key=video+'\n'+scope;
  if(!docs.has(key))docs.set(key,(await db.query('SELECT data::text AS data FROM edit_revisions WHERE account_id=$1 AND scope=$2 AND project_id=$3 ORDER BY revision DESC LIMIT 1',[account,scope,video])).rows[0]);
  const row=docs.get(key);
  return row?JSON.parse(row.data):null;
 };
 let done=0;
 const one=async r=>{
  const after=await cut(r.video,r.revision),before=await cut(r.video,r.revision_before);
  // Its cut is not there (never on this server): measured as nothing, so nobody comes back for it.
  if(!after){await db.query('UPDATE pd_edit_log SET measure=$3 WHERE seq=$1 AND measure IS NULL AND revision=$2',[r.seq,r.revision,MEASURE]);return}
  const design=await doc(r.video,'design'),review=await doc(r.video,'review');
  const ids=before?changedClips(before,after):[],{starts}=arrangeTimeline(after.clips??[]),places=(after.clips??[]).flatMap((c,i)=>ids.includes(c.id)?[[starts[i],starts[i]+c.durationMs]]:[]);
  // Nothing for a first cut or another whole one: those devices were not put into what stood. A file on the creator's
  // computer has one id everywhere; one on the server is known by its id in this project.
  const devices=before&&!swapped(before,after)?changedDevices(before,after,path=>path.startsWith('local/')?path:mediaIdFor(r.video,path)):[];
  const snapshot=cutSnapshot(after,design);
  const {rows:[prev]}=await db.query('SELECT snapshot FROM pd_edit_log WHERE account_id=$1 AND video=$2 AND revision=$3',[account,r.video,r.revision_before]);
  const delta=before?snapshotDelta(prev?.snapshot??cutSnapshot(before,design),snapshot):{};
  // Another kept cut came onto the timeline, or a cut that was there before came back: neither is an edit of what stood.
  let kind=r.kind,restored=null;
  if((review?.switches??[]).some(s=>s>r.revision_before&&s<=r.revision))kind='switch';
  else if(['edit','hand'].includes(kind)&&r.revisions===1&&before&&!isDeepStrictEqual(before,after)){
   const {rows:[same]}=await db.query(`WITH mine AS (SELECT data::text AS data FROM edit_revisions WHERE account_id=$1 AND scope='timeline' AND project_id=$2 AND revision=$3)
     SELECT r.revision FROM edit_revisions r,mine WHERE account_id=$1 AND scope='timeline' AND project_id=$2 AND revision<$3-1
      AND CASE WHEN octet_length(r.data::text)=octet_length(mine.data) THEN r.data::jsonb=mine.data::jsonb ELSE false END ORDER BY revision DESC LIMIT 1`,[account,r.video,r.revision]);
   if(same){kind='restore';restored=same.revision}
  }
  const {rows:[answers]}=ids.length?await db.query('SELECT revision FROM pd_edit_log WHERE account_id=$1 AND video=$2 AND revision<=$3 AND clips && $4::text[] ORDER BY revision DESC LIMIT 1',[account,r.video,r.revision_before,ids.slice(0,40)]):{rows:[]};
  // What the creator played last before changing something by hand.
  const {rows:[view]}=r.maker==='hand'?await db.query(`SELECT revision,to_ms FROM pd_views WHERE account_id=$1 AND project_id=$2 AND at<=$3 AND at>$3::timestamptz-$4*interval '1 minute' ORDER BY at DESC,id DESC LIMIT 1`,[account,r.video,r.at,PLAYED]):{rows:[]};
  const played=view&&await cut(r.video,view.revision),at=played&&arrangeTimeline(played.clips??[]).starts;
  const seen=view?{revision:view.revision,...(played?{clip_id:played.clips.findLast((_,i)=>at[i]<=view.to_ms)?.id}:{}),at_ms:view.to_ms,how:'played'}:null;
  const {rows:[job]}=await db.query('SELECT genres,tone FROM pd_reviews WHERE account_id=$1 AND project_id=$2',[account,r.video]);
  // Only while it is the step that was read: one that grew meanwhile is measured again.
  const {rowCount}=await db.query(`UPDATE pd_edit_log SET changed=$2,parts=$3,clips=$4,from_ms=$5,to_ms=$6,answers=$7,seen=coalesce(seen,$8::jsonb),snapshot=$9,delta=$10,kindof=$11::jsonb||coalesce(kindof,'{}'),
    kind=CASE WHEN kind IN ('edit','hand') THEN $12 ELSE kind END,restored_to=coalesce(restored_to,$13),measure=$14,closed_at=CASE WHEN $12 IN ('switch','restore') THEN coalesce(closed_at,last_at) ELSE closed_at END
   WHERE seq=$1 AND measure IS NULL AND revision=$15`,
   [r.seq,JSON.stringify({facts:before?subjectsOf(before,after):[],kinds:changeKinds(before,after),swapped:!!before&&swapped(before,after),...(devices.length?{devices}:{})}),JSON.stringify(before?clipParts(before,after,ids):[]),ids.slice(0,40),
    places.length?Math.min(...places.map(p=>p[0])):null,places.length?Math.max(...places.map(p=>p[1])):null,answers?.revision??null,seen&&JSON.stringify(seen),JSON.stringify(snapshot),JSON.stringify(delta),
    JSON.stringify({genres:job?.genres??[],tone:job?.tone??''}),kind,restored,MEASURE,r.revision]);
  done+=rowCount;
 };
 // A cut that cannot be read is measured as nothing, alone: every other step of the account is still measured.
 for(const r of rows)try{await one(r)}catch{await db.query('UPDATE pd_edit_log SET measure=$3 WHERE seq=$1 AND measure IS NULL AND revision=$2',[r.seq,r.revision,MEASURE]).catch(()=>{})}
 return done;
}

/**
 * Makes the records that are missing: from before this release, from a pause that ended, from a server that did not
 * write them. Revisions are gathered into steps by the same rule as live ones: the same maker and ask where the
 * ledger line still exists, the hand's consecutive saves, and never across STEP_IDLE minutes. Up to `limit`
 * revisions a run, oldest first. `backfilled` says the kind of video is today's, not necessarily what it was then.
 * Returns how many revisions it covered.
 */
export async function fillLog(db,account,limit=200){
 const {rows}=await db.query(`SELECT r.project_id AS video,r.revision,r.made,r.base,r.created_at::timestamptz AS at FROM edit_revisions r WHERE r.account_id=$1 AND r.scope='timeline'
    AND NOT EXISTS (SELECT 1 FROM pd_edit_log l WHERE l.account_id=$1 AND l.video=r.project_id AND l.revision_before<r.revision AND l.revision>=r.revision)
    AND NOT EXISTS (SELECT 1 FROM pd_reviews s WHERE s.account_id=$1 AND s.project_id=r.project_id AND s.paused)
   ORDER BY r.project_id,r.revision LIMIT $2`,[account,limit+1]);
 if(!rows.length)return 0;
 const more=rows.length>limit,batch=rows.slice(0,limit),videos=[...new Set(batch.map(r=>r.video))];
 const {rows:lines}=await db.query(`SELECT id,project_id AS video,source,client,model,tool,operations,message_id,request,asked,why,revision_before,revision_after,mcp_grant FROM pd_traces
   WHERE account_id=$1 AND project_id=ANY($2::text[]) AND revision_after IS NOT NULL AND source<>'studio' ORDER BY id`,[account,videos]);
 const {rows:switched}=await db.query(`SELECT DISTINCT ON (project_id) project_id AS video,data::jsonb->'switches' AS switches FROM edit_revisions WHERE account_id=$1 AND scope='review' AND project_id=ANY($2::text[]) ORDER BY project_id,revision DESC`,[account,videos]);
 const turns=new Map(switched.map(s=>[s.video,new Set(s.switches??[])]));
 // A render ended whatever step was open then.
 const {rows:renders}=await db.query(`SELECT project_id AS video,to_timestamp(coalesce(finished_at,updated_at)/1000.0) AS at FROM render_jobs WHERE account_id=$1 AND project_id=ANY($2::text[]) AND status='done'
   UNION ALL SELECT project_id,(reactions->0->>'at')::timestamptz FROM pd_traces WHERE account_id=$1 AND project_id=ANY($2::text[]) AND source='studio' AND tool='render'`,[account,videos]);
 const rendered=(video,from,to)=>renders.some(x=>x.video===video&&x.at>from&&x.at<=to);
 const steps=[];
 for(const r of batch){
  const t=lines.find(l=>l.video===r.video&&r.revision>l.revision_before&&r.revision<=l.revision_after),hand=r.made==='hand',operations=t?.operations??[];
  const kind=turns.get(r.video)?.has(r.revision)?'switch':hand?'hand':t?kindOfEdit(t.tool,operations):'edit',asked=t?t.asked||t.request:'';
  const maker=hand?'hand':t?t.source==='pd'?'pd':'agent':'tool',who=[maker,t?.client??'',t?.mcp_grant??'',asked,maker==='pd'?t.message_id:''].join('\n'),last=steps.at(-1);
  const grows=k=>k==='hand'||GROWS.includes(k);
  if(last&&last.video===r.video&&last.revision===r.revision-1&&last.who===who&&maker!=='tool'&&grows(last.kind)&&grows(kind)&&(last.kind==='hand')===(kind==='hand')&&(last.trace===t?.id||within(last.last_at,r.at)&&!rendered(r.video,last.last_at,r.at)))
   Object.assign(last,{revision:r.revision,revisions:last.revisions+1,last_at:r.at,operations:[...new Set([...last.operations,...operations])].slice(0,12),trace:t?.id??last.trace,kind:last.kind===kind?kind:'edit'});
  else steps.push({video:r.video,who,revision_before:r.revision-1,revision:r.revision,revisions:1,base:r.base,at:r.at,last_at:r.at,maker,kind,client:t?.client??'',model:t?.model??'',grant:t?.mcp_grant??'',tool:t?.tool??'',operations,trace:t?.id??null,
   message:t?.message_id??null,asked,why:t?.why??''});
 }
 // The run stops in the middle of a step: its rest comes with the next run, as one row.
 if(more&&steps.length>1&&steps.at(-1).video===rows[limit].video)steps.pop();
 let covered=0;
 for(const s of steps){
  const {rowCount}=await db.query(`INSERT INTO pd_edit_log(account_id,project_id,video,revision_before,revision,revisions,base,at,last_at,closed_at,maker,kind,client,model,mcp_grant,tool,operations,trace_id,message_id,asked,why,backfilled)
    VALUES($1,$2,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,true) ON CONFLICT DO NOTHING`,
   [account,s.video,s.revision_before,s.revision,s.revisions,s.base,s.at,s.last_at,s.maker,s.kind,s.client,s.model,s.grant,s.tool,s.operations,s.trace,s.message,line(s.asked,1000),s.why]);
  covered+=rowCount?s.revisions:0;
 }
 return covered;
}
