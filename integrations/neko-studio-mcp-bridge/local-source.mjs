import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {select} from './local-media.mjs';
import {run} from './local-review.mjs';
import {verifiedStamp} from '../neko-studio-renderer/media.mjs';

const caps={survey:300000,speech:24000,frames:300000,audio:12000,evidence:3600000};
// Levels, picture change and recognised words stay on this device, apart per project. Never frames or sound.
const cacheFor=id=>path.join(os.homedir(),'.cache','neko-studio','evidence',createHash('sha256').update(id).digest('hex').slice(0,24));
const ms={type:'integer',minimum:0,maximum:604800000};
const device='^local/[a-f0-9]{64}[.](mp4|mov|webm|m4v|mp3|wav|aac|m4a|ogg|flac)$';
export const sourceTool={
 name:'local_source_scan',
 description:'Explore a registered local original outside the cut. evidence: up to 12 real frames with sound level and picture change on the same moments; go wide, then revisit a window with a smaller step_ms or exact times_ms (repeated windows are cached on this device); beyond 300000 ms, up to 3600000 ms, it is a keyframe survey; coverage.unshown_ms and revisit name what no frame showed; speech=true adds recognised words, up to 60000 ms. A source linked in the bound project folder is read without a dialog; otherwise a native selection opens. Results go to this agent, not Studio. Original ms. Survey 5s sound and frame-change signals (up to 300s); follow nextStartMs. Inspect situationWindows before/after via frames and audio, including quiet spans. Signals are not humour or viewing evidence. Speech ASR up to 24s. Mode frames: 1–6 absolute times in the requested window. step_ms, frames and speech belong to evidence. Audio up to 12s. Use source_record separately for intended notes only.',
 inputSchema:{type:'object',additionalProperties:false,required:['project_id','contentId','mode'],properties:{
   project_id:{type:'string',pattern:'^[a-zA-Z0-9][a-zA-Z0-9-]{0,95}$'},
   contentId:{type:'string',pattern:device},mode:{type:'string',enum:Object.keys(caps)},
   start_ms:ms,duration_ms:{...ms,minimum:1,maximum:3600000},
   times_ms:{type:'array',minItems:1,maxItems:12,items:ms},
   step_ms:{...ms,minimum:100,maximum:10000},frames:{type:'integer',minimum:0,maximum:12},speech:{type:'boolean'},
   language:{type:'string',pattern:'^(auto|[a-z]{2,3})$'}
 }},
 annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:false,openWorldHint:false}
};

export const referenceTool={
 name:'local_reference_match',
 description:'Mac. Compares the registered original with an edited video made from it. The original is read without a dialog when it is linked in the bound project folder, otherwise a native selection opens; pass reference_contentId when the edited video is itself a linked source to read it the same way, otherwise it is a native selection. Decodes both on this device and returns, per shot of the edit, the original time it matches or why it could not be placed. Pass the shots unchanged to reference_compare. Up to 1800000 ms of original per call. Evaluation evidence only, no frames or file names are returned.',
 inputSchema:{type:'object',additionalProperties:false,required:['project_id','contentId'],properties:{
   project_id:{type:'string',pattern:'^[a-zA-Z0-9][a-zA-Z0-9-]{0,95}$'},contentId:{type:'string',pattern:device},
   reference_contentId:{type:'string',pattern:device,description:'The edited video, when it is in linkedSources of media_list.'},
   start_ms:ms,duration_ms:{...ms,minimum:1000,maximum:1800000}}},
 annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
};
// find(project, contentId) -> the linked file, already verified, or null to open the dialog.
export async function matchReference(args,media,choose=select,execute=run,find=async()=>null){
 const {project_id:id,contentId,reference_contentId:reference,start_ms:start=0,duration_ms:length=1800000}=args;
 if(typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,95}$/.test(id)||typeof contentId!=='string'||!new RegExp(device).test(contentId)||
    media?.status!=='ok'||!media.linkedSources?.includes(contentId)||!Number.isSafeInteger(start)||start<0||
    !Number.isSafeInteger(length)||length<1000||length>1800000||
    reference!==undefined&&(typeof reference!=='string'||!new RegExp(device).test(reference)||!media.linkedSources.includes(reference)))throw Error('Invalid source');
 const original=await find(id,contentId)??await choose(id,'Select the original to compare on this device');
 const edit=(reference?await find(id,reference):null)??await choose(id,'Select the reference edit to compare on this device');
 const verified=await verifiedStamp(original,contentId),editVerified=reference&&await verifiedStamp(edit,reference);
 const out=JSON.parse((await execute('uv',['run','--offline','--no-project','--python','3.12','--with','numpy','python','-B','-m','agent_runtime.reference_match'],
   JSON.stringify({original,edit,content:contentId,...(verified?{verified}:{}),...(reference?{edit_content:reference}:{}),...(editVerified?{edit_verified:editVerified}:{}),start_ms:start,duration_ms:length}))).toString());
 if(out.error||out.content!==contentId)throw Error('Mismatched source');
 const {content,...result}=out;
 return [{type:'text',text:JSON.stringify({status:'ok',original:contentId,...(reference?{reference}:{}),use:'evaluation_only',...result})}];
}

