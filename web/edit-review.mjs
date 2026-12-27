// Alternatives, render evidence and viewer notes for one project. They sit next to
// the timeline and never write to it: applying a plan stays with timeline_edit.
import {createHash, randomUUID} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {arrangeTimeline} from './timeline.mjs';
import {printKey} from './viewer-check.mjs';
import {packetId} from './media-evidence.mjs';
import {trailDescription,trailFields} from './review-trail.mjs';

const id={type:'string',pattern:'[a-z]-[0-9a-f]{12}',maxLength:14};
const text=(maxLength)=>({type:'string',minLength:1,maxLength});
const ms={type:'integer',minimum:0,maximum:86_400_000};
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const MAX={variants:12,renders:20,viewers:40};
const basis=['caption_timing','sampled_media','watched','timeline_static'];

export function reviewTools(project,read,write,editPlan){
 return [
  {name:'edit_compare',title:'Compare edit alternatives',hints:read,
   description:'cuts lists whole cuts kept side by side; cuts:[a,b] (ids, or current for the timeline) compares two: length, beats, captions, shared and unique source ranges. Otherwise step alternatives of the current cut with before/after, affected scenes, conflicts and evidence. Alternatives are compared only when they share a base revision. Nothing here changes the timeline. All results are for comparison only. Pass viewer_id only AFTER independent observations are saved, to reveal the intent beside them. A viewer who should stay blind must not call this tool; use timeline_read blind_viewer.',
   inputSchema:object({...project,viewer_id:id,cuts:{type:'array',minItems:2,maxItems:2,items:{type:'string',pattern:'current|k-[0-9a-f]{12}',maxLength:14}}},['project_id'])},
  {name:'work_trace',title:'Read review notes and research',hints:read,
   description:'What was looked up and what reviews found, each tied to the revision it is about. state: open, unverified (a reviewer could not tell), recheck (that part changed after the last look), resolved, dismissed. basis timeline_static means the edit data was read; nobody watched it. render says whether a full render of the current cut exists to look at. Notes are not requests to edit. A viewer or judge who should stay blind must not call this. brief=true leaves out the chat history. role opens one craft\'s record on this video; trace_ids (t12, from continuity) open entries with reason, ranges, outcome and the memory behind them.',
   inputSchema:object({...project,decisions:{type:'boolean',description:'Read the connected decision history including proposal, change, rejection and rollback evidence. Newest 20 events, earlier pages via before_event.'},before_event:{type:'string',maxLength:96},brief:{type:'boolean'},role:{type:'string',enum:['pd',...trailFields.role.enum]},trace_ids:{type:'array',minItems:1,maxItems:20,items:{type:'string',pattern:'t[0-9]{1,15}',maxLength:16}}},['project_id'])},
  {name:'edit_review',title:'Save edit alternative or review evidence',hints:write,
   description:'Every action is optional, in any order, at the review_revision from edit_compare. '+
    'cut_save: label keeps the whole current cut (or an earlier revision) as a full alternative; edit it with cut_id on timeline_edit or timeline_import. cut_switch: cut_id puts it on the timeline after keeping what is there. cut_rename, cut_remove, revision_name (revision + label). '+
    'variant_save: label + edit_plan (same shape as timeline_read; only_clips limits changes to the selected scenes). Never touches the timeline. To apply, send that edit_plan and plan_id with timeline_edit operation workflow. '+
    'variant_remove: variant_id. '+
    'render_check: name (exports/cut-*.mp4) with revision, variant_id or cut_id; compares decoded frames, sound and caption timing with that cut. Unproven rows stay unverified. '+
    'print_attach: name + current revision + memory_revision (screening review_revision); links that server export to the saved cut for screening. Refused unless the export was recorded as a full original-ratio render of exactly this revision. Closes no finding. '+
    'viewer_record: revision, basis (caption_timing, sampled_media, watched) and observations by output ms from a fresh viewer who has not seen the intent. With basis sampled_media add packets:[packet_id from viewer_packet]; observations outside those samples are refused. Frozen once saved. '+
    'intent_compare: viewer_id + comparisons {scene, result matched|differs|unobserved, observation_ids, note} after edit_compare revealed the intent. Scenes left out count as unobserved. '+
    trailDescription+'work_trace lists findings and sources again.',
   inputSchema:object({...project,review_revision:{type:'integer',minimum:0,maximum:2147483646},
    action:{type:'string',enum:['cut_save','cut_switch','cut_rename','cut_remove','revision_name','variant_save','variant_remove','render_check','print_attach','viewer_record','intent_compare','finding_save','finding_check','research_save']},...trailFields,
    label:text(80),note:text(600),edit_plan:editPlan,variant_id:id,cut_id:id,revision:{type:'integer',minimum:1},memory_revision:{type:'integer',minimum:0,maximum:2147483646},
    edit_digest:{type:'string',pattern:'^[0-9a-f]{64}$',maxLength:64},
    name:{type:'string',pattern:'^cut-[\\w-]{1,80}\\.mp4$',maxLength:90},
    basis:{type:'string',enum:basis},packets:{type:'array',minItems:1,maxItems:20,items:packetId},
    observations:{type:'array',minItems:1,maxItems:60,items:object({id:{type:'string',pattern:'[A-Za-z0-9_-]{1,24}',maxLength:24},start_ms:ms,end_ms:ms,
     kind:{type:'string',enum:['expectation','understood','confusion','attention_loss','payoff','emotion']},text:text(400)},['id','start_ms','end_ms','kind','text'])},
    viewer_id:id,
    comparisons:{type:'array',minItems:1,maxItems:200,items:object({scene:text(1000),result:{type:'string',enum:['matched','differs','unobserved']},
     observation_ids:{type:'array',maxItems:60,items:{type:'string',maxLength:24}},note:text(400)},['scene','result'])}},
    ['project_id','review_revision','action'])},
 ];
}
export const ACTION_FIELDS={
 cut_save:['label'],cut_switch:['cut_id'],cut_rename:['cut_id','label'],cut_remove:['cut_id'],revision_name:['revision','label'],
 variant_save:['label','edit_plan'],variant_remove:['variant_id'],render_check:['name'],print_attach:['name','revision','memory_revision'],
 viewer_record:['revision','basis','observations'],intent_compare:['viewer_id','comparisons'],
 finding_save:['revision','basis','findings'],finding_check:['revision','basis','checks'],research_save:['sources'],
};
export const OPTIONAL_FIELDS={cut_save:['note','revision'],cut_switch:['revision'],cut_rename:[],cut_remove:[],revision_name:[],variant_save:['note'],variant_remove:[],render_check:['revision','variant_id','cut_id'],print_attach:['note','edit_digest'],viewer_record:['note','packets'],intent_compare:['note'],
 finding_save:['role','packets'],finding_check:['packets'],research_save:[]};
