import {it,expect} from 'vitest';
import {freshDatabase,testDatabaseUrl} from '../test/pg.mjs';
import {begin,advance} from '../src/productionReview';
import {adoptable,issueKey,unresolved} from '../review-state.mjs';
import {reflect} from './pd-memory.mjs';
import {editDigest} from '../edit-review.mjs';
import {factLine} from '../edit-facts.mjs';
import {createProjectTools} from '../project-tools.mjs';
import {createPdChat} from '../pd-chat.mjs';
import {createKnowledge} from '../knowledge.mjs';

const plan={title:'One',goal:'punchline',scenes:[{id:'s1',seconds:4,intent:'reaction'}]};
const output={fps:30,resolution:1080,quality:'standard'};
// Every revision holds the first clip and its caption a little longer and plays the second one slower.
const draftAt=n=>({version:1,heading:'r'+n,clips:[{id:'c1',startMs:0,durationMs:8000+n*200,cues:[{text:'private line',startMs:0,endMs:1000+n*200}]},{id:'c2',startMs:20_000,durationMs:Math.round(20_000/(1-n*.02)),rate:1-n*.02,cues:[]}]});
const held=factLine('clips.length:+'),slower=factLine('clips.speed:-');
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
const database=(name,work)=>it.skipIf(!testDatabaseUrl)(name,async()=>{
 const pg=await freshDatabase();
 try{
  for(const a of ['alice','bobby'])await pg.stores.accounts.ensure(a);
  await work(pg,pg.stores.forAccount('alice'));
 }finally{await pg.drop()}
});
database('forms memory from retested fixes without a sign-off or an approval',async(pg,stores)=>{
  const m=stores.pdMemory();
  await (await evidenceFor(stores,'p1',2))(passed('b',2));
  const formed=async()=>{await m.consolidate('p1');return (await m.read('p1')).lessons};
  const vague=many([...opening,screen(row(11,'pass','looks fine'))]);
  await m.change('p1',{type:'sync',revision:0,book:vague});
  expect(await formed()).toEqual([]);
  const lie=structuredClone(vague);
  lie.log.push({...lie.log.at(-1),phase:'verified'});lie.phase='verified';
  await expect(m.change('p1',{type:'sync',revision:1,book:lie})).rejects.toMatchObject({statusCode:400});
  const both=JSON.parse(JSON.stringify(advance(vague,screen(row(3,'pass','cut lands'),row(17,'pass','reaction holds',{issue:late})))));
  await m.change('p1',{type:'sync',revision:1,book:both});
  const before=await formed();
  expect(before.map(l=>[l.state,l.rule]).sort()).toEqual([['formed',held],['formed',slower]].sort());
  // What the reviewer wrote stays in the review record.
  expect(JSON.stringify(before)).not.toMatch(/early cut|reaction|private line/);
  expect((await m.recall('p1','컷 속도를 느리게'))[0]).toMatchObject({rule:slower,from:['render_proof'],seen:{for:0,against:0,note:expect.any(String)}});
  // Signing off is what the creator does. Until then it is a record of what an agent fixed.
  await m.change('p1',{type:'sync',revision:2,book:JSON.parse(JSON.stringify(advance(both,{type:'finish',note:'ok'})))});
  const after=await formed();
  expect(after.map(l=>l.id).sort()).toEqual(before.map(l=>l.id).sort());
  expect(before.map(l=>l.strength)).toEqual([0,0]);
  expect(after.map(l=>l.strength)).toEqual([expect.closeTo(1/7,2),expect.closeTo(1/7,2)]); // One sign-off, two things: a third each.
});
database('lets render checks decide how strong a fix is, never whether it may be saved',async(pg,stores)=>{
  const m=stores.pdMemory(),checks=await evidenceFor(stores,'p1',4);
  // The fix was confirmed on b, but c is what got signed off. An older client still names the fix.
  const base=[...opening,screen(row(3,'pass','lands'),row(20,'pass','holds')),{type:'attach',print:cut('c',3)},screen(row(9,'pass','all fine'))];
  const adopted=many([...base,{type:'finish',note:'ok',adopt:[early]}]);
  expect((await m.change('p1',{type:'sync',revision:0,book:adopted})).revision).toBe(1);
  const proof=async()=>{await m.consolidate('p1');return (await m.read('p1')).lessons.find(l=>l.rule===held).sources[0].proof};
  expect(await proof()).toBe(false);
  const b=passed('b',2),c=passed('c',3);
  for(const renders of [[],[b],[c],                               // one of the two is missing
   [b,passed('d',3)],[b,{...c,hash:'d'.repeat(64)}],              // a pass of some other file
   [b,passed('c',2)],[b,{...c,revision:undefined,variant_id:'v'}],// the same file against another cut
   [b,{...c,identity:'unverified'}],[b,{...c,verdict:'unverified'}],[b,{...c,verdict:'fail'}],
   [b,c,{...b,verdict:'unverified'}],[b,c,{...c,verdict:'fail'}], // a later doubt outweighs the pass
   [b,{...c,verdict:'fail'},{...c,verdict:'unverified'}]]){
   await checks(...renders);
   expect(await proof(),JSON.stringify(renders)).toBe(false);
  }
  await checks(b,c);
  expect(await proof()).toBe(true);
  // Proof can be lost again.
  await checks(b,c,{...c,verdict:'fail'});
  expect(await proof()).toBe(false);
  // A client-made digest, a revision that was never stored or an invented baseline proves nothing.
  const forge=async(project,change)=>{
   const forged=structuredClone(adopted);change(forged);
   await (await evidenceFor(stores,project,4))(b,c,passed('c',9));
   await m.change(project,{type:'sync',revision:0,book:forged});await m.consolidate(project);
   const own=(await pg.db.query("SELECT s->>'proof' AS proof FROM pd_lessons,jsonb_array_elements(sources) s WHERE account_id='alice' AND s->>'project'=$1",[project])).rows;
   expect(own.length).toBeGreaterThan(0);
   expect(own.every(r=>r.proof==='false')).toBe(true);
  };
  await forge('p2',x=>{for(const p of [x.print,...x.log.flatMap(l=>l.print?.hash===x.print.hash?[l.print]:[])])p.edit='f'.repeat(64)});
  await forge('p3',x=>{Object.assign(x,JSON.parse(JSON.stringify(x).replaceAll('"timelineRevision":3','"timelineRevision":9')))});
  await forge('p4',x=>{x.log.find(l=>l.print?.timelineRevision===1).print.edit='f'.repeat(64)});
});
database('reads fixes of every plan version in one sync',async(pg,stores)=>{
  const m=stores.pdMemory(),checks=await evidenceFor(stores,'p1',4);
  const round=(x,n,y,k,was,now)=>[{type:'submit',plan:fullPlan,note:'plan'},{type:'attach',print:cut(x,n)},screen(row(3,'revise',was)),
   {type:'attach',print:cut(y,k)},screen(row(3,'pass',now)),{type:'finish',note:'ok'}];
  const both=many([...round('a',1,'b',2,'music drowns the voice','voice is clear'),{type:'return',note:'again'},...round('c',3,'d',4,'reaction cut short','face settles first')]);
  await checks(passed('d',4));
  const head=both.log.slice(0,6);
  const first=many(round('a',1,'b',2,'music drowns the voice','voice is clear'));
  await m.change('p1',{type:'sync',revision:0,book:{...first,log:head}});
  // The compact append path reaches the same result.
  expect(await m.change('p1',{type:'sync',revision:1,compact:true,offset:6,book:{...both,log:both.log.slice(6)}})).toEqual({ack:true,revision:2});
  await m.consolidate('p1');
  expect((await m.read('p1')).lessons.map(l=>[l.rule,l.sources[0].proof])).toEqual([[held,false]]);
  // The same thing twice is one item with both fixes behind it.
  expect((await m.read('p1')).lessons[0].sources.map(s=>s.proof)).toEqual([false,true]);
});
it.skipIf(!testDatabaseUrl)('isolates accounts and projects, takes corrections and respects revocation',async()=>{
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
  expect(signed).toEqual({ack:true,revision:3});
  expect((await m.read('delta')).book).toEqual(book);
  const recall=()=>m.recall('p2','자막');
  let r=await m.change('p1',{type:'sync',book,revision:0});
  await m.consolidate('p1');r=await m.read('p1');
  const change=async a=>r=await m.change('p1',{...a,revision:r.revision});
  expect(r.lessons[0].evidence).toMatchObject({oldAt:1,at:2,before:3,after:5});
  expect(await m.recall('p1','captions on screen')).toHaveLength(1);
  // What formed by itself can be seen from other projects, with what is behind it. A limit the creator sets holds.
  expect(await m.recall('p2','captions on screen')).toMatchObject([{source:'p1',seen:{for:1,against:0}}]);
  expect((await change({type:'sync',book})).revision).toBe(1);
  await expect(m.change('p1',{revision:0,type:'settings',channel:'',paused:false})).rejects.toMatchObject({statusCode:409});
  const approve=scope=>change({type:'approve',rule:'자막 강조 '+scope,scope,id:r.lessons.find(x=>!x.valid_to).id});
  await approve('project');
  expect(await m.recall('p1','자막')).toHaveLength(1);
  expect(await recall()).toEqual([]);
  await change({type:'settings',channel:'show',paused:false});
  await approve('channel');
  expect(await recall()).toEqual([]);
  await m.change('p2',{revision:0,type:'settings',channel:'show',paused:false});
  expect(await recall()).toHaveLength(1);
  await approve('creator');
  expect(await m.recall('p3','자막')).toHaveLength(1);
  expect(await m.recall('p3','자막',null,'editor')).toEqual([]);
  expect(await m.recall('p3','자막',null,'writer')).toMatchObject([{role:'text'}]);
  expect(await m.recall('p3','자막',null,'sound')).toEqual([]);
  expect(await m.recall('p3','자막',null,'designer')).toMatchObject([{role:'text',support:expect.arrayContaining([{id:expect.any(String),source:'p1'}])}]);
  expect(await pg.stores.forAccount('bob').pdMemory().recall('p2','자막')).toEqual([]);
  const common={stores,home:'.',readProjects:async()=>({sessions:[{sessionId:'p2',projectName:'P'}]}),knowledge:{search:async()=>({results:[],mode:'keyword'})}};
  const tools=createProjectTools(common);
  const search=()=>tools.call('knowledge_search',{project_id:'p2',query:'자막'},{source:'mcp'});
  expect((await search()).lessons).toHaveLength(1);
  const brief=()=>tools.call('skills_resolve',{project_id:'p2',intent:'자막',role:'designer'},{source:'mcp'});
  expect((await brief()).lessons).toHaveLength(1);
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
  const lookup=text=>knowledge.recallLessons(m,'p2',text);
  await change({type:'approve',scope:'creator',id:r.lessons.find(x=>!x.valid_to).id,rule:'핵심 대사는 중앙에 자막으로 강조한다'});
  await change({type:'semantic',enabled:true});
  expect(await lookup(phrase)).toEqual([]);
  expect(requests).toHaveLength(0);
  await m.change('p2',{type:'semantic',enabled:true,revision:1});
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
  await m.change('p1',{type:'sync',revision:0,book});await m.consolidate('p1');
  const [candidate]=(await m.read('p1')).lessons;
  expect(await m.adopted('p1')).toEqual([]); // it formed by itself; the creator has not worded it
  await m.change('p1',{type:'approve',revision:1,id:candidate.id,rule:'Keep one idea per caption',scope:'project'});
  expect(await m.adopted('p1')).toMatchObject([{source:'p1',scope:'project',role:'text',verified:true}]);
  expect(await m.adopted('p2')).toEqual([]);
  expect(await pg.stores.forAccount('bobby').pdMemory().adopted('p1')).toEqual([]);

  const tools=createProjectTools({home:'/nonexistent',stores,readProjects:async()=>({sessions:[{sessionId:'p1'},{sessionId:'p2'}]})});
  const call=(name,args={})=>tools.call(name,{project_id:'p1',...args},{source:'mcp',author:'x'});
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
