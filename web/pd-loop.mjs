// Limits for one AI PD turn. The model decides whether another look, an edit or a review is worth
// it; this file only decides when a turn has to end, and writes down what really happened.
// A small edit still takes two calls: the edit and the answer.
// calls is exact: a slot is taken before a request leaves, by whoever sends it. tokens and ms are
// checked before each call, so calls already on their way can end above them, and only tokens the
// provider reports are known.
export const LIMITS=Object.freeze({rounds:8,calls:12,tokens:250_000,ms:600_000,consults:3,attempts:2,idle:2});

// Answers that may differ when asked again. Everything else is settled until something is saved.
const TRANSIENT=new Set(['busy','rate_limited','failed','error']);
const NOTHING_NEW=new Set([...TRANSIENT,'repeated','unavailable','invalid','conflict','not_applied','unknown_tool','unchanged','not_found','forbidden']);
const stable=v=>Array.isArray(v)?'['+v.map(stable).join()+']':v&&typeof v==='object'
 ?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join()+'}':JSON.stringify(v)??'null';

/** Part of a budget after which the model is asked to wrap up while a call for the answer remains. */
const WRAP_UP=.8;
export class LimitError extends Error{constructor(){super('The limit of this turn is reached.');this.code='limit'}}

export function createLoop({limits=LIMITS,now=Date.now}={}){
 const started=now(),asked=new Set(),reviewed=new Set();
 let rounds=0,calls=0,tokens=0,saves=0,idle=0,consults=0,stopped;
 const key=(tool,args)=>[saves,tool,stable(args)].join('|');
 const over=()=>calls>=limits.calls||tokens>=limits.tokens||now()-started>=limits.ms;
 const loop={
  round:()=>++rounds,
  /**
   * Takes the slot of one provider call, failed and refused ones included. No await between the
   * check and the count, so parallel callers cannot share the last slot. spare keeps slots free.
   */
  reserve(spare=0){
   if(over()||calls+spare>=limits.calls){loop.stop('limit');return false}
   calls++;return true;
  },
  /** Only for a request that never left. */
  release(){calls--},
  spent(usage){const n=Number(usage?.total_tokens??(usage?.prompt_tokens??0)+(usage?.completion_tokens??0));if(n>0)tokens+=n},
  /** The first reason wins: later ones follow from it. */
  stop(reason){stopped??=reason},
  /** True when the next call has to be the answer. */
  last(){
   if(rounds>=limits.rounds-1||calls>=limits.calls-1||tokens>=limits.tokens*WRAP_UP||now()-started>=limits.ms*WRAP_UP)loop.stop('limit');
   else if(idle>=limits.idle)loop.stop('no_progress');
   return !!stopped;
  },
  /** The same question about unchanged material has the same answer. */
  repeated:(tool,args)=>asked.has(key(tool,args)),
  answered(tool,args,status){
   if(!TRANSIENT.has(status))asked.add(key(tool,args));
   // After a save, or a conflict with somebody else's, every earlier answer may be out of date.
   if(status==='saved'||status==='conflict')saves++;
  },
  /** Statuses of one round. Two rounds in a row without anything new end the turn. */
  progress(statuses){idle=statuses.some(s=>!NOTHING_NEW.has(s))?0:idle+1},
  /** Roles that may look now. A role sees one revision once, and a final answer must still fit. */
  reviewers(roles,revision){
   const free=roles.filter(r=>!reviewed.has(revision+r));
   if(!free.length)return {reason:'This revision was already reviewed. Another look needs a changed cut.'};
   if(consults>=limits.consults||calls+free.length+1>limits.calls)return {reason:'No reviews left in this turn. Report what is open.'};
   consults++;for(const r of free)reviewed.add(revision+r);
   return {roles:free};
  },
  /** Nothing may be sent to a provider any more. */
  get exhausted(){return over()},
  get stopped(){return stopped},
  get left(){return {rounds:limits.rounds-rounds,reviews:limits.consults-consults}},
  get used(){return {rounds,calls}},
 };
 return loop;
}

