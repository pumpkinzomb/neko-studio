import {it,expect,vi} from 'vitest';
import {mkdtemp,mkdir,rm,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createMotion,buildMotion} from './motion.mjs';
import {saveAgentConfig,readAgentConfig} from './config-store.mjs';
import {runDirector} from './director.mjs';
const input={session:'project-1',action:'prepare',provider:'magi',prompt:'At sunrise a sail unfolds.',duration:5,ratio:'16:9',audio:true};
async function fixture(test){
 const root=await mkdtemp(path.join(os.tmpdir(),'neko-motion-'));
 try{
   await mkdir(path.join(root,'.working_dir',input.session),{recursive:true});
   await mkdir(path.join(root,'configs'));
   await writeFile(path.join(root,'configs','agent.local.yaml'),'llm: {}\n');
   const saved=await saveAgentConfig(root,{sections:{},motion:{magi:{key:'mock-key-one'},seedance:{key:'mock-key-two'}}});
   expect(saved.motion.magi.configured).toBe(true);
   expect(JSON.stringify(await readAgentConfig(root))).not.toContain('mock-key');
   await test({root,exists:async id=>id===input.session});
 }finally{await rm(root,{recursive:true,force:true})}
}
for(const provider of ['magi','seedance']){
 it(provider+' requires confirmation, submits once and resumes after restart without forwarding the key',()=>fixture(async deps=>{
   const magi=provider==='magi';
   const file=magi?'https://media.sandbase.ai/mock.mp4':'https://ark-content-generation-ap-southeast-1.tos-ap-southeast-1.volces.com/mock';
   const bytes=Buffer.alloc(64);bytes.write('ftyp',4);
   const fetcher=vi.fn(async(url,init)=>{
     if(url===file){expect(init.headers).toBeUndefined();return new Response(bytes)}
     expect(init.headers.Authorization).toBe(magi?'Bearer mock-key-one':'Bearer mock-key-two');
     if(init.method==='POST'){
       expect(JSON.parse(init.body).model).toBe(magi?'magi-2':'dreamina-seedance-2-0-260128');
       return Response.json({id:'task-1'});
     }
     return Response.json({id:'task-1',status:'succeeded',...(magi?{output:{videoUrl:file}}:{content:{video_url:file}})});
   });
   const {run}=createMotion({...deps,fetcher});
   const quote=await run({...input,provider});
   const body={session:input.session,action:'submit',ticket:quote.ticket};
   await expect(run(body)).rejects.toMatchObject({status:400});
   expect(fetcher).not.toHaveBeenCalled();
   const {job}=await run({...body,confirmed:true});
   expect(job.status).toBe('pending');
   await expect(run({...body,confirmed:true})).rejects.toMatchObject({status:409});
   const poll={session:input.session,action:'poll',token:job.token};
   const ready=await createMotion({...deps,fetcher}).run(poll);
   expect(ready.job.file).toMatch(/^uploads\/neko-/);
   expect(await readFile(path.join(deps.root,'.working_dir',input.session,ready.job.file))).toEqual(bytes);
   expect(await run(poll)).toEqual(ready);
   expect(fetcher).toHaveBeenCalledTimes(3);
 }));
}
it('keeps ambiguous paid submissions blocked and rejects foreign projects and cross-origin requests',()=>fixture(async deps=>{
 const fetcher=vi.fn(async()=>{throw Error('offline')});
 const {run,handle}=createMotion({...deps,fetcher,send:(_,status)=>status});
 expect(await handle({method:'POST',headers:{origin:'https://foreign.test'}},{},'https://studio.test')).toBe(403);
 await expect(run({...input,session:'different'})).rejects.toMatchObject({status:404});
 const {ticket}=await run(input);
 expect((await run({session:input.session,action:'submit',ticket,confirmed:true})).job.status).toBe('uncertain');
 await expect(run(input)).rejects.toMatchObject({status:409});
 expect(fetcher).toHaveBeenCalledTimes(1);
}));
it('rejects parameter overrides and unsupported lengths',()=>{
 expect(()=>buildMotion({...input,duration:31})).toThrow();
 expect(()=>buildMotion({...input,provider:'seedance',duration:16})).toThrow();
 expect(()=>buildMotion({...input,prompt:'test --dur 12'})).toThrow();
});
it('routes the metadata-only PD request through one completion',async()=>{
 const edit={intent:'story',hook:'start',ending:'end',cuts:[]};
 const fetchImpl=vi.fn(async()=>Response.json({choices:[{message:{content:JSON.stringify(edit)}}]}));
 const result=await runDirector({kind:'edit',intent:'plan',scenes:[{label:'a'}],consent:true},{endpoint:{apiKey:'mock',model:'mock',baseUrl:'https://example.test/v1'},fetchImpl});
 expect(result.edit).toEqual(edit);expect(fetchImpl).toHaveBeenCalledTimes(1);
});

for(const provider of ['magi','seedance']){
 it(provider+' stops before contacting the provider without a dedicated key',()=>fixture(async deps=>{
   await saveAgentConfig(deps.root,{sections:{llm:{api_key:'mock-llm-only'}},motion:{[provider]:{remove:true}}});
   const fetcher=vi.fn();
   const {run}=createMotion({...deps,fetcher});
   await expect(run({...input,provider})).rejects.toMatchObject({status:409,publicCode:'missing_key'});
   expect(fetcher).not.toHaveBeenCalled();
 }));
}
