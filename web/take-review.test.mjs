import {it,expect,vi} from 'vitest';
import {mkdtemp,mkdir,rm,readFile,writeFile,symlink} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {createMotion} from './motion.mjs';
import {takeGroups,takeCounts} from './src/TakeReview';

const base={shot:'scene-1',kind:'frame',model:'example',prompt:'창가의 고양이',created:100,status:'ready',file:'uploads/test.png',cost:2};
async function fixture(work){
  const root=await mkdtemp(path.join(os.tmpdir(),'neko-take-'));
  try{
    const sessions=['one','two'];
    for(const id of sessions)await mkdir(path.join(root,'.working_dir',id),{recursive:true});
    const fetcher=vi.fn(),notify=vi.fn(),readKey=vi.fn();
    const origin='https://studio.test';
    function server(){
      const {handle}=createMotion({root,exists:async id=>sessions.includes(id),fetcher,notify,readKey,
        readBody:async req=>Buffer.from(JSON.stringify(req.data)),send:(_,status,body)=>({status,body})});
      return (data,headers={})=>handle({method:'POST',headers:{origin,'content-type':'application/json','x-neko-billing':'byok',...headers},
        data:{session:'one',action:'history',...data}},null,origin);
    }
    const post=server();
    const folder=path.join(root,'.vimax','motion-'+createHash('sha256').update('one').digest('hex')+'.json.versions');
    await post();
    async function seed(fields={}){
      const token=randomUUID();
      await writeFile(path.join(folder,token+'.json'),JSON.stringify({...base,token,...fields}));
      return token;
    }
    await work({post,server,seed,folder});
    for(const fn of [fetcher,notify,readKey])expect(fn).not.toHaveBeenCalled();
  }finally{await rm(root,{recursive:true,force:true})}
}

it('persists only explicit producer decisions across restart and preserves the source',()=>fixture(async({post,server,seed,folder})=>{
  const token=await seed({key:'private-marker'});
  const file=path.join(folder,token+'.json'),before=await readFile(file,'utf8');
  const history=await post();
  expect(JSON.stringify(history)).not.toContain('private-marker');
  let review=history.body.versions[0].review;
  expect(review.decision).toBe('unrated');
  for(const decision of ['held','accepted','excluded','unrated']){
    const reason='시선 · '+decision;
    const result=await post({action:'reviewTake',token,decision,reason,revision:review.revision});
    expect(result.status).toBe(200);
    review=(await server()()).body.versions[0].review;
    expect(review).toEqual(result.body.review);
    expect(review).toMatchObject({decision,reason,updatedAt:expect.any(Number)});
  }
  expect(await readFile(file,'utf8')).toBe(before);
  expect((await post({action:'status'})).body.job).toBeNull();
}));

it('enforces origin, project, input limits and snapshot revision across workers',()=>fixture(async({post,server,seed,folder})=>{
  const token=await seed();
  const {revision}=(await post()).body.versions[0].review;
  const data={action:'reviewTake',token,revision,decision:'held',reason:'빛'};
  expect((await post(data,{origin:'https://other.test'})).status).toBe(403);
  expect((await post(data,{'x-neko-billing':''})).status).toBe(403);
  for(const session of ['two','absent','../one'])expect((await post({...data,session})).status).toBe(404);
  for(const fields of [{token:'../x'},{decision:'ready'},{reason:'a'.repeat(501)},{reason:{}},{revision:null}])
    expect((await post({...data,...fields})).status).toBe(400);
  const race=await Promise.all([post(data),server()({...data,decision:'accepted'})]);
  expect(race.map(r=>r.status).sort()).toEqual([200,409]);
  expect((await post(data)).status).toBe(409);
  const saved=(await post()).body.versions[0].review;
  await writeFile(path.join(folder,token+'.json'),JSON.stringify({...base,token,prompt:'changed'}));
  expect((await post({...data,revision:saved.revision})).status).toBe(409);
  expect((await post()).body.versions[0].review).toBeNull();
}));

it('does not follow linked reviews or evaluate missing and unresolved results',()=>fixture(async({post,seed,folder})=>{
  const token=await seed();
  await symlink(path.join(folder,token+'.json'),path.join(folder,token+'.producer'));
  for(const fields of [{status:'failed'},{status:'uncertain'},{status:'archived'},{status:'pending'},{file:null}])await seed(fields);
  const {versions}= (await post()).body;
  expect(versions).toHaveLength(6);
  for(const v of versions){
    expect(v.review).toBeFalsy();
    expect((await post({action:'reviewTake',token:v.token,decision:'accepted',reason:'',revision:'x'})).status).toBe(409);
  }
}));

it('groups exact recorded prompts and counts explicit decisions only',()=>{
  const rows=['held','unrated','accepted','accepted','excluded','excluded','excluded'].map(decision=>({...base,review:{decision}}));
  rows.push(...['failed','archived','uncertain','pending'].map(status=>({...base,status})));
  const groups=takeGroups([...rows,{...base,shot:'other'},{...base,kind:'video'},{...base,model:'other'},
    {...base,prompt:base.prompt+' '},{...base,prompt:null,token:'a'},{...base,prompt:null,token:'b'}]);
  expect(groups).toHaveLength(7);
  expect(takeCounts(groups[0])).toEqual({total:11,accepted:2,excluded:3,decided:5,rate:0.4,unrated:1,held:1,failed:1,unknown:2,pending:1});
  expect(takeCounts(rows.slice(0,2)).rate).toBeNull();
});