/** Why an export cannot be linked to the saved cut. Codes come from render-origin.mjs originIssue. */
export const LINK_REASONS={
 no_record:'No record of which cut made this file. Export the saved cut again.',
 partial:'Only part of the timeline was rendered. Export the whole cut.',
 other_format:'Rendered for another format. Export in the original ratio.',
 other_version:'Rendered from another version of the cut. Export the saved cut again.',
 unsaved_changes:'The open editor differs from the saved cut. Save it first, then link an export of it.',
 changed_file:'The file changed after it was exported. Export again.',
};
export const newId=kind=>kind+'-'+randomUUID().replaceAll('-','').slice(0,12);
export const emptyReview=()=>({variants:[],renders:[],viewers:[]});
/** Adds one record; the oldest beyond the cap goes. Earlier store revisions keep it. */
export const put=(doc,key,row)=>({...emptyReview(),...doc,[key]:[...(doc[key]??[]),row].slice(-MAX[key])});

// ---------------------------------------------------------------- rendered evidence

const HAS_SOUND=/\.(mp3|m4a|aac|wav|ogg|flac|mp4|mov|m4v|webm)$/i;
const STILL=/\.(png|jpe?g|gif|webp)$/i;
/** What a faithful full-length render of this draft must show and when, in output ms. */
export function renderExpectations(draft){
 const {clips}=draft,{starts,total,transitions}=arrangeTimeline(clips);
 const cuts=[],cues=[],audio=[];
 // Any other layer may add sound of its own, so silence can no longer be expected there.
 const layers=(draft.overlays??[]).filter(v=>HAS_SOUND.test(v.path??'')).map(v=>[v.at??0,(v.at??0)+(v.duration??0)]);
 clips.forEach((c,i)=>{
  const at=starts[i],end=at+c.durationMs,prev=clips[i-1];
  if(prev){
   const joined=transitions[i-1].durationMs>0;
   const continuous=prev.path===c.path&&prev.startMs+Math.round(prev.durationMs*(prev.rate??1))===c.startMs;
   cuts.push({at,before:prev.id,after:c.id,...(joined?{skip:'transition'}:continuous?{skip:'continuous_source'}:{})});
  }
  c.cues.forEach((q,index)=>cues.push({clip:c.id,index,at:at+q.startMs,end:Math.min(end,at+q.endMs),
   ...(q.typography?.exit||q.typography?.intro&&q.typography.intro!=='off'?{animated:true}:{})}));
  const extra=layers.some(([a,b])=>a<end&&b>at)||[...(c.inserts??[]),...(c.fx??[])].some(v=>HAS_SOUND.test(v.path??'')||v.kind==='sound');
  const quiet=c.muted||c.gain===0||STILL.test(c.path);
  audio.push({clip:c.id,at,end,expect:!quiet?'sound':extra?'unknown':'silent'});
 });
 return {totalMs:total,cuts,cues,audio};
}

