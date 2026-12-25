import {execFile} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {select} from './local-media.mjs';
import {verifiedStamp} from '../neko-studio-renderer/media.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
export const reviewTool={
 name:'local_screening',
 description:'Mac, local opt-in. blind_viewer: in a fresh context share only 6 sampled frames and up to 12s mono audio from an export at offset_ms, no pitch or source notes. Not proof of full screening. Speech and dialogue read the clip original without a dialog when it is linked in the bound project folder, otherwise a native selection opens: offline multilingual Whisper (cached faster-whisper via uv; speech scans for missing dialogue even without captions, dialogue compares existing cues). frames: up to 6 actual composite frames of a rendered MP4 at output times. frames and blind_viewer use the newest render made on this Mac from exactly this revision, checked byte for byte, without a dialog; the result names it under export (name, revision, completedAt, format, preview). Otherwise a native selection opens: renders made before revisions were recorded, of an unsaved or other revision, of a range only, or changed since. Returns transcript or images to this agent, not Studio. Never edits. When the result has no export field, verify the selected export is the current cut.',
 inputSchema:{type:'object',additionalProperties:false,required:['project_id','revision','mode'],properties:{
  project_id:{type:'string',pattern:'^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$'},
  revision:{type:'integer',minimum:1}, mode:{enum:['dialogue','speech','frames','blind_viewer'],type:'string'},
  clip_id:{type:'string',description:'Required for speech or dialogue. The 50 cue limit is only for dialogue.'},
  language:{type:'string',pattern:'^(auto|[a-z]{2,3})$',description:'Speech and dialogue: auto per window (default) or Whisper language code such as en, ko, ja, es, zh. Transcribes, never translates.'},
  include_words:{type:'boolean',description:'Speech only: include detailed word estimates in addition to phrases and review flags.'},
  offset_ms:{type:'integer',minimum:0,description:'For blind_viewer: output start ms. For speech: start at 0, then use nextOffsetMs on the same revision until null. Output is clip-relative.'},
  times_ms:{type:'array',minItems:1,maxItems:6,items:{type:'integer',minimum:0}}}},
 annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}
};

// An app starts the bridge with a short PATH that leaves out where uv and FFmpeg are installed on a Mac
// (Homebrew), so the tools it starts, and those they start, also look in the usual places.
export function toolEnv(env=process.env){
 const dirs=(env.PATH??'').split(path.delimiter).filter(Boolean);
 for(const dir of ['/opt/homebrew/bin','/usr/local/bin',...(env.HOME?[path.join(env.HOME,'.local','bin')]:[])])
  if(!dirs.includes(dir))dirs.push(dir);
 return {...env,PATH:dirs.join(path.delimiter)};
}
export function run(cmd,args,input){
 return new Promise((resolve,reject)=>{
  const child=execFile(cmd,args,{cwd:root,timeout:180000,maxBuffer:2000000,encoding:'buffer',env:toolEnv()},
   (err,stdout)=>err?reject(err):resolve(stdout));
  child.stdin.on('error',()=>{});child.stdin.end(input);
 });
}
export async function screening(args,t,choose=select,execute=run,find=async()=>null,findRender=async()=>null){
 const {project_id:id,mode,times_ms:times,clip_id}=args;
 if(typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(id)||
    t?.status!=='ok'||!Number.isSafeInteger(args.revision)||t.revision!==args.revision)throw Error('revision');
 const blind=mode==='blind_viewer';
 if(blind||mode==='frames'){
  const start=args.offset_ms??0;
  if(blind&&(!Number.isSafeInteger(t.totalMs)||!Number.isSafeInteger(start)||start<0||start>=t.totalMs||
     times!==undefined||clip_id!==undefined))throw Error('blind range');
  const length=blind?Math.min(12000,t.totalMs-start):0;
  const points=blind?[...new Set(Array.from({length:6},(_,i)=>start+Math.floor(length*(i+.5)/6)))]:times;
  if(!Array.isArray(points)||!points.length||points.length>6||
     !points.every(ms=>Number.isSafeInteger(ms)&&ms>=0&&ms<t.totalMs))throw Error('times');
  const made=await findRender(id,args.revision);
  const shown=made&&{name:made.name,revision:made.revision,completedAt:made.completedAt,format:made.format,preview:made.preview,verified:true};
  const file=made?.file??await choose(id,blind?'Share selected export frames and up to 12s audio with agent':'Share selected export frames with agent');
  if(!/\.mp4$/i.test(file))throw Error('export');
  const content=[];
  for(const ms of points){
   const image=await execute('ffmpeg',['-nostdin','-v','error','-protocol_whitelist','file,pipe','-f','mov',
    '-ss',String(ms/1000),'-i',file,'-frames:v','1','-vf','scale=960:540:force_original_aspect_ratio=decrease',
    '-f','image2pipe','-c:v','mjpeg','pipe:1']);
   if(!image.length)throw Error('decode');
   content.push({type:'text',text:ms+' ms · '+(shown?'export of revision '+shown.revision+', file verified':'selected export, revision unverified')},
    {type:'image',mimeType:'image/jpeg',data:image.toString('base64')});
  }
  if(blind){
   const wav=await execute('ffmpeg',['-nostdin','-v','error','-protocol_whitelist','file,pipe','-f','mov',
     '-ss',String(start/1000),'-i',file,'-t',String(length/1000),'-vn','-ac','1','-ar','16000','-f','wav','pipe:1']);
   if(wav.length<80)throw Error('audio unavailable');
   content.push({type:'text',text:JSON.stringify({startMs:start,endMs:start+length,
     nextOffsetMs:start+length<t.totalMs?start+length:null,reviewed:false,
     note:'Sample only. Report expectation, payoff, confusion or attention loss with output times; no signoff.'+(shown?'':' Export identity unverified.'),...(shown?{export:shown}:{})})},
     {type:'audio',mimeType:'audio/wav',data:wav.toString('base64')});
  }
  if(shown&&!blind)content.push({type:'text',text:JSON.stringify({export:shown})});
  return content;
 }
 const clip=t.clips.find(c=>c.id===clip_id);
 const speech=mode==='speech',offset=args.offset_ms??0;
 if(!clip||!Array.isArray(clip.cues))throw Error('clip');
 if(speech){
  if(!Number.isSafeInteger(offset)||offset<0||offset>=clip.durationMs||clip.muted||clip.gain===0)throw Error('speech range');
 }else if(mode!=='dialogue'||!clip.cues.length||clip.cues.length>50)throw Error('clip');
 const language=args.language??'auto';
 if(typeof language!=='string'||!/^(auto|[a-z]{2,3})$/.test(language))throw Error('language');
 const file=(clip.contentId?await find(id,clip.contentId):null)??await choose(id,'Share local speech transcript with agent');
 const verified=clip.contentId&&await verifiedStamp(file,clip.contentId);
 const runtime=['run','--offline','--no-project','--python','3.12','--with','faster-whisper'];
 const out=await execute('uv',[...runtime,
  'python','-m','agent_runtime.dialogue_review','--language',language,...(speech?['--speech','--offset-ms',String(offset)]:[]),...(verified?['--verified',clip.contentId,verified]:[]),'--',file],JSON.stringify({status:'ok',revision:t.revision,clips:[clip]}));
 const result=JSON.parse(out.toString());
 if(speech && args.include_words!==true && result.speech_review)delete result.speech_review.words;
 return [{type:'text',text:JSON.stringify(result)}];
}
