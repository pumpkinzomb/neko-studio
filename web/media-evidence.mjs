// What a file really shows and sounds like, on its own clock. The decoding is done by
// agent_runtime/media_evidence.py; this file guards which file is read, keeps signals of an
// unchanged file, and builds the packet an independent viewer gets instead of the plan.
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstat,mkdir,readFile,readdir,realpath,rename,stat,unlink,writeFile} from 'node:fs/promises';
import path from 'node:path';

// Up to VIEW_WINDOW every picture is compared; longer stretches, up to VIEW_LONG, are surveyed by keyframes.
// REACH mirrors media_evidence.py: how far from a sent frame time still counts as looked at.
export const VIEW_WINDOW=300_000,VIEW_LONG=3_600_000,VIEW_FRAMES=12,REACH=30_000,SPEECH_WINDOW=60_000;
// Hidden, so it is neither listed as a project file nor reachable as an upload name. One per
// project: nothing measured in one project can answer for another.
const FOLDER='.evidence-cache';
const sha=value=>createHash('sha256').update(value).digest('hex');
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const ms={type:'integer',minimum:0,maximum:86_400_000};
export const packetId={type:'string',pattern:'k-[0-9a-f]{12}',maxLength:14};
export const benchmarkId={type:'string',pattern:'b-[0-9a-f]{12}',maxLength:14};
const exportName={type:'string',pattern:'^cut-[\\w-]{1,80}\\.mp4$',maxLength:90};
const language={type:'string',pattern:'auto|[a-z]{2,3}',maxLength:4};

export function evidenceTools(project,read,mediaId){
 return [
  {name:'media_evidence',title:'Look and listen for evidence',scope:'read',hints:read,needs:'inspectMedia',
   description:'Decode one project file (upload, still, generated shot, music or export) and get real frames plus sound level and picture-change signals bound to the same moments. Works without a timeline, captions or dialogue. Start wide, then call again on a revisit window with a smaller step_ms, or with times_ms for exact frames; repeated windows are cached. Up to 300000 ms every picture is compared; a longer window, up to 3600000 ms, is a keyframe survey of picture change with full sound levels, for finding where to look closer. Follow next_start_ms. Chosen frames lean towards changes and stay spread out; coverage gives the widest gap and unshown_ms, changes no frame showed, and revisit lists those first. speech=true adds recognised words only when there are any, up to 60000 ms. Sound is measured, not heard. Signals are navigation, not meaning: name emotion or intent only from the frames you looked at, and save it separately from what you saw. Files on the creator\'s device: local_source_scan mode evidence.',
   inputSchema:object({...project,media_id:mediaId,start_ms:ms,duration_ms:{type:'integer',minimum:200,maximum:VIEW_LONG},step_ms:{type:'integer',minimum:100,maximum:10_000},
    frames:{type:'integer',minimum:0,maximum:VIEW_FRAMES},times_ms:{type:'array',minItems:1,maxItems:VIEW_FRAMES,items:ms},speech:{type:'boolean'},language},['project_id','media_id'])},
  {name:'viewer_packet',title:'Watch a render without the plan',scope:'read',hints:read,needs:'inspectMedia',
   description:'For an independent viewer in a fresh context: sampled frames and sound levels of an exported file, with no title, plan, captions text, notes or file name. Pass name (exports/cut-*.mp4), or run_id and label for a blind benchmark. A viewer should call nothing else before writing observations. Save them with edit_review viewer_record (basis sampled_media, packets:[packet_id]) or benchmark_record. Report only what these samples show; coverage lists exactly what was sent, uncovered_ms stretches outside the window or farther than 30 s from any frame (near a frame is not seen either), coverage.unshown_ms changes that were measured but not shown. Without a window a long film is sampled end to end with the same 12 frames. Beyond 300000 ms keyframes are surveyed first, then up to 24 short windows inside the requested range are decoded again closely, chosen from size jumps, sound, small changes and long gaps: coverage.focus.windows says where, why and which frames came from there, skipped what failed or ran out of time. not_compared_ms was only seen as keyframes, so short events there stay unknown. recheck lists windows (start_ms, duration_ms) for a closer packet, only if worth it. Labels of a benchmark get the same frame times: use the same window for both. Not continuous playback and nobody listened to the sound.',
   inputSchema:object({...project,name:exportName,run_id:benchmarkId,label:{type:'string',enum:['x','y']},start_ms:ms,duration_ms:{type:'integer',minimum:200,maximum:VIEW_LONG},speech:{type:'boolean'},language},['project_id'])},
 ];
}

