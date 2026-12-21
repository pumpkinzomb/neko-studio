import {it,expect} from 'vitest';
import {freshDatabase,testDatabaseUrl} from '../test/pg.mjs';
import {begin,advance} from '../src/productionReview';
import {reflect} from './pd-memory.mjs';
import {createProjectTools} from '../project-tools.mjs';
import {createPdChat} from '../pd-chat.mjs';

const plan={title:'One',goal:'punchline',scenes:[{id:'s1',seconds:4,intent:'reaction'}]};
const attach=x=>({type:'attach',print:{hash:x.repeat(64),edit:x.repeat(64),name:'private.mp4',seconds:4}});
const review=(verdict,at,note)=>({type:'review',note,findings:[{id:'s1',role:'text',at,note,verdict}]});
const actions=[{type:'submit',plan,note:'plan'},{type:'approve',note:'yes'},attach('a'),
  review('revise',1,'crowded'),attach('b'),review('pass',2,'clear'),{type:'finish',note:'done'}];
const book=JSON.parse(JSON.stringify(actions.reduce(advance,begin(plan))));
it('requires distinct cuts, final signoff and immutable evidence',()=>{
  expect(reflect(book)).toHaveLength(1);
  expect(reflect({...book,phase:'verified',log:book.log.slice(0,-1)})).toEqual([]);
  expect(reflect(book,book)).toEqual([]);
  const fake=structuredClone(book);
  fake.log[4].print.hash='a'.repeat(64);
  expect(()=>reflect(fake)).toThrow();
  expect(()=>reflect({...book,version:9})).toThrow();
  expect(()=>reflect(book,fake)).toThrow();
});
it.skipIf(!testDatabaseUrl)('isolates sources, recalls only approved evidence and respects revocation',async()=>{
 const pg=await freshDatabase();
 try{
  for(const a of ['alice','bob'])await pg.stores.accounts.ensure(a);
  const stores=pg.stores.forAccount('alice'),m=stores.pdMemory();
  const first={phase:'review',version:1,plan,log:book.log.slice(0,1)};
  const next={...first,phase:'approved',log:book.log.slice(0,2)};
  await m.change('delta',{type:'sync',revision:0,book:first});
  const delta={type:'sync',revision:1,compact:true,offset:1,book:{...next,log:next.log.slice(1)}};
  await expect(m.change('delta',{...delta,offset:0})).rejects.toMatchObject({statusCode:409});
  expect(await m.change('delta',delta)).toEqual({ack:true,revision:2});
  expect((await m.read('delta')).book).toEqual(next);
  await expect(m.change('delta',delta)).rejects.toMatchObject({statusCode:409});
  const signed=await m.change('delta',{...delta,revision:2,offset:2,book:{...book,log:book.log.slice(2)}});
  expect(signed.lessons).toHaveLength(1);
  expect(signed.book).toEqual(book);
  const recall=()=>m.recall('p2','자막');
  let r=await m.change('p1',{type:'sync',book,revision:0});
  const change=async a=>r=await m.change('p1',{...a,revision:r.revision});
  expect(r.lessons[0].evidence).toMatchObject({oldAt:1,at:2,before:3,after:5});
  expect(await m.recall('p1','crowded')).toEqual([]);
  expect((await change({type:'sync',book})).revision).toBe(1);
  await expect(m.change('p1',{revision:0,type:'forget'})).rejects.toMatchObject({statusCode:409});
  const approve=scope=>change({type:'approve',rule:'자막 강조 '+scope,scope,id:r.lessons.find(x=>x.state!=='superseded').id});
  await approve('project');
  expect(await m.recall('p1','자막')).toHaveLength(1);
  expect(await recall()).toEqual([]);
  await change({type:'settings',channel:'show',paused:false});
  await approve('channel');
  expect(await recall()).toEqual([]);
  await m.change('p2',{revision:0,type:'settings',channel:'show',paused:false});
  expect(await recall()).toHaveLength(1);
  expect(await m.recall('p2','자막',['p2'])).toEqual([]);
  await approve('creator');
  expect(await m.recall('p3','자막')).toHaveLength(1);
  expect(await pg.stores.forAccount('bob').pdMemory().recall('p2','자막')).toEqual([]);
  const common={stores,home:'.',readProjects:async()=>({sessions:[{sessionId:'p2',projectName:'P'}]}),knowledge:{search:async()=>({results:[],mode:'keyword'})}};
  const tools=createProjectTools(common);
  const search=projects=>tools.call('knowledge_search',{project_id:'p2',query:'자막'},{projects,scopes:['read'],source:'mcp'});
  expect((await search(['p2'])).lessons).toBeUndefined();
  expect((await search(null)).lessons).toHaveLength(1);
  let prompt='';
  const chat=createPdChat({...common,loadEndpoint:async()=>({baseUrl:'https://example.test/v1',apiKey:'mock',model:'test'}),usageStore:{record:()=>{}},
    fetchImpl:async(_,init)=>{prompt=init.body;return Response.json({choices:[{message:{content:JSON.stringify({reply:'ok',actions:[],memory:''})}}]})}});
  await chat.runTurn('p2','자막');
  expect(prompt).toContain('자막 강조 creator');
  expect(prompt).not.toContain('private.mp4');
  expect(prompt).not.toContain('자막 강조 channel');
  await change({type:'settings',channel:'show',paused:true});
  expect(await recall()).toEqual([]);
  await change({type:'forget'});
  expect(await m.read('p1')).toMatchObject({book:null,lessons:[],paused:true});
  await m.clear('p1');
  expect((await m.read('p1')).revision).toBe(0);
 }finally{await pg.drop()}
});
