import {specialists} from './pd-specialists.mjs';
// What was found in a review and what research was used, bound to the exact cut each note is about.
// Stored in the project's review document, next to the timeline and never inside it. The chat and
// MCP share it, so work can stop anywhere and be picked up later. Nothing here is a required step.
import {createHash} from 'node:crypto';

const text=maxLength=>({type:'string',minLength:1,maxLength});
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const ms={type:'integer',minimum:0,maximum:86_400_000};
const noteId={type:'string',pattern:'f-[0-9a-f]{12}',maxLength:14};
const KEEP={findings:60,research:40,checks:6};

export const trailFields={
 role:{type:'string',enum:[...specialists,'viewer','creator']},
 findings:{type:'array',minItems:1,maxItems:12,items:object({issue:text(400),change:text(300),clip_id:text(150),at_ms:ms},['issue'])},
 checks:{type:'array',minItems:1,maxItems:20,items:object({id:noteId,result:{type:'string',enum:['resolved','open','cannot_tell','dismissed']},note:text(300)},['id','result'])},
 sources:{type:'array',minItems:1,maxItems:12,items:object({kind:{type:'string',enum:['public_image','web','project_media','reference_video','knowledge']},
  ref:text(300),title:text(140),basis:{type:'string',enum:['seen','read','listing']},observed:text(300),use:text(300),clip_id:text(150)},['kind','ref','basis'])},
};
export const trailDescription=
 'finding_save: revision, basis (timeline_static when only the edit data was read), findings [{issue, change, clip_id, at_ms}] from a reviewer; each stays open until checked. '+
 'finding_check: current revision, basis, checks [{id, result resolved|open|cannot_tell|dismissed}]. resolved needs a cut that changed since the note; dismissed is the creator\'s call. '+
 'research_save: sources [{kind, ref (link, media_id or file name), basis seen|read|listing, observed, use}] that shaped the work; works before any timeline exists. ';

const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,16);
/** The part of a cut one note speaks about: its clip with both neighbours and the layers, or everything. */
export function partDigest(draft,clip_id){
 if(clip_id===undefined)return sha(draft);
 const at=draft.clips.findIndex(c=>c.id===clip_id);
 return at<0?'gone':sha([draft.clips[at-1]??null,draft.clips[at],draft.clips[at+1]??null,draft.overlays??[]]);
}

/**
 * open: still there. unverified: a reviewer could not tell. resolved, dismissed.
 * recheck: this part of the cut changed after the last look, so the last answer no longer counts.
 */
export function findingState(f,draft){
 const last=f.checks?.at(-1);
 if(last?.result==='dismissed')return 'dismissed';
 if(partDigest(draft,f.clip_id)!==(last??f).digest)return 'recheck';
 return {resolved:'resolved',cannot_tell:'unverified'}[last?.result]??'open';
}
export const closed=state=>state==='resolved'||state==='dismissed';

export function findingView(f,draft){
 const last=f.checks?.at(-1),{id,role,issue,change,clip_id,at_ms}=f;
 return {id,role,state:findingState(f,draft),issue,...(change?{change}:{}),...(clip_id?{clip_id}:{}),...(at_ms===undefined?{}:{at_ms}),
  found:{revision:f.revision,basis:f.basis,isolation:f.isolation},
  ...(last?{checked:{revision:last.revision,basis:last.basis,result:last.result,...(last.note?{note:last.note}:{})}}:{})};
}

/** Adds notes. The same note about the same unchanged part is not stored twice. {doc, ids} */
export function addFindings(doc,rows,draft,make){
 let all=[...doc.findings??[]];
 const ids=rows.map(row=>{
  const digest=partDigest(draft,row.clip_id);
  const twin=all.find(f=>f.issue===row.issue&&f.clip_id===row.clip_id&&!closed(findingState(f,draft))&&(f.checks?.at(-1)??f).digest===digest);
  if(twin)return twin.id;
  const made=make({...row,digest,checks:[]});
  all.push(made);
  return made.id;
 });
 // Closed notes leave first, so an open one is not lost to a long history.
 while(all.length>KEEP.findings){
  const done=all.findIndex(f=>closed(findingState(f,draft)));
  all.splice(done<0?0:done,1);
 }
 return {doc:{...doc,findings:all},ids};
}

/** {doc, applied, skipped}. An unchanged part cannot turn from open to resolved. */
export function applyChecks(doc,checks,draft,stamp){
 const applied=[],skipped=[],byId=new Map((doc.findings??[]).map(f=>[f.id,f]));
 for(const {id,result,note} of checks){
  const f=byId.get(id);
  if(!f||applied.some(a=>a.id===id)){skipped.push({id,reason:f?'Listed twice':'Unknown finding'});continue}
  const digest=partDigest(draft,f.clip_id),last=f.checks.at(-1);
  if(result==='resolved'&&last?.result!=='resolved'&&(last??f).digest===digest){skipped.push({id,reason:'This part has not changed since the note'});continue}
  byId.set(id,{...f,checks:[...f.checks,{result,...(note?{note}:{}),digest,...stamp}].slice(-KEEP.checks)});
  applied.push({id,result});
 }
 return {doc:{...doc,findings:(doc.findings??[]).map(f=>byId.get(f.id))},applied,skipped};
}

/** Later notes about the same source replace the earlier one. */
export function addResearch(doc,rows){
 const key=r=>[r.kind,r.ref,r.clip_id].join('\n'),fresh=new Set(rows.map(key));
 return {...doc,research:[...(doc.research??[]).filter(r=>!fresh.has(key(r))),...rows].slice(-KEEP.research)};
}
export function publicLink(ref){
 try{const u=new URL(ref);return u.protocol==='https:'&&!u.username&&!u.password}catch{return false}
}
