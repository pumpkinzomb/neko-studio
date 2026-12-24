import {realpath,lstat,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {generatedAsset} from './asset-paths.mjs';
import {imageType,generateArt} from './thumbnail.mjs';
import {storeWorkspaceUpload} from './server-lib.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const invalid=()=>{throw Object.assign(Error('reference'),{status:400,publicCode:'reference'})};
async function image(root,id,file){
 if(typeof file!=='string'||!(generatedAsset(file)||/^uploads\/[^/\\]+\.(png|jpg|jpeg|webp)$/i.test(file)))invalid();
 const base=path.join(await realpath(root),'.working_dir',id),target=path.join(base,file);
 if(await realpath(target)!==target)invalid();
 const st=await lstat(target);
 if(!st.isFile()||st.nlink!==1||st.size>7000000)invalid();
 const encoded=(await readFile(target)).toString('base64'),ext=imageType(encoded);
 if(!ext)invalid();
 return 'data:image/'+(ext==='jpg'?'jpeg':ext)+';base64,'+encoded;
}
export async function shotInputs(root,data){
 const {session,shot,prompt,ratio,references}=data;
 if(!Array.isArray(references)||!references.length||references.length>9||new Set(references.map(r=>r?.path)).size!==references.length)invalid();
 const urls=[],roles=[];
 for(const ref of references){
   if(!['character','prop','product','location'].includes(ref?.kind)||typeof ref.note!=='string'||ref.note.length>280)invalid();
   urls.push(await image(root,session,ref.path).catch(invalid));
   roles.push('Image '+urls.length+': '+ref.kind+' '+ref.note);
 }
 const stamp=digest(JSON.stringify([session,shot,prompt,ratio,references,urls.map(digest)]));
 return {urls,roles,stamp};
}
export async function savedFrames(root,session,stamp){
 const folder=path.join(await realpath(root),'.working_dir',session,'uploads');
 const resolved=await realpath(folder).catch(()=>null);
 if(!resolved)return [];
 if(resolved!==folder)invalid();
 const prefix='frame-'+stamp.slice(0,20)+'-';
 return (await readdir(folder,{withFileTypes:true})).filter(f=>f.isFile()&&f.name.startsWith(prefix)&&/^[a-f0-9]{20}(?: \(\d+\))?\.(?:png|jpg|webp)$/.test(f.name.slice(prefix.length))).map(f=>'uploads/'+f.name);
}
export async function makeFrame(root,data,inputs,endpoint,request,onCost){
 const description='Compose one cinematic still, not a grid. Use whole turnaround sheets for identity and design only. Show each subject once, in the requested pose. Preserve location and lighting. No labels.\n'+inputs.roles.join('\n')+'\n'+data.prompt;
 const uri=await generateArt(endpoint,description,inputs.urls,request,data.ratio,onCost);
 const encoded=uri.split(',')[1],ext=imageType(encoded);
 return (await storeWorkspaceUpload(root,data.session,'frame-'+inputs.stamp.slice(0,20)+'-'+digest(uri).slice(0,20)+'.'+ext,Buffer.from(encoded,'base64'))).path;
}
export async function checkedFrame(root,data){
 const {stamp}=await shotInputs(root,data);
 const uri=await image(root,data.session,data.frame).catch(invalid);
 const prefix='uploads/frame-'+stamp.slice(0,20)+'-'+digest(uri).slice(0,20);
 if(!data.frame.startsWith(prefix)||!/^(?: \(\d+\))?\.(?:png|jpg|webp)$/.test(data.frame.slice(prefix.length)))invalid();
 return uri;
}