/** What one edit touches: clip ids, or the operation itself when it has no clip. */
export function targetsOf(tool,args){
 if(tool!=='timeline_edit')return [tool];
 const ids=[args.clip_id,...args.clip_ids??[],...(args.lines??[]).map(l=>l.clip_id),...(args.edit_plan?.steps??[]).map(s=>s.clip_id)].filter(Boolean);
 return ids.length?[...new Set(ids)]:['op:'+args.operation+(args.layer_index??args.marker_id??args.track_id??'')];
}

/**
 * Keeps repairs inside the request. In a focused change a reviewer's note about something the
 * creator did not ask for is a suggestion, and one note gets a bounded number of attempts.
 */
export function createRepairs({limits=LIMITS}={}){
 const touched=new Set(),notes=new Map();
 let checking=false;
 const about=(fixes,targets)=>[...notes.values()].filter(n=>fixes.includes(n.id)||n.clip_id&&targets.includes(n.clip_id));
 return {
  found(rows){checking=touched.size>0;for(const n of rows)if(!notes.has(n.id))notes.set(n.id,{...n,tries:0,late:checking})},
  /** '' or why this edit is held back. */
  issue(phase,fixes,targets){
   const hit=about(fixes,targets),outside=targets.filter(t=>!touched.has(t));
   if(phase==='adjust'&&checking&&outside.length&&hit.some(n=>n.late&&(fixes.includes(n.id)||outside.includes(n.clip_id))))
    return 'The creator asked for one change and this note is outside it. Offer it in the reply instead.';
   if(hit.length&&hit.every(n=>n.tries>=limits.attempts))return 'Tried '+limits.attempts+' times. Leave the note open and say so.';
   return '';
  },
  saved(fixes,targets){for(const n of about(fixes,targets))n.tries++;for(const t of targets)touched.add(t)},
 };
}

// ---------------------------------------------------------------- what the creator sees

const clip=(v,n)=>String(v??'').slice(0,n);
/** Facts from tool results, never from what the model says it did. */
export function createEvidence(){
 const looked=new Map();
 const add=row=>{const k=row.kind+'\n'+row.ref,old=looked.get(k);looked.set(k,old?{...old,...row,basis:old.basis==='seen'?'seen':row.basis,...(old.frames||row.frames?{frames:(old.frames??0)+(row.frames??0)}:{})}:row)};
 return {
  add,
  get:(kind,ref)=>looked.get(kind+'\n'+ref),
  note(tool,result,args){
   if(result.status!=='ok')return;
   if(tool==='visual_search')for(const i of result.items)add({kind:'public_image',ref:i.source,title:clip(i.title,100),basis:'listing',...(i.matched?{matched:i.matched}:{}),...(i.license?{license:i.license}:{})});
   if(tool==='knowledge_search')for(const r of result.results.slice(0,6))if(r.source==='file')add({kind:'knowledge',ref:clip(r.name,140),title:clip(r.name,100),basis:'read'});
   if(tool==='media_evidence')add({kind:'project_media',ref:result.media_id,basis:'listing'});
   if(tool==='reference_compare')add({kind:'reference_video',ref:args.reference_media_id??args.original,basis:result.basis==='decoded'?'measured':'listing'});
  },
  list:()=>[...looked.values()],
 };
}

const size=meta=>JSON.stringify(meta).length;
/** The conversation store refuses large metadata. Detail goes first; what was checked and the edits stay. */
export function fitMeta(meta,max=15_000){
 const steps=[m=>({...m,reviews:m.reviews?.map(r=>r.coverage?.focus?{...r,coverage:{...r.coverage,focus:undefined}}:r)}),
  m=>({...m,reviews:m.reviews?.map(r=>({...r,reply:r.reply?.slice(0,700)}))}),
  m=>({...m,trace:m.trace&&{...m.trace,looked:m.trace.looked?.slice(0,8),findings:m.trace.findings?.slice(0,4)}}),
  m=>({...m,reviews:m.reviews?.map(r=>({...r,reply:r.reply?.slice(0,200),coverage:undefined}))}),
  m=>({...m,tools:m.tools?.slice(0,20),references:undefined,skillTrace:undefined})];
 for(const step of steps){if(size(meta)<=max)break;meta=step(meta)}
 return JSON.parse(JSON.stringify(meta));
}
