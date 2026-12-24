import {it,expect} from 'vitest';
import {freshDatabase,testDatabaseUrl} from '../test/pg.mjs';
import {begin,advance} from '../src/productionReview';
import {adoptable,issueKey,unresolved} from '../review-state.mjs';
import {reflect} from './pd-memory.mjs';
import {editDigest} from '../edit-review.mjs';
import {createProjectTools} from '../project-tools.mjs';
import {createPdChat} from '../pd-chat.mjs';
import {createKnowledge} from '../knowledge.mjs';

const plan={title:'One',goal:'punchline',scenes:[{id:'s1',seconds:4,intent:'reaction'}]};
const output={fps:30,resolution:1080,quality:'standard'};
const draftAt=n=>({version:1,heading:'r'+n,clips:[]});
const bound=(x,n)=>({hash:x.repeat(64),edit:editDigest(draftAt(n),output),timelineRevision:n,output});
const passed=(x,n,more={})=>({id:'r-'+x,hash:x.repeat(64),revision:n,identity:'attached_print',verdict:'pass',...more});
/** Stored timeline revisions 1..n; returns a setter for the recorded render checks. */
async function evidenceFor(stores,project,n){
 for(let i=0;i<n;i++)await stores.edits('timeline').save(project,i,draftAt(i+1));
 let at=0;
 return async(...renders)=>{at=(await stores.edits('review').save(project,at,{renders})).revision};
}
const attach=(x,n)=>({type:'attach',print:{...bound(x,n),name:'private.mp4',seconds:4}});
const review=(verdict,at,note)=>({type:'review',note,findings:[{id:'s1',role:'text',at,note,verdict}]});
const evidence={title_promise:'t',scene_continuity:'s',reading_and_placement:'r',exit_and_reaction:'e'};
const crowded=issueKey({id:'s1',role:'text',at:1},{hash:'a'.repeat(64)});
const actions=[{type:'submit',plan,note:'plan'},{type:'approve',note:'yes'},attach('a',1),
  review('revise',1,'crowded'),attach('b',2),{...review('pass',2,'clear'),evidence},{type:'finish',note:'done',adopt:[crowded]}];
const book=JSON.parse(JSON.stringify(actions.reduce(advance,begin(plan))));
it('requires distinct cuts, final signoff and immutable evidence',()=>{
  expect(reflect(book)).toHaveLength(1);
  expect(reflect({...book,phase:'verified',log:book.log.slice(0,-1)})).toEqual([]);
  expect(reflect(book,book)).toEqual([]);
  const differentFocus=structuredClone(book);
  differentFocus.log[5].findings[0].role='sound';
  expect(()=>reflect(differentFocus)).toThrow();
  delete differentFocus.log[6].adopt;
  expect(()=>reflect(differentFocus)).toThrow();
  expect(reflect(differentFocus,differentFocus)).toEqual([]);
  const legacy={...differentFocus,phase:'verified',log:differentFocus.log.slice(0,-1)};
  expect(()=>reflect(differentFocus,legacy)).toThrow();
  const reopened=advance(legacy,{type:'review',note:'recheck',findings:review('pass',2,'confirmed').findings,evidence});
  expect(reopened.phase).toBe('verified');
  expect(reflect(reopened,legacy)).toEqual([]);
  const fake=structuredClone(book);
  fake.log[4].print.hash='a'.repeat(64);
  expect(()=>reflect(fake)).toThrow();
  expect(()=>reflect({...book,version:9})).toThrow();
  expect(()=>reflect(book,fake)).toThrow();
});
it('never turns a sign-off, an unproven pass or an unknown key into a candidate',()=>{
  const signed=structuredClone(book);
  delete signed.log[6].adopt;
  expect(reflect(signed)).toEqual([]);
  // A past sign-off is history. Syncing it, or adding to it, adopts nothing.
  expect(reflect(signed,signed)).toEqual([]);
  const unproven=structuredClone(book);
  delete unproven.log[5].evidence;
  expect(()=>reflect(unproven)).toThrow();
  const invented=structuredClone(book);
  invented.log[6].adopt=['made-up'];
  expect(()=>reflect(invented)).toThrow();
  const early=structuredClone(book);
  early.log[5].adopt=[crowded];
  expect(()=>reflect(early)).toThrow();
  expect(()=>advance({...signed,phase:'verified',log:signed.log.slice(0,-1)},{type:'finish',note:'x',adopt:['made-up']})).toThrow();
});