export const editDigest=(draft,output)=>createHash('sha256').update(printKey(draft,output)).digest('hex');
/** The file is known to come from this draft only when a screening attached this very file to this very edit. */
export function renderIdentity(book,hash,draft){
 for(const {print:p} of book?.log??[])if(p?.output&&p.hash===hash&&p.edit===editDigest(draft,p.output))return 'attached_print';
 return 'unverified';
}
export function renderVerdict(channels,identity){
 const states=Object.values(channels).map(c=>c.status);
 if(states.includes('mismatch'))return 'fail';
 return identity!=='unverified'&&states.length&&states.every(s=>s==='matched')?'pass':'unverified';
}
/** Counts say how much was confirmed; only rows that still need a look are kept. */
export const openRows=channels=>Object.fromEntries(Object.entries(channels).map(([k,c])=>[k,c.rows?{...c,rows:c.rows.filter(r=>r.status!=='matched')}:c]));
/** Scenes a failed or unproven row points at, so the next edit stays small. */
export function renderScenes(channels){
 const out=new Map();
 for(const [name,c] of Object.entries(channels))for(const r of c.rows??[]){
  if(r.status==='matched')continue;
  for(const clip of [r.clip,r.before,r.after])if(clip){
   const e=out.get(clip)??{clip,mismatch:[],unverified:[]};
   if(!e[r.status].includes(name))e[r.status].push(name);
   out.set(clip,e);
  }
 }
 return [...out.values()];
}

// ---------------------------------------------------------------- alternatives

const byId=d=>new Map(d.clips.map((c,i)=>[c.id,{clip:c,left:d.clips[i-1]?.id}]));
export function changedClips(a,b){
 const x=byId(a),y=byId(b),ids=[];
 for(const k of new Set([...x.keys(),...y.keys()]))if(!same(x.get(k),y.get(k)))ids.push(k);
 return ids;
}
const LABELS={startMs:'trim',durationMs:'trim',cues:'captions',zoom:'framing',camera:'framing',focusX:'framing',pan:'framing',grade:'grade',muted:'sound',gain:'sound',rate:'speed',left:'order'};
export function clipDifferences(a,b){
 const x=byId(a),y=byId(b);
 return changedClips(a,b).map(clip=>{
  const p=x.get(clip),q=y.get(clip);
  if(!p||!q)return {clip,fields:[p?'removed':'added']};
  const fields=new Set(p.left!==q.left?['order']:[]);
  for(const k of new Set([...Object.keys(p.clip),...Object.keys(q.clip)]))if(!same(p.clip[k],q.clip[k]))fields.add(LABELS[k]??'other');
  return {clip,fields:[...fields].sort()};
 });
}
/** Where a saved alternative stands against the current cut. A stale one is never merged silently. */
export function variantState({base,next,current,after},v,revision){
 if(after&&same(after,next))return {state:'applied',applied_revision:v.revision+1};
 if(v.revision===revision)return {state:'ready'};
 const mine=new Set(changedClips(base,next)),since=changedClips(base,current);
 return {state:'stale',changed_since:since,conflicts:since.filter(k=>mine.has(k)),
  hint:'Preview the same steps at the current revision and save that as a new alternative.'};
}

