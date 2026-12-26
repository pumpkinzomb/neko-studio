// The browser alone: server export -> link -> compare -> choose what to adopt. The panel's own
// functions talk to the real tools and PostgreSQL; only the pixel comparison is stubbed.
import {factLine} from './edit-facts.mjs';
import {afterEach,expect,it,vi} from 'vitest';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {freshDatabase,testDatabaseUrl} from './test/pg.mjs';
import {createProjectTools} from './project-tools.mjs';
import {mediaId} from './render-jobs.mjs';
import {saveOrigin} from './render-origin.mjs';
import {editDigest} from './edit-review.mjs';
import {adoptable,effectivePhase,settled,unresolved} from './review-state.mjs';
import {learning} from './skill-review.mjs';
import {makeJob} from './src/manualModel';
import {advance,begin} from './src/productionReview';
import {checkRender,linkExport,readLinks} from './src/renderLink';

const output={fps:30,resolution:720,quality:'standard'},full={fps:30,frames:120};
const plan={title:'T',goal:'G',scenes:[{id:'s1',seconds:4,intent:'I'}]};
const evidence={title_promise:'t',scene_continuity:'s',reading_and_placement:'r',exit_and_reaction:'e'};
const closer=factLine('framing.zoom:+');
const draftAt=n=>({version:1,heading:'cut '+n,clips:[{id:'a',path:'uploads/a.mp4',name:'a',startMs:0,durationMs:4000,zoom:1+n/10,cues:[]}]});
const review=(verdict,note,issue)=>({type:'review',note,evidence,findings:[{id:'s1',role:'cut',at:1,note,verdict,...(issue?{issue}:{})}]});
const local=(x,edit)=>({type:'attach',print:{name:x+'.mp4',hash:x.repeat(64),seconds:4,edit}});
const act=(book,...actions)=>JSON.parse(JSON.stringify(actions.reduce(advance,book)));
const planned=act(begin(plan),{type:'submit',plan,note:'plan'});
afterEach(()=>vi.unstubAllGlobals());

async function studio(){
 const pg=await freshDatabase();
 await pg.stores.accounts.ensure('alice');
 const stores=pg.stores.forAccount('alice'),home=await mkdtemp(path.join(tmpdir(),'web-link-')),sessions=['p1','p2'];
 const file=(id,name)=>path.join(home,'.working_dir',id,'exports',name);
 const state={verdict:'matched',scans:0,measuredMs:4000};
 const compareExport=async(id,name,expected)=>{
  state.scans++;
  const hash=await mediaId(file(id,name)).then(x=>x.slice(6,70),()=>null);
  if(!hash)return {status:'not_found'};
  const c={status:state.verdict,checked:1,total:1,matched:1,rows:[]};
  return {status:'ok',hash,result:{...full,channels:{duration:{status:state.measuredMs===expected.totalMs?state.verdict:'mismatch',measuredMs:state.measuredMs},frames:c,captions:c,audio:c}}};
 };
 const tools=createProjectTools({home,stores,services:{compareExport},readProjects:async()=>({sessions:sessions.map(sessionId=>({sessionId}))})});
 for(const id of sessions)await mkdir(path.dirname(file(id,'x')),{recursive:true});
 const reply=(status,data)=>new Response(JSON.stringify(data),{status});
 vi.stubGlobal('fetch',async(address,init)=>{
  const url=new URL(address,'http://studio'),body=init?.body?JSON.parse(init.body):null,id=body?.session??url.searchParams.get('session');
  if(url.pathname==='/api/pd-memory'){
   if(!body)return reply(200,await stores.pdMemory().read(id));
   try{return reply(200,await stores.pdMemory().change(id,body))}catch(e){return reply(e.statusCode??500,{code:e.code})}
  }
  const {session,...args}=body??{},call=(name,a)=>tools.call(name,{...a,project_id:id},{source:'studio',author:'Studio'});
  const result=await (body?call('edit_review',args):call('edit_compare',{}));
  return reply({conflict:409,busy:409,not_found:404,invalid:400,forbidden:400,unavailable:422,failed:422}[result.status]??200,result);
 });
 return {stores,state,tools,file,memory:()=>stores.pdMemory().read('p1'),
  save:async(n,id='p1')=>{const db=stores.edits('timeline');return (await db.save(id,(await db.read(id)).revision,draftAt(n))).revision},
  /** What /api/cut leaves behind for this draft. */
  async render(name,draft,change=job=>job,id='p1'){
   await writeFile(file(id,name),name);
   await saveOrigin(home,change({...makeJob(id,draft,'none',output),origin:{edit:editDigest(draft,output)}}),name,file(id,name));
  },
  sync:async book=>{const at=await stores.pdMemory().read('p1');return stores.pdMemory().change('p1',{type:'sync',revision:at.revision,book})},
  done:async()=>{await rm(home,{recursive:true});await pg.drop()}};
}
const linked=async(book,name,draft)=>{const r=await linkExport('p1',book,name,draft);expect(r).toHaveProperty('book');return r.book};
const pg=it.skipIf(!testDatabaseUrl);

