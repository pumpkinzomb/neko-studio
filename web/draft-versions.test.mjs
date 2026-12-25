// What the browser holds belongs to one kept version. The browser's own undo steps and draft storage run against
// the real timeline route and the real edit_review, so the whole way from "undo" to the saved cut is covered.
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createLocalStores} from './local-stores.mjs';
import {createProjectTools} from './project-tools.mjs';
import {createStudioTools} from './studio-tools.mjs';
import {EditHistory} from './src/editHistory.ts';
import {baseKey,draftKey,follow,readOrigin,readSynced,saveBody,saveDraft,shownClips,writeDraft,writeOrigin,writeSynced} from './src/draftSync.ts';

const A='local/'+'a'.repeat(64)+'.mp4',id='p1';
const cut=(name,durationMs=6000)=>({version:1,heading:name,clips:[{id:name,path:A,name:A,startMs:0,durationMs,fit:true,focusX:.5,cues:[]}]});
// Tools take the same clip by its content id.
const sent=data=>({...data,clips:data.clips.map(({path:_,name:__,fit,focusX,...c})=>({...c,contentId:A}))});
let home,local,call,puts;
beforeEach(async()=>{
 home=await mkdtemp(path.join(tmpdir(),'draft-versions-'));local=createLocalStores(home);puts=0;
 await mkdir(path.join(home,'.working_dir',id),{recursive:true});
 const tools=createProjectTools({home,stores:local,readProjects:async()=>({sessions:[{sessionId:id,projectName:'P'}]})});
 call=(tool,args={})=>tools.call(tool,{project_id:id,...args},{source:'studio',author:'Studio'});
 const route=createStudioTools({root:home,stores:local,exists:async x=>x===id,readBody:async req=>req.body,send:(res,status,data)=>Object.assign(res,{status,data})});
 vi.stubGlobal('localStorage',new class{m=new Map();getItem(k){return this.m.get(k)??null}setItem(k,v){this.m.set(k,String(v))}removeItem(k){this.m.delete(k)}}());
 vi.stubGlobal('fetch',async(at,init={})=>{
  const url=new URL(at,'http://studio.test'),res={};
  if(init.method==='PUT')puts++;
  await route({method:init.method??'GET',headers:{origin:url.origin,'content-type':'application/json'},body:init.body},res,url);
  return {ok:res.status===200,status:res.status,json:async()=>JSON.parse(JSON.stringify(res.data))};
 });
});
afterEach(async()=>{vi.unstubAllGlobals();local.close();await rm(home,{recursive:true,force:true})});

const timeline=async()=>(await fetch('/api/studio-timeline?session='+id)).json();
const open=async cut_id=>call('edit_review',{action:'cut_switch',review_revision:(await call('edit_compare')).review_revision,cut_id});
const keep=async label=>call('edit_review',{action:'cut_save',review_revision:(await call('edit_compare')).review_revision,label});
const kept=async cut_id=>(await call('timeline_read',{cut_id,detail:'full'})).clips?.map(c=>[c.id,c.durationMs]);
/** The editor's own steps around a draft (ManualEditor change/restoreEdit, TimelineSync refresh/sync). */
function browser(reopened=false){
 const history=new EditHistory();let origin=readOrigin(id),draft=reopened?JSON.parse(localStorage.getItem(draftKey(id))):undefined,rev=reopened?readSynced(id).revision:0;
 const store=next=>{draft=next;writeDraft(id,JSON.stringify(next),origin)};
 const join=next=>{origin=follow(origin,next).origin;writeOrigin(id,origin);writeSynced(id,{revision:next.revision,data:next.data});rev=next.revision};
 return {
  get draft(){return draft},
  edit(next){if(draft)history.push({draft,origin});store(next)},
  async pull({undoable=false}={}){const next=await timeline(),{opened}=follow({...origin},next);if(draft)history.push({draft,origin});store(next.data);if(opened&&!undoable)history.clear();join(next)},
  step(direction){return history.restore(direction,{draft,origin},entry=>{store(entry.draft);origin=entry.origin;writeOrigin(id,origin);return true})},
  async save(){
   const res=await fetch('/api/studio-timeline',{method:'PUT',body:saveBody(id,rev,origin,draft)});
   if(res.ok)join({...await res.json(),opened_at:undefined});
   return res.status;
  }};
}
async function two(){
 const page=browser();
 await call('timeline_import',{revision:0,timeline:sent(cut('one'))});await page.pull();
 const b=await call('timeline_import',{revision:0,cut_label:'Two',timeline:sent(cut('two',9000))});
 return {page,b:b.cut_id};
}

