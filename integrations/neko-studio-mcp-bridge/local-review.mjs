import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {select} from './local-media.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
export const reviewTool={
 name:'local_screening',
 description:'Mac, local opt-in. Select an original for offline multilingual Whisper (cached faster-whisper via uv; speech scans for missing dialogue even without captions, dialogue compares existing cues) or a rendered MP4 for up to 6 actual composite frames at output times. Returns transcript or images to this agent, not Studio. Never edits. Verify the selected export is the current cut.',
 inputSchema:{type:'object',additionalProperties:false,required:['project_id','revision','mode'],properties:{
  project_id:{type:'string',pattern:'^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$'},
  revision:{type:'integer',minimum:1}, mode:{enum:['dialogue','speech','frames'],type:'string'},
  clip_id:{type:'string',description:'Required for speech or dialogue. The 50 cue limit is only for dialogue.'},
  language:{type:'string',pattern:'^(auto|[a-z]{2,3})$',description:'Speech and dialogue: auto per window (default) or Whisper language code such as en, ko, ja, es, zh. Transcribes, never translates.'},
  include_words:{type:'boolean',description:'Speech only: include detailed word estimates in addition to phrases and review flags.'},
  offset_ms:{type:'integer',minimum:0,description:'Speech only: start at 0, then use nextOffsetMs on the same revision until null. Output is clip-relative.'},
  times_ms:{type:'array',minItems:1,maxItems:6,items:{type:'integer',minimum:0}}}},
 annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}
};

export function run(cmd,args,input){
 return new Promise((resolve,reject)=>{
  const child=execFile(cmd,args,{cwd:root,timeout:180000,maxBuffer:2000000,encoding:'buffer'},
   (err,stdout)=>err?reject(err):resolve(stdout));
  child.stdin.on('error',()=>{});child.stdin.end(input);
 });
}
export async function screening(args,t,choose=select,execute=run){
 const {project_id:id,mode,times_ms:times,clip_id}=args;
 if(typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(id)||
    t?.status!=='ok'||!Number.isSafeInteger(args.revision)||t.revision!==args.revision)throw Error('revision');
 if(mode==='frames'){
  if(!Array.isArray(times)||!times.length||times.length>6||
     !times.every(ms=>Number.isSafeInteger(ms)&&ms>=0&&ms<t.totalMs))throw Error('times');
  const file=await choose(id,'Share selected export frames with agent');
  if(!/\.mp4$/i.test(file))throw Error('export');
  const content=[];
  for(const ms of times){
   const image=await execute('ffmpeg',['-nostdin','-v','error','-protocol_whitelist','file,pipe','-f','mov',
    '-ss',String(ms/1000),'-i',file,'-frames:v','1','-vf','scale=960:540:force_original_aspect_ratio=decrease',
    '-f','image2pipe','-c:v','mjpeg','pipe:1']);
   if(!image.length)throw Error('decode');
   content.push({type:'text',text:ms+' ms · selected export, revision unverified'},
    {type:'image',mimeType:'image/jpeg',data:image.toString('base64')});
  }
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
 const file=await choose(id,'Share local speech transcript with agent');
 const runtime=['run','--offline','--no-project','--python','3.12','--with','faster-whisper'];
 const out=await execute('uv',[...runtime,
  'python','-m','agent_runtime.dialogue_review','--language',language,...(speech?['--speech','--offset-ms',String(offset)]:[]),'--',file],JSON.stringify({status:'ok',revision:t.revision,clips:[clip]}));
 const result=JSON.parse(out.toString());
 if(speech && args.include_words!==true && result.speech_review)delete result.speech_review.words;
 return [{type:'text',text:JSON.stringify(result)}];
}
