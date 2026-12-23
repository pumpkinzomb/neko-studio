import {select} from './local-media.mjs';
import {run} from './local-review.mjs';

const caps={survey:300000,speech:24000,frames:300000,audio:12000};
const ms={type:'integer',minimum:0,maximum:604800000};
const device='^local/[a-f0-9]{64}[.](mp4|mov|webm|m4v|mp3|wav|aac|m4a|ogg|flac)$';
export const sourceTool={
 name:'local_source_scan',
 description:'Explore a registered local original outside the cut. Native selection shares results with this agent, not Studio. Original ms. Survey 5s sound and frame-change signals (up to 300s); follow nextStartMs, retain quiet spans. Speech ASR up to 24s. Frames: 1–6 absolute times in the requested window. Audio up to 12s. Use source_record separately for intended notes only.',
 inputSchema:{type:'object',additionalProperties:false,required:['project_id','contentId','mode'],properties:{
   project_id:{type:'string',pattern:'^[a-zA-Z0-9][a-zA-Z0-9-]{0,95}$'},
   contentId:{type:'string',pattern:device},mode:{type:'string',enum:Object.keys(caps)},
   start_ms:ms,duration_ms:{...ms,minimum:1,maximum:300000},
   times_ms:{type:'array',minItems:1,maxItems:6,items:ms},
   language:{type:'string',pattern:'^(auto|[a-z]{2,3})$'}
 }},
 annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:false,openWorldHint:false}
};

export async function scanOriginal(args,media,choose=select,execute=run){
 const {project_id:id,contentId,mode,start_ms:start=0,duration_ms:length=caps[mode],
        times_ms:times,language='auto'}=args;
 const valid=t=>Number.isSafeInteger(t)&&t>=0&&t<=604800000;
 if(typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,95}$/.test(id)||
    typeof contentId!=='string'||!new RegExp(device).test(contentId)||
    media?.status!=='ok'||!media.linkedSources?.includes(contentId)||
    !Object.hasOwn(caps,mode)||!valid(start)||!valid(length)||length<1||length>caps[mode]||
    typeof language!=='string'||!/^(auto|[a-z]{2,3})$/.test(language))throw Error('Invalid source');
 if(mode==='frames'&&(!Array.isArray(times)||!times.length||times.length>6||
    !times.every(t=>valid(t)&&t>=start&&t<start+length)))throw Error('Invalid frame times');
 const file=await choose(id,'Share original '+mode+' with agent · '+start+' ms');
 const spec={contentId,mode,start_ms:start,duration_ms:length,language};
 if(mode==='frames')spec.times_ms=times;
 const output=await execute('uv',['run','--offline','--no-project','--python','3.12',
    '--with','faster-whisper','python','-B','-m','agent_runtime.source_scan',file],JSON.stringify(spec));
 const {frames,audio,...summary}=JSON.parse(output.toString());
 if(summary.contentId!==contentId||summary.mode!==mode)throw Error('Mismatched source');
 const content=[{type:'text',text:JSON.stringify(summary)}];
 for(const frame of frames??[])content.push({type:'text',text:frame.at+' source ms'},
    {type:'image',mimeType:'image/jpeg',data:frame.data});
 if(audio)content.push({type:'audio',mimeType:'audio/wav',data:audio});
 return content;
}
