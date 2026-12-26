// How memory forms. Runs in the background after work that already happened, inside one short
// transaction, without a model: it reads the work ledger (pd_traces), the review trail, the
// screening history and the cut itself and turns them into evidence. Only what the creator did or said takes a
// side; how sides add up is memory-engine.mjs. It never reads the benchmark or reference stores.
//
// A lesson is a measured fact of an edit (edit-facts.mjs) or the creator's own words. What an agent writes, a
// reason, a finding or a note, stays in the record of its project: it can say that something counts, never what.
import {createGone} from './gone.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {foreign,knownGenres,likeness,outcomeOf,sameAdvice,sameHidden,sameWords,SAME,samePrint,strings,tidyRule,traitsOf,withoutCaptions,wholePrint,wordPrint} from '../memory-core.mjs';
import {factLine,factName,factRole,opposite,jobFacts,lessonFacts} from '../edit-facts.mjs';
import {ruleGenres} from '../production-director.mjs';
import {genreKey,mainGenre} from '../genre-skills.mjs';
import {captionFacts,shortCues,shownClip} from '../caption-state.mjs';
import {bound,proven,rebase,step,unresolved} from '../review-state.mjs';
import {closed,findingView} from '../review-trail.mjs';
import {inOwnWords,inWords,isMeasured,leftOpen} from '../experience.mjs';
import {addReaction,handReaction,handRuns,pickFacts,pickOf,subjectsOf} from '../reactions.mjs';
import {foldVideos,healthOf,keepSources,ONE_VIDEO,sharedCredit,sideOf,START,strongest,talkShare,tuneRate,weightOf} from '../memory-engine.mjs';