// ---------------------------------------------------------------- viewer and intent

/** Observations by a viewer who only had the packet. Returns a reason when they cannot be used. */
export function observationIssue(rows,totalMs){
 if(new Set(rows.map(r=>r.id)).size!==rows.length)return 'Use unique observation ids';
 if(rows.some(r=>r.end_ms<=r.start_ms||r.start_ms>=totalMs))return 'Observations need output times inside this cut';
 return '';
}
export function intentOf(book,production,sheet){
 const plan=book?.plan;
 if(plan?.scenes?.length){
  let at=0;
  return {source:'screening_plan',goal:plan.goal,scenes:plan.scenes.map(s=>({scene:s.id,intent:s.intent,planned_from_ms:at,planned_to_ms:at+=Math.round(s.seconds*1000)}))};
 }
 if(production?.scenes?.length)return {source:'production_plan',goal:production.idea||production.synopsis||production.title,
  scenes:production.scenes.map(s=>({scene:s.id,intent:[s.title,s.summary].filter(Boolean).join(' · ')}))};
 const design=sheet?.data;
 const rows=design?.beats?.filter(b=>b.reaction?.what!=='drop');
 if(rows?.length)return {source:'design',revision:design._trial?.design_revision??sheet.revision,goal:design.promise||design.purpose||'',
  scenes:rows.map(b=>({scene:b.id,intent:[b.viewer||b.situation,design._trial?.beat===b.id?design._trial.test:''].filter(Boolean).join(' · ')}))};
 return null;
}
export const intentDigest=intent=>createHash('sha256').update(JSON.stringify(intent)).digest('hex').slice(0,16);
/** Planned windows are only a hint for finding the related observations. */
export const revealIntent=(intent,viewer)=>({...intent,scenes:intent.scenes.map(s=>({...s,...(s.planned_to_ms===undefined?{}:
 {nearby:viewer.observations.filter(o=>o.start_ms<s.planned_to_ms&&o.end_ms>s.planned_from_ms).map(o=>o.id)})}))});

export function compareIntent(intent,viewer,rows){
 const known=new Set(viewer.observations.map(o=>o.id)),scenes=new Map(intent.scenes.map(s=>[s.scene,s])),given=new Map();
 for(const r of rows){
  const ids=[...new Set(r.observation_ids??[])];
  if(!scenes.has(r.scene)||given.has(r.scene))return {reason:'Use each planned scene once'};
  if(ids.some(k=>!known.has(k)))return {reason:'Unknown observation id'};
  if(r.result!=='unobserved'&&!ids.length)return {reason:'Cite the observation behind each matched or differing scene'};
  given.set(r.scene,{scene:r.scene,result:r.result,observation_ids:ids,...(r.note?{note:r.note}:{})});
 }
 const all=intent.scenes.map(s=>given.get(s.scene)??{scene:s.scene,result:'unobserved',observation_ids:[]});
 // Caption timing cannot show that a picture or a sound landed, and samples only speak for what they cover.
 const partial=viewer.basis==='sampled_media'&&(!viewer.coverage||viewer.coverage.uncovered_ms.length>0||viewer.coverage.unshown_ms?.length>0||viewer.coverage.not_compared_ms?.length>0||viewer.coverage.cut!=='linked');
 const status=all.some(r=>r.result==='differs')?'differs':
  viewer.basis==='caption_timing'||partial||all.some(r=>r.result==='unobserved')?'unverified':'matched';
 return {comparison:{status,intent:intentDigest(intent),scenes:all}};
}
