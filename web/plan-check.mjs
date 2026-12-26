// One question per draft. Roles are supplied by the person who looked, never inferred from captions.
import {isDeepStrictEqual} from 'node:util';

const questions={
 mapping:['Which beat establishes the space and atmosphere, what happens, and which response follows? Can a newcomer experience the cause before the response?', 'Compare the current order with letting the viewer experience the setting and event before the response. Inspect adjacent source first.', 'The sheet does not establish which images carry the promise. A description or speech alone cannot settle this.'],
 contrast:['Can the viewer see what stayed the same on both sides?', 'Match the two events before contrasting the responses.', 'Faces alone may hide the shared event.'],
 cause:['Can someone new identify the trigger and feel the build-up?', 'Show the space and trigger before the response.', 'A response can convey intensity while hiding its cause.'],
 evidence:['Would the picture support this reading without narration?', 'Stage a visible action or inspect the source before relying on it.', 'The reading has no checked visual carrier.'],
 payoff:['Does the payoff need this setup?', 'Compare the current setup with withholding one clue. Check what each version lets a first-time viewer understand.', 'Earlier context can spend the surprise.']
};
const visual=b=>['watched','frame'].includes(b.source?.evidence);
const active=d=>d.beats.filter(b=>b.reaction?.what!=='drop');
// The sheet order is the proposed edit. Original time is a lookup key, not a proposed cut order.
function dependency(d,b){
 const i=d.beats.indexOf(b),links=(b.needs??[]).map(id=>d.beats.find(x=>x.id===id)).filter(Boolean);
 const excluded=links.filter(x=>x.reaction?.what==='drop');
 const later=links.filter(x=>d.beats.indexOf(x)>i&&x.reaction?.what!=='drop');
 if(excluded.length||later.length)return {excluded:excluded.map(x=>x.id),later:later.map(x=>x.id)};
 if(!links.some(x=>x.role==='event'))return {unmapped:true};
}

function clue(b){
 const s=b.source;
 return {beat:b.id,role:b.role,basis:s?.evidence??'planned',needs:b.needs,
  ...(s?{source_id:s.source_id,start_ms:s.start_ms,end_ms:s.end_ms}:{}),
  situation:b.situation.slice(0,100),viewer:b.viewer?.slice(0,80),sound:b.sound?.slice(0,60),
  ...(b.reaction?.what==='drop'?{excluded:true}:{})};
}

export function challenge(d){
 const rows=active(d);
 if(!rows.length)return;
 const reactions=rows.filter(b=>b.role==='reaction');
 const pair=d.threads?.find(t=>t.kind==='contrast'&&[...t.plant,...t.payoff??[]].some(id=>reactions.some(b=>b.id===id)));
 const gaps=reactions.map(b=>({b,links:dependency(d,b)})).filter(x=>x.links);
 const broken=gaps.find(x=>!x.links.unmapped);
 const unknown=rows.filter(b=>!b.role);
 const weak=rows.find(b=>b.role&&b.role!=='talk'&&!visual(b));
 const inference=d.inferences?.find(n=>n.confidence==='low'||n.against);
 const kind=broken?'cause':pair?'contrast':gaps.length?'cause':unknown.length?'mapping':weak?'evidence':'payoff';
 const pairIds=pair?[...pair.plant,...pair.payoff??[]]:[];
 const focus=broken?.b??rows.find(b=>pairIds.includes(b.id))??gaps[0]?.b??
  unknown.find(b=>!visual(b))??unknown[0]??weak??rows.find(b=>inference?.from.includes(b.id))??rows.find(b=>b.peak)??rows.at(-1);
 const [test,alternative,risk]=questions[kind];
 const links=gaps.find(x=>x.b===focus)?.links;
 const pick=new Set([focus.id,...links?.excluded??[],...links?.later??[],...focus.needs??[],...pairIds]);
 // Keep a small, inspectable sample on each side of a gap, including the promised opening and peak.
 if(unknown.length){
  const at=rows.indexOf(focus);
  for(const b of [rows.slice(0,at).findLast(visual),rows.slice(at+1).find(visual),rows.find(b=>b.id===d.opening?.beat)??rows[0],rows.find(b=>b.peak),unknown[0],rows.at(-1)]){
   if(b)pick.add(b.id);
  }
 }
 const ids=[...pick].slice(0,7);
 const evidence=d.beats.filter(b=>ids.includes(b.id)).map(clue);
 const candidates=rows.filter(b=>['space','event'].includes(b.role)&&!focus.needs?.includes(b.id)).slice(0,3);
 const gap=kind==='cause'||kind==='contrast'?{event_candidates:candidates.map(b=>b.id),
  ...(!rows.some(b=>b.role==='event')?{missing:'No event identified on the active sheet. Inspect the source before inferring one.'}:{})}:{};
 const issue=links?.excluded?.length?'A required beat is excluded. Is there another visible cause?':
  links?.later?.length?'The response precedes a required beat. Can the viewer follow the delayed reveal?':undefined;
 return {kind,beat:focus.id,promise:d.promise||d.purpose,evidence,...gap,...(links?{links}:{}),
  ...(unknown.length?{unmapped:unknown.slice(0,24).map(b=>b.id),unmapped_count:unknown.length,
   inspect:'Compare the promise to the actual image and sound before and through these ranges. Locate space, event and reaction. Use design_save patch.beats with role and needs plus reflection. Leave unknowns unset and put readings in inferences.'}:{}),
  assumption:inference?.from.includes(focus.id)?inference.claim:kind==='mapping'?test:focus.viewer||test,
  basis:focus.source?.evidence??'planned',counter:issue||inference?.from.includes(focus.id)&&inference.against||risk,
  alternative,test,keep_if:links?.later?.length?'Keep an intentional preview if a cue or later reveal earns it. Cite the beat and the cost of revealing earlier.':
   focus.role==='reaction'?'Keep the original if the response itself carries the promise.':'Keep the original if the alternative loses the intended payoff.'};
}

