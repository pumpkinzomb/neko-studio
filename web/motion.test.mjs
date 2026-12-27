import {it,expect,vi} from 'vitest';
import {mkdtemp,mkdir,rm,readFile,readdir,writeFile} from 'node:fs/promises';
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
   const file=magi?'https://media.sand.ai/mock.mp4':'https://ark-content-generation-ap-southeast-1.tos-ap-southeast-1.volces.com/mock';
   const bytes=Buffer.alloc(64);bytes.write('ftyp',4);
   const fetcher=vi.fn(async(url,init)=>{
     if(url===file){expect(init.headers).toBeUndefined();return new Response(bytes)}
     expect(new URL(url).hostname).toBe(magi?'api.sand.ai':'ark.ap-southeast.bytepluses.com');
     expect(init.headers.Authorization).toBe(magi?'Bearer mock-key-one':'Bearer mock-key-two');
     if(init.method==='POST'){
       expect(JSON.parse(init.body).model).toBe(magi?'magi-2':'dreamina-seedance-2-5-260628');
       return Response.json({id:'task-1'});
     }
     return Response.json({id:'task-1',status:'succeeded',content:{video_url:file}});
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
it('restores alternatives and sends only the reviewed still, never the sheet',()=>fixture(async deps=>{
 const dir=path.join(deps.root,'.working_dir',input.session,'uploads');
 await mkdir(dir);
 const jpg=n=>Buffer.from('ffd8ff'+String(n).repeat(50)+'ffd9','hex');
 const write=n=>writeFile(path.join(dir,'actor.jpg'),jpg(n));
 await write(1);
 const data={...input,provider:'seedance',shot:'one',references:[{kind:'character',path:'uploads/actor.jpg',note:'coat'}]};
 const calls=[];
 const {run}=createMotion({...deps,limits:async()=>({min:1,max:9}),resolveImage:async()=>({endpoint:{model:'stub',apiKey:'stub',baseUrl:'https://openrouter.ai/api/v1'}}),
   fetcher:async(url,options)=>{
     calls.push(JSON.parse(options.body));
     return Response.json(url.includes('openrouter')?{data:[{b64_json:jpg(calls.length+1).toString('base64')}]}:{id:'video1'});
   }});
 const compose={...data,action:'frame',confirmed:true};
 await expect(run({...compose,confirmed:false})).rejects.toThrow('consent');
 await expect(run({...compose,provider:'magi'})).rejects.toThrow('stale');
 await expect(run({...compose,references:[{...data.references[0],path:'uploads/../actor.jpg'}]})).rejects.toThrow('reference');
 await expect(run(data)).rejects.toThrow('reference');
 expect(calls).toHaveLength(0);
 const review=()=>run({...compose,action:'reviewFrame'});
 const first={...compose,ticket:(await review()).ticket};
 const {frame}=await run(first);
 await expect(run(first)).rejects.toThrow('stale');
 const other=await run({...compose,ticket:(await review()).ticket});
 const log=await run({session:input.session,action:'history'});
 expect(log.versions.map(v=>v.file).sort()).toEqual([frame,other.frame].sort());
 expect(JSON.stringify(log)).not.toContain('apiKey');
 expect(calls[0].input_references[0].image_url.url).toBe('data:image/jpeg;base64,'+jpg(1).toString('base64'));
 expect(calls[0].prompt).not.toContain('YouTube');
 expect((await run({...data,action:'frames'})).frames.sort()).toEqual([frame,other.frame].sort());
 expect((await run({...data,action:'frames',shot:'two'})).frames).toEqual([]);
 await expect(run({...data,frame,ratio:'9:16'})).rejects.toThrow('reference');
 const submit=ticket=>run({session:input.session,action:'submit',confirmed:true,ticket});
 const stale=await run({...data,frame});
 await write(4);
 await expect(submit(stale.ticket)).rejects.toThrow('reference');
 expect(calls).toHaveLength(2);
 await write(1);
 const reviewed=await run({...data,frame});
 expect(reviewed).toMatchObject({model:'dreamina-seedance-2-5-260628',ratio:'adaptive',duration:5,resolution:'720p',audio:true});
 await submit(reviewed.ticket);
 expect(calls[2].content[1]).toEqual({type:'image_url',role:'first_frame',image_url:{url:'data:image/jpeg;base64,'+jpg(2).toString('base64')}});
 expect(calls[2].content).toHaveLength(2);
 // What was reviewed is what is sent, and nothing else.
 const {content,...options}=calls[2];
 expect(options).toEqual({model:reviewed.model,ratio:reviewed.ratio,duration:reviewed.duration,resolution:reviewed.resolution,generate_audio:reviewed.audio});
}));
it('binds the reviewed BytePlus endpoint to the ticket and rejects a URL',()=>fixture(async deps=>{
 const set=endpoint=>saveAgentConfig(deps.root,{sections:{},motion:{seedance:{endpoint}}});
 await expect(set('https://other.test')).rejects.toThrow('endpoint');
 await set('ep-first');
 const fetcher=vi.fn(async(url,init)=>{
   expect(new URL(url).hostname).toBe('ark.ap-southeast.bytepluses.com');
   expect(JSON.parse(init.body).model).toBe('ep-second');
   return Response.json({id:'job'});
 });
 const {run}=createMotion({...deps,fetcher});
 const quote=()=>run({...input,provider:'seedance'});
 const submit=q=>run({session:input.session,action:'submit',confirmed:true,ticket:q.ticket});
 const a=await quote();
 expect(a.model).toBe('ep-first');
 await set('ep-second');
 await expect(submit(a)).rejects.toThrow('stale');
 expect(fetcher).not.toHaveBeenCalled();
 expect((await submit(await quote())).job.status).toBe('pending');
}));
it('sends a text-only Seedance 2.5 shot of up to 30 seconds at the chosen ratio, exactly as reviewed',()=>fixture(async deps=>{
 const sent=[];
 const {run}=createMotion({...deps,fetcher:async(_,init)=>{sent.push(JSON.parse(init.body));return Response.json({id:'job'})}});
 const {ticket,model,ratio,duration,resolution,audio}=await run({...input,provider:'seedance',duration:30,ratio:'9:16',audio:false});
 expect({model,ratio,duration,resolution,audio}).toEqual({model:'dreamina-seedance-2-5-260628',ratio:'9:16',duration:30,resolution:'720p',audio:false});
 await run({session:input.session,action:'submit',confirmed:true,ticket});
 expect(sent).toEqual([{model,ratio,duration,resolution,generate_audio:audio,content:[{type:'text',text:input.prompt}]}]);
}));
it('keeps a custom BytePlus endpoint at 15 seconds, which Seedance 2.0 also accepts',()=>fixture(async deps=>{
 await saveAgentConfig(deps.root,{sections:{},motion:{seedance:{endpoint:'ep-mine'}}});
 const {run}=createMotion({...deps,fetcher:vi.fn()});
 await expect(run({...input,provider:'seedance',duration:16})).rejects.toThrow('invalid');
 expect(await run({...input,provider:'seedance',duration:15})).toMatchObject({model:'ep-mine',ratio:'16:9'});
 expect((await run({...input,duration:30})).model).toBe('magi-2');
}));
it('finishes a job sent to Seedance 2.0 before the default changed and keeps its recorded model',()=>fixture(async deps=>{
 const old='dreamina-seedance-2-0-260128',file='https://ark-content-generation-ap-southeast-1.tos-ap-southeast-1.volces.com/old';
 const bytes=Buffer.alloc(64);bytes.write('ftyp',4);
 const fetcher=vi.fn(async(url,init)=>url===file?new Response(bytes):Response.json(init.method==='POST'?{id:'old-task'}:{id:'old-task',status:'succeeded',content:{video_url:file}}));
 const {run}=createMotion({...deps,fetcher});
 const {ticket}=await run({...input,provider:'seedance'});
 const {job}=await run({session:input.session,action:'submit',confirmed:true,ticket});
 const folder=path.join(deps.root,'.vimax'),name=(await readdir(folder)).find(n=>/^motion-.*\.json$/.test(n));
 await writeFile(path.join(folder,name),JSON.stringify({...JSON.parse(await readFile(path.join(folder,name),'utf8')),model:old}));
 const restarted=createMotion({...deps,fetcher}).run;
 expect((await restarted({session:input.session,action:'poll',token:job.token})).job.status).toBe('ready');
 expect((await restarted({session:input.session,action:'history'})).versions[0]).toMatchObject({model:old,status:'ready'});
}));
it('never forwards an old SandBase key to Sand AI',()=>fixture(async deps=>{
 await writeFile(path.join(deps.root,'configs','agent.local.yaml'),'studio_motion:\n  magi: old-test-key\n');
 const fetcher=vi.fn();
 await expect(createMotion({...deps,fetcher}).run(input)).rejects.toThrow('missing_key');
 expect(fetcher).not.toHaveBeenCalled();
}));
it('persists an uncertain paid image and blocks repeat calls after restart',()=>fixture(async deps=>{
 const dir=path.join(deps.root,'.working_dir',input.session,'uploads');
 await mkdir(dir);
 await writeFile(path.join(dir,'a.jpg'),Buffer.from('ffd8ff'+'44'.repeat(25)+'ffd9','hex'));
 const data={...input,action:'reviewFrame',references:[{kind:'prop',note:'',path:'uploads/a.jpg'}]};
 const fetcher=vi.fn(async()=>{throw Error('offline')});
 const options={...deps,fetcher,resolveImage:async()=>({endpoint:{baseUrl:'https://openrouter.ai/api/v1',model:'mock',apiKey:'mock-key'}}),limits:async()=>({min:1,max:5})};
 const {run}=createMotion(options);
 const {ticket}=await run(data);
 expect(fetcher).not.toHaveBeenCalled();
 const submit={...data,action:'frame',confirmed:true,ticket};
 expect((await run(submit)).job.status).toBe('uncertain');
 const restored=createMotion(options);
 await expect(restored.run(submit)).rejects.toThrow('pending');
 expect(fetcher).toHaveBeenCalledTimes(1);
 expect(JSON.stringify(await restored.run({session:input.session,action:'history'}))).not.toContain('mock-key');
}));
it('does not replay a lost thumbnail response',()=>fixture(async deps=>{
 const {generateCover}=await import('./thumbnail.mjs');
 const fetcher=vi.fn(async()=>{throw Error('offline')});
 const run=()=>generateCover(deps.root,input.session,{baseUrl:'https://openrouter.ai/api/v1',model:'mock',apiKey:'mock'},
   {requestId: 'a'.repeat(36),refs:[],prompt:'frame'},fetcher);
 await expect(run()).rejects.toThrow('offline');
 await expect(run()).rejects.toThrow('duplicate');
 expect(fetcher).toHaveBeenCalledTimes(1);
}));
it('applies live image limits with the nine-slot Studio ceiling and rejects unsupported models',async()=>{
 const {imageLimits}=await import('./motion-providers.mjs');
 const get=vi.fn(async()=>Response.json({data:[{id:'test-model',supported_parameters:{input_references:{min:2,max:14}}}]}));
 vi.stubGlobal('fetch',get);
 try{
   expect(await imageLimits('test-model')).toEqual({min:2,max:9});
   await expect(imageLimits('unsupported')).rejects.toThrow('image_config');
   expect(get).toHaveBeenCalledTimes(1);
 }finally{vi.unstubAllGlobals()}
});
it('rejects parameter overrides and unsupported lengths',()=>{
 expect(()=>buildMotion({...input,duration:31})).toThrow();
 expect(()=>buildMotion({...input,provider:'seedance',duration:31})).toThrow();
 expect(()=>buildMotion({...input,provider:undefined})).toThrow('provider');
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

it('binds frame approval to a connection, even when model and credentials match',()=>fixture(async deps=>{
  const fetcher=vi.fn();
  const {run}=createMotion({...deps,fetcher,limits:async()=>({min:0,max:4}),resolveImage:async(_,role,source,env,selection)=>({
    connectionId:selection.connectionId,connectionName:'Selected',endpoint:{baseUrl:'https://openrouter.ai/api/v1',model:'same',apiKey:'fixture'},
  })});
  const dir=path.join(deps.root,'.working_dir',input.session,'uploads');
  await mkdir(dir);
  await writeFile(path.join(dir,'actor.jpg'),Buffer.from('ffd8ff'+'11'.repeat(50)+'ffd9','hex'));
  const data={...input,action:'reviewFrame',references:[{kind:'character',path:'uploads/actor.jpg',note:''}],imageSelection:{connectionId:'a',model:'same'}};
  const quote=await run(data);
  expect(quote.connectionName).toBe('Selected');
  await expect(run({...data,action:'frame',confirmed:true,ticket:quote.ticket,imageSelection:{...data.imageSelection,connectionId:'b'}})).rejects.toThrow('stale');
  expect(fetcher).not.toHaveBeenCalled();
}));