pg('goes from a saved cut to a proven memory without any MCP client or approval',async()=>{
 const s=await studio();
 try{
  await s.save(1);await s.render('cut-one.mp4',draftAt(1));
  let book=await linked(planned,'cut-one.mp4',draftAt(1));
  expect(book.print).toMatchObject({timelineRevision:1,output,seconds:4,edit:editDigest(draftAt(1),output)});
  expect((await s.memory()).book).toEqual(book);
  book=act(book,review('revise','late'));
  await s.save(2);await s.render('cut-two.mp4',draftAt(2));
  // The history written in the browser goes along with the next link.
  book=act(await linked(book,'cut-two.mp4',draftAt(2)),review('pass','lands'));
  expect(adoptable(book).size).toBe(1);
  await s.sync(book);
  const formed=async()=>{await s.stores.pdMemory().consolidate('p1');return (await s.memory()).lessons};
  const [weak]=await formed();
  expect(weak).toMatchObject({state:'formed',rule:closer,sources:[{kind:'pair',proof:false}]});
  s.state.verdict='unverified';
  expect(await checkRender('p1','cut-two.mp4',2)).toBe('');
  expect((await formed())[0].sources[0].proof).toBe(false);
  s.state.verdict='matched';
  expect(await checkRender('p1','cut-two.mp4',2)).toBe('');
  expect((await readLinks('p1')).renders.at(-1)).toMatchObject({verdict:'pass',identity:'attached_print',revision:2});
  const [strong]=await formed();
  expect(strong).toMatchObject({id:weak.id,evidence:{proof:'render_check'}});
  // A check says how sure the before and after is. Whether the creator wants it is a matter of what they do.
  expect([weak.strength,strong.strength]).toEqual([0,0]);
 }finally{await s.done()}
},20000);

pg('links nothing but a full render of the cut that is saved and on screen',async()=>{
 const s=await studio();
 try{
  const link=(name,draft=draftAt(2),book=planned)=>linkExport('p1',book,name,draft);
  expect(await link('cut-one.mp4')).toEqual({problem:'not_shared'});
  await s.save(1);await s.render('cut-old.mp4',draftAt(1));await s.save(2);
  await s.render('cut-new.mp4',draftAt(2));
  await s.render('cut-part.mp4',draftAt(2),job=>({...job,look:{...job.look,renderRange:{startFrame:0,endFrame:30}}}));
  await s.render('cut-tall.mp4',draftAt(2),()=>({...makeJob('p1',draftAt(2),'shorts',output),origin:{edit:editDigest(draftAt(2),output)}}));
  await s.render('cut-ahead.mp4',draftAt(3));
  await writeFile(s.file('p1','cut-stray.mp4'),'from elsewhere');
  await s.save(2,'p2');await s.render('cut-other.mp4',draftAt(2),j=>j,'p2');
  await writeFile(s.file('p1','cut-other.mp4'),'cut-other.mp4');
  expect(await link('cut-old.mp4')).toEqual({problem:'other_version'});
  expect(await link('cut-part.mp4')).toEqual({problem:'partial'});
  expect(await link('cut-tall.mp4')).toEqual({problem:'other_format'});
  expect(await link('cut-stray.mp4')).toEqual({problem:'no_record'});
  expect(await link('cut-other.mp4')).toEqual({problem:'no_record'}); // same bytes and cut, copied from p2
  // Unsaved edits on screen, whether or not the file was rendered from them.
  expect(await link('cut-new.mp4',draftAt(3))).toEqual({problem:'unsaved_changes'});
  expect(await link('cut-ahead.mp4',draftAt(3))).toEqual({problem:'unsaved_changes'});
  expect(s.state.scans).toBe(0);
  s.state.measuredMs=1000;
  expect(await link('cut-new.mp4')).toEqual({problem:'rejected'});
  s.state.measuredMs=4000;
  await writeFile(s.file('p1','cut-new.mp4'),'replaced');
  expect(await link('cut-new.mp4')).toEqual({problem:'changed_file'});
  const states=Object.fromEntries((await readLinks('p1')).exports.map(e=>[e.name,e.linkable||e.issue]));
  expect(states).toEqual({'cut-old.mp4':'other_version','cut-new.mp4':true,'cut-part.mp4':'partial','cut-tall.mp4':'other_format','cut-ahead.mp4':'other_version','cut-stray.mp4':'no_record','cut-other.mp4':'no_record'});
  expect((await s.memory()).book?.print).toBe(undefined);
  await s.render('cut-new.mp4',draftAt(2));
  // Another history on the server is never overwritten.
  const foreign=act(begin(plan),{type:'submit',plan:{...plan,title:'Other'},note:'other'});
  expect(await link('cut-new.mp4',draftAt(2),foreign)).toEqual({problem:'different'});
  await s.stores.pdMemory().change('p1',{type:'settings',revision:(await s.memory()).revision,channel:'',paused:true});
  expect(await link('cut-new.mp4')).toEqual({problem:'paused'});
  const pd=await s.tools.call('edit_review',{project_id:'p1',action:'print_attach',review_revision:0,revision:2,memory_revision:1,name:'cut-new.mp4'},{source:'pd'});
  expect(pd.status).toBe('forbidden');
 }finally{await s.done()}
},20000);