// A notebook observation can point at something to inspect. It never assigns a role or upgrades ASR.
export function sourceClues(question,items=[]){
 const pictures=items.filter(o=>o.kind==='observation'&&o.channel==='image'&&['frame','watched'].includes(o.evidence));
 const found=[];
 for(const b of question.evidence){
  if(b.start_ms===undefined)continue;
  const same=pictures.filter(o=>o.source_id===b.source_id);
  const inside=same.find(o=>o.start_ms<b.end_ms&&o.end_ms>b.start_ms);
  const before=same.reduce((prev,o)=>o.end_ms<=b.start_ms&&(!prev||o.end_ms>prev.end_ms)?o:prev,null);
  for(const o of [inside,before])if(o&&!found.some(x=>x.id===o.id))found.push({id:o.id,beat:b.beat,
   relation:o===inside?'overlaps':'earlier_in_source',start_ms:o.start_ms,end_ms:o.end_ms,basis:o.evidence,note:o.text.slice(0,120)});
  if(found.length>=4)break;
 }
 return found.slice(0,4);
}

// One project-local reminder survives replanning. Never a verdict, never an experience or a creator quote.
export function hypothesis(trial){
 if(!trial||trial.feedback||!['agent','pd'].includes(trial.first_record))return;
 return {status:'unverified',scope:'project',by:trial.first_record,design_revision:trial.design_revision,
  base_revision:trial.base_revision,assumption:trial.assumption||trial.initial.assumption,counter:trial.counter,
  alternative:trial.alternative,choice:trial.choice,reason:trial.reason,test:trial.test};
}

const shape=d=>({...d,answers:undefined,beats:d.beats.map(b=>({...b,reaction:undefined}))});
export function decide(before,after,reflection,base,actor,prior){
 const first=challenge(before),focus=after.beats.find(b=>b.id===reflection.beat);
 if(!first||!focus)return;
 const changed=!samePlan(before,after);
 const order=d=>d.beats.slice(0,12).map(b=>b.id);
 const marked=prior?.beats?.some(b=>[first.beat,focus.id].includes(b.id)&&b.reaction?.by==='creator'&&b.reaction.what!=='keep');
 return {initial:first,order_before:order(before),order_after:order(after),original:before.beats.find(b=>b.id===first.beat).situation,
  ...reflection,choice:changed?'revise':'keep',first_record:marked?'creator_sheet':actor,
  base_revision:base,final:focus.situation,basis:focus.source?.evidence??'planned'};
}
export const samePlan=(a,b)=>isDeepStrictEqual(shape(a),shape(b));

