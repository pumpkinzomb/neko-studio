import {shotModels} from './shot-models.mjs';
// Provider hosts are fixed. An inference endpoint is a model selector, never a URL.
const ark='/api/v3/contents/generations/tasks';
export const providers={
 magi:{...shotModels.magi,host:'api.sand.ai',route:'/compatible/ark'+ark,resolution:'1080p',
   options:{enhance_prompt:false},media:h=>h.endsWith('.sand.ai')},
 seedance:{...shotModels.seedance,host:'ark.ap-southeast.bytepluses.com',route:ark,resolution:'720p',
   // Seedance 2.5 takes only `adaptive` with a first frame and keeps that image's shape; another ratio fails after the
   // task is accepted. 2.0 endpoints accept `adaptive` too. docs.byteplus.com/en/docs/modelark/create-video-generation-task-api
   frameRatio:'adaptive',
   media:h=>/^ark-content-generation-[a-z0-9-]+\.tos-[a-z0-9-]+\.(volces\.com|bytepluses\.com)$/.test(h)}
};
// Poll pre-migration jobs only. Never submit a new job or use a Sand AI key here.
export const legacy={host:'api.sandbase.ai',route:'/v2/generations',media:h=>h==='media.sandbase.ai'};
export function motionBody(provider,prompt,duration,ratio,audio){
 const p=providers[provider];
 return {model:p.model,content:[{type:'text',text:prompt.trim()}],ratio,duration,resolution:p.resolution,generate_audio:audio,...p.options};
}
let catalog;
export async function imageLimits(model){
 if(!catalog||catalog.until<Date.now()){
   const request=fetch('https://openrouter.ai/api/v1/images/models',{redirect:'error',signal:AbortSignal.timeout(7000)})
     .then(async r=>r.ok?(await r.json()).data:undefined).catch(()=>undefined);
   catalog={request,until:Date.now()+300000};
 }
 const rows=await catalog.request;
 if(!Array.isArray(rows)){catalog=undefined;throw Error('catalog')}
 const limits=rows.find(m=>m.id===model)?.supported_parameters?.input_references;
 if(!Number.isInteger(limits?.max)||limits.max<1)throw Error('image_config');
 return {min:Math.max(1,limits.min??0),max:Math.min(9,limits.max)};
}