it('saves an undone version into the cut it came from and leaves the opened one as it was',async()=>{
 const {page,b}=await two();
 const a=(await open(b)).kept.id;
 // Taken over with the undo steps still there, as "load latest" over unsaved edits does.
 await page.pull({undoable:true});
 expect(page.draft.heading).toBe('two');
 expect(page.step('undo')).toBe(true);expect(page.draft.heading).toBe('one');
 expect(await page.save()).toBe(200);
 expect(await kept(b)).toEqual([['two',9000]]);
 expect(await kept(a)).toEqual([['one',6000]]);
 expect((await call('edit_compare')).cuts.find(c=>c.current).id).toBe(a);
 // Redo and save goes back to the other one the same way, with later edits in the right cut.
 page.step('redo');page.edit(cut('two',4000));
 expect(await page.save()).toBe(200);
 expect(await kept(b)).toEqual([['two',4000]]);expect(await kept(a)).toEqual([['one',6000]]);
 expect((await call('edit_compare')).cuts.find(c=>c.current).id).toBe(b);
});
it('starts fresh undo steps when another version is opened over a clean draft',async()=>{
 const {page,b}=await two();
 await open(b);await page.pull();
 expect(page.step('undo')).toBe(false);
 page.edit(cut('two',3000));expect(await page.save()).toBe(200);
 expect(await kept(b)).toEqual([['two',3000]]);
});
it('puts content nobody can place aside from every kept cut, also from a page that names no revision',async()=>{
 const {b}=await two();
 const to=await open(b),a=to.kept.id;
 const put=body=>fetch('/api/studio-timeline',{method:'PUT',body:JSON.stringify({session:id,...body})});
 expect((await put({revision:to.revision,data:cut('old')})).status).toBe(200);
 expect(await kept(b)).toEqual([['two',9000]]);expect(await kept(a)).toEqual([['one',6000]]);
 expect((await timeline()).data.heading).toBe('old');
 for(const base of [-1,1.5,'1'])expect((await put({revision:3,base,data:cut('old')})).status).toBe(400);
 // Somebody worked on the first cut since: the undone content must not replace that.
 const again=await open(b);
 await call('timeline_edit',{cut_id:a,revision:1,operation:'clip_trim',clip_id:'one',start_ms:0,duration_ms:5000});
 const before=await kept(a);
 expect((await put({revision:again.revision,base:1,data:cut('one')})).status).toBe(200);
 expect(await kept(a)).toEqual(before);expect(await kept(b)).toEqual([['two',9000]]);
});
it('keeps the unsaved edit on the server before another version opens',async()=>{
 const {page,b}=await two();
 page.edit(cut('one',2500));
 expect(await saveDraft(id)).toBe('saved');
 expect(await saveDraft(id)).toBe('clean');expect(puts).toBe(1);
 const a=(await open(b)).kept.id;
 expect(await kept(a)).toEqual([['one',2500]]);
 // The draft equals its synced copy, so the opened version is taken without a conflict.
 expect(readSynced(id).data).toEqual(JSON.parse(localStorage.getItem(draftKey(id))));
 expect((await shownClips(id)).map(c=>c.id)).toEqual(['two']);
 // Its own edits still show first where this browser has some.
 page.edit(cut('mine'));expect((await shownClips(id)).map(c=>c.id)).toEqual(['mine']);
});
it('keeps a copy of the unsaved edit, and an edit undone past an opened version stays in its own cut',async()=>{
 const {page,b}=await two();
 page.edit(cut('one',2500));
 expect(await saveDraft(id)).toBe('saved');
 expect(await kept((await keep('Copy')).id)).toEqual([['one',2500]]);
 const other=browser();await other.pull();await open(b);await other.pull({undoable:true});other.step('undo');
 expect(await saveDraft(id)).toBe('saved');
 expect(await kept(b)).toEqual([['two',9000]]);
});
it('changes nothing when the server has a newer cut or cannot be reached',async()=>{
 const {page}=await two();
 page.edit(cut('one',2500));
 await call('timeline_edit',{revision:1,operation:'zoom',clip_id:'one',zoom:2});
 const raw=localStorage.getItem(draftKey(id)),base=localStorage.getItem(baseKey(id));
 expect(await saveDraft(id)).toBe('conflict');
 expect([localStorage.getItem(draftKey(id)),localStorage.getItem(baseKey(id)),(await timeline()).revision]).toEqual([raw,base,2]);
 vi.stubGlobal('fetch',async()=>{throw Error('offline')});
 expect(await saveDraft(id)).toBe('failed');
 localStorage.removeItem(draftKey(id));expect(await saveDraft(id)).toBe('clean');
});
it('returns to the replaced cut when an import over it is undone',async()=>{
 const {page,b}=await two();
 const to=await open(b);await page.pull();
 await call('timeline_import',{revision:to.revision,timeline:sent(cut('new'))});
 await page.pull({undoable:true});page.step('undo');
 expect(await page.save()).toBe(200);
 expect((await call('edit_compare')).cuts.find(c=>c.current).id).toBe(b);
 expect(await kept(b)).toEqual([['two',9000]]);
});
it('keeps an edit of a second tab in the version that tab shows, also when the other tab went on',async()=>{
 for(const how of ['panel','reload']){
  const tab1=browser();let b;
  if(how==='panel')({b}=await two());
  else{const cuts=(await call('edit_compare')).cuts;b=cuts.find(c=>c.label==='Two').id;await open(cuts.find(c=>c.label.startsWith('Cut at')).id)}
  const tab2=browser();await tab1.pull();await tab2.pull();
  const a=(await open(b)).kept.id;await tab2.pull();
  // Tab 1 still shows the first version. Its edit shares the browser's storage with tab 2.
  tab1.edit(cut('one',1234));
  if(how==='panel')expect(await saveDraft(id)).toBe('saved');
  else{const again=browser(true);expect(await again.save()).toBe(200)}
  expect(await kept(b),how).toEqual([['two',9000]]);expect(await kept(a),how).toEqual([['one',1234]]);
  expect((await call('edit_compare')).cuts.find(c=>c.current).id).toBe(a);
 }
});
it('lists an unnamed cut before an undone version takes its place',async()=>{
 const {page,b}=await two();
 const to=await open(b);await page.pull();
 await call('timeline_import',{revision:to.revision,timeline:sent(cut('new',7000))});
 await page.pull({undoable:true});page.step('undo');
 expect(await page.save()).toBe(200);
 const {cuts}=await call('edit_compare'),mine=cuts.find(c=>c.label==='Cut at r'+(to.revision+1));
 expect(cuts.find(c=>c.current).id).toBe(b);expect(await kept(mine.id)).toEqual([['new',7000]]);
 // It is a version like any other now: redo goes back into it.
 page.step('redo');page.edit(cut('new',3000));expect(await page.save()).toBe(200);
 expect(await kept(mine.id)).toEqual([['new',3000]]);expect(await kept(b)).toEqual([['two',9000]]);
});