const REMEDY={cut:'cuts',text:'dialogue',direction:'planning',sound:'sound'};
const LIMITS={traces:100,settle:6,hand:8,items:800,pairs:40,links:5,skill:3,ledger:1000};
const factOf=on=>on.startsWith('item:')?on:factName(on);
const alive=i=>['approved','formed'].includes(i.state)&&!i.valid_to;
/** Reaches every project of the account. */
const wide=i=>i.project_id===''||i.scope==='creator';
const taught=i=>i.sources.some(s=>s.kind==='taught'&&!s.void);
/** Removed by the creator. What had happened by then is spent; the point can form again from what happens later. */
const removed=i=>i?.state==='rejected';
const time=at=>{const t=at instanceof Date?at.getTime():Date.parse(at??'');return Number.isFinite(t)?t:0};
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
 const job=(await q.query('SELECT revision,paused,semantic,book,genres,tone,traits,digested FROM pd_reviews WHERE account_id=$1 AND project_id=$2 FOR UPDATE',key)).rows[0];
 const latest=async scope=>{
  const row=(await q.query('SELECT revision,data::text AS data FROM edit_revisions WHERE account_id=$1 AND scope=$2 AND project_id=$3 ORDER BY revision DESC LIMIT 1',[account,scope,id])).rows[0];
  return row?{revision:row.revision,data:JSON.parse(row.data)}:{revision:0,data:null};
 };
 const drafts=new Map();
 // Putting another kept cut on the timeline undoes nothing: an edit is judged by where its own cut had got to.
 const review=await latest('review'),switches=(review.data?.switches??[]).filter(Number.isSafeInteger).sort((a,b)=>a-b);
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
 const engine={...START,...(await q.query("SELECT engine FROM pd_reviews WHERE account_id=$1 AND project_id=''",[account])).rows[0]?.engine},weigh={now:now.getTime(),rate:engine.rate,talk:engine.talk};
 const kind={genre:mainGenre(job.genres),tone:job.tone};
 const learn=!job.paused;
 const {rows:items}=await q.query(`SELECT id,project_id,rule,scope,channel,state,origin,stance,turned,genres,strength,stats,sources,skill,evidence,embeddable,superseded_by,valid_to,invalid_reason,created_at,confirmed_at
   FROM pd_lessons WHERE account_id=$1 ORDER BY (valid_to IS NULL) DESC,strength DESC,created_at DESC LIMIT ${LIMITS.items}`,[account]);
 const was=new Map(items.map(i=>[i.id,JSON.stringify(i)])),fresh=[];
 for(const i of items)i.genres??=ruleGenres(i.rule);
 // Written by the creator while the words were still read by what had been measured. See change() in pd-memory.mjs.
 for(const i of items)if(alive(i)&&i.evidence?.subject&&!isMeasured(i)&&i.sources.some(s=>s.kind==='taught'&&!s.void)){
  const {subject,...rest}=i.evidence,at=i.sources.filter(s=>s.kind==='taught'&&!s.old).map(s=>s.at??'').sort().at(-1)||new Date(i.created_at).toISOString();
  i.evidence={...rest,was:i.stance==='avoid'?opposite(subject):subject,written:rest.written??at};
  i.sources=i.sources.map(s=>{const side=sideOf(s);return s.old||s.void||['taught','statement'].includes(s.kind)?s:{...s,old:rest.past?.length||1,...(side?{for:side}:{})}});
  i.stance='use';
 }
 const byId=wanted=>{
  let i=items.find(x=>x.id===wanted);
  for(let hops=0;i&&!alive(i)&&i.superseded_by&&i.invalid_reason!=='contradicted'&&hops<8;hops++)i=items.find(x=>x.id===i.superseded_by);
  return i;
 };
 const retire=(i,reason,by)=>Object.assign(i,{state:'superseded',valid_to:now,invalid_reason:reason,superseded_by:by??null,skill:null});
 /** What the item weighed for this kind of video before this one said anything. */
 const foreseen=(i,s)=>Math.round(weightOf(foldVideos(i.sources.filter(x=>x.project!==s.project)),s.project===id?kind:{genre:s.genre,tone:s.tone},weigh)*1000)/1000;
 /** Adds or updates one piece of evidence. The first side a video takes keeps the weight that applied before it, see healthOf(). */
 function attach(i,s){
  let at=i.sources.findIndex(x=>x.key===s.key),old=i.sources[at];
  const written=time(i.evidence?.written);
  if(written&&s.kind!=='taught'&&!s.void){
   // Before the creator wrote it anew: history of the earlier sentence. Afterwards, the same kind of act is a new one.
   if(time(s.at)<=written)s={...s,old:old?.old??i.evidence.past?.length??1};
   else if(old?.old){i.sources=i.sources.with(at,{...old,key:old.key+'@'+old.old});at=-1;old=undefined}
  }
  const first=sideOf({...old,...s})&&!sideOf(old)&&!i.sources.some(x=>x!==old&&x.project===s.project&&sideOf(x));
  const before=first?foreseen(i,s):0;
  const next={...old,...s,...(before?{before}:{})};
  i.sources=at<0?keepSources([...i.sources,next]):i.sources.with(at,next);
 }
 /** Also when the creator wrote the sentence: what it is about can still be measured. */
 const measured=i=>i.evidence?.subject?factName(i.evidence.subject):null;
 /** 1 when this measured change is what the item says, -1 when it is the opposite of it. */
 const facing=(i,subject)=>((i.evidence.subject??i.evidence.was)===subject?1:-1)*(i.stance==='avoid'?-1:1);
 /** Does `text` leave out words of a film that this item still has? What the creator approved is never reworded. */
 const hides=(i,text)=>!i.evidence?.subject&&i.state!=='approved'&&!taught(i)&&!i.rule.includes('…')&&text.includes('…');
 /** Checked words stay before relayed ones, then the stronger wording; the other one is retired, not deleted. */
 function join(a,b){
  if(a===b)return a;
  // "This project only" was the creator's decision, so such an item stays home.
  const bound=i=>(taught(i)||i.state==='approved')&&!wide(i);
  // Two sentences the creator wrote stay two, whoever thinks they say the same.
  if(taught(a)&&taught(b))return null;
  if(a.project_id!==b.project_id&&(bound(a)||bound(b)||!portable(a)||!portable(b)))return null;
  const [keep,drop]=[a,b].sort((x,y)=>taught(y)-taught(x)||portable(y)-portable(x)||wide(y)-wide(x)||y.strength-x.strength);
  const across=a.project_id!==b.project_id,hidden=hides(keep,drop.rule)&&(portable(drop)||!portable(keep));
  let into=keep;
  if(across&&!wide(keep)||hidden){
   into={...keep,id:randomUUID(),...(hidden?{rule:drop.rule,evidence:{...keep.evidence,...(drop.evidence.whole?{whole:drop.evidence.whole}:{})}}:{}),...(across?{project_id:'',scope:'creator',channel:''}:{}),state:'formed',sources:[...keep.sources],stats:{...keep.stats},skill:null,created_at:now};
   items.push(into);fresh.push(into);retire(keep,'merged',into.id);
  }
  // The same thing measured the other way round is one row: what spoke for the one speaks against the other.
  const turn=measured(into)&&measured(drop)?facing(into,drop.evidence.subject)*(drop.stance==='avoid'?-1:1):1;
  into.sources=keepSources([...into.sources,...drop.sources.filter(s=>!into.sources.some(x=>x.key===s.key)).map(s=>turn>0?s:{...s,for:-sideOf(s),...(s.before?{before:-s.before}:{}),...(s.way?{way:-s.way}:{})})]);
  into.stats=addStats(into.stats,drop.stats);if(nobodys(keep)||drop.sources.some(sideOf))into.genres=joinGenres(into.genres,drop.genres);
  if(into.project_id==='')into.embeddable=into.embeddable&&drop.embeddable;
  retire(drop,'merged',into.id);
  return into;
 }
 /**
  * Two items that an agent says are the same become one only while neither says anything of the creator: no word of
  * theirs, and no reaction. Anything else would let an answer remove what they said or count it twice.
  */
 const nobodys=i=>!inOwnWords(i)&&i.state!=='approved'&&!i.sources.some(sideOf);
 let corpus,prints;
 /** Whether the creator removed about this sentence. Its text is gone; what is left can only be compared. */
 async function goneBefore(text){
  // Removed as a point, a unit or a memory: it is the same sentence coming back (gone.mjs).
  prints??=await createGone(account,x=>wordPrint(x,account)).guard(q);
  return prints(text);
 }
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
 /**
  * Adds one piece of evidence to the item it speaks for, or starts a new one. One measured thing is one row for the
  * account, whichever way it went, so evidence for the other way is evidence against it.
  */
 async function learnFrom(source,{rule,subject,role,stance='use',origin,evidence,film=[],make=true}){
  const s={project:id,genre:kind.genre,tone:kind.tone,...source},side=sideOf({...s,for:s.for});
  const aimed=i=>subject&&(i.evidence?.subject??i.evidence?.was)?{...s,for:side*facing(i,subject)*(stance==='avoid'?-1:1)}:s;
  const last=i=>byId(i.id)??i,when=time(s.at);
  /** Measured, about a point that is a sentence of the creator since: before that it is its history, afterwards none of its business. */
  const reworded=i=>!!subject&&!!last(i).evidence?.written&&!measured(last(i))&&when>time(last(i).evidence.written);
  const known=items.find(i=>i.sources.some(x=>x.key===s.key)&&!reworded(i));
  if(known&&!removed(byId(known.id)??known)){attach(known,aimed(known));return known}
  if(known&&(!side||time(s.at)<=time((byId(known.id)??known).valid_to)))return null;
  if(s.void)return null;
  let text;
  if(subject){text=factLine(subject);role=factRole(subject)}
  else{
   // Whoever says it, a line of the film in it stays with the film. The rest is still the creator's sentence.
   text=tidyRule(withoutCaptions(rule,[cut.data,...film].flatMap(d=>(d?.clips??[]).flatMap(c=>(c.cues??[]).map(x=>x.text)))));
   if(!text||await elsewhere(text))return null;
  }
  // Where something was left out, only the words as they were said can tell whether it is the same sentence.
  const whole=!subject&&text.includes('…')?wholePrint(rule,account):undefined,person=['statement','reported'].includes(s.kind);
  const close=i=>sameAdvice(i.rule,text)||sameHidden(i.rule,text);
  // Close wording can say the opposite ("faster", "slower"), so words of the creator are one sentence only when they
  // are the same words. Notes of agents and reviewers are still gathered by how close they are.
  const same=i=>person||inWords(i)?i.evidence?.whole?i.evidence.whole===(whole??wholePrint(rule,account)):!i.rule.includes('…')&&sameWords(i.rule,rule):close(i);
  const gone=i=>removed(byId(i.id)??i),alike=i=>subject?measured(i)===factName(subject):!measured(i)&&i.evidence?.role===role&&(same(i)||s.kind!=='statement'&&gone(i)&&close(i));
  const found=items.filter(i=>(i.project_id===id||portable(i))&&alike(i)&&!reworded(i));
  // Removed: what had happened by then does not bring it back, and a record without a side never does.
  if(found.some(i=>gone(i)&&(!side||time(s.at)<=time((byId(i.id)??i).valid_to))))return null;
  const near=found.filter(i=>!gone(i)&&(!subject||alive(last(i)))).sort((a,b)=>alive(b)-alive(a)||(b.project_id===id)-(a.project_id===id)||(subject?wide(b)-wide(a):likeness(b.rule,text)-likeness(a.rule,text)));
  let twin=near.find(i=>subject||i.stance===stance);
  if(twin)twin=byId(twin.id)??twin;
  // The creator's checked words take the place of a relayed version of them.
  const relayed=s.kind==='statement'&&twin&&alive(twin)&&!portable(twin)?twin:null;
  if(relayed)twin=undefined;
  // Overruled before: the evidence is noted there and the idea stays out of recall.
  // The wording without the film's words replaces one that still has them, but a relayed one never replaces
  // checked words: any quotation mark in it leaves a `…` too. See join().
  if(twin&&(twin.project_id===id||wide(twin)||!alive(twin))&&!(alive(twin)&&hides(twin,text)&&(s.kind==='statement'||!portable(twin)))){
   attach(twin,aimed(twin));
   if((side||nobodys(twin))&&wide(twin)&&alive(twin)&&job.genres.length)twin.genres=joinGenres(twin.genres,job.genres);
   return twin;
  }
  // What the creator did by hand or chose is told as what happened (db/experiences.mjs), in meaning. It still counts for a
  // point that is there; it does not make a point of the thing changed, which would be a count per thing again.
  if(!make)return null;
  if(s.kind==='reported'&&await goneBefore(text))return null;
  const made={id:randomUUID(),project_id:id,rule:text,scope:'project',channel:'',state:'formed',origin,stance,turned:false,genres:job.genres,strength:0,stats:{},
   sources:[...relayed?.sources??[],s],skill:null,evidence:{role,...evidence,...(subject?{subject}:{}),...(whole?{whole}:{})},embeddable:job.semantic,superseded_by:null,valid_to:null,invalid_reason:null,created_at:now,confirmed_at:now};
  // An item of another project already said something about it. The two become one just below.
  const before=twin&&side?foreseen(twin,s)*(subject?facing(twin,subject)*(stance==='avoid'?-1:1):1):0;
  if(subject||before)made.sources=[...made.sources.slice(0,-1),{...s,...(subject&&side?{for:side}:{}),...(before?{before}:{})}];
  items.push(made);fresh.push(made);
  if(relayed)retire(relayed,'merged',made.id);
  return twin&&(join(twin,made)??made)||made;
 }
 /** One piece of evidence for each thing an edit measurably changed. `name` is its key; what it no longer shows is void. */
 async function learnFacts(name,source,facts,{evidence,...about}){
  const said=new Set(),out=[];
  for(const {subject,count,...own} of facts){
   const key=name+':'+subject;
   said.add(key);
   const item=await learnFrom({...source,...own,key,count},{...about,subject,evidence});
   if(item)out.push(item);
  }
  for(const i of items)for(const x of i.sources)if(!x.old)if(x.key===name?!!x.void!==!!source.void:x.key.startsWith(name+':')&&!said.has(x.key)&&!x.void)attach(i,{...x,void:x.key!==name||!!source.void});
  return out;
 }

 /** Evidence of one kind of video follows that video: a corrected genre corrects it here too. */
 const kinds=new Map((await q.query("SELECT project_id,genres,tone FROM pd_reviews WHERE account_id=$1 AND project_id<>''",[account])).rows.map(r=>[r.project_id,{genre:mainGenre(r.genres),tone:r.tone}]));
 for(const i of items)if(i.sources.some(s=>{const k=kinds.get(s.project);return k&&(s.genre!==k.genre||s.tone!==k.tone)}))i.sources=i.sources.map(s=>({...s,...kinds.get(s.project)}));
 // Rows from when each direction had its own. Their texts stay readable in the history.
 for(const name of new Set(items.filter(alive).map(measured).filter(Boolean))){
  let into;
  for(const i of items.filter(i=>alive(i)&&measured(i)===name&&i.state!=='approved'))into=into?join(into,i)??into:i;
 }

 // ---- 0. What the creator did with the results: edits by hand and undone turns, as flags on the result they answer.
 const done={...job.digested},results=(await q.query('SELECT id,at,source,revision_before,revision_after,reactions FROM pd_traces WHERE account_id=$1 AND project_id=$2 AND revision_after IS NOT NULL ORDER BY id',key)).rows;
 /** Adds a flag to the last result at or before this revision (or ledger line). A creator who works alone answers nobody. */
 async function flag(reaction,{revision,before}){
  const t=results.findLast(t=>revision===undefined?Number(t.id)<=before:t.revision_after<=revision);
  if(!t||!learn)return null;
  const next=addReaction(t.reactions,reaction);
  if(JSON.stringify(next)!==JSON.stringify(t.reactions)){t.reactions=next;await q.query('UPDATE pd_traces SET reactions=$2 WHERE id=$1',[t.id,JSON.stringify(next)])}
  return t;
 }
 const revisions=(await q.query("SELECT revision,made,base,created_at FROM edit_revisions WHERE account_id=$1 AND scope='timeline' AND project_id=$2 ORDER BY revision",key)).rows;
 // The button under an AI PD reply saves without a ledger line and leaves a note of the creator instead.
 const undone=(await q.query("SELECT id,meta::jsonb AS meta,created_at FROM conversation_messages WHERE account_id=$1 AND project_id=$2 AND role='note' AND author='Studio' AND meta::jsonb->>'kind'='restore' ORDER BY id",key)).rows
  .map(r=>({note:Number(r.id),last:r.meta.revisionAfter,first:r.meta.revisionAfter,at:r.created_at,returned:true})).filter(r=>Number.isSafeInteger(r.last));
 const runs=[...handRuns(revisions,{spans:results.map(t=>[t.revision_before,t.revision_after]),not:new Set([...switches,...undone.map(r=>r.last)]),breaks:items.flatMap(i=>[removed(i)?time(i.valid_to):0,time(i.evidence?.written)]).filter(Boolean)}),...undone]
  // The note is written after the cut it belongs to, so it is followed by its own number.
  .filter(r=>(r.note?r.note>(done.undone??0):r.last>(done.hand??0))&&r.first>1).sort((a,b)=>a.first-b.first),todo=runs.slice(0,LIMITS.hand);
 let reached=runs.length>todo.length?Math.max(done.hand??0,...todo.filter(r=>!r.note).map(r=>r.last)):revisions.at(-1)?.revision??0;
 for(const run of todo){
  const start=revisions.find(r=>r.revision===run.first-1);
  // A tool saved this a moment ago and its ledger line is still on the way. Come back for it.
  if(start&&start.made===null&&!results.some(t=>t.revision_after>=start.revision)&&now-Date.parse(start.created_at)<60_000){reached=run.first-1;break}
  if(run.note)done.undone=run.note;
  const [before,after]=[await draftAt(run.first-1),await draftAt(run.last)];
  if(!before||!after)continue;
  // A cut that was there before, exactly: that is one step back, over however many results, and not a choice of each.
  const returned=run.returned||(await q.query(`WITH mine AS (SELECT data::text AS data FROM edit_revisions WHERE account_id=$1 AND scope='timeline' AND project_id=$2 AND revision=$3)
    SELECT 1 FROM edit_revisions r,mine WHERE account_id=$1 AND scope='timeline' AND project_id=$2 AND revision<$4
     AND CASE WHEN octet_length(r.data::text)=octet_length(mine.data) THEN r.data::jsonb=mine.data::jsonb ELSE false END LIMIT 1`,[...key,run.last,run.first-1])).rowCount>0;
  const from=!returned&&run.base&&!switches.some(r=>r>run.base&&r<run.first)?await draftAt(run.base):null;
  const reaction=handReaction(run,before,after,{returned,...(from?{from}:{})}),t=await flag(reaction,{revision:run.first-1});
  if(!t)continue;
  // Changed directly, each thing counts in full. Taken back as a whole, nobody said which part it was.
  const back=new Set(reaction.back),part={kind:'undone',share:sharedCredit(back.size),event:'hand:'+id+':r'+(run.first-1)};
  await learnFacts('hand:'+id+':r'+(run.first-1),{kind:'edited',for:1,at:run.at,revision:run.last,trace:Number(t.id),seen:'cut'},
   reaction.on.map(subject=>({subject,count:reaction.counts[subject],...(back.has(subject)?part:{})})),{origin:'hand',make:false});
 }
 if(reached)done.hand=reached;
 // Which version the creator rendered, of those they had opened: on their computer, or on the server.
 const renders=(await q.query(`SELECT facts::jsonb->>'revision' AS revision,created_at::text AS at,NULL AS stamp FROM render_jobs WHERE account_id=$1 AND project_id=$2 AND status='done'
   UNION ALL SELECT substr(reactions->0->>'ref',2),NULL,reactions->0->>'at' FROM pd_traces WHERE account_id=$1 AND project_id=$2 AND source='studio' AND tool='render'`,key)).rows
  .map(r=>({revision:r.revision===null?null:Number(r.revision),at:r.stamp??new Date(Number(r.at)).toISOString()}));
 const pick=pickOf({turns:review.data?.turns,active:review.data?.active,renders}),picked=pick&&[pick.revision,...pick.over].join();
 if(pick&&picked!==done.pick){
  const [chosen,...others]=[await draftAt(pick.revision),...await Promise.all(pick.over.map(draftAt))];
  if(chosen&&others.every(Boolean)){
   const {facts,differ}=pickFacts(chosen,others),t=await flag({what:'chose',on:facts.map(f=>f.subject),at:pick.at,seen:'cut',ref:'r'+pick.revision+' over r'+pick.over.join(', r'),differ},{revision:pick.revision});
   if(t)await learnFacts('pick:'+id,{kind:'chose',for:1,share:sharedCredit(differ),event:'pick:'+id,at:pick.at,revision:pick.revision,trace:Number(t.id),seen:'cut'},facts,{origin:'chosen',make:false});
  }
  done.pick=picked;
 }

 // ---- 1. What became of earlier edits. This is where the next job speaks for or against an item.
 const ledger=(await q.query(`SELECT id,at,source,client,model,tool,message_id,request,used,revision_before,revision_after,operations,outcome,judged_revision,parts,why,subjects
   FROM pd_traces WHERE account_id=$1 AND project_id=$2 AND revision_after IS NOT NULL AND (parts IS NULL OR subjects IS NULL OR judged_revision IS NULL OR judged_revision<$3)
   ORDER BY id DESC LIMIT ${LIMITS.settle}`,[...key,cut.revision])).rows;
 const screened=new Set((job.book?.log??[]).map(x=>x.print?.timelineRevision).filter(Boolean));
 for(const t of ledger.reverse()){
  const [before,after]=[await draftAt(t.revision_before),await draftAt(t.revision_after)];
  if(!t.subjects){t.subjects=subjectsOf(before,after);await q.query('UPDATE pd_traces SET subjects=$2 WHERE id=$1',[t.id,JSON.stringify(t.subjects)])}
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
  // Came back: a message in Studio, which no agent can write, or a later save in the editor. Another call of an agent
  // says nothing about the creator.
  const back=(await q.query("SELECT EXISTS(SELECT 1 FROM conversation_messages WHERE account_id=$1 AND project_id=$2 AND role='user' AND created_at::timestamptz>$3) AS moved_on",[...key,t.at])).rows[0];
  back.moved_on||=revisions.some(r=>r.made==='hand'&&r.revision>t.revision_after&&Date.parse(r.created_at)>t.at.getTime());
  back.rendered=renders.map(r=>r.at).filter(at=>Date.parse(at)>t.at.getTime()).sort()[0];
  // Raw flags without a side: the creator rendered it, or came back and went on.
  for(const [what,at] of [['rendered',back.rendered],['moved_on',back.moved_on&&now.toISOString()]])
   if(at&&t.source!=='studio'&&!results.find(r=>r.id===t.id)?.reactions?.some(r=>r.what===what||what==='moved_on'&&['edited','undone','chose'].includes(r.what)))await flag({what,on:[],at,seen:'cut',ref:'t'+t.id},{before:Number(t.id)});
  if(!(until>t.revision_after||screened.has(t.revision_after)||!left&&(back.rendered||back.moved_on)))continue;
  // An alternative the creator applied from the list: a choice of the whole, so its differences share the credit.
  if(learn&&t.source==='studio'&&t.subjects?.length&&t.operations.includes('workflow')){
   const event='apply:'+t.id,on=t.subjects.map(s=>s.subject);
   const picked={what:'chose',on,at:t.at.toISOString(),seen:'cut',ref:'r'+t.revision_before+'→r'+t.revision_after,differ:on.length};
   if(await flag(picked,{revision:t.revision_before})??await flag(picked,{revision:t.revision_after}))
    await learnFacts(event,{kind:'chose',for:1,share:sharedCredit(on.length),event,at:t.at.toISOString(),revision:t.revision_after,trace:Number(t.id),seen:'cut'},t.subjects,{origin:'chosen',make:false});
  }
  // Followed, and the creator came back without a word about it. That takes no side; it only slows the fading.
  const flags=results.find(r=>r.id===t.id)?.reactions??[],touched=new Set(flags.flatMap(r=>r.on).map(factOf));
  if(learn&&t.source!=='studio'&&flags.length){
   const quiet={key:'followed:'+id,kind:'followed',project:id,...kind,at:t.at.toISOString()};
   for(const {subject} of t.subjects??[])for(const i of items)if(alive(i)&&measured(i)===factName(subject)&&!touched.has(factName(subject))&&i.sources.some(sideOf))attach(i,{...quiet,way:facing(i,subject)});
  }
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
   if(!said.quote)continue;
   const checked=t.source==='pd',film=[await draftAt(t.revision_before),await draftAt(t.revision_after)];
   const item=await learnFrom({key:'said:'+t.id+':'+n,kind:checked?'statement':'reported',...stamp},{film,rule:said.quote,role:said.role??'direction',origin:checked?'creator':'reported'});
   // What an agent passes on is in its own ledger line. It is no reaction of the creator, for any purpose.
   if(item&&checked)await flag({what:'said',on:['item:'+item.id+':+'],at:stamp.at,seen:'chat',ref:'t'+t.id+':'+n},{before:Number(t.id)-1});
   const old=said.against&&item&&byId(said.against);
   if(!old||old===item||!alive(old)||old.project_id!==id&&!portable(old))continue;
   // Both stay, each with its date. That one speaks against the other is what the agent thinks: a link, and no side.
   attach(old,{key:'against:'+t.id+':'+n,kind:'contradicted',for:0,project:id,...kind,...stamp,seen:checked?'chat':'relayed'});
  }
  for(const p of t.notes?.pairs??[])await q.query(`UPDATE pd_pairs SET ${p.answer}=${p.answer}+1 WHERE account_id=$1 AND ((a=$2 AND b=$3) OR (a=$3 AND b=$2)) AND asked>0`,[account,p.a,p.b]);
 }
 if(notes.length)await q.query('UPDATE pd_traces SET digested=true WHERE id=ANY($1::bigint[])',[notes.map(t=>t.id)]);

 // ---- 3. Findings that were fixed and checked, and screened before/after pairs.
 if(learn&&(done.review!==review.revision||done.book!==job.revision||!done.shared)){
  for(const f of review.data?.findings??[]){
   const last=f.checks?.at(-1),name='finding:'+id+':'+f.id;
   if(!last||last.result==='cannot_tell')continue;
   const base={at:last.createdAt??now.toISOString(),revision:f.revision,checked:last.revision,by:f.author,...(f.at_ms===undefined?{}:{seconds:f.at_ms/1000}),scene:f.clip_id??'cut'};
   const about={origin:'finding',evidence:{scene:f.clip_id??'cut',at:(f.at_ms??0)/1000}};
   // A dismissed finding was an opinion nobody followed. It stays in the review record.
   const facts=last.result==='resolved'?lessonFacts(await draftAt(f.revision),await draftAt(last.revision),{clip:f.clip_id,at:f.at_ms,role:f.role}):[];
   await learnFacts(name,{...base,kind:'finding',basis:last.basis,isolation:last.isolation,...(last.result==='resolved'?{}:{void:true})},facts,about);
  }
  const fixes=[],signed=new Map();
  for(const p of harvest(job.book).slice(-LIMITS.pairs)){
   const {c}=p,old=c.before,role=old.finding.role??'direction';
   const proof=!p.void&&proven(c)&&await proved(q,[c.print,...(p.final?[p.final]:[])],old.print);
   const facts=lessonFacts(await draftAt(old.print?.timelineRevision),await draftAt(c.print?.timelineRevision),{at:(old.finding.at??0)*1000,role});
   fixes.push({p,c,old,proof,facts});
   if(p.signed&&!p.void)signed.set(p.signoff,(signed.get(p.signoff)??0)+facts.length);
  }
  for(const {p,c,old,proof,facts} of fixes){
   // Signing off the whole video is one act. It does not say which of the fixes mattered.
   const act=p.signed&&!p.void?{share:sharedCredit(signed.get(p.signoff)),event:'signoff:'+id+':'+p.signoff}:{};
   for(const item of await learnFacts('pair:'+id+':'+p.id,{kind:'pair',proof,signed:p.signed,void:p.void,...act,at:p.at,scene:old.finding.id,seconds:c.finding.at,revision:c.print?.timelineRevision??null},facts,
    {origin:'review',evidence:{version:p.version,scene:c.finding.id,before:old.index,after:c.index,oldAt:old.finding.at,at:c.finding.at}}))
    if(item.evidence?.after===c.index&&item.project_id===id){
     const {proof:_,...e}=item.evidence;
     item.evidence={...e,...(proof?{proof:'render_check'}:{}),...(p.signed?{signoff:p.signoff}:{})};
    }
  }
  done.review=review.revision;done.book=job.revision;done.shared=true;
 }

 // ---- 4. Settings that keep coming back. Three finished cuts, not one. A habit nobody commented on is a record.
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

 // ---- 5. Converge: answers from whoever worked, then the closest unanswered neighbour of each new item.
 if(learn){
  const {rows:pairs}=await q.query('SELECT * FROM pd_pairs WHERE account_id=$1 AND same+conflict>0',[account]);
  for(const p of pairs){
   const [a,b]=[byId(p.a),byId(p.b)];
   if(a&&b&&a!==b&&alive(a)&&alive(b)&&nobodys(a)&&nobodys(b)){
    if(p.same-p.different-p.conflict>=(p.likeness>=.2?1:2))join(a,b);
    else if(p.conflict>p.same+p.different){
     // Whoever answered judged two sentences, not the videos: a note on the later one, and no side.
     const [,later]=[a,b].sort((x,y)=>x.created_at-y.created_at);
     attach(later,{key:'conflict:'+p.a+':'+p.b,kind:'conflict',for:0,with:later===a?b.id:a.id,project:id,at:now.toISOString()});
    }else continue;
   }
   if(![a,b].every(i=>i&&alive(i)&&nobodys(i))||a===b||p.conflict>=2)await q.query('DELETE FROM pd_pairs WHERE account_id=$1 AND a=$2 AND b=$3',[account,p.a,p.b]);
  }
 }

 // ---- 6. What it all adds up to, and what a skill carries.
 if(learn&&!(now-Date.parse(engine.tuned_at??0)<86_400_000)){
  const {rows:[n]}=await q.query("SELECT count(*)::int AS results,count(*) FILTER (WHERE jsonb_path_exists(reactions,'$[*].on[0]'))::int AS reacted FROM pd_traces WHERE account_id=$1 AND source<>'studio' AND reactions IS NOT NULL AND reactions<>'[]'",[account]);
  engine.talk=talkShare(n.reacted,n.results);
  engine.rate=tuneRate(items.filter(alive).map(i=>foldVideos(i.sources)),engine);engine.tuned_at=now.toISOString();
  Object.assign(weigh,{rate:engine.rate,talk:engine.talk});
 }
 engine.health=healthOf(items.filter(alive).flatMap(i=>i.sources));
 const load={};
 for(const i of items.filter(alive)){
  i.videos=foldVideos(i.sources);
  const w=strongest(i.videos,weigh);
  // For ordering only, so a day of ageing is not worth a write.
  if(Math.abs(Math.abs(w)-i.strength)>=.02||!w!==!i.strength)i.strength=Math.round(Math.abs(w)*1000)/1000;
  i.turned=w<0&&i.stance==='use'&&!inOwnWords(i);
  const last=Math.max(...i.sources.filter(s=>sideOf(s)).map(s=>Date.parse(s.at)));
  if(Number.isFinite(last))i.confirmed_at=new Date(last);
 }
 // A line joins a skill when more than one video, and more than one kind for a skill of every kind, speaks for it.
 const skillOf=i=>{const role=REMEDY[i.evidence?.role]??'planning',scopes=[...new Set(i.videos.map(v=>v.kind.split('/')[0]))].filter(g=>knownGenres([g]).length);
  if(!portable(i)||i.stance!=='use'||i.rule.length>300||engine.health.state==='flat')return null;
  if(weightOf(i.videos,null,weigh)>ONE_VIDEO)return role;
  const best=scopes.map(genre=>[genre,weightOf(i.videos,{genre},weigh)]).sort((a,b)=>b[1]-a[1])[0];
  return best?.[1]>ONE_VIDEO?genreKey(best[0]):null};
 for(const i of items.filter(alive).sort((a,b)=>!!b.skill-!!a.skill||b.strength-a.strength)){
  const target=skillOf(i);
  i.skill=target&&(load[target]??0)<LIMITS.skill?target:null;
  if(i.skill)load[target]=(load[target]??0)+1;
 }
 for(const i of items)delete i.videos;
 // One statement for all of them: a first recomputation touches every item, and edits wait for this lock.
 const changed=items.filter(i=>was.get(i.id)!==JSON.stringify(i));
 if(changed.length)await q.query(`INSERT INTO pd_lessons(account_id,project_id,id,rule,scope,channel,state,origin,stance,turned,genres,strength,stats,sources,skill,evidence,embeddable,superseded_by,valid_to,invalid_reason,confirmed_at,created_at)
   SELECT $1,x.* FROM jsonb_to_recordset($2::jsonb) AS x(project_id text,id uuid,rule text,scope text,channel text,state text,origin text,stance text,turned boolean,genres text[],strength real,stats jsonb,sources jsonb,skill text,
     evidence jsonb,embeddable boolean,superseded_by uuid,valid_to timestamptz,invalid_reason text,confirmed_at timestamptz,created_at timestamptz)
   ON CONFLICT(account_id,project_id,id) DO UPDATE SET state=excluded.state,stance=excluded.stance,turned=excluded.turned,genres=excluded.genres,strength=excluded.strength,stats=excluded.stats,sources=excluded.sources,skill=excluded.skill,evidence=excluded.evidence,
     embeddable=excluded.embeddable,superseded_by=excluded.superseded_by,valid_to=excluded.valid_to,invalid_reason=excluded.invalid_reason,confirmed_at=excluded.confirmed_at`,[account,JSON.stringify(changed)]);
 // A removed point keeps its text only until nothing from before its removal is waiting to be compared with it.
 const texts=items.filter(i=>removed(i)&&i.rule&&i.origin!=='choice');
 if(texts.length){
  const {rows:[{at}]}=await q.query('SELECT min(at) AS at FROM pd_traces WHERE account_id=$1 AND NOT digested',[account]),over=texts.filter(i=>!at||time(at)>time(i.valid_to));
  if(over.length)await q.query(`UPDATE pd_lessons l SET rule='',evidence=l.evidence||jsonb_build_object('gone',coalesce(l.evidence->'gone',x.gone)) FROM jsonb_to_recordset($2::jsonb) AS x(id uuid,gone jsonb) WHERE l.account_id=$1 AND l.id=x.id`,
   [account,JSON.stringify(over.map(i=>({id:i.id,gone:[wordPrint(i.rule,account)].filter(p=>p.length)})))]);
 }
 // Sent blocks that quote a point whose text is gone. Removing takes them at once; this is for a reply that
 // was on its way then, and for a removal made while the server before this one was running.
 await q.query(`DELETE FROM pd_shown s WHERE account_id=$1 AND EXISTS (SELECT 1 FROM unnest(s.ids) x WHERE NOT EXISTS (SELECT 1 FROM pd_lessons l WHERE l.account_id=$1 AND l.id=x AND l.rule<>'')
   AND NOT EXISTS (SELECT 1 FROM pd_experiences e WHERE e.account_id=$1 AND e.id=x AND e.state<>'removed')
   AND NOT EXISTS (SELECT 1 FROM pd_memories m WHERE m.account_id=$1 AND m.id=x AND m.state='live' AND NOT m.stale))`,[account]);
 const gone=changed.filter(i=>!alive(i)&&was.has(i.id)).map(i=>i.id);
 if(gone.length)await q.query('DELETE FROM pd_vectors WHERE account_id=$1 AND id=ANY($2::uuid[])',[account,gone]);
 // Close in role and wording, but not close enough to decide here. Someone who is working anyway may say.
 for(const i of fresh.filter(i=>alive(i)&&!i.evidence?.subject&&nobodys(i)).slice(0,LIMITS.links)){
  const near=items.filter(x=>x!==i&&alive(x)&&!x.evidence?.subject&&nobodys(x)&&(x.project_id===i.project_id||portable(x)&&portable(i))&&x.evidence?.role===i.evidence?.role&&x.stance===i.stance&&(x.project_id===i.project_id||wide(x)||!taught(x)))
   .map(x=>({x,l:likeness(x.rule,i.rule)})).filter(p=>p.l>=.1&&(p.l<SAME||!sameAdvice(p.x.rule,i.rule))).sort((a,b)=>b.l-a.l)[0];
  if(near)await q.query('INSERT INTO pd_pairs(account_id,a,b,likeness) VALUES($1,least($2::uuid,$3::uuid),greatest($2::uuid,$3::uuid),$4) ON CONFLICT DO NOTHING',[account,i.id,near.x.id,near.l]);
 }

 // ---- 7. The job record.
 const log=(await q.query(`SELECT count(*) FILTER (WHERE revision_after IS NOT NULL)::int AS edits,count(*) FILTER (WHERE outcome='kept')::int AS kept,count(*) FILTER (WHERE outcome='reversed')::int AS reversed,
   array_agg(DISTINCT client) FILTER (WHERE client<>'') AS clients FROM pd_traces WHERE account_id=$1 AND project_id=$2`,key)).rows[0];
 if(learn&&(log.edits||cut.revision)){
  // Read by other projects, so it holds numbers and portable items only.
  const mine=items.filter(i=>portable(i)&&i.sources.some(s=>s.project===id&&!s.void)&&i.state!=='rejected');
  const texts=kind=>mine.filter(i=>i.sources.some(s=>s.project===id&&!s.void&&kind.includes(s.kind))).slice(0,5).map(i=>({id:i.id,text:i.rule.slice(0,160)}));
  const print=job.book?.print,seen=(doc,n)=>doc?.basis==='watched'&&doc.revision===n;
  const left=cut.data?.clips?.length?leftOpen({captions:captionFacts(cut.data.clips),short:shortCues(cut.data.clips).length,
   notes:(review.data?.findings??[]).filter(f=>!closed(findingView(f,cut.data).state)).length+(job.book?unresolved(job.book).size:0),
   watched:bound(print)&&print.timelineRevision===cut.revision&&(job.book.log??[]).some(l=>l.findings&&l.version===job.book.version)||(review.data?.viewers??[]).some(v=>seen(v,cut.revision))}):[];
  // The same for every revision that was rendered, so a later save does not overwrite how that one stood. A render is
  // known when it is done: what was asked for on the creator's computer, and the last week, wait for that.
  if(cut.revision){
   await q.query('INSERT INTO pd_job_ends(account_id,project_id,revision,left_open) VALUES($1,$2,$3,$4) ON CONFLICT(account_id,project_id,revision) DO UPDATE SET left_open=excluded.left_open,at=now() WHERE pd_job_ends.left_open<>excluded.left_open',[...key,cut.revision,JSON.stringify(left)]);
   await q.query(`DELETE FROM pd_job_ends e WHERE account_id=$1 AND project_id=$2 AND NOT revision=ANY($3::int[]) AND at<now()-interval '7 days'
    AND NOT EXISTS (SELECT 1 FROM render_jobs r WHERE r.account_id=$1 AND r.project_id=$2 AND r.status IN ('queued','claimed','rendering') AND r.facts::jsonb->>'revision'=e.revision::text)`,[...key,[cut.revision,...renders.map(r=>r.revision).filter(Number.isSafeInteger)]]);
  }
  const facts=jobFacts(cut.data),record={facts,revision:cut.revision,edits:log.edits,kept:log.kept,reversed:log.reversed,clients:log.clients??[],
   // How it stood when it was last worked on, in numbers: the next job reads this first.
   left_open:left,tone:job.tone,worked_at:[...results.map(t=>t.at.toISOString()),revisions.at(-1)?.created_at??''].sort().at(-1),
   fixed:texts(['pair','finding']),said:texts(['statement','taught']),taken_back:texts(['reversal'])};
  await q.query(`INSERT INTO pd_episodes(account_id,project_id,brief,genres,status,record,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(account_id,project_id) DO UPDATE SET brief=$3,genres=$4,status=$5,record=$6,updated_at=$7`,
   [...key,[...job.genres,facts.clips+' clips',facts.captions+' captions',facts.seconds+' s'].join(' · '),job.genres,job.book?.phase==='complete'?'signed_off':screened.size||review.data?.renders?.length?'rendered':'active',record,now]);
 }
 // Whatever else stands on that row (when a worker was last seen) is not this function's to overwrite.
 await q.query("UPDATE pd_reviews SET engine=coalesce(engine,'{}')||$2::jsonb WHERE account_id=$1 AND project_id='' AND coalesce(engine,'{}')||$2::jsonb IS DISTINCT FROM engine",[account,{...engine,worker_at:undefined}]);
 if(JSON.stringify(done)!==JSON.stringify(job.digested))await q.query('UPDATE pd_reviews SET digested=$3 WHERE account_id=$1 AND project_id=$2',[...key,done]);
 await q.query(`DELETE FROM pd_traces WHERE account_id=$1 AND project_id=$2 AND digested AND NOT coalesce(jsonb_path_exists(reactions,'$[*].on[0]'),false) AND id<(SELECT id FROM pd_traces WHERE account_id=$1 AND project_id=$2 ORDER BY id DESC OFFSET ${LIMITS.ledger} LIMIT 1)`,key);
 // Another job may have gone quiet before its last evidence was read.
 return (await q.query(`SELECT project_id FROM pd_traces WHERE account_id=$1 AND project_id<>$2 AND NOT digested AND at<$3::timestamptz-interval '1 hour' ORDER BY id LIMIT 1`,[account,id,now])).rows[0]?.project_id;
}