pg('keeps findings of an unlinked render open and learns only from an edit made after linking',async()=>{
 const s=await studio();
 try{
  await s.save(1);await s.render('cut-one.mp4',draftAt(1));
  let book=act(planned,local('f','old-edit'.padEnd(64,'0').replace(/[^a-f0-9]/g,'0')),review('revise','late'));
  const [old]=[...unresolved(book).keys()];
  book=await linked(book,'cut-one.mp4',draftAt(1));
  // Linking is not a retest: same finding, still open, nothing to learn.
  expect([...unresolved(book).keys()]).toEqual([old]);
  expect([effectivePhase(book),adoptable(book).size,learning(book,1).openCount]).toEqual(['screening',0,1]);

  // A pass settles it for sign-off and is refused as a lesson, by the browser rules and by the database.
  const judged=act(book,review('pass','fine now',old));
  expect([judged.phase,settled(judged).size,adoptable(judged).size,learning(judged,1).candidates]).toEqual(['verified',1,0,[]]);
  expect(await checkRender('p1','cut-one.mp4',1)).toBe('');
  const signed=act(judged,{type:'finish',note:'ok'}),forged=structuredClone(signed);
  forged.log.at(-1).adopt=[old];
  await expect(s.sync(forged)).rejects.toMatchObject({statusCode:400});
  expect(()=>advance(judged,{type:'finish',note:'ok',adopt:[old]})).toThrow();

  // Seen again on the linked cut, it becomes a baseline. A real edit can then be proven.
  book=act(book,review('revise','still late',old));
  expect([...unresolved(book).values()][0].print.timelineRevision).toBe(1);
  await s.save(2);await s.render('cut-two.mp4',draftAt(2));
  const [open]=[...unresolved(book).keys()];
  book=act(await linked(book,'cut-two.mp4',draftAt(2)),review('pass','lands',open));
  expect(await checkRender('p1','cut-two.mp4',2)).toBe('');
  await s.sync(act(book,{type:'finish',note:'ok'}));
  await s.stores.pdMemory().consolidate('p1');
  expect((await s.memory()).lessons).toMatchObject([{rule:closer,strength:expect.closeTo(1/5,2)}]); // one fix behind the sign-off, and a share for what nobody measured
 }finally{await s.done()}
},20000);

pg('signs off a mixed history without adopting, and gives a screened file its server identity once',async()=>{
 const s=await studio();
 try{
  await s.save(1);await s.render('cut-one.mp4',draftAt(1));
  const hash=(await mediaId(s.file('p1','cut-one.mp4'))).slice(6,70);
  // The same export was first screened as a downloaded file.
  let book=act(planned,{type:'attach',print:{name:'download.mp4',hash,seconds:4,edit:'e'.repeat(64)}},review('revise','late'));
  const [key]=[...unresolved(book).keys()];
  book=await linked(book,'cut-one.mp4',draftAt(1));
  expect([book.phase,unresolved(book).get(key).print.timelineRevision]).toEqual(['screening',1]);
  // Same bytes: a pass here proves no edit and closes nothing.
  expect(act(book,review('pass','fine',key)).phase).toBe('screening');
  expect(await linkExport('p1',book,'cut-one.mp4',draftAt(1))).toEqual({book});
  await s.save(2);await s.render('cut-two.mp4',draftAt(2));
  book=act(await linked(book,'cut-two.mp4',draftAt(2)),review('pass','lands',key));
  expect([...adoptable(book).keys()]).toEqual([key]);
  // No render check at all: ordinary sign-off still syncs.
  expect(await s.sync(act(book,{type:'finish',note:'ok'}))).toMatchObject({book:{phase:'complete'},lessons:[]});
 }finally{await s.done()}
},20000);
