// How memory forms. Runs in the background after work that already happened, inside one short
// transaction, without a model: it reads the work ledger (pd_traces), the review trail, the
// screening history and the cut itself, turns them into evidence, and lets items gain or lose
// strength. It never reads the benchmark or reference stores.
//
// A lesson is a measured fact of an edit (edit-facts.mjs) or the creator's own words. What an agent writes, a
// reason, a finding or a note, stays in the record of its project: it can say that something counts, never what.
import {createHash,randomUUID} from 'node:crypto';
import {foreign,knownGenres,likeness,outcomeOf,sameAdvice,sameHidden,SAME,strengthOf,strings,tidyRule,traitsOf,withoutCaptions} from '../memory-core.mjs';
import {factLine,factRole,jobFacts,lessonFacts,opposite} from '../edit-facts.mjs';
import {ruleGenres} from '../production-director.mjs';
import {genreKey} from '../genre-skills.mjs';
import {shownClip} from '../caption-state.mjs';
import {proven,rebase,step} from '../review-state.mjs';

const REMEDY={cut:'cuts',text:'dialogue',direction:'planning',sound:'sound'};
const LIMITS={traces:100,settle:6,items:800,pairs:40,links:5,skill:3,ledger:1000};
const alive=i=>['approved','formed'].includes(i.state)&&!i.valid_to;
/** Reaches every project of the account. */
const wide=i=>i.project_id===''||i.scope==='creator';
const taught=i=>i.sources.some(s=>s.kind==='taught'&&!s.void);
/**
 * May this item reach another project? Its words are measured facts, or the creator said, wrote or approved them.
 * A quote that a client relayed is not checked here, so it stays in its own project.
 */
const portable=i=>i.state==='approved'||taught(i)||['creator','choice'].includes(i.origin)||!!i.evidence?.subject;
export const PORTABLE=a=>`(${a}.state='approved' OR ${a}.origin IN ('creator','choice') OR ${a}.evidence ? 'subject')`;
export const clipDigest=c=>createHash('sha256').update(JSON.stringify(shownClip(c))).digest('hex').slice(0,16);

/** Every retested fix of a screening history, over all its plan versions, with what became of it. */
export function harvest(book){
 const open=new Map(),closed=new Map(),pairs=new Map();
 let print;
 for(const [index,item] of (book?.log??[]).entries()){
  if(item.plan||item.phase==='draft')print=undefined;
  if(item.print){print=item.print;rebase(open,print)}
  step(open,closed,item,print,index);
  const seen=new Set();
  for(const [key,c] of closed){
   seen.add(key);
   const f=c.before.finding,id=[item.version,c.index,f.id,f.role??'direction',Math.round((f.at??0)*1000)].join(':');
   if(!c.evidence)continue;
   const row=pairs.get(key)??{id,version:item.version,at:item.date,c,signed:false};
   row.void=false;
   if(item.phase==='complete'){row.signed=true;row.final=print;row.signoff=index}
   pairs.set(key,row);
  }
  // It failed again on a later render, so the earlier pass proves nothing any more.
  if(item.findings)for(const [key,p] of pairs)if(p.version===item.version&&!seen.has(key))p.void=true;
 }
 return [...pairs.values()];
}
const joinGenres=(a,b)=>!a?.length||!b?.length||!a.some(g=>b.includes(g))?[]:[...new Set([...a,...b])];
const addStats=(a,b)=>Object.fromEntries([...new Set([...Object.keys(a),...Object.keys(b)])].map(k=>[k,(a[k]??0)+(b[k]??0)]));

