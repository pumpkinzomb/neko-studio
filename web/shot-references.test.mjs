import {afterEach,expect,it} from 'vitest';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {mkdir,mkdtemp,readFile,rm,symlink,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {checkProductionAnswer,sampleAnswer,sampleRequest} from './src/production.ts';
import {saveProduction,readSavedProduction,planRevision} from './production-projects.mjs';

const cleanup = [];
afterEach(async () => { while (cleanup.length) await cleanup.pop()(); });

const a = {path:'uploads/a.jpg',kind:'character',note:'coat'};
const b = {path:'uploads/b.jpg',kind:'prop',note:'hat'};
const c = {path:'production/vimax/shots/1/preview.jpg',kind:'location',note:''};
const jpeg = Buffer.from('ffd8ff'+'44'.repeat(40)+'ffd9','hex');
const session = 'project-1';
const input = {session,provider:'magi',duration:5,ratio:'16:9',prompt:'Walk',audio:false};
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(),'shot-refs-'));
  cleanup.push(() => rm(root,{recursive:true,force:true}));
  const base = path.join(root,'.working_dir',session);
  for (const dir of ['.vimax','configs','.working_dir/project-2']) await mkdir(path.join(root,dir),{recursive:true});
  for (const item of [a,b,c]) {
    await mkdir(path.dirname(path.join(base,item.path)),{recursive:true});
    await writeFile(path.join(base,item.path),jpeg);
  }
  await writeFile(path.join(root,'.vimax/sessions.json'),JSON.stringify({
    sessions:Object.fromEntries([session,'project-2'].map(id=>[id,{session_id:id,working_dir:'.working_dir/'+id}]))
  }));
  await writeFile(path.join(root,'configs/agent.local.yaml'),'studio_motion:\n  sandDirect: mock-key\n');
  let n = 0;
  const {production} = checkProductionAnswer(sampleAnswer('en'),sampleRequest('en'),kind=>kind+(++n));
  const [one,two] = production.scenes.flatMap(s=>s.shots.map(x=>x.id));
  expect((await saveProduction(root,session,production,'new')).status).toBe('saved');
  await writeFile(path.join(root,'calls'),'');
  // No fall-through to the network, including for the model catalogue.
  await writeFile(path.join(root,'mock.mjs'),`
    import {appendFileSync} from 'node:fs';
    globalThis.fetch = async (url,opts) => {
      if(url.endsWith('/images/models'))return Response.json({data:[{id:'mock',supported_parameters:{input_references:{max:9}}}]});
      appendFileSync('calls',url+'\\n');
      if(url.endsWith('/images'))return Response.json({data:[{b64_json:'${jpeg.toString('base64')}'}]});
      throw Error('ambiguous');
    };
  `);
  async function start() {
    const server = spawn(process.execPath,['--import',path.join(root,'mock.mjs'),fileURLToPath(new URL('./server.mjs',import.meta.url))],{
      cwd:root,stdio:['ignore','pipe','inherit'],env:{PATH:process.env.PATH,HOME:root,
        VIMAX_WORKSPACE_ROOT:root,VIMAX_WEB_HOST:'127.0.0.1',VIMAX_WEB_PORT:'0',
        VIMAX_IMAGE_API_KEY:'mock',VIMAX_IMAGE_MODEL:'mock',VIMAX_IMAGE_BASE_URL:'https://openrouter.ai/api/v1'}
    });
    cleanup.push(async()=>{if(server.exitCode===null){const done=once(server,'exit');server.kill();await done;}});
    const [line] = await Promise.race([once(server.stdout,'data'),once(server,'exit').then(([code])=>{
      throw Error('Server exited before listening: '+code);
    })]);
    const origin = line.toString().trim().split(' ').at(-1);
    async function request(route,body,status,headers) {
      const response = await fetch(origin+route,{method:body?'POST':'GET',body:JSON.stringify(body),
        headers:{origin,'Content-Type':'application/json','x-neko-billing':'byok',...headers}});
      const data = await response.json();
      if (status === null) return {status:response.status,data};
      expect(response.status,JSON.stringify(data)).toBe(status);
      return data;
    }
    return {
      refs:(body,status=200,id=session,headers)=>request('/api/shot-references?session='+id,body,status,headers),
      motion:(action,data,status=200)=>request('/api/motion',{session,action,...data},status)
    };
  }
  return {root,base,one,two,production,start,calls:()=>readFile(path.join(root,'calls'),'utf8'),...await start()};
}

