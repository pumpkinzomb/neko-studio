// One pending BYOK video per project. Only the explicit, single-use confirmation may POST upstream.
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,realpath,rename,lstat} from 'node:fs/promises';
import path from 'node:path';
import {readMotionKey} from './config-store.mjs';
import {storeWorkspaceUpload} from './server-lib.mjs';
import {sameOriginJson} from './director.mjs';

const providers={
 magi:{model:'magi-2',host:'api.sandbase.ai',route:'/v2/generations',max:30,resolution:'1080p'},
 seedance:{model:'dreamina-seedance-2-0-260128',host:'ark.ap-southeast.bytepluses.com',route:'/api/v3/contents/generations/tasks',max:15,resolution:'720p'}
};
const hash=s=>createHash('sha256').update(s).digest('hex');
const keyId=s=>hash('neko-motion-key:'+s);
const problem=(status,code)=>Object.assign(Error(code),{status,publicCode:code});
const taskId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(s);
export function buildMotion({provider,prompt,duration,ratio,audio}){
 if(!Object.hasOwn(providers,provider)||typeof provider!=='string')throw problem(400,'provider');
 const {model,max,resolution}=providers[provider];
 if(!Number.isInteger(duration)||duration<4||duration>max||!['16:9','9:16','1:1'].includes(ratio)||typeof audio!=='boolean'||
    typeof prompt!=='string'||!prompt.trim()||prompt.length>6000||/\s--[a-z]/i.test(' '+prompt))throw problem(400,'invalid');
 const parts=[{type:'text',text:prompt.trim()}];
 return provider==='magi'?{model,parts,aspectRatio:ratio,duration,resolution,generateAudio:audio,enhancePrompt:false}
   :{model,content:parts,ratio,duration,resolution,generate_audio:audio};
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
 const ok=provider==='magi'?u.hostname==='media.sandbase.ai':
   /^ark-content-generation-[a-z0-9-]+\.tos-[a-z0-9-]+\.(volces\.com|bytepluses\.com)$/.test(u.hostname);
 if(!ok||u.protocol!=='https:'||u.port||u.username||u.password)throw problem(502,'media_host');
 return u.href;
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
     if(!st.isFile()||st.nlink!==1||st.size>16384)throw Error();
     return JSON.parse(await readFile(file,'utf8'));
   }catch(e){if(e.code==='ENOENT')return null;throw problem(409,'journal')}
 }
 async function save(job){
   const tmp=file+'.'+randomUUID();
   await writeFile(tmp,JSON.stringify(job),{mode:0o600,flag:'wx'});
   await rename(tmp,file);
 }
 return {read,save};
}
export function createMotion({root,exists,readBody,send,notify=()=>{},busy=()=>false,fetcher=fetch,readKey=readMotionKey}){
 const tickets=new Map(),running=new Set();
 async function run(data){
   const {session,action,provider}=data;
   if(typeof session!=='string'||!/^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/.test(session)||!await exists(session))throw problem(404,'project');
   if(running.has(session)||busy())throw problem(409,'busy');
   running.add(session);
   try{
     const state=await journal(root,session);
     const job=await state.read();
     const info=j=>j&&({status:j.status,provider:j.provider,duration:j.duration,ratio:j.ratio,shot:j.shot,file:j.file,token:j.token});
     if(action==='status')return {job:info(job)};
     if(action==='dismiss'&&job?.token===data.token&&job.status==='uncertain'&&data.acknowledge===true){
       await state.save({...job,status:'archived'});return {job:null};
     }
     if(action==='poll'){
       if(!job||job.token!==data.token)throw problem(409,'stale');
       if(job.status!=='pending')return {job:info(job)};
       if(!taskId(job.id)||!Object.hasOwn(providers,job.provider))throw problem(409,'journal');
       const p=providers[job.provider],key=await readKey(root,job.provider);
       if(!key||job.key!==keyId(key))throw problem(409,'changed_key');
       const res=await fetcher('https://'+p.host+p.route+'/'+job.id,{headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(20000)});
       const status=JSON.parse((await bounded(res,262144)).toString());
       if(status.id&&status.id!==job.id)throw problem(502,'provider_response');
       if(['failed','canceled','cancelled','expired'].includes(status.status)){
         job.status='failed';await state.save(job);
       }else if(status.status==='succeeded'){
         const url=allowedFile(job.provider==='magi'?status.output?.videoUrl:status.content?.video_url,job.provider);
         const bytes=await bounded(await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(120000)}),100*1024*1024);
         if(bytes.length<32||bytes.toString('ascii',4,8)!=='ftyp')throw problem(502,'not_mp4');
         if(!await exists(session))throw problem(404,'project');
         const file=await storeWorkspaceUpload(root,session,'neko-'+job.provider+'-'+job.token+'.mp4',bytes);
         job.file=file.path;job.status='ready';await state.save(job);notify(session);
       }else if(!['queued','processing','running','pending'].includes(status.status))throw problem(502,'provider_response');
       return {job:info(job)};
     }
     if(job&&['pending','uncertain'].includes(job.status))throw problem(409,'pending');
     if(action==='prepare'){
       const body=buildMotion(data);
       const key=await readKey(root,provider);
       if(!key)throw problem(409,'missing_key');
       const ticket=randomUUID(),expires=Date.now()+300000;
       for(const [k,v] of tickets)if(v.expires<Date.now()||v.session===session)tickets.delete(k);
       if(tickets.size>100)throw problem(409,'busy');
       tickets.set(ticket,{body,expires,session,key:keyId(key),provider,ratio:data.ratio,shot:taskId(data.shot)?data.shot:'draft'});
       const {host,model,resolution}=providers[provider];
       return {ticket,host,model,resolution,expires};
     }
     if(action!=='submit'||data.confirmed!==true)throw problem(400,'consent');
     const t=tickets.get(data.ticket);
     if(!t||t.session!==session||t.expires<=Date.now())throw problem(409,'stale');
     tickets.delete(data.ticket);
     const p=providers[t.provider],key=await readKey(root,t.provider);
     if(!key||t.key!==keyId(key))throw problem(409,'changed_key');
     const next={token:randomUUID(),key:t.key,provider:t.provider,shot:t.shot,ratio:t.ratio,duration:t.body.duration,status:'uncertain',created:Date.now()};
     await state.save(next);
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
