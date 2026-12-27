// One pending BYOK video per project. Only the explicit, single-use confirmation may POST upstream.
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,realpath,rename,lstat,unlink} from 'node:fs/promises';
import path from 'node:path';
import {approvalRevision,withProductionLock} from './shot-references.mjs';
import {shotInputs,makeFrame,checkedFrame,savedFrames} from './shot-frame.mjs';
import {resolveModelCall,readMotionKey} from './config-store.mjs';
import {storeWorkspaceUpload} from './server-lib.mjs';
import {sameOriginJson} from './director.mjs';

import {providers,motionBody,legacy,imageLimits} from './motion-providers.mjs';
import {shotModel} from './shot-models.mjs';
import {readSeedEndpoint,legacySandKey} from './config-store.mjs';
import {readdir} from 'node:fs/promises';
const hash=s=>createHash('sha256').update(s).digest('hex');
const keyId=s=>hash('neko-motion-key:'+s);
const problem=(status,code)=>Object.assign(Error(code),{status,publicCode:code});
const taskId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(s);
export function buildMotion({provider,prompt,duration,ratio,audio}){
 if(!Object.hasOwn(providers,provider)||typeof provider!=='string')throw problem(400,'provider');
 const {max}=providers[provider];
 if(!Number.isInteger(duration)||duration<4||duration>max||!['16:9','9:16','1:1'].includes(ratio)||typeof audio!=='boolean'||
    typeof prompt!=='string'||!prompt.trim()||prompt.length>6000||/\s--[a-z]/i.test(' '+prompt))throw problem(400,'invalid');
 return motionBody(provider,prompt,duration,ratio,audio);
}
async function bounded(res,max){
 if(!res.ok||!res.body||Number(res.headers.get('content-length'))>max)throw problem(502,'provider_response');
 const list=[];let size=0;
 for await(const chunk of res.body){
   size+=chunk.length;
   if(size>max)throw problem(413,'too_large');
   list.push(chunk);
 }
 return Buffer.concat(list,size);
}
function allowedFile(value,provider){
 const u=new URL(value);
 const ok=provider.media(u.hostname);
 if(!ok||u.protocol!=='https:'||u.port||u.username||u.password)throw problem(502,'media_host');
 return u.href;
}
export async function readLineage(root,id){
 if(!/^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/.test(id))return [];
 const folder=path.join(await realpath(root),'.vimax','motion-'+hash(id)+'.json.versions');
 if(await realpath(folder).catch(()=>null)!==folder)return [];
 const rows=[];
 for(const name of await readdir(folder)){
   if(!/^[a-f0-9-]{36}\.json$/.test(name))continue;
   const file=path.join(folder,name),st=await lstat(file);
   if(!st.isFile()||st.nlink!==1||st.size>131072)continue;
   const {file:output,shot,kind,status,frame,references}=JSON.parse(await readFile(file,'utf8'));
   if(status==='ready'&&typeof output==='string')rows.push({file:output,shot,kind,status,frame,references:references?.map(r=>({path:r.path}))});
 }
 return rows;
}
async function journal(root,id){
 const base=await realpath(root),session=path.join(base,'.working_dir',id);
 if(await realpath(session)!==session)throw problem(409,'workspace');
 const dir=path.join(base,'.vimax');
 await mkdir(dir,{recursive:true,mode:0o700});
 if(await realpath(dir)!==dir)throw problem(409,'workspace');
 const file=path.join(dir,'motion-'+hash(id)+'.json');
 async function read(){
   try{
     const st=await lstat(file);
     if(!st.isFile()||st.nlink!==1||st.size>131072)throw Error();
     return JSON.parse(await readFile(file,'utf8'));
   }catch(e){if(e.code==='ENOENT')return null;throw problem(409,'journal')}
 }
 const versions=file+'.versions';
 await mkdir(versions,{recursive:true,mode:0o700});
 if(await realpath(versions)!==versions)throw problem(409,'workspace');
 // Producer decisions are independent of the resumable job and generation snapshots.
 const validReview=({decision,reason})=>['accepted','held','excluded','unrated'].includes(decision)&&
   typeof reason==='string'&&reason.length<=500;
 const reviewFile=token=>path.join(versions,token+'.producer');
 async function readReview(token,snapshot){
   const location=reviewFile(token);
   const st=await lstat(location).catch(e=>{if(e.code!=='ENOENT')throw e});
   if(!st)return {decision:'unrated',reason:'',revision:snapshot};
   if(!st.isFile()||st.nlink!==1||st.size>8192)throw problem(409,'review_storage');
   const saved=JSON.parse(await readFile(location,'utf8'));
   if(saved.snapshot!==snapshot||!validReview(saved)||!Number.isSafeInteger(saved.updatedAt)||
      typeof saved.revision!=='string'||!/^[a-f0-9-]{36}$/.test(saved.revision))throw problem(409,'review_storage');
   const {decision,reason,revision,updatedAt}=saved;
   return {decision,reason,revision,updatedAt};
 }
 async function version(name){
   const location=path.join(versions,name),st=await lstat(location);
   if(!st.isFile()||st.nlink!==1||st.size>131072)return;
   const raw=await readFile(location,'utf8');
   const {token,shot,model,prompt,ratio,references,frame,file,created,status,kind,host,cost,usage}=JSON.parse(raw);
   const row={token,shot,model,prompt,ratio,references,frame,file,created,status,kind,host,cost:cost??null,usage};
   if(status==='ready'&&typeof file==='string'&&file&&name===token+'.json'){
     const snapshot=hash(JSON.stringify([id,name,raw]));
     row.review=await readReview(token,snapshot).catch(()=>null);
     return {row,snapshot};
   }
   return {row};
 }
 async function history(){
   const rows=[];
   for(const name of await readdir(versions)){
     if(!/^[a-f0-9-]{36}\.json$/.test(name))continue;
     const item=await version(name);
     if(item)rows.push(item.row);
   }
   return rows.sort((a,b)=>b.created-a.created);
 }
 async function review(data){
   const {token,decision,reason,revision}=data;
   if(typeof token!=='string'||!/^[a-f0-9-]{36}$/.test(token)||!validReview(data)||typeof revision!=='string')
     throw problem(400,'invalid');
   return withProductionLock(root,id,async()=>{
     const item=await version(token+'.json').catch(e=>{if(e.code!=='ENOENT')throw e});
     if(!item)throw problem(404,'version');
     if(!item.row.review||item.row.review.revision!==revision)throw problem(409,'review_conflict');
     const next={decision,reason:reason.trim(),revision:randomUUID(),updatedAt:Date.now()};
     const target=reviewFile(token),tmp=target+'.'+randomUUID();
     await writeFile(tmp,JSON.stringify({...next,snapshot:item.snapshot}),{mode:0o600,flag:'wx'});
     try{await rename(tmp,target)}finally{await unlink(tmp).catch(()=>{})}
     return {review:next};
   });
 }
 async function save(job){
   if(!/^[a-f0-9-]{36}$/.test(job.token))throw problem(409,'journal');
   const tmp=file+'.'+randomUUID();
   await writeFile(tmp,JSON.stringify(job),{mode:0o600,flag:'wx'});
   await rename(tmp,file);
   const snapshot=path.join(versions,job.token+'.json');
   await writeFile(tmp,JSON.stringify(job),{mode:0o600,flag:'wx'});
   await rename(tmp,snapshot);
 }
 return {read,save,history,review};
}
export function createMotion({root,exists,readBody,send,notify=()=>{},busy=()=>false,fetcher=fetch,readKey=readMotionKey,resolveImage=resolveModelCall,limits=imageLimits}){
 const tickets=new Map(),running=new Set();
 // The durable uncertain entry is the commit point. Release the project lock
 // before waiting on a provider, never before revalidating the reviewed input.
 async function commitApproval(state,input,revision,entry){
   await withProductionLock(root,input.session,async()=>{
     if(await approvalRevision(root,input)!==revision)throw problem(409,'stale');
     await state.save(entry);
   });
 }
 async function run(data){
   const {session,action,provider}=data;
   if(typeof session!=='string'||!/^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/.test(session)||!await exists(session))throw problem(404,'project');
   if(running.has(session)||busy())throw problem(409,'busy');
   running.add(session);
   try{
     if(action==='lineage')return {versions:await readLineage(root,session)};
     const state=await journal(root,session);
     if(action==='reviewTake')return await state.review(data);
     const job=await state.read();
     if(action==='history')return {versions:await state.history()};
     const info=j=>j&&({kind:j.kind,status:j.status,provider:j.provider,duration:j.duration,ratio:j.ratio,shot:j.shot,file:j.file,token:j.token});
     if(action==='status')return {job:info(job)};
     if(action==='dismiss'&&job?.token===data.token&&job.status==='uncertain'&&data.acknowledge===true){
       await state.save({...job,status:'archived'});return {job:null};
     }
     if(action==='poll'){
       if(!job||job.token!==data.token)throw problem(409,'stale');
       if(job.status!=='pending')return {job:info(job)};
       if(!taskId(job.id)||!Object.hasOwn(providers,job.provider))throw problem(409,'journal');
       const old=job.provider==='magi'&&!job.host;
       const p=old?legacy:providers[job.provider],key=old?await legacySandKey(root):await readKey(root,job.provider);
       if(job.host&&job.host!==p.host)throw problem(409,'stale');
       if(!key||job.key!==keyId(key))throw problem(409,'changed_key');
       const res=await fetcher('https://'+p.host+p.route+'/'+job.id,{headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(20000)});
       const status=JSON.parse((await bounded(res,262144)).toString());
       if(status.id&&status.id!==job.id)throw problem(502,'provider_response');
       if(['failed','canceled','cancelled','expired'].includes(status.status)){
         job.status='failed';await state.save(job);
       }else if(status.status==='succeeded'){
         const url=allowedFile(old?status.output?.videoUrl:status.content?.video_url,p);
         const bytes=await bounded(await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(120000)}),100*1024*1024);
         if(bytes.length<32||bytes.toString('ascii',4,8)!=='ftyp')throw problem(502,'not_mp4');
         if(!await exists(session))throw problem(404,'project');
         const file=await storeWorkspaceUpload(root,session,'neko-'+job.provider+'-'+job.token+'.mp4',bytes);
         job.file=file.path;job.status='ready';
         if(Number.isFinite(status.usage?.completion_tokens))job.usage=status.usage.completion_tokens;await state.save(job);notify(session);
       }else if(!['queued','processing','running','pending'].includes(status.status))throw problem(502,'provider_response');
       return {job:info(job)};
     }
     if(job&&['pending','uncertain'].includes(job.status))throw problem(409,'pending');
     if(data.shot!==undefined&&(typeof data.shot!=='string'||data.shot.length>200))throw problem(400,'invalid');
     if(action==='frames'){
       const {stamp}=await shotInputs(root,data);
       return {frames:await savedFrames(root,session,stamp)};
     }
     if(action==='prepare'||action==='frame'||action==='reviewFrame'){
       const body=buildMotion(data);
       const revision=await approvalRevision(root,data);
       const linked=data.references!==undefined&&(!Array.isArray(data.references)||data.references.length>0);
       if(action==='frame'||action==='reviewFrame'){
         if(action==='frame'&&data.confirmed!==true)throw problem(400,'consent');
         const inputs=await shotInputs(root,data);
         const {endpoint,connectionName,connectionId}=await resolveImage(root,'image','byok',process.env,data.imageSelection)
           .catch(e=>{if(e?.code==='invalid_selection')throw problem(400,'image_config');throw e});
         if(!endpoint.apiKey||!endpoint.model||!/^https:\/\/openrouter\.ai\/api\/v1\/?$/i.test(endpoint.baseUrl))throw problem(409,'image_config');
         const fingerprint=hash(JSON.stringify([revision,inputs.stamp,connectionId,endpoint.model,keyId(endpoint.apiKey)]));
         if(action==='reviewFrame'){
           const {min:minimum,max:maximum}=await limits(endpoint.model).catch(()=>{throw problem(409,'capabilities')});
           if(inputs.urls.length<minimum||inputs.urls.length>maximum)throw problem(400,'reference_limit');
           for(const [k,v] of tickets)if(v.expires<Date.now()||v.session===session)tickets.delete(k);
           if(tickets.size>100)throw problem(409,'busy');
           const ticket=randomUUID();
           tickets.set(ticket,{session,fingerprint,expires:Date.now()+300000});
           return {ticket,model:endpoint.model,maximum,...(connectionName?{connectionName}:{})};
         }
         const approval=tickets.get(data.ticket);
         if(!approval||approval.session!==session||approval.expires<Date.now()||approval.fingerprint!==fingerprint)throw problem(409,'stale');
         tickets.delete(data.ticket);
         const entry={kind:'frame',token:data.ticket,provider:'openrouter',host:'openrouter.ai',model:endpoint.model,...(connectionId?{connectionId,connectionName}:{}),shot:data.shot||'draft',prompt:data.prompt,ratio:data.ratio,references:data.references,status:'uncertain',created:Date.now()};
         await commitApproval(state,data,revision,entry);
         try{
           entry.file=await makeFrame(root,data,inputs,endpoint,fetcher,cost=>entry.cost=cost);
         }catch(e){
           if(e.message==='invalid'){entry.status='failed';await state.save(entry);throw problem(400,'invalid')}
           return {job:info(entry)};
         }
         entry.status='ready';await state.save(entry);notify(session);
         return {frame:entry.file};
       }
       if(linked||data.frame)await checkedFrame(root,data);
       const source=linked?{session,shot:data.shot,prompt:data.prompt,ratio:data.ratio,references:data.references,frame:data.frame}:undefined;
       if(provider==='seedance'){
         const target=shotModel(provider,await readSeedEndpoint(root));
         if(data.duration>target.max)throw problem(400,'invalid');
         body.model=target.model;
       }
       if(source)body.ratio=providers[provider].frameRatio||body.ratio;
       const key=await readKey(root,provider);
       if(!key)throw problem(409,'missing_key');
       const ticket=randomUUID(),expires=Date.now()+300000;
       for(const [k,v] of tickets)if(v.expires<Date.now()||v.session===session)tickets.delete(k);
       if(tickets.size>100)throw problem(409,'busy');
       const reviewed={session,shot:data.shot,referenceVersion:data.referenceVersion,references:data.references};
       tickets.set(ticket,{body,source,reviewed,revision,expires,session,key:keyId(key),provider,ratio:data.ratio,shot:data.shot||'draft'});
       const {host,resolution}=providers[provider],model=body.model;
       return {ticket,host,model,resolution,ratio:body.ratio,duration:body.duration,audio:body.generate_audio,expires};
     }
     if(action!=='submit'||data.confirmed!==true)throw problem(400,'consent');
     const t=tickets.get(data.ticket);
     if(!t?.body||t.session!==session||t.expires<=Date.now())throw problem(409,'stale');
     tickets.delete(data.ticket);
     const p=providers[t.provider],key=await readKey(root,t.provider);
     if(!key||t.key!==keyId(key))throw problem(409,'changed_key');
     if(t.provider==='seedance'&&t.body.model!==((await readSeedEndpoint(root))||p.model))throw problem(409,'stale');
     if(t.source)t.body.content.push({type:'image_url',role:'first_frame',image_url:{url:await checkedFrame(root,t.source)}});
     const next={token:randomUUID(),kind:'video',key:t.key,host:p.host,model:t.body.model,prompt:t.body.content[0].text,references:t.source?.references,frame:t.source?.frame,provider:t.provider,shot:t.shot,ratio:t.ratio,duration:t.body.duration,status:'uncertain',created:Date.now()};
     await commitApproval(state,t.reviewed,t.revision,next);
     try{
       const res=await fetcher('https://'+p.host+p.route,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(t.body),signal:AbortSignal.timeout(45000),redirect:'error'});
       if([400,401,403,404,422,429].includes(res.status))next.status='failed';
       else{
         const {id}=JSON.parse((await bounded(res,262144)).toString());
         if(!taskId(id))throw Error();
         next.id=id;next.status='pending';
       }
       await state.save(next);
     }catch{return {job:info(await state.read())}}
     return {job:info(next)};
   }finally{running.delete(session)}
 }
 async function handle(req,res,origin){
   if(req.method!=='POST'||req.headers.origin!==origin||!sameOriginJson(req.headers,origin)||req.headers['x-neko-billing']!=='byok')return send(res,403,{error:'origin'});
   let data;
   try{data=JSON.parse((await readBody(req,32768)).toString());if(!data||typeof data!=='object')throw Error()}catch{return send(res,400,{error:'invalid'})}
   try{return send(res,200,await run(data))}catch(e){return send(res,e.publicCode?e.status:502,{error:e.publicCode||'unavailable'})}
 }
 return {handle,run,active:()=>running.size>0};
}