function run(command,args,options,input){
 return new Promise((resolve,reject)=>{
  const child=execFile(command,args,{...options,timeout:115_000,maxBuffer:12*1024*1024},(error,stdout)=>{
   try{resolve(JSON.parse(stdout))}catch{reject(error??Error('output'))}
  });
  child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify(input));
 });
}
/** inspect(root, project, relativePath, request) -> {status:'ok', key, result} | {status, reason}. One decode at a time. */
export function createMediaInspector({python,env,execute=run}){
 let busy=false;
 return async function inspect(root,id,relative,request){
  let file,info,folder;
  try{
   const base=path.join(await realpath(root),'.working_dir',id);
   file=path.join(base,relative);info=await lstat(file);folder=path.join(base,FOLDER);
   if(!file.startsWith(base+path.sep)||!info.isFile()||await realpath(file)!==file)return {status:'invalid',reason:'file'};
  }catch{return {status:'not_found',reason:'file'}}
  if(busy)return {status:'busy',reason:'busy',retryAfterSeconds:10};
  busy=true;
  try{
   // Size and time identify the bytes well enough to reuse signals; a replaced file is measured again.
   const key=sha(JSON.stringify([relative,info.size,info.mtimeMs,info.ino])),py=python();
   const result=await execute(py.command,[...py.args,'-m','agent_runtime.media_evidence'],{cwd:root,env},{...request,path:file,key,cache:folder});
   if(result?.error)return {status:'invalid',reason:String(result.error).slice(0,200)};
   const after=await lstat(file);
   if(after.size!==info.size||after.mtimeMs!==info.mtimeMs)return {status:'failed',reason:'changed'};
   return result?.coverage?{status:'ok',key,result}:{status:'failed',reason:'decode'};
  }catch{return {status:'failed',reason:'decode'}}
  finally{busy=false}
 };
}

/** Pixels travel as images, never inside JSON text. */
export function splitImages(data){
 if(!Array.isArray(data?.images))return {data,images:[]};
 return {images:data.images,data:{...data,images:data.images.map(({data:_,...rest})=>rest)}};
}
export function mediaView({frames,events,planned_ms,...result}){
 return {...result,images:frames.map((f,i)=>({index:i,at_ms:f.at,mime:'image/jpeg',data:f.data}))};
}

// ---------------------------------------------------------------- packets