/** proved(q, prints, baseline) -> whether server render checks back these prints. Returns what changed. */
export async function form(q,account,id,{proved,now=new Date()}){
 const key=[account,id];
 await q.query("INSERT INTO pd_reviews(account_id,project_id) VALUES($1,$2),($1,'') ON CONFLICT DO NOTHING",key);
 const job=(await q.query('SELECT revision,paused,semantic,book,genres,traits,digested,forgotten_at FROM pd_reviews WHERE account_id=$1 AND project_id=$2 FOR UPDATE',key)).rows[0];
 const latest=async scope=>{
  const row=(await q.query('SELECT revision,data::text AS data FROM edit_revisions WHERE account_id=$1 AND scope=$2 AND project_id=$3 ORDER BY revision DESC LIMIT 1',[account,scope,id])).rows[0];
  return row?{revision:row.revision,data:JSON.parse(row.data)}:{revision:0,data:null};
 };
 const drafts=new Map();
 // Putting another kept cut on the timeline undoes nothing: an edit is judged by where its own cut had got to.
 const switches=((await latest('review')).data?.switches??[]).filter(Number.isSafeInteger).sort((a,b)=>a-b);
 const draftAt=async revision=>{
  if(!Number.isSafeInteger(revision)||revision<1)return null;
  if(!drafts.has(revision)){
   const row=(await q.query("SELECT data::text AS data FROM edit_revisions WHERE account_id=$1 AND scope='timeline' AND project_id=$2 AND revision=$3",[...key,revision])).rows[0];
   drafts.set(revision,row?JSON.parse(row.data):null);
  }
  return drafts.get(revision);
 };
 const cut=await latest('timeline');
 drafts.set(cut.revision,cut.data);
 const learn=!job.paused,cutoff=job.forgotten_at?job.forgotten_at.getTime():0;
 const {rows:items}=await q.query(`SELECT id,project_id,rule,scope,channel,state,origin,stance,turned,genres,strength,stats,sources,skill,evidence,embeddable,superseded_by,valid_to,invalid_reason,created_at,confirmed_at
   FROM pd_lessons WHERE account_id=$1 ORDER BY (valid_to IS NULL) DESC,strength DESC,created_at DESC LIMIT ${LIMITS.items}`,[account]);
 const was=new Map(items.map(i=>[i.id,JSON.stringify(i)])),fresh=[];
 for(const i of items)i.genres??=ruleGenres(i.rule);
 const byId=wanted=>{
  let i=items.find(x=>x.id===wanted);
  for(let hops=0;i&&!alive(i)&&i.superseded_by&&i.invalid_reason!=='contradicted'&&hops<8;hops++)i=items.find(x=>x.id===i.superseded_by);
  return i;
 };
 const retire=(i,reason,by)=>Object.assign(i,{state:'superseded',valid_to:now,invalid_reason:reason,superseded_by:by??null,skill:null});
 const attach=(i,s)=>{const at=i.sources.findIndex(x=>x.key===s.key);if(at<0)i.sources=[...i.sources,s].slice(-40);else i.sources=i.sources.with(at,{...i.sources[at],...s})};
 /** Does `text` leave out words of a film that this item still has? What the creator approved is never reworded. */
 const hides=(i,text)=>!i.evidence?.subject&&i.state!=='approved'&&!taught(i)&&!i.rule.includes('…')&&text.includes('…');
 /** Checked words stay before relayed ones, then the stronger wording; the other one is retired, not deleted. */
 function join(a,b){
  if(a===b)return a;
  // "This project only" was the creator's decision, so such an item stays home.
  const bound=i=>taught(i)&&!wide(i);
  if(a.project_id!==b.project_id&&(bound(a)||bound(b)||!portable(a)||!portable(b)))return null;
  const [keep,drop]=[a,b].sort((x,y)=>taught(y)-taught(x)||portable(y)-portable(x)||wide(y)-wide(x)||y.strength-x.strength);
  const across=a.project_id!==b.project_id,hidden=hides(keep,drop.rule)&&(portable(drop)||!portable(keep));
  let into=keep;
  if(across&&!wide(keep)||hidden){
   into={...keep,id:randomUUID(),...(hidden?{rule:drop.rule}:{}),...(across?{project_id:'',scope:'creator',channel:''}:{}),state:'formed',sources:[...keep.sources],stats:{...keep.stats},skill:null,created_at:now};
   items.push(into);fresh.push(into);retire(keep,'merged',into.id);
  }
  for(const s of drop.sources)if(!into.sources.some(x=>x.key===s.key))attach(into,s);
  into.stats=addStats(into.stats,drop.stats);into.genres=joinGenres(into.genres,drop.genres);
  if(into.project_id==='')into.embeddable=into.embeddable&&drop.embeddable;
  retire(drop,'merged',into.id);
  return into;
 }
 let corpus;
 /** Text that exists in this project but was not said by the creator or found by a reviewer. */
 async function elsewhere(text){
  corpus??=await (async()=>{
   const source=await latest('source'),review=await latest('review');
   return [...strings((cut.data?.clips??[]).map(c=>c.cues)),...strings((cut.data?.overlays??[]).map(o=>o.label)),...strings(source.data),...strings(review.data?.research)].filter(t=>t.length>5);
  })();
  if(foreign(text,corpus))return true;
  const {rows}=await q.query("SELECT text FROM knowledge_chunks c WHERE account_id=$1 AND project_id=$2 AND EXISTS (SELECT 1 FROM knowledge_documents d WHERE d.id=c.document_id AND d.kind='file') ORDER BY word_similarity($3,text) DESC LIMIT 3",[...key,text]);
  return foreign(text,rows.map(r=>r.text));
 }
 /** Adds one piece of evidence to the item it speaks for, or starts a new one. */
 async function learnFrom(source,{rule,subject,role,stance='use',origin,evidence,film=[]}){
  const s={project:id,...source};
  const known=items.find(i=>i.sources.some(x=>x.key===s.key));
  if(known){attach(known,s);return known}
  if(s.void||Date.parse(s.at)<=cutoff)return null;
  let text;
  if(subject){text=factLine(subject);role=factRole(subject)}
  else{
   // Whoever says it, a line of the film in it stays with the film. The rest is still the creator's sentence.
   text=tidyRule(withoutCaptions(rule,[cut.data,...film].flatMap(d=>(d?.clips??[]).flatMap(c=>(c.cues??[]).map(x=>x.text)))));
   if(!text||await elsewhere(text))return null;
  }
  const alike=i=>subject?[subject,opposite(subject)].includes(i.evidence?.subject):(!i.evidence?.subject||i.state==='approved')&&i.evidence?.role===role&&(sameAdvice(i.rule,text)||sameHidden(i.rule,text));
  const near=items.filter(i=>(i.project_id===id||portable(i))&&alike(i)).sort((a,b)=>alive(b)-alive(a)||(b.project_id===id)-(a.project_id===id)||(subject?0:likeness(b.rule,text)-likeness(a.rule,text)));
  // The same thing measured the other way round is the opposite advice.
  const says=i=>(i.stance==='avoid')!==(!!subject&&i.evidence.subject!==subject);
  const facing=near.find(i=>alive(i)&&says(i)!==(stance==='avoid')&&(i.project_id===id||wide(i)));
  if(facing){
   attach(facing,{key:'against:'+s.key,kind:'contradicted',project:id,at:s.at,by:s.by});
   if(!['statement','pair'].includes(s.kind))return facing;
  }
  let twin=near.find(i=>i.stance===stance&&(!subject||i.evidence.subject===subject));
  if(twin)twin=byId(twin.id)??twin;
  // The creator's checked words take the place of a relayed version of them.
  const relayed=s.kind==='statement'&&twin&&alive(twin)&&!portable(twin)?twin:null;
  if(relayed)twin=undefined;
  // Removed or overruled before: the evidence is noted there and the idea stays out of recall.
  // The wording without the film's words replaces one that still has them, but a relayed one never replaces
  // checked words: any quotation mark in it leaves a `…` too. See join().
  if(twin&&(twin.project_id===id||wide(twin)||!alive(twin))&&!(alive(twin)&&hides(twin,text)&&(s.kind==='statement'||!portable(twin)))){
   attach(twin,s);
   if(wide(twin)&&alive(twin)&&job.genres.length)twin.genres=joinGenres(twin.genres,job.genres);
   return twin;
  }
  const made={id:randomUUID(),project_id:id,rule:text,scope:'project',channel:'',state:'formed',origin,stance,turned:false,genres:job.genres,strength:0,stats:{},
   sources:[...relayed?.sources??[],s],skill:null,evidence:{role,...evidence,...(subject?{subject}:{})},embeddable:job.semantic,superseded_by:null,valid_to:null,invalid_reason:null,created_at:now,confirmed_at:now};
  made.strength=strengthOf(made).strength;
  items.push(made);fresh.push(made);
  if(relayed)retire(relayed,'merged',made.id);
  return twin&&(join(twin,made)??made)||made;
 }
 /** One piece of evidence for each thing an edit measurably changed. `name` is its key; what it no longer shows is void. */
 async function learnFacts(name,source,facts,{evidence,...about}){
  const said=new Set(),out=[];
  for(const {subject,count} of facts){
   const key=name+':'+subject;
   said.add(key);
   const item=await learnFrom({...source,key,count},{...about,subject,evidence});
   if(item)out.push(item);
  }
  for(const i of items)for(const x of i.sources)if(x.key===name?!!x.void!==!!source.void:x.key.startsWith(name+':')&&!said.has(x.key)&&!x.void)attach(i,{...x,void:x.key!==name||!!source.void});
  return out;
 }

 // ---- 1. What became of earlier edits. This is where the next job speaks for or against an item.
 const ledger=(await q.query(`SELECT id,at,source,client,model,tool,message_id,request,used,revision_before,revision_after,operations,outcome,judged_revision,parts,why
   FROM pd_traces WHERE account_id=$1 AND project_id=$2 AND revision_after IS NOT NULL AND (parts IS NULL OR judged_revision IS NULL OR judged_revision<$3)
   ORDER BY id DESC LIMIT ${LIMITS.settle}`,[...key,cut.revision])).rows;
 const screened=new Set((job.book?.log??[]).map(x=>x.print?.timelineRevision).filter(Boolean));
 for(const t of ledger.reverse()){
  const [before,after]=[await draftAt(t.revision_before),await draftAt(t.revision_after)];
  if(!after)continue;
  if(!t.parts){
   const old=new Map((before?.clips??[]).map(c=>[c.id,clipDigest(c)]));
   const touched=after.clips.filter(c=>old.get(c.id)!==clipDigest(c)),left=new Set(after.clips.map(c=>c.id));
   t.parts=[...touched.slice(0,12).map(c=>({clip:c.id,digest:clipDigest(c),path:c.path,from:c.startMs,to:c.startMs+Math.round(c.durationMs*(c.rate??1))})),
    ...[...old.keys()].filter(k=>!left.has(k)).slice(0,6).map(clip=>({clip,removed:true}))];
   await q.query('UPDATE pd_traces SET parts=$2 WHERE id=$1',[t.id,JSON.stringify(t.parts)]);
  }
  // Silence is not approval: something has to have happened after the edit.
  const left=switches.find(r=>r>t.revision_after),until=left?left-1:cut.revision;
  const moved=until>t.revision_after||screened.has(t.revision_after)||!left&&(await q.query(`SELECT
    EXISTS(SELECT 1 FROM conversation_messages WHERE account_id=$1 AND project_id=$2 AND role='user' AND id>$3 AND $3>0)
    OR EXISTS(SELECT 1 FROM render_jobs WHERE account_id=$1 AND project_id=$2 AND status='done' AND created_at>$4)
    OR EXISTS(SELECT 1 FROM pd_traces WHERE account_id=$1 AND project_id=$2 AND id>$5 AND request<>'' AND at>$6::timestamptz+interval '10 minutes') AS yes`,
   [...key,t.message_id??0,t.at.getTime(),t.id,t.at])).rows[0].yes;
  if(!moved)continue;
  let outcome=outcomeOf(before,after,await draftAt(until)??cut.data);
  // Whatever was known before another cut took its place still holds, except that it was taken back.
  if(outcome==='replaced')outcome=t.outcome==='reversed'?null:t.outcome;
  await q.query('UPDATE pd_traces SET outcome=$2,judged_revision=$3 WHERE id=$1',[t.id,outcome,cut.revision]);
  if(!learn||outcome===t.outcome)continue;
  for(const used of t.used){
   const i=byId(used),share=1/t.used.length;
   if(!i)continue;
   i.stats={...i.stats};
   if(t.outcome)i.stats[t.outcome]=Math.max(0,(i.stats[t.outcome]??0)-share);
   if(outcome)i.stats[outcome]=(i.stats[outcome]??0)+share;
   if(outcome==='kept')i.confirmed_at=now;
  }
  const what=t.operations.filter(o=>!['proposal','consult'].includes(o)).join(', ');
  // An edit that somebody gave a reason for was an attempt at something. What it was is read from the two cuts.
  const tried=t.why&&likeness(t.why,t.request)<SAME&&!(t.request&&t.why.includes(t.request));
  if((outcome==='reversed'||t.outcome==='reversed')&&what)
   await learnFacts('undone:'+t.id,{kind:'reversal',at:t.at.toISOString(),revision:t.revision_after,trace:Number(t.id),by:t.client,void:outcome!=='reversed'||!tried},
    lessonFacts(before,after),{stance:'avoid',origin:'reversal'});
 }

 // ---- 2. What was said along the way.
 const notes=(await q.query(`SELECT id,at,source,client,model,message_id,notes,revision_before,revision_after FROM pd_traces WHERE account_id=$1 AND project_id=$2 AND NOT digested ORDER BY id LIMIT ${LIMITS.traces}`,key)).rows;
 for(const t of learn?notes:[]){
  const stamp={at:t.at.toISOString(),trace:Number(t.id),...(t.message_id?{message:Number(t.message_id)}:{}),by:t.client,...(t.model?{model:t.model}:{})};
  for(const [n,said] of (t.notes?.said??[]).entries()){
   const checked=t.source==='pd',film=[await draftAt(t.revision_before),await draftAt(t.revision_after)];
   const item=await learnFrom({key:'said:'+t.id+':'+n,kind:checked?'statement':'reported',...stamp},{film,rule:said.quote,role:said.role??'direction',stance:said.stance??'use',origin:checked?'creator':'reported'});
   const old=said.against&&item&&byId(said.against);
   if(!old||old===item||!alive(old)||old.project_id!==id&&!wide(old))continue;
   attach(old,{key:'against:'+t.id+':'+n,kind:'contradicted',project:id,...stamp});
   // The creator's newer words win at once over what only formed by itself, and at the second time over what they taught.
   const times=old.sources.filter(s=>s.kind==='contradicted'&&!s.void).length;
   if(checked&&(!taught(old)&&old.project_id===id||times>=2))retire(old,'contradicted',item.id);
  }
  for(const p of t.notes?.pairs??[])await q.query(`UPDATE pd_pairs SET ${p.answer}=${p.answer}+1 WHERE account_id=$1 AND ((a=$2 AND b=$3) OR (a=$3 AND b=$2)) AND asked>0`,[account,p.a,p.b]);
 }
 if(notes.length)await q.query('UPDATE pd_traces SET digested=true WHERE id=ANY($1::bigint[])',[notes.map(t=>t.id)]);

 // ---- 3. Findings that were fixed and checked, and screened before/after pairs.
 const review=await latest('review'),done={...job.digested};
 if(learn&&(done.review!==review.revision||done.book!==job.revision)){
  for(const f of review.data?.findings??[]){
   const last=f.checks?.at(-1),name='finding:'+id+':'+f.id;
   if(!last||last.result==='cannot_tell')continue;
   const base={at:last.createdAt??now.toISOString(),revision:f.revision,checked:last.revision,by:f.author,...(f.at_ms===undefined?{}:{seconds:f.at_ms/1000}),scene:f.clip_id??'cut'};
   const about={origin:'finding',evidence:{scene:f.clip_id??'cut',at:(f.at_ms??0)/1000}};
   // A dismissed finding was an opinion nobody followed. It stays in the review record.
   const facts=last.result==='resolved'?lessonFacts(await draftAt(f.revision),await draftAt(last.revision),{clip:f.clip_id,at:f.at_ms,role:f.role}):[];
   await learnFacts(name,{...base,kind:'finding',basis:last.basis,isolation:last.isolation,...(last.result==='resolved'?{}:{void:true})},facts,about);
  }
  for(const p of harvest(job.book).slice(-LIMITS.pairs)){
   const {c}=p,old=c.before,role=old.finding.role??'direction';
   const proof=!p.void&&proven(c)&&await proved(q,[c.print,...(p.final?[p.final]:[])],old.print);
   const facts=lessonFacts(await draftAt(old.print?.timelineRevision),await draftAt(c.print?.timelineRevision),{at:(old.finding.at??0)*1000,role});
   for(const item of await learnFacts('pair:'+id+':'+p.id,{kind:'pair',proof,signed:p.signed,void:p.void,at:p.at,scene:old.finding.id,seconds:c.finding.at,revision:c.print?.timelineRevision??null},facts,
    {origin:'review',evidence:{version:p.version,scene:c.finding.id,before:old.index,after:c.index,oldAt:old.finding.at,at:c.finding.at}}))
    if(item.evidence?.after===c.index&&item.project_id===id){
     const {proof:_,...e}=item.evidence;
     item.evidence={...e,...(proof?{proof:'render_check'}:{}),...(p.signed?{signoff:p.signoff}:{})};
    }
  }
  done.review=review.revision;done.book=job.revision;
 }

 // ---- 4. A reported note counts once an edit that followed it stayed.
 for(const i of learn?items.filter(alive):[])for(const s of i.sources)if(s.kind==='reported'&&!s.backed&&s.project===id&&s.trace){
  const kept=(await q.query("SELECT 1 FROM pd_traces WHERE account_id=$1 AND project_id=$2 AND id>=$3 AND outcome='kept' AND at<=$4::timestamptz+interval '1 day' LIMIT 1",[...key,s.trace,s.at])).rows.length;
  if(kept)attach(i,{...s,backed:true});
 }

 // ---- 5. Choices that keep coming back. Three finished cuts, not one.
 const finished=job.book?.phase==='complete'||cut.revision>=5;
 const traits=finished?traitsOf(cut.data):job.traits;
 if(learn&&finished&&JSON.stringify(traits)!==JSON.stringify(job.traits)){
  await q.query('UPDATE pd_reviews SET traits=$3 WHERE account_id=$1 AND project_id=$2',[...key,traits]);
  for(const name of new Set([...Object.keys(traits),...Object.keys(job.traits)])){
   for(const value of new Set([traits[name],job.traits[name]].filter(Boolean))){
    const {rows}=await q.query("SELECT project_id FROM pd_reviews WHERE account_id=$1 AND traits->>$2=$3 AND NOT paused AND project_id<>''",[account,name,value]);
    const known=items.find(i=>i.origin==='choice'&&i.rule.startsWith('Often chosen: '+name+' '+value));
    if(known)known.sources=rows.map(r=>({key:'choice:'+name+':'+value+':'+r.project_id,kind:'choice',project:r.project_id,at:now.toISOString()}));
    else if(rows.length>=3){
     const made={id:randomUUID(),project_id:'',rule:'Often chosen: '+name+' '+value,scope:'creator',channel:'',state:'formed',origin:'choice',stance:'use',turned:false,genres:[],strength:0,stats:{},
      sources:rows.map(r=>({key:'choice:'+name+':'+value+':'+r.project_id,kind:'choice',project:r.project_id,at:now.toISOString()})),skill:null,evidence:{role:'direction'},embeddable:false,superseded_by:null,valid_to:null,invalid_reason:null,created_at:now,confirmed_at:now};
     items.push(made);
    }
   }
  }
 }

 // ---- 6. Converge: answers from whoever worked, then the closest unanswered neighbour of each new item.
 if(learn){
  const {rows:pairs}=await q.query('SELECT * FROM pd_pairs WHERE account_id=$1 AND same+conflict>0',[account]);
  for(const p of pairs){
   const [a,b]=[byId(p.a),byId(p.b)];
   if(a&&b&&a!==b&&alive(a)&&alive(b)){
    if(p.same-p.different-p.conflict>=(p.likeness>=.2?1:2))join(a,b);
    else if(p.conflict>p.same+p.different){
     const [,weak]=[a,b].sort((x,y)=>taught(y)-taught(x)||y.strength-x.strength);
     attach(weak,{key:'conflict:'+p.a+':'+p.b,kind:'contradicted',project:id,at:now.toISOString()});
     if(p.conflict>=2&&!taught(weak))retire(weak,'contradicted',weak===a?b.id:a.id);
    }else continue;
   }
   if(![a,b].every(i=>i&&alive(i))||a===b||p.conflict>=2)await q.query('DELETE FROM pd_pairs WHERE account_id=$1 AND a=$2 AND b=$3',[account,p.a,p.b]);
  }
 }

 // ---- 7. Strength, and what a skill carries.
 for(const i of items)if(alive(i)){
  Object.assign(i,strengthOf(i));
  if(!i.sources.some(s=>!s.void&&s.kind!=='contradicted')&&!(i.stats.reversed>0))i.strength=0;
 }
 const load={};
 for(const i of items.filter(i=>alive(i)&&wide(i)).sort((a,b)=>!!b.skill-!!a.skill||b.strength-a.strength)){
  const spread=new Set(i.sources.filter(s=>!s.void&&s.kind!=='contradicted').map(s=>s.project)).size;
  const fits=portable(i)&&i.strength>=(i.skill?.45:.6)&&!i.turned&&i.stance==='use'&&i.rule.length<=300&&(taught(i)||spread>=2);
  const target=i.genres.length===1&&knownGenres(i.genres).length?genreKey(i.genres[0]):i.genres.length?null:REMEDY[i.evidence?.role]??'planning';
  i.skill=fits&&target&&(load[target]??0)<LIMITS.skill?target:null;
  if(i.skill)load[target]=(load[target]??0)+1;
 }
 for(const i of items){
  const old=was.get(i.id),row=[account,i.project_id,i.id,i.rule,i.scope,i.channel,i.state,i.origin,i.stance,i.turned,i.genres,i.strength,i.stats,JSON.stringify(i.sources),i.skill,i.evidence,i.embeddable,i.superseded_by,i.valid_to,i.invalid_reason,i.confirmed_at,i.created_at];
  if(old===JSON.stringify(i))continue;
  await q.query(`INSERT INTO pd_lessons(account_id,project_id,id,rule,scope,channel,state,origin,stance,turned,genres,strength,stats,sources,skill,evidence,embeddable,superseded_by,valid_to,invalid_reason,confirmed_at,created_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
    ON CONFLICT(account_id,project_id,id) DO UPDATE SET state=$7,turned=$10,genres=$11,strength=$12,stats=$13,sources=$14,skill=$15,evidence=$16,embeddable=$17,superseded_by=$18,valid_to=$19,invalid_reason=$20,confirmed_at=$21`,row);
  if(!alive(i)&&old)await q.query('DELETE FROM pd_vectors WHERE account_id=$1 AND id=$2',[account,i.id]);
 }
 // Close in role and wording, but not close enough to decide here. Someone who is working anyway may say.
 for(const i of fresh.filter(i=>alive(i)&&!i.evidence?.subject).slice(0,LIMITS.links)){
  const near=items.filter(x=>x!==i&&alive(x)&&!x.evidence?.subject&&(x.project_id===i.project_id||portable(x)&&portable(i))&&x.evidence?.role===i.evidence?.role&&x.stance===i.stance&&(x.project_id===i.project_id||wide(x)||!taught(x)))
   .map(x=>({x,l:likeness(x.rule,i.rule)})).filter(p=>p.l>=.1&&(p.l<SAME||!sameAdvice(p.x.rule,i.rule))).sort((a,b)=>b.l-a.l)[0];
  if(near)await q.query('INSERT INTO pd_pairs(account_id,a,b,likeness) VALUES($1,least($2::uuid,$3::uuid),greatest($2::uuid,$3::uuid),$4) ON CONFLICT DO NOTHING',[account,i.id,near.x.id,near.l]);
 }

 // ---- 8. The job record.
 const log=(await q.query(`SELECT count(*) FILTER (WHERE revision_after IS NOT NULL)::int AS edits,count(*) FILTER (WHERE outcome='kept')::int AS kept,count(*) FILTER (WHERE outcome='reversed')::int AS reversed,
   array_agg(DISTINCT client) FILTER (WHERE client<>'') AS clients FROM pd_traces WHERE account_id=$1 AND project_id=$2`,key)).rows[0];
 if(learn&&(log.edits||cut.revision)){
  // Read by other projects, so it holds numbers and portable items only.
  const mine=items.filter(i=>portable(i)&&i.sources.some(s=>s.project===id&&!s.void)&&i.state!=='rejected');
  const texts=kind=>mine.filter(i=>i.sources.some(s=>s.project===id&&!s.void&&kind.includes(s.kind))).slice(0,5).map(i=>({id:i.id,text:i.rule.slice(0,160)}));
  const facts=jobFacts(cut.data),record={facts,revision:cut.revision,edits:log.edits,kept:log.kept,reversed:log.reversed,clients:log.clients??[],
   fixed:texts(['pair','finding']),said:texts(['statement','taught']),taken_back:texts(['reversal'])};
  await q.query(`INSERT INTO pd_episodes(account_id,project_id,brief,genres,status,record,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(account_id,project_id) DO UPDATE SET brief=$3,genres=$4,status=$5,record=$6,updated_at=$7`,
   [...key,[...job.genres,facts.clips+' clips',facts.captions+' captions',facts.seconds+' s'].join(' · '),job.genres,job.book?.phase==='complete'?'signed_off':screened.size||review.data?.renders?.length?'rendered':'active',record,now]);
 }
 if(JSON.stringify(done)!==JSON.stringify(job.digested))await q.query('UPDATE pd_reviews SET digested=$3 WHERE account_id=$1 AND project_id=$2',[...key,done]);
 await q.query(`DELETE FROM pd_traces WHERE account_id=$1 AND project_id=$2 AND digested AND id<(SELECT id FROM pd_traces WHERE account_id=$1 AND project_id=$2 ORDER BY id DESC OFFSET ${LIMITS.ledger} LIMIT 1)`,key);
 // Another job may have gone quiet before its last evidence was read.
 return (await q.query(`SELECT project_id FROM pd_traces WHERE account_id=$1 AND project_id<>$2 AND NOT digested AND at<$3::timestamptz-interval '1 hour' ORDER BY id LIMIT 1`,[account,id,now])).rows[0]?.project_id;
}
