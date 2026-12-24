import {expect,it} from 'vitest';
import {mkdtemp,mkdir,rm,writeFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {makeJob} from './src/manualModel';
import {editDigest} from './edit-review.mjs';
import {localRecorder} from './cut-route.mjs';
import {findExport} from '../integrations/neko-studio-renderer/exports.mjs';
import {originIssue,renderedRevision,originOf,readOrigin,saveOrigin} from './render-origin.mjs';

const output={fps:30,resolution:720,quality:'high'},hash='a'.repeat(64);
const clip=(id,extra={})=>({id,path:'uploads/'+id+'.mp4',name:id,startMs:0,durationMs:2000,fit:true,focusX:.5,cues:[],...extra});
const draft={version:1,heading:'Title',peakNormalize:true,fadeOutMs:500,fadeOutAudio:true,clips:[
 clip('a',{join:{to:'b',type:'dissolve',durationMs:400},cues:[{startMs:100,endMs:900,text:'hi'}]}),clip('b',{zoom:1.2,grade:'lift',gain:80}),clip('c',{muted:true,rate:.5})]};
/** The request the editor sends for `d`, as JSON on the wire. */
const job=(d,target='none',more={})=>JSON.parse(JSON.stringify({...makeJob('p1',d,target,output),origin:{edit:editDigest(d,output)},...more}));
const issue=(request,saved=draft)=>originIssue(originOf(request,hash),saved);

it('recognises a full original-ratio export of exactly the saved cut',()=>{
 expect(issue(job(draft))).toBe('');
 expect(originOf(job(draft),hash)).toMatchObject({project:'p1',hash,output});
});
it('refuses other cuts, partial renders and other formats',()=>{
 const changed=structuredClone(draft);changed.clips[1].zoom=1.3;
 expect(issue(job(changed))).toBe('other_version');
 // A claimed digest is not enough when the rendered shots say otherwise, nor the other way round.
 expect(issue({...job(changed),origin:{edit:editDigest(draft,output)}})).toBe('other_version');
 const marker={...draft,markers:[{id:'m',at:1,label:'x',color:0}]};
 expect(issue({...job(draft),origin:{edit:editDigest(marker,output)}})).toBe('other_version');
 const part=job(draft);part.look.renderRange={startFrame:0,endFrame:30};
 expect(issue(part)).toBe('partial');
 expect(issue({...job(draft),preview:true})).toBe('partial');
 expect(issue(job(draft,'shorts'))).toBe('other_format');
 expect(issue({...job(draft),music:{path:'uploads/a.mp4',startMs:0}})).toBe('other_format');
 for(const origin of [undefined,{},{edit:'nope'},{edit:7}])expect(issue({...job(draft),origin})).toBe('no_record');
 expect(originIssue(null,draft)).toBe('no_record');
});
it('proves which saved revision a render on this computer shows, in any format',()=>{
 const saved={revision:4,data:draft},proven=(request,s=saved)=>renderedRevision(request,request.origin,s);
 for(const target of ['none','shorts'])expect(proven(job(draft,target))).toBe(4);
 expect(proven({...job(draft),preview:true})).toBe(4);
 const changed=structuredClone(draft);changed.clips[1].zoom=1.3;
 const moved=structuredClone(draft);moved.clips[1].startMs=500;
 // Unsaved edits, a stale save, a claim about other footage, a replaced soundtrack, nothing saved, no claim.
 for(const target of ['none','shorts']){
  expect(proven(job(changed,target))).toBe(null);
  expect(proven({...job(moved,target),origin:{edit:editDigest(draft,output)}})).toBe(null);
 }
 expect(proven({...job(changed),origin:{edit:editDigest(draft,output)}})).toBe(null);
 expect(proven({...job(draft),music:{path:'uploads/a.mp4',startMs:0}})).toBe(null);
 for(const s of [{},{revision:0,data:{}}])expect(proven(job(draft),s)).toBe(null);
 expect(proven({...job(draft),origin:undefined})).toBe(null);
});
it('records a render of the personal Mac Studio against the draft saved when it started',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'local-origin-')),p={home:path.join(root,'renderer')},studio='http://localhost:4173';
 try{
  await mkdir(path.join(root,'.working_dir/p1/exports'),{recursive:true});
  await writeFile(path.join(root,'.working_dir/p1/exports/cut-x.mp4'),'video');
  const record=await localRecorder(root,job(draft),async()=>({revision:4,data:draft}),studio,p);
  await record('cut-x.mp4');
  expect(await findExport(p,{project:'p1',revision:4,studio})).toMatchObject({name:'cut-x.mp4',format:'none',preview:false});
  expect(await findExport(p,{project:'p1',revision:5,studio})).toBe(null);
 }finally{await rm(root,{recursive:true})}
});
it('keeps the record inside its project and trusts no moved, linked or damaged one',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'origin-')),at=(...p)=>path.join(root,'.working_dir',...p);
 try{
  for(const p of ['p1','p2'])await mkdir(at(p,'exports'),{recursive:true});
  await writeFile(at('p1','exports','cut-x.mp4'),'video');
  await saveOrigin(root,job(draft),'cut-x.mp4',at('p1','exports','cut-x.mp4'));
  const saved=await readOrigin(root,'p1','cut-x.mp4');
  expect(originIssue(saved,draft)).toBe('');
  expect(await readOrigin(root,'p2','cut-x.mp4')).toBe(null);
  await mkdir(at('p2','.render-origins'));
  await writeFile(at('p2','.render-origins','cut-x.mp4.json'),JSON.stringify(saved));
  await writeFile(at('p2','.render-origins','cut-y.mp4.json'),'{');
  await symlink(at('p1','.render-origins','cut-x.mp4.json'),at('p2','.render-origins','cut-z.mp4.json'));
  for(const name of ['cut-x.mp4','cut-y.mp4','cut-z.mp4'])expect(await readOrigin(root,'p2',name)).toBe(null);
 }finally{await rm(root,{recursive:true})}
});