// One `full` scene, several timecoded complaints: the MCP default when no plan exists.
const row=(at,verdict,note,extra={})=>({id:'full',role:'cut',at,verdict,note,...extra});
const fullPlan={title:'Edit',goal:'Watch',scenes:[{id:'full',seconds:30,intent:'whole cut'}]};
const cut=(x,n)=>({...bound(x,n),name:'r'+n+'.mp4',seconds:30});
const screen=(...findings)=>({type:'review',note:'seen',findings,evidence});
const many=list=>JSON.parse(JSON.stringify(list.reduce(advance,begin(fullPlan))));
const opening=[{type:'submit',plan:fullPlan,note:'plan'},{type:'attach',print:cut('a',1)},
  screen(row(3,'revise','early cut'),row(20,'revise','lost reaction')),{type:'attach',print:cut('b',2)}];
const early=issueKey({id:'full',role:'cut',at:3},cut('a',1)),late=issueKey({id:'full',role:'cut',at:20},cut('a',1));
it('keeps separate moments of one scene open until each is retested',()=>{
  // Raised in different reviews, the second complaint must not replace the first.
  const later=many([...opening.slice(0,2),screen(row(3,'revise','early cut')),{type:'attach',print:cut('b',2)},
    screen(row(20,'revise','lost reaction')),{type:'attach',print:cut('c',3)},screen(row(20,'pass','reaction holds'))]);
  expect(later.phase).toBe('screening');
  expect([...unresolved(later).values()].map(o=>o.finding.at)).toEqual([3]);
  expect(reflect(later)).toEqual([]);
  // A single pass somewhere else is ambiguous with two open issues: it closes neither.
  const vague=many([...opening,screen(row(11,'pass','looks fine'))]);
  expect(vague.phase).toBe('screening');
  expect(unresolved(vague).size).toBe(2);
  const forged=structuredClone(vague);
  forged.phase=forged.log.at(-1).phase='verified';
  expect(()=>reflect(forged)).toThrow();
  const one=many([...opening,screen(row(3.2,'pass','cut lands'))]);
  expect([...unresolved(one).keys()]).toEqual([late]);
  // The recut moved the second moment, so it is named explicitly.
  const both=many([...opening,screen(row(3.2,'pass','cut lands'),row(17,'pass','reaction holds',{issue:late}))]);
  expect(both.phase).toBe('verified');
  expect([...adoptable(both).keys()]).toEqual([early,late]);
  const done=advance(both,{type:'finish',note:'ok',adopt:[late]});
  expect(reflect(JSON.parse(JSON.stringify(done)))).toMatchObject([{rule:'lost reaction → reaction holds',evidence:{oldAt:20,at:17}}]);
  // Naming a closed or foreign issue is refused rather than guessed.
  const wrong=structuredClone(both);
  wrong.log.at(-1).findings[1].role='text';
  expect(()=>reflect(wrong)).toThrow();
});
it('offers no lesson from a finding on an unlinked render, but replays one stored before',()=>{
  const loose=many([...opening.slice(0,1),{type:'attach',print:{name:'x.mp4',hash:'a'.repeat(64),edit:'e'.repeat(64),seconds:30}},...opening.slice(2),screen(row(3,'pass','lands'),row(20,'pass','holds'))]);
  expect(loose.phase).toBe('verified');
  expect(adoptable(loose).size).toBe(0);
  const signed=JSON.parse(JSON.stringify(advance(loose,{type:'finish',note:'ok'})));
  expect(reflect(signed)).toEqual([]);
  const kept=structuredClone(signed);kept.log.at(-1).adopt=[early];
  expect(()=>reflect(kept)).toThrow();
  expect(reflect(kept,kept)).toEqual([]);
  // One file cannot be linked twice as different cuts, and a link is never undone.
  const log=(...items)=>items.map(([phase,x])=>({date:'2026-12-24T00:00:00Z',version:1,note:'n',phase,...x}));
  const link=(...prints)=>reflect({phase:'screening',version:1,plan:fullPlan,print:prints.at(-1),log:log(['review',{plan:fullPlan}],...prints.map(p=>['screening',{print:p}]))});
  const plain={name:'x.mp4',hash:'a'.repeat(64),edit:'e'.repeat(64),seconds:30};
  expect(link(plain,cut('a',1))).toEqual([]);
  expect(()=>link(cut('a',1),plain)).toThrow();
  expect(()=>link(plain,cut('a',1),cut('a',2))).toThrow();
});
it('drops an earlier pass when the same moment fails again',()=>{
  const again=many([...opening,screen(row(3,'pass','ok'),row(20,'pass','ok')),
    {type:'attach',print:cut('c',3)},screen(row(3,'revise','still early')),{type:'attach',print:cut('d',4)},screen(row(12,'pass','rest fine'))]);
  expect([...adoptable(again).keys()].includes(early)).toBe(false);
});
it.skipIf(!testDatabaseUrl)('stores both moments and creates only the adopted candidate in PostgreSQL',async()=>{
 const pg=await freshDatabase();
 try{
  await pg.stores.accounts.ensure('alice');
  const stores=pg.stores.forAccount('alice'),m=stores.pdMemory();
  await (await evidenceFor(stores,'p1',2))(passed('b',2));
  const vague=many([...opening,screen(row(11,'pass','looks fine'))]);
  expect((await m.change('p1',{type:'sync',revision:0,book:vague})).lessons).toEqual([]);
  const lie=structuredClone(vague);
  lie.log.push({...lie.log.at(-1),phase:'verified'});lie.phase='verified';
  await expect(m.change('p1',{type:'sync',revision:1,book:lie})).rejects.toMatchObject({statusCode:400});
  const both=JSON.parse(JSON.stringify(advance(vague,screen(row(3,'pass','cut lands'),row(17,'pass','reaction holds',{issue:late})))));
  expect((await m.change('p1',{type:'sync',revision:1,book:both})).lessons).toEqual([]);
  const plain=JSON.parse(JSON.stringify(advance(both,{type:'finish',note:'ok'})));
  await m.change('p2',{type:'sync',revision:0,book:plain});
  expect((await m.read('p2')).lessons).toEqual([]);
  const done=JSON.parse(JSON.stringify(advance(both,{type:'finish',note:'ok',adopt:[late]})));
  const saved=await m.change('p1',{type:'sync',revision:2,book:done});
  expect(saved.lessons).toMatchObject([{state:'candidate',rule:'lost reaction → reaction holds'}]);
  expect(await m.recall('p1','reaction')).toEqual([]);
 }finally{await pg.drop()}
});
it.skipIf(!testDatabaseUrl)('adopts only with a passed check of the retest and the final render',async()=>{
 const pg=await freshDatabase();
 try{
  await pg.stores.accounts.ensure('alice');
  const stores=pg.stores.forAccount('alice'),m=stores.pdMemory();
  const checks=await evidenceFor(stores,'p1',4);
  // The fix was confirmed on b, but c is what got signed off.
  const base=[...opening,screen(row(3,'pass','lands'),row(20,'pass','holds')),{type:'attach',print:cut('c',3)},screen(row(9,'pass','all fine'))];
  const adopted=many([...base,{type:'finish',note:'ok',adopt:[early]}]);
  const refuse=async(book=adopted,revision=0)=>{
   await expect(m.change('p1',{type:'sync',revision,book})).rejects.toMatchObject({statusCode:400,code:'render_evidence'});
   expect(await m.read('p1')).toMatchObject({revision,lessons:[]});
  };
  await refuse(); // no review record at all
  const b=passed('b',2),c=passed('c',3);
  for(const renders of [[],[b],[c],                               // one of the two is missing
   [b,passed('d',3)],[b,{...c,hash:'d'.repeat(64)}],              // a pass of some other file
   [b,passed('c',2)],[b,{...c,revision:undefined,variant_id:'v'}],// the same file against another cut
   [b,{...c,identity:'unverified'}],[b,{...c,verdict:'unverified'}],[b,{...c,verdict:'fail'}],
   [b,c,{...b,verdict:'unverified'}],[b,c,{...c,verdict:'fail'}], // a later doubt outweighs the pass
   [b,{...c,verdict:'fail'},{...c,verdict:'unverified'}]]){
   await checks(...renders);
   await refuse();
  }
  // Passing records cannot rescue a client-made edit digest or a revision that was never stored.
  await checks(b,c);
  const forged=structuredClone(adopted);
  for(const p of [forged.print,...forged.log.flatMap(x=>x.print?.hash===forged.print.hash?[x.print]:[])])p.edit='f'.repeat(64);
  await refuse(forged);
  await checks(b,passed('c',9));
  const absent=JSON.parse(JSON.stringify(adopted).replaceAll('"timelineRevision":3','"timelineRevision":9'));
  await refuse(absent);
  // The cut the finding was made on has to be real as well.
  await checks(b,c);
  const before=structuredClone(adopted);
  before.log.find(x=>x.print?.timelineRevision===1).print.edit='f'.repeat(64);
  await refuse(before);

  // Signing off without adopting never needs evidence.
  await checks();
  const plain=many([...base,{type:'finish',note:'ok'}]);
  expect(await m.change('p2',{type:'sync',revision:0,book:plain})).toMatchObject({revision:1,lessons:[]});
  await checks(b,c);
  expect((await m.change('p1',{type:'sync',revision:0,book:adopted})).lessons).toMatchObject([{state:'candidate',rule:'early cut → lands'}]);

  // Adopted history is not judged again when evidence is gone, and later sign-offs still sync.
  await checks();
  expect((await m.change('p1',{type:'sync',revision:1,book:adopted})).revision).toBe(1);
  const reopened=JSON.parse(JSON.stringify([{type:'return',note:'again'},{type:'submit',plan:fullPlan,note:'v2'}].reduce(advance,adopted)));
  expect((await m.change('p1',{type:'sync',revision:1,book:reopened})).lessons).toHaveLength(1);
 }finally{await pg.drop()}
});
it.skipIf(!testDatabaseUrl)('judges every sign-off of a combined sync by its own renders',async()=>{
 const pg=await freshDatabase();
 try{
  await pg.stores.accounts.ensure('alice');
  const stores=pg.stores.forAccount('alice'),m=stores.pdMemory(),checks=await evidenceFor(stores,'p1',4);
  const round=(x,n,y,k)=>[{type:'submit',plan:fullPlan,note:'plan'},{type:'attach',print:cut(x,n)},screen(row(3,'revise',x+' late')),
   {type:'attach',print:cut(y,k)},screen(row(3,'pass',y+' lands')),{type:'finish',note:'ok',adopt:[issueKey({id:'full',role:'cut',at:3},cut(x,n))]}];
  const both=many([...round('a',1,'b',2),{type:'return',note:'again'},...round('c',3,'d',4)]);
  const sync=change=>m.change('p1',{type:'sync',revision:0,book:both,...change});
  // The newest print is fine; the first sign-off in the same request is not.
  for(const first of [[],[passed('b',2,{verdict:'unverified'})],[passed('b',2,{verdict:'fail'})]]){
   await checks(...first,passed('d',4));
   await expect(sync()).rejects.toMatchObject({code:'render_evidence'});
  }
  await checks(passed('b',2));
  await expect(sync()).rejects.toMatchObject({code:'render_evidence'});
  expect(await m.read('p1')).toMatchObject({revision:0,book:null,lessons:[]});

  // The compact append path takes the same check, and saves nothing when refused.
  const head=many(round('a',1,'b',2));
  expect((await sync({book:head})).lessons).toHaveLength(1);
  const tail={compact:true,offset:head.log.length,book:{...both,log:both.log.slice(head.log.length)}};
  await expect(sync({revision:1,...tail})).rejects.toMatchObject({code:'render_evidence'});
  expect((await m.read('p1')).revision).toBe(1);
  await checks(passed('d',4));
  expect((await sync({revision:1,...tail})).lessons).toHaveLength(2);
 }finally{await pg.drop()}
});
it.skipIf(!testDatabaseUrl)('isolates sources, recalls only approved evidence and respects revocation',async()=>{
 const pg=await freshDatabase();
 try{
  for(const a of ['alice','bob'])await pg.stores.accounts.ensure(a);
  const stores=pg.stores.forAccount('alice'),m=stores.pdMemory();
  for(const p of ['delta','p1'])await (await evidenceFor(stores,p,2))(passed('b',2));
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
  expect(await m.recall('p3','자막',null,null,'editor')).toEqual([]);
  expect(await m.recall('p3','자막',null,null,'writer')).toMatchObject([{role:'text'}]);
  expect(await m.recall('p3','자막',null,null,'sound')).toEqual([]);
  expect(await m.recall('p3','자막',null,null,'designer')).toMatchObject([{role:'text',support:[{source:'p1',scene:'s1',seconds:2}]}]);
  expect(await pg.stores.forAccount('bob').pdMemory().recall('p2','자막')).toEqual([]);
  const common={stores,home:'.',readProjects:async()=>({sessions:[{sessionId:'p2',projectName:'P'}]}),knowledge:{search:async()=>({results:[],mode:'keyword'})}};
  const tools=createProjectTools(common);
  const search=projects=>tools.call('knowledge_search',{project_id:'p2',query:'자막'},{projects,scopes:['read'],source:'mcp'});
  expect((await search(['p2'])).lessons).toBeUndefined();
  expect((await search(null)).lessons).toHaveLength(1);
  const brief=projects=>tools.call('skills_resolve',{project_id:'p2',intent:'자막',role:'designer'},{projects,scopes:['read'],source:'mcp'});
  expect((await brief(null)).lessons).toHaveLength(1);
  expect((await brief(['p2'])).lessons).toEqual([]);
  let prompt='';
  const chat=createPdChat({...common,loadEndpoint:async()=>({baseUrl:'https://example.test/v1',apiKey:'mock',model:'test'}),usageStore:{record:()=>{}},
    fetchImpl:async(_,init)=>{prompt=init.body;return Response.json({choices:[{message:{content:JSON.stringify({reply:'ok',actions:[],memory:''})}}]})}});
  await chat.runTurn('p2','자막');
  expect(prompt).toContain('자막 강조 creator');
  expect(prompt).not.toContain('private.mp4');
  expect(prompt).not.toContain('자막 강조 channel');
  const requests=[];
  const phrase='중요한 한마디는 화면 한가운데 크게 띄워줘';
  const vec=[1,0,0,0,0,0,0,0],other=[0,1,0,0,0,0,0,0];
  const knowledge=createKnowledge({embedder:async()=>({model:'fixture',embed:async texts=>{
    requests.push(texts);
    return texts.map(t=>t==='unrelated'?other:vec);
  }})});
  const lookup=(text,allowed)=>knowledge.recallLessons(m,'p2',text,allowed);
  await change({type:'approve',scope:'creator',id:r.lessons.find(x=>x.state==='approved').id,rule:'핵심 대사는 중앙에 자막으로 강조한다'});
  await change({type:'semantic',enabled:true});
  expect(await lookup(phrase)).toEqual([]);
  expect(requests).toHaveLength(0);
  await m.change('p2',{type:'semantic',enabled:true,revision:1});
  expect(await lookup(phrase,['p2'])).toEqual([]);
  expect(requests).toHaveLength(0);
  expect(await lookup(phrase)).toHaveLength(1);
  expect(requests[0]).toEqual([phrase,'핵심 대사는 중앙에 자막으로 강조한다']);
  expect(await lookup('unrelated')).toEqual([]);
  expect(requests[1]).toEqual(['unrelated']);
  const down=createKnowledge({embedder:async()=>({model:'fixture',embed:async()=>{throw Error('offline')}})});
  expect(await down.recallLessons(m,'p2','중앙 자막 강조')).toHaveLength(1);
  await change({type:'semantic',enabled:false});
  expect(await lookup(phrase)).toEqual([]);
  expect((await pg.db.query('SELECT * FROM pd_vectors')).rows).toEqual([]);
  await change({type:'settings',channel:'show',paused:true});
  expect(await recall()).toEqual([]);
  await change({type:'forget'});
  expect(await m.read('p1')).toMatchObject({book:null,lessons:[],paused:true});
  await m.clear('p1');
  expect((await m.read('p1')).revision).toBe(0);
 }finally{await pg.drop()}
});