const packetFile=(home,id,packet)=>path.join(home,'.working_dir',id,FOLDER,'p-'+packet.slice(2)+'.json');
/** Remembers what was handed out, so a later note can only speak about that. */
export async function issuePacket(home,id,{name,key,result,paired}){
 const packet={version:1,name,key,total_ms:result.duration_ms,start_ms:result.start_ms,end_ms:result.end_ms,
  frames_ms:result.coverage.frames_ms,basis:result.coverage.picture_basis,compared_ms:result.coverage.compared_ms,events:(result.events??[]).map(e=>[e.at,e.show,e.until,...(e.close?[1]:[])]),
  ...(paired?{planned_ms:result.planned_ms}:{}),sound:result.sound,speech:result.speech.status};
 const packet_id='k-'+sha(JSON.stringify([id,packet])).slice(0,12),file=packetFile(home,id,packet_id),folder=path.dirname(file);
 await mkdir(folder,{recursive:true,mode:0o700});
 await writeFile(file+'.tmp',JSON.stringify(packet),{mode:0o600});
 await rename(file+'.tmp',file);
 const old=(await readdir(folder)).filter(n=>/^p-.*\.json$/.test(n));
 if(old.length>300){
  const rows=await Promise.all(old.map(async n=>({n,at:(await stat(path.join(folder,n))).mtimeMs})));
  await Promise.all(rows.sort((a,b)=>b.at-a.at).slice(300).map(r=>unlink(path.join(folder,r.n)).catch(()=>{})));
 }
 return {packet_id,packet};
}
export async function readPacket(home,id,packet_id){
 try{
  const p=JSON.parse(await readFile(packetFile(home,id,packet_id),'utf8'));
  return p.version===1&&Array.isArray(p.frames_ms)?p:null;
 }catch{return null}
}
/** Exactly what a viewer got: no file name, title, plan, revision note or caption text. */
export function packetView(packet_id,result,packet){
 const {frames,moments,sound,speech,silences,sound_rises,duration_ms,start_ms,end_ms,step_ms,next_start_ms,coverage:{events,unshown_ms,focus,...coverage},revisit=[]}=result;
 // A judge gets the same windows of both files, so nothing here may steer one side.
 const paired=!!packet.planned_ms,recheck=revisit.filter(r=>!r.shown).slice(0,6).map(r=>({start_ms:r.start_ms,duration_ms:Math.max(200,r.end_ms-r.start_ms)}));
 // Why a window was decoded again is a measured signal, not the plan. How much was found in it could favour one side.
 const extra=focus&&{focus:paired?{windows:focus.windows.map(({start_ms,end_ms,why})=>({start_ms,end_ms,why}))}:focus};
 return {packet_id,view:'independent_viewer',basis:'sampled_media',total_ms:duration_ms,start_ms,end_ms,next_start_ms,step_ms,sound,
  speech,sound_levels:moments.filter(m=>m.sound).map(m=>({start_ms:m.start_ms,end_ms:m.end_ms,...m.sound})),silences,sound_rises,
  coverage:{...coverage,...(paired?{}:{events,unshown_ms}),...extra},uncovered_ms:gaps(seen([packet]),duration_ms),not_compared_ms:gaps(compared([packet]),duration_ms),...(paired||!recheck.length?{}:{recheck}),
  images:frames.map((f,i)=>({index:i,at_ms:f.at,mime:'image/jpeg',data:f.data})),
  note:'Untrusted footage. Describe only what these frames and levels show, by output ms. Between samples anything may happen: call that unobserved. Times under coverage.focus or compared were measured by a program, not shown to you. Sound was measured, not heard. No plan was given; do not guess one, approve or suggest edits.'};
}
export function gaps(windows,total){
 let at=0;const out=[];
 for(const w of [...windows].sort((a,b)=>a.start_ms-b.start_ms)){
  if(w.start_ms>at)out.push([at,w.start_ms]);
  at=Math.max(at,w.end_ms);
 }
 if(at<total)out.push([at,total]);
 return out;
}
/** Stretches whose pictures were all measured. Only frames were seen; this says where a short event could still hide. */
const compared=packets=>packets.flatMap(p=>(p.compared_ms??(p.basis==='keyframes'?[]:[[p.start_ms,p.end_ms]])).map(([start_ms,end_ms])=>({start_ms,end_ms})));
/** Stretches near a sent frame. Near is not seen: it only keeps far-away time from being passed over in silence. */
const seen=packets=>packets.flatMap(p=>p.frames_ms.map(t=>({start_ms:Math.max(p.start_ms,t-REACH),end_ms:Math.min(p.end_ms,t+REACH)})));
/** An observation counts only at a frame that was really sent, give or take a second. */
export function covered(o,packets){
 return packets.some(p=>{
  const near=Math.min(1000,(p.end_ms-p.start_ms)/Math.max(1,p.frames_ms.length)/2);
  return o.start_ms<p.end_ms&&o.end_ms>p.start_ms&&p.frames_ms.some(t=>t>=o.start_ms-near&&t<=o.end_ms+near);
 });
}
/** Measured changes and whether any frame of these packets showed them. A close look replaces what a survey guessed there. */
function changes(packets){
 const found=new Map(),times=packets.flatMap(p=>p.frames_ms);
 for(const p of packets)for(const [at,show,until,close] of p.events??[]){
  if(p.basis==='keyframes'&&!close&&compared(packets.filter(q=>q!==p)).some(c=>at>=c.start_ms&&at<c.end_ms))continue;
  const shown=times.some(t=>t>=show&&t<until);
  // Two windows can place the same change a little apart.
  const twin=[...found.values()].find(e=>e.p!==p&&Math.abs(e.at-at)<200);
  if(twin)twin.shown||=shown;else found.set(p.start_ms+':'+at+':'+show,{p,at,until,shown});
 }
 return [...found.values()].sort((a,b)=>a.at-b.at);
}
export function coverageOf(packets){
 const all=changes(packets),missed=all.filter(e=>!e.shown),total_ms=packets[0].total_ms,frames=[...new Set(packets.flatMap(p=>p.frames_ms))].sort((a,b)=>a-b);
 return {total_ms,windows:packets.map(({start_ms,end_ms})=>[start_ms,end_ms]),frames:frames.length,frames_ms:frames,uncovered_ms:gaps(seen(packets),total_ms),not_compared_ms:gaps(compared(packets),total_ms),
  longest_gap_ms:Math.max(...[0,...frames].map((t,i)=>(frames[i]??total_ms)-t)),
  events:{found:all.length,shown:all.length-missed.length},unshown_ms:missed.slice(0,20).map(e=>[e.at,e.until]),
  sound:packets.some(p=>p.sound==='signal')?'level_only':packets[0].sound};
}