// Compare only source placement. Even full coverage cannot establish comprehension or a visible crop.
export function checkResult(d,trial,cut,media=x=>x){
 const focus=d.beats.find(b=>b.id===trial.beat);
 const pair=d.threads?.find(t=>t.kind==='contrast'&&[...t.plant,...t.payoff??[]].includes(focus.id));
 const ids=new Set([focus.id,...focus.needs??[],...pair?.plant??[],...pair?.payoff??[]]);
 const rows=d.beats.filter(b=>ids.has(b.id)&&b.reaction?.what!=='drop');
 for(const b of rows)for(const id of b.needs??[])ids.add(id);
 const required=d.beats.filter(b=>ids.has(b.id));
 const names=new Map();
 const source=path=>{
  if(!names.has(path))names.set(path,media(path));
  return names.get(path);
 };
 const placement=required.map(b=>{
  const s=b.source;
  if(!s||s.start_ms===undefined||!cut.data?.clips||cut.revision<=trial.base_revision)return {beat:b.id,state:'unknown'};
  const parts=cut.data.clips.flatMap(c=>{
   if(c.path!==s.source_id&&source(c.path)!==s.source_id)return [];
   const end=c.startMs+c.durationMs*(c.rate??1);
   return end>s.start_ms&&c.startMs<s.end_ms?[[c.startMs,end]]:[];
  }).sort((a,b)=>a[0]-b[0]);
  let through=s.start_ms;
  for(const [a,z] of parts)if(a<=through)through=Math.max(z,through);
  return {beat:b.id,state:!parts.length?'missing':through>=s.end_ms?'covered':'partial'};
 });
 const missing=placement.some(p=>p.state==='missing');
 return {revision:cut.revision,placement,structure:missing?'contradicted':placement.every(p=>p.state==='covered')?'covered':'unverified',
  viewer:'unverified',...(trial.feedback?.revision===cut.revision?{creator:trial.feedback.what}:{})};
}

// No words or identifiers from a project travel in this question. Its parent is a live, selected experience.
export function retest(trial,result,before){
 if(!trial||result.revision<=trial.base_revision)return;
 // A hand edit can disprove the proposed placement. Its motive remains unknown.
 const moved=before?.revision>trial.base_revision&&before.placement.some((p,i)=>p.state!==result.placement[i]?.state);
 const signal=result.creator==='change'?'creator requested change':moved?'placement changed by hand':null;
 if(signal)return 'Recheck ('+trial.choice+', '+result.structure+', '+signal+'): '+questions[trial.initial.kind][0];
}

export function planningBrief(d,cut,media){
 if(!d?.beats?.length)return;
 const {_trial:trial}=d,question=challenge(d),recheck=trial?hypothesis(trial):d._hypothesis;
 const focus=d.beats.find(b=>b.id===(trial?.beat??question?.beat));
 if(!focus||!question)return recheck?{recheck}:undefined;
 const selected=new Set([...(focus.needs??[]).slice(0,2),focus.id,d.beats[0].id,...question.evidence.slice(0,2).map(x=>x.beat)]);
 const rows=d.beats.filter(b=>selected.has(b.id));
 return {...(recheck?{recheck}:{}),story:rows.map(b=>({id:b.id,role:b.role,what:b.situation.slice(0,100),needs:b.needs?.slice(0,3),viewer:b.viewer?.slice(0,90),creator:b.reaction?.by==='creator'?b.reaction.what:undefined})),
  direction:rows.map(b=>({id:b.id,picture:(b.picture?.framing||b.picture?.camera||b.picture?.space)?.slice(0,80),sound:b.sound?.slice(0,80),evidence:b.source?.evidence??'planned'})),
  ...(trial?{decision:{initial:trial.assumption||trial.initial.assumption,choice:trial.choice,reason:trial.reason,test:trial.test,first_record:trial.first_record},result:briefResult(checkResult(d,trial,cut,media))}:{}),
  ...(!trial||question.unmapped_count||question.links?{challenge:{...question,evidence:question.evidence.slice(0,3)}}:{})};
}

function briefResult({placement,...result}){
 const issues=placement.filter(p=>p.state!=='covered');
 return {...result,...(issues.length?{check:issues.slice(0,4)}:{})};
}