it.skipIf(!testDatabaseUrl)('suggests skills only from approved, render-proven fixes, inside account and project bounds',async()=>{
 const pg=await freshDatabase();
 try{
  for(const a of ['alice','bobby'])await pg.stores.accounts.ensure(a);
  const stores=pg.stores.forAccount('alice'),m=stores.pdMemory();
  await (await evidenceFor(stores,'p1',2))(passed('b',2));
  const [candidate]=(await m.change('p1',{type:'sync',revision:0,book})).lessons;
  expect(await m.adopted('p1')).toEqual([]); // adopted at sign-off, not yet approved as a rule
  await m.change('p1',{type:'approve',revision:1,id:candidate.id,rule:'Keep one idea per caption',scope:'project'});
  expect(await m.adopted('p1')).toMatchObject([{source:'p1',scope:'project',role:'text',verified:true}]);
  expect(await m.adopted('p2')).toEqual([]);
  expect(await m.adopted('p1',['p2'])).toEqual([]);
  expect(await pg.stores.forAccount('bobby').pdMemory().adopted('p1')).toEqual([]);

  const tools=createProjectTools({home:'/nonexistent',stores,readProjects:async()=>({sessions:[{sessionId:'p1'},{sessionId:'p2'}]})});
  const call=(name,args={},projects=null)=>tools.call(name,{project_id:'p1',...args},{projects,scopes:['read','edit'],source:'mcp',author:'x'});
  const first=await call('skill_proposals');
  expect(first.proposals).toMatchObject([{reach:'project',skill:'dialogue',change:{scope:'project',revision:0}}]);
  expect((await stores.skills().read('p1')).project.revision).toBe(0);
  // Only the creator's explicit step changes the skill, and only in that project.
  expect(await call('skills_update',first.proposals[0].change)).toMatchObject({status:'saved'});
  expect((await call('skill_proposals')).proposals).toEqual([]);
  expect((await stores.skills().read('p2')).project.revision).toBe(0);

  // A rule from before the proof was stored counts only while its renders still prove it.
  await pg.db.query("UPDATE pd_lessons SET evidence=evidence-'proof'");
  expect((await m.adopted('p1'))[0].verified).toBe(true);
  await stores.edits('review').save('p1',1,{renders:[passed('b',2,{verdict:'fail'})]});
  expect((await m.adopted('p1'))[0].verified).toBe(false);
  expect((await call('skill_proposals')).held).toMatchObject([{reason:'no_render_proof'}]);
  await m.change('p1',{type:'settings',revision:2,channel:'',paused:true});
  expect(await m.adopted('p1')).toEqual([]);
 }finally{await pg.drop()}
});