// Independent of ASR, previous cuts and project lessons. Diversify by signal
// before taking a second peak; a quiet beat is not a discarded beat.
export function situationWindows({buckets=[],startMs,endMs,durationMs}){
 const groups=[[],[],[],[]];
 const finite=Number.isFinite;
 for(const [i,row] of buckets.entries()){
   const prev=buckets[i-1], db=row.rmsDb, change=row.change;
   const add=(group,reason,at,score)=>groups[group].push({reason,at,score});
   if(change>0 && finite(row.changeMs) && row.changeMs<endMs){
     if(finite(db) && db<=-35)add(0,'quiet_visual_change',row.changeMs,change);
     add(2,'visual_change',row.changeMs,change);
   }
   if(finite(db) && finite(prev?.rmsDb)){
     const d=db-prev.rmsDb;
     if(d>=8)add(1,'sound_rise',row.startMs,d);
     if(d<=-8)add(3,'sound_drop',row.startMs,-d);
   }
 }
 for(const g of groups)g.sort((a,b)=>b.score-a.score);
 const out=[];
 for(let round=0;round<2;round++)for(const g of groups){
   const pick=g.find(p=>out.every(w=>Math.abs(w.atMs-p.at)>=7500));
   if(!pick)continue;
   const {at,reason}=pick;
   // Look across survey page boundaries when the original continues.
   out.push({reason,atMs:at,startMs:Math.max(0,at-8000),
     endMs:Math.min(durationMs??endMs,at+6000),verified:false});
 }
 // Mark blind spots separately: signal peaks miss sustained looks, HUD
 // changes and stillness. These probes are not detected events.
 out.sort((a,b)=>a.atMs-b.atMs);
 const probes=[];
 let cursor=startMs;
 for(const w of [...out,{startMs:endMs,endMs}]){
   const gap=w.startMs-cursor;
   if(gap>30000){
     const n=Math.ceil(gap/30000);
     for(let i=1;i<n;i++){
       const atMs=cursor+Math.round(i*gap/n);
       probes.push({reason:'context_sample',atMs,startMs:atMs-6000,endMs:atMs+6000,verified:false});
     }
   }
   cursor=Math.max(cursor,w.endMs);
 }
 return [...out,...probes].sort((a,b)=>a.atMs-b.atMs);
}

export async function scanOriginal(args,media,choose=select,execute=run,find=async()=>null){
 const {project_id:id,contentId,mode,start_ms:start=0,duration_ms:length=caps[mode],
        times_ms:times,language='auto',step_ms:step,frames:count,speech}=args;
 const valid=t=>Number.isSafeInteger(t)&&t>=0&&t<=604800000;
 if(typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,95}$/.test(id)||
    typeof contentId!=='string'||!new RegExp(device).test(contentId)||
    media?.status!=='ok'||!media.linkedSources?.includes(contentId)||
    !Object.hasOwn(caps,mode)||!valid(start)||!valid(length)||length<1||length>caps[mode]||
    typeof language!=='string'||!/^(auto|[a-z]{2,3})$/.test(language))throw Error('Invalid source');
 if(mode==='frames'&&(!Array.isArray(times)||!times.length||times.length>6||
    !times.every(t=>valid(t)&&t>=start&&t<start+length)))throw Error('Invalid frame times');
 const evidence=mode==='evidence';
 if(!evidence&&(step!==undefined||count!==undefined||speech!==undefined)||evidence&&times!==undefined&&(count!==undefined||
    !Array.isArray(times)||!times.length||times.length>12||!times.every(t=>valid(t)&&t>=start&&t<start+length)))throw Error('Invalid evidence options');
 const file=await find(id,contentId)??await choose(id,'Share original '+mode+' with agent · '+start+' ms');
 // Hashed a moment ago to find it: the tool need not read it all again while nothing about the file changed.
 const verified=await verifiedStamp(file,contentId);
 if(evidence){
  const out=JSON.parse((await execute('uv',['run','--offline','--no-project','--python','3.12',...(speech?['--with','faster-whisper']:[]),
    'python','-B','-m','agent_runtime.media_evidence','--content'],JSON.stringify({path:file,key:contentId,cache:cacheFor(id),...(verified?{verified}:{}),start_ms:start,duration_ms:length,language,
     ...(step===undefined?{}:{step_ms:step}),...(times?{times_ms:times}:{}),...(count===undefined?{}:{frames:count}),...(speech?{speech:true}:{})}))).toString());
  if(out.error||out.key!==contentId)throw Error('Mismatched source');
  const {frames:shots,events,planned_ms,...rest}=out;
  return [{type:'text',text:JSON.stringify({...rest,contentId,mode,reviewed:false})},
   ...shots.flatMap(f=>[{type:'text',text:f.at+' source ms'},{type:'image',mimeType:'image/jpeg',data:f.data}])];
 }
 const spec={contentId,mode,start_ms:start,duration_ms:length,language,...(verified?{verified}:{})};
 if(mode==='frames')spec.times_ms=times;
 if(mode==='survey')spec.cache=cacheFor(id);
 // Each mode asks only for what it uses. One missing package used to stop all of them.
 const needs={speech:['--with','faster-whisper'],survey:['--with','numpy']}[mode]??[];
 const output=await execute('uv',['run','--offline','--no-project','--python','3.12',
    ...needs,'python','-B','-m','agent_runtime.source_scan',file],JSON.stringify(spec));
 const {frames,audio,...summary}=JSON.parse(output.toString());
 if(summary.contentId!==contentId||summary.mode!==mode)throw Error('Mismatched source');
 if(mode==='survey')summary.situationWindows=situationWindows(summary);
 const content=[{type:'text',text:JSON.stringify(summary)}];
 for(const frame of frames??[])content.push({type:'text',text:frame.at+' source ms'},
    {type:'image',mimeType:'image/jpeg',data:frame.data});
 if(audio)content.push({type:'audio',mimeType:'audio/wav',data:audio});
 return content;
}
