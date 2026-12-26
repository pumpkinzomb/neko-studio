import {expect,it} from 'vitest';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createProjectTools} from './project-tools.mjs';
import {libraryBrief,libraryPage} from './video-library.mjs';
import {installRuntime} from './test/installed-layout.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=new URL('./video-library/',import.meta.url);
const tools=createProjectTools({readProjects:async()=>({sessions:[{sessionId:'p',projectName:'test'}]}),
 stores:{edits:()=>({read:async()=>({revision:0,data:{clips:[]}})}),pdMemory:()=>({recall:async()=>[]})}});
const call=(source,args)=>tools.call('skills_resolve',{project_id:'p',intent:'영상관리',...args},{source});
it('pins upstream text and licenses and pages every indexed item',()=>{
 const repos=JSON.parse(readFileSync(new URL('sources.json',root),'utf8'));
 expect(repos.length).toBe(8);
 for(const r of repos){
  expect(r.commit).toMatch(/^[a-f0-9]{40}$/);
  expect(r.files.some(([p])=>p==='LICENSE')).toBe(true);
  for(const [path,hash] of r.files){
   expect(path).toMatch(/(LICENSE|\.md)$/);
   expect(createHash('sha256').update(readFileSync(new URL(r.repo+'/'+path,root))).digest('hex')).toBe(hash);
  }
 }
 for(const [kind,count] of Object.entries({skill:36,shot:124,reference:108})){
  const ids=new Set();let offset=0;
  do{
   const r=libraryPage({kind,offset});
   for(const {id} of r.items){ids.add(id);expect(libraryPage({id}).text.length).toBeGreaterThan(0)}
   offset=r.next_offset;
  }while(offset!==null);
  expect(ids.size).toBe(count);
 }
});
it('lets chat and MCP read the same camera cards and retrieve original media management instructions',async()=>{
 for(const source of ['mcp','pd']){
  const r=await call(source,{library:{kind:'shot',query:'카메라'}});
  expect(r.total).toBe(10);
  const listing=await call(source,{library:{kind:'skill',query:'영상 관리'}});
  const id=listing.items[0].id;
  expect(id).toMatch(/media-use\/SKILL.md$/);
  let offset=0,body='';
  do{
   const result=await call(source,{library:{id,offset}});
   expect(result.status).toBe('ok');
   body+=result.text;offset=result.next_offset;
  }while(offset!==null);
  expect(body).toBe(readFileSync(new URL(id,root),'utf8'));
  expect((await call(source,{})).video_references.refs[0].id).toContain('resolve.md');
  expect((await call(source,{intent:'카메라 무브',role:'director'})).video_references.refs[0].id).toContain('tension-camera');
 }
});
it('rejects arbitrary paths and leaves blind and unrelated briefs alone',async()=>{
 for(const id of ['../package.json','file:///etc/passwd','__proto__'])expect((await call('mcp',{library:{id}})).status).toBe('invalid');
 expect((await call('mcp',{library:{},blind_source:true})).status).not.toBe('ok');
 expect(await call('mcp',{blind_source:true})).not.toHaveProperty('video_references');
 expect(libraryBrief('카메라',[{id:'sound'}])).toEqual({});
 expect(libraryBrief('카메라',[{id:'camera',left_out:true}])).toEqual({});
});
it('reads the same pinned files in installed layout',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'studio-docs-'));
 try{
  await installRuntime(fileURLToPath(new URL('.',import.meta.url)),dir);
  const mod=await import(pathToFileURL(join(dir,'video-library.mjs')).href);
  expect(mod.libraryPage({kind:'skill'}).total).toBe(36);
 }finally{await rm(dir,{recursive:true,force:true})}
});

it('uses Studio judgements with verified sources, never raw excerpts, on both paths',async()=>{
 for(const source of ['mcp','pd']){
  const {video_references:{refs}}=await call(source,{intent:'카메라 무브',role:'director'});
  expect(refs[0]).toMatchObject({skill:'camera',decision:expect.stringContaining('push'),skip_when:expect.stringContaining('오빗'),check:expect.stringContaining('도착')});
  expect(refs[0]).not.toHaveProperty('excerpt');
 }
});
it('selects a bounded comparison for general edits and ignores unavailable skills',()=>{
 const clips=[{id:'close',durationMs:2000,zoom:2,cues:[],camera:{kind:'push'}}];
 const {refs}=libraryBrief('스트리머 하이라이트 재편집',[{id:'cuts'},{id:'reaction'},{id:'camera',left_out:true}],clips).video_references;
 expect(refs.map(r=>r.skill)).toEqual(['reaction','cuts']);
 expect(refs[0].evidence[0]).toMatchObject({clip_id:'close',move:'push'});
 expect(libraryBrief('재편집',[])).toEqual({});
 expect(libraryBrief('반복',[{id:'cuts'}]).video_references.refs[0].related).toContain('speech_rough_cut');
});
it('distinguishes space for reading from adjacent cues without forwarding dialogue or changing the cut',()=>{
 const cue=(startMs,endMs)=>({startMs,endMs,text:'private'});
 const clips=[{id:'a',durationMs:3000,rate:2,cues:[cue(0,400),cue(400,900)]}];
 const before=structuredClone(clips);
 const {refs}=libraryBrief('자막',[{id:'typography'}],clips).video_references;
 expect(refs[0].evidence.map(e=>[e.cue_index,e.fits,e.visible_ms])).toEqual([[1,true,500],[0,false,400]]);
 expect(JSON.stringify(refs)).not.toContain('private');
 expect(clips).toEqual(before);
});