it('merges once without reviving cleared shots, validates project images and isolates account roots',async()=>{
  const {refs,one,two,base} = await fixture();
  const other = await fixture();
  const initial = {version:0,imported:false,assets:[],bindings:{}};
  expect(await refs()).toEqual(initial);
  await refs(undefined,404,'unknown');
  await refs({action:'save',version:0,assets:[a]},403,session,{origin:'https://foreign.test'});
  await writeFile(path.join(base,'uploads/bad.jpg'),'not a jpeg even with enough bytes');
  await symlink(path.join(base,a.path),path.join(base,'uploads/link.jpg'));
  for (const name of ['bad.jpg','link.jpg','missing.jpg','../a.jpg']) {
    await refs({action:'save',version:0,assets:[{...a,path:'uploads/'+name}]},400);
  }
  await refs({action:'save',version:0,assets:[a],bindings:{unknown:[a.path]}},400);
  await refs({action:'save',version:0,assets:[a],bindings:{[one]:[]}});
  const migration = {action:'import',version:1,assets:[{...a,note:'old'},b,c,{...b,path:'uploads/bad.jpg'}],
    bindings:{[one]:[b.path],[two]:[b.path,'uploads/missing.jpg',a.path],_draft:[a.path],unknown:[a.path]}};
  const result = await refs(migration);
  expect(result).toEqual({version:2,imported:true,assets:[a,b,c],bindings:{[one]:[],[two]:[b.path,a.path]}});
  expect(await refs(migration)).toEqual(result);
  expect(await refs()).toEqual(result);
  expect(await refs(undefined,200,'project-2')).toEqual(initial);
  expect(await other.refs()).toEqual(initial);
});

it('commits one concurrent writer across workers and replaces only selected shots atomically',async()=>{
  const {refs,one,two,start,base} = await fixture();
  const peer = await start();
  const save = {action:'save',version:0,assets:[a,b,c],bindings:{[one]:[a.path,b.path],[two]:[a.path]}};
  const results = await Promise.all([refs(save,null),peer.refs(save,null)]);
  expect(results.map(r=>r.status).sort()).toEqual([200,409]);
  expect(results.find(r=>r.status===409).data).toEqual({error:'conflict'});
  const replace = {action:'replace',version:1,shots:[one],from:a.path,to:c.path};
  await refs({...replace,shots:[one,'missing']},400);
  await refs({...replace,to:b.path},400);
  await refs(replace);
  await refs(replace,409);
  const state = await peer.refs();
  expect(state.bindings).toEqual({[one]:[c.path,b.path],[two]:[a.path]});
  await mkdir(path.join(base,'production/.production.lock'));
  await refs({...replace,version:2,shots:[two]},409);
  expect(await refs()).toEqual(state);
});

it('protects image and video confirmation across edits, reversal, cancellation and uncertain recovery',async()=>{
  const {refs,motion,one,two,calls,start} = await fixture();
  const links = {[one]:[a.path,b.path]};
  const save = (version,bindings)=>refs({action:'save',version,assets:[a,b],bindings});
  const text = {...input,shot:two,references:[]};
  const legacy = await motion('prepare',text);
  const submit = (ticket,status=409)=>motion('submit',{ticket,confirmed:true},status);
  await save(0,links);
  await submit(legacy.ticket);
  const data = {...input,shot:one,references:[a,b],referenceVersion:1};
  for(const patch of [{shot:'bad'},{references:[]},{references:[b,a]},{references:[a,{...b,note:'wrong'}]},{referenceVersion:undefined}])
    await motion('reviewFrame',{...data,...patch},409);
  await motion('prepare',{...text,shot:one,referenceVersion:1},409);
  const first = await motion('reviewFrame',data);
  await motion('frame',{...data,ticket:first.ticket,confirmed:false},400);
  await save(1,{[one]:[b.path]});
  await save(2,links);
  data.referenceVersion=3;
  await motion('frame',{...data,ticket:first.ticket,confirmed:true},409);
  expect(await calls()).toBe('');
  const review = await motion('reviewFrame',data);
  const {frame} = await motion('frame',{...data,ticket:review.ticket,confirmed:true});
  const quote = await motion('prepare',{...data,frame});
  await save(3,{[one]:[]});
  await save(4,links);
  await submit(quote.ticket);
  expect((await calls()).trim().split('\n')).toHaveLength(1);
  const fresh = await motion('prepare',{...data,referenceVersion:5,frame});
  await motion('submit',{ticket:fresh.ticket,confirmed:false},400);
  const {job} = await submit(fresh.ticket,200);
  expect(job.status).toBe('uncertain');
  await save(5,{[one]:[]});
  const restarted = await start();
  expect((await restarted.motion('status')).job).toEqual(job);
  await restarted.motion('prepare',text,409);
  await restarted.motion('dismiss',{token:job.token,acknowledge:true});
  expect((await calls()).trim().split('\n')).toHaveLength(2);
});

it('rejects reviewed text after a production edit and restore',async()=>{
  const {motion,one,production,root,calls} = await fixture();
  const {ticket} = await motion('prepare',{...input,shot:one});
  const edited = structuredClone(production);
  edited.scenes[0].shots[0].plan.subject += ' changed';
  for(const after of [edited,production]) {
    const saved = await readSavedProduction(root,session);
    expect((await saveProduction(root,session,after,planRevision(saved.production))).status).toBe('saved');
  }
  await motion('submit',{ticket,confirmed:true},409);
  expect(await calls()).toBe('');
});

it('preserves unreadable storage and rejects unverified cross-project paths',async()=>{
  const {refs,base,one} = await fixture();
  await refs({action:'save',version:0,assets:[a]},400,'project-2');
  const file = path.join(base,'production/shot-references.json');
  await writeFile(file,'partial');
  expect(await refs(undefined,409)).toEqual({error:'storage'});
  await refs({action:'save',version:0,assets:[a],bindings:{[one]:[a.path]}},409);
  expect(await readFile(file,'utf8')).toBe('partial');
});
