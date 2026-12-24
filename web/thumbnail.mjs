import {lstat,realpath,mkdir,readFile,writeFile,link,unlink,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {storeWorkspaceUpload} from './server-lib.mjs';

async function location(root,id){
 if(!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,95}$/.test(id))throw Error('project');
 const base=path.join(await realpath(root),'.working_dir',id);
 if(await realpath(base)!==base)throw Error('project');
 return path.join(base,'.thumbnail');
}
export function imageType(base64){
 if(typeof base64!=='string'||base64.length>9500000||base64.length<32||base64.length%4||/[^A-Za-z0-9+/=]/.test(base64))return;
 const b=Buffer.from(base64,'base64');
 if(b.toString('base64')!==base64)return;
 if(b.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&b.toString('ascii',12,16)==='IHDR')return 'png';
 if(b.subarray(0,3).toString('hex')==='ffd8ff'&&b.subarray(-2).toString('hex')==='ffd9')return 'jpg';
 if(b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')return 'webp';
}
export async function addArt(root,id,base64){
 await location(root,id);
 const ext=imageType(base64);
 if(!ext)return null;
 return storeWorkspaceUpload(root,id,'thumbnail-'+randomUUID()+'.'+ext,Buffer.from(base64,'base64'));
}
export async function thumbnail(root,id,input){
 return revisionStore(await location(root,id),input,false);
}

export async function visualBoard(root,id,input){
 const dir=path.join(path.dirname(await location(root,id)),'.visual-board');
 return revisionStore(dir,input,true);
}

async function revisionStore(dir,input,board){
 const empty=board?{items:{}}:{layers:[]};
 if(input)await mkdir(dir,{recursive:true,mode:0o700});
 const info=await lstat(dir).catch(e=>{if(e.code!=='ENOENT')throw e});
 if(!info)return {status:'ok',revision:0,...empty};
 if(!info.isDirectory())throw Error('unsafe');
 const files=(await readdir(dir)).filter(f=>/^[1-9]\d*\.json$/.test(f));
 const revision=files.reduce((n,f)=>Math.max(n,parseInt(f,10)),0);
 if(!input){
  if(!revision)return {status:'ok',revision,...empty};
  const file=path.join(dir,revision+'.json');
  if(!(await lstat(file)).isFile())throw Error('unsafe');
  const saved=JSON.parse(await readFile(file,'utf8'));
  return {status:'ok',revision,...(Array.isArray(saved)?{layers:saved}:saved)};
 }
 if(input.revision!==revision)return {status:'conflict',revision};
 const tmp=path.join(dir,'.'+randomUUID());
 const previous=revision?await revisionStore(dir,null,board):empty;
 if(revision && previous.revision!==revision)return {status:'conflict',revision:previous.revision};
 const data=board?{items:{...previous.items,[input.mediaId]:input.item}}:{layers:input.layers,concept:input.concept??previous.concept,timeline_revision:input.timeline_revision??previous.timeline_revision};
 await writeFile(tmp,JSON.stringify(data),{flag:'wx',mode:0o600});
 try{
  await link(tmp,path.join(dir,(revision+1)+'.json'));
  return {status:'saved',revision:revision+1};
 }catch(e){if(e.code==='EEXIST')return {status:'conflict'};throw e}
 finally{await unlink(tmp)}
}

// One durable receipt per approval; a lost reply must never replay a paid request.
export async function generateCover(root,id,endpoint,body,request=fetch){
 const dir=await location(root,id);
 if(!/^[a-f0-9-]{36}$/.test(body.requestId))throw Error('approval');
 await mkdir(dir,{recursive:true,mode:0o700});
 if(!(await lstat(dir)).isDirectory())throw Error('unsafe');
 const file=path.join(dir,'approval-'+body.requestId+'.json');
 const receipt={model:endpoint.model,created:Date.now(),status:'uncertain'};
 try{await writeFile(file,JSON.stringify(receipt),{flag:'wx',mode:0o600})}
 catch(e){if(e.code==='EEXIST')throw Error('duplicate');throw e}
 const image=await generateArt(endpoint,body.prompt,body.refs,request,undefined,cost=>receipt.cost=cost);
 await writeFile(file+'.done',JSON.stringify({...receipt,status:'ready'}),{flag:'wx',mode:0o600});
 return image;
}
export async function generateArt({baseUrl,model,apiKey},prompt,refs,request=fetch,frameRatio,onCost){
 if(!/^https:\/\/openrouter\.ai\/api\/v1\/?$/i.test(baseUrl)||!model||!apiKey)throw Error('configure');
 if(typeof prompt!=='string'||!prompt.trim()||prompt.length>3000||!Array.isArray(refs)||refs.length>(frameRatio?9:4)||
  refs.some(s=>typeof s!=='string'||(frameRatio?!/^data:image\/(png|jpeg|webp);base64,/.test(s)||!imageType(s.split(',')[1]):!s.startsWith('data:image/jpeg;base64,')||imageType(s.slice(23))!=='jpg')))throw Error('invalid');
 const result=await request('https://openrouter.ai/api/v1/images',{method:'POST',redirect:'error',signal:AbortSignal.timeout(150000),
  headers:{'Content-Type':'application/json',Authorization:'Bearer '+apiKey},
  body:JSON.stringify({model,prompt:frameRatio?prompt:'Create original 16:9 YouTube thumbnail artwork. Do not bake in text or logos; lettering is a separate layer. '+prompt,
   aspect_ratio:frameRatio||'16:9',response_format:'b64_json',n:1,...(refs.length?{input_references:refs.map(url=>({type:'image_url',image_url:{url}}))}:{})})});
 if(!result.ok)throw Error('provider');
 const chunks=[];let length=0;
 for await(const chunk of result.body){length+=chunk.length;if(length>11000000)throw Error('size');chunks.push(chunk)}
 const resultData=JSON.parse(Buffer.concat(chunks).toString());
 if(Number.isFinite(resultData.usage?.cost))onCost?.(resultData.usage.cost);
 const image=resultData.data?.[0]?.b64_json;
 const ext=imageType(image);
 if(!ext)throw Error('provider');
 return 'data:image/'+(ext==='jpg'?'jpeg':ext)+';base64,'+image;
}
