import {bound,effectivePhase,reviewPhase} from './review-state.mjs';
import {learning} from './skill-review.mjs';
import {createHash} from 'node:crypto';
import {viewerCheck,printKey} from './viewer-check.mjs';

const text={type:'string',minLength:1,maxLength:1000};
const seconds={type:'number',minimum:0,maximum:86400};
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const rows=properties=>({type:'array',minItems:1,maxItems:200,items:object(properties)});
const hash={type:'string',pattern:'^[0-9a-f]{64}$'};
export const screeningFields={
 action:{type:'string',enum:['submit','attach','review']},note:text,
 plan:object({title:text,goal:text,scenes:rows({id:text,intent:text,seconds})}),
 print:object({hash,seconds,output:object({fps:{type:'integer'},resolution:{type:'integer'},quality:{type:'string',enum:['compact','standard','high']}})}),
 // Several findings may share a scene at different times. `issue` names the open one being retested.
 findings:{type:'array',minItems:1,maxItems:400,items:object({id:text,at:seconds,note:text,role:{type:'string',enum:['direction','cut','text','sound']},verdict:{type:'string',enum:['hold','pass','revise']},
  issue:{type:'string',maxLength:1200}},['id','at','note','role','verdict'])},
 evidence:object({title_promise:text,scene_continuity:text,reading_and_placement:text,exit_and_reaction:text}),
 print_hash:hash
};
const digest=(data,output)=>createHash('sha256').update(printKey(data,output)).digest('hex');
export async function screeningView(store,id,data,revision){
 const audit=viewerCheck(data);
 if(!store?.read)return {audit,phase:'unavailable'};
 const {book,revision:review_revision,paused}=await store.read(id);
 if(paused)return {audit,phase:'paused'};
 const current=book?.print;
 const stale=current?.timelineRevision!==undefined&&current.timelineRevision!==revision;
 const last=book?.log.at(-1);
 return {audit,review_revision,learning:learning(book,revision),phase:stale?'rescreen':effectivePhase(book)??'unplanned',
  plan:book?.plan,print_hash:current?.hash,findings:last?.findings,
  previousFixes:book?.log.slice().reverse().find(l=>l.version===book.version&&l.findings?.some(f=>f.verdict==='revise'))?.findings?.filter(f=>f.verdict==='revise')};
}
export async function recordScreening(store,id,a,{revision,data},skillUse=[]){
 if(!store?.read)return {status:'unavailable'};
 const {book,revision:ver,paused}=await store.read(id);
 if(paused)return {status:'forbidden'};
 if(ver!==a.review_revision||revision!==a.revision)return {status:'conflict',revision,review_revision:ver};
 const invalid=reason=>({status:'invalid',reason});
 const item={date:new Date().toISOString(),version:book?.version??0,note:a.note};
 const log=[];
 let plan=book?.plan,print=book?.print;
 if(a.action==='submit'){
  if(!a.plan)return invalid('Provide a plan');
  item.phase='review';item.version++;item.plan=plan=a.plan;print=undefined;
 }else if(a.action==='attach'){
  if(!revision||!a.print)return invalid('A rendered timeline is required');
  if(a.print_hash&&a.print_hash!==a.print.hash)return invalid('Mismatched render hash');
  if(print?.hash===a.print.hash&&print.timelineRevision===revision&&book.phase!=='revise'&&!a.plan&&!a.findings)return {status:'unchanged',phase:effectivePhase(book),revision,review_revision:ver};
  if(book?.phase==='revise'&&print?.timelineRevision===revision)return invalid('Edit the rejected timeline before rescreening');
  const {hash,seconds,output}=a.print;
  if(![24,25,30,50,60].includes(output.fps)||![720,1080,1440,2160].includes(output.resolution)||
    Math.abs(seconds*1000-viewerCheck(data).total)>1000/output.fps+2)return invalid('Expected full length native-aspect render');
  // A file that was only attached in a browser has no server identity yet; giving it one is not a repeat.
  if(book?.log.some(x=>x.print?.hash===hash&&bound(x.print)))return invalid('Already seen print; render the revision again');
  if(a.plan||!plan){
   plan=a.plan??{title:data.heading?.trim()||'Timeline',goal:'Full edit playback',scenes:[{id:'full',intent:'Review the entire cut',seconds}]};
   log.push({...item,phase:'review',version:++item.version,plan});
  }
  item.phase='screening';
  item.print=print={hash,seconds,edit:digest(data,output),name:'Studio r'+revision+'.mp4',timelineRevision:revision,output};
  if(a.findings){log.push({...item});delete item.print}
 }else if(a.action!=='review'||effectivePhase(book)!=='screening'||!print||print.timelineRevision!==revision||print.hash!==a.print_hash||!a.findings){
  return invalid('Attach current render through MCP first');
 }
 if(a.action==='review'||(a.action==='attach'&&a.findings)){
  if(a.findings.some(f=>f.verdict==='pass')&&!a.evidence)return invalid('Playback evidence required for passes');
  if(skillUse.length)item.skillUse=skillUse;
  item.findings=a.findings;item.phase=reviewPhase(a.action==='attach'&&a.plan?null:book,print,a.findings,a.evidence);
  if(a.evidence)item.evidence=a.evidence;
 }
 const next={phase:item.phase,version:item.version,plan,...(print?{print}:{}),log:[...log,item]};
 try{
  const result=await store.change(id,{type:'sync',revision:ver,expectedTimeline:revision,compact:true,...(book?{offset:book.log.length}:{}),book:next});
  return {status:'saved',phase:item.phase,revision,review_revision:result.revision};
 }catch(e){
  if(e.statusCode===409)return {status:'conflict'};
  if([400,413].includes(e.statusCode))return invalid('Check scene ids, times, render identity and review history');
  throw e;
 }
}
