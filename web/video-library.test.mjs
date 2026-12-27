import {expect,it} from 'vitest';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createProjectTools} from './project-tools.mjs';
import {createStudioMcp} from './studio-mcp.mjs';
import {libraryBrief,libraryPage} from './video-library.mjs';
import {installRuntime} from './test/installed-layout.mjs';
import {mkdir,mkdtemp,readdir,rm,writeFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=new URL('./video-library/',import.meta.url);
const winners='Liamrjohnston/winners-cut';
const winnerFiles=['LICENSE','SKILL.md','templates/image-prompt.md','templates/reference-sheets.md',
 'templates/scene-map.md','templates/story-brief.md','templates/video-prompt.md'];
const tools=createProjectTools({readProjects:async()=>({sessions:[{sessionId:'p',projectName:'test'}]}),
 stores:{edits:()=>({read:async()=>({revision:0,data:{clips:[]}})}),pdMemory:()=>({recall:async()=>[]})}});
const call=(source,args)=>tools.call('skills_resolve',{project_id:'p',intent:'영상관리',...args},{source});
it('pins upstream text and licenses and pages every indexed item',async()=>{
 const repos=JSON.parse(readFileSync(new URL('sources.json',root),'utf8'));
 expect(repos.length).toBe(9);
 const added=repos.find(r=>r.repo===winners);
 const commit='2a601a05b97c06f8ab76778ce59a6624857c1339';
 expect(added).toMatchObject({commit,author:'Liam Johnston',license:'MIT',source:`https://github.com/${winners}/tree/${commit}`});
 expect(added.files.map(([path])=>path)).toEqual(winnerFiles);
 const onDisk=await readdir(new URL(winners+'/',root),{recursive:true,withFileTypes:true});
 const pinnedDir=fileURLToPath(new URL(winners+'/',root));
 expect(onDisk.filter(entry=>!entry.isDirectory()).map(entry=>join(entry.parentPath,entry.name).slice(pinnedDir.length)).sort()).toEqual(winnerFiles);
 for(const r of repos){
  expect(r.commit).toMatch(/^[a-f0-9]{40}$/);
  expect(r.files.some(([p])=>p==='LICENSE')).toBe(true);
  for(const [path,hash] of r.files){
   expect(path).toMatch(/(LICENSE|\.md)$/);
   expect(createHash('sha256').update(readFileSync(new URL(r.repo+'/'+path,root))).digest('hex')).toBe(hash);
  }
 }
 for(const [kind,count] of Object.entries({skill:37,shot:124,reference:113})){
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
  expect(mod.libraryPage({kind:'skill'}).total).toBe(37);
  expect(mod.libraryPage({query:'winners-cut'}).total).toBe(6);
 }finally{await rm(dir,{recursive:true,force:true})}
});

it('routes only applicable Winners Cut criteria through MCP without editing or learning',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'studio-reference-mcp-'));
 try{
  await mkdir(join(dir,'.vimax'));
  await writeFile(join(dir,'.vimax','sessions.json'),JSON.stringify({sessions:{p:{session_id:'p',project_name:'test'}}}));
  const data={version:1,heading:'Cut',clips:[
   {id:'a',path:'uploads/a.mp4',startMs:0,durationMs:1000,cues:[]},
   {id:'b',path:'uploads/b.mp4',startMs:0,durationMs:1000,cues:[]}
  ]};
  const stores={edits:()=>({read:()=>({revision:1,data})})};
  const url=new URL('http://studio.test/mcp');
  const mcp=createStudioMcp({storesFor:()=>stores,workHome:()=>dir,secretKey:Buffer.alloc(32),
   auth:{verifyAccess:async()=>({status:'ok',grant:{id:'test',resource:url.href,accountId:'test',scopes:['read']}})}});
  const invoke=async(name,args)=>{
   const body=Buffer.from(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:{project_id:'p',...args}}}));
   const req=Readable.from([body]);
   Object.assign(req,{method:'POST',headers:{authorization:'Bearer fake','content-type':'application/json'}});
   let result;
   await mcp.handlePublic(req,{writeHead:status=>expect(status).toBe(200),end:body=>{result=JSON.parse(body).result}},url);
   return result.structuredContent;
  };
  const resolve=args=>invoke('skills_resolve',args);
  const refs=result=>result.video_references.refs;
  const planning=await resolve({role:'writer',intent:'기획 가설과 대안 오프닝',starting_point:'idea'});
  expect(refs(planning)[0]).toMatchObject({skill:'planning',id:winners+'/templates/story-brief.md',decision:expect.stringContaining('반례')});
  const repair={intent:'기존 편집의 단일 결함 수정과 장면 연속성 재검증',starting_point:'partial_edit'};
  const edit=await resolve(repair);
  expect(refs(edit)).toEqual([
   expect.objectContaining({decision:expect.stringContaining('보존할'),check:expect.stringContaining('실패·채택')}),
   expect.objectContaining({decision:expect.stringContaining('손·소품·시선·빛·소리'),skip_when:expect.stringContaining('의도적 점프')})
  ]);
  expect(edit).not.toHaveProperty('experience');
  expect(JSON.stringify(refs(edit))).not.toMatch(/approve|higgsfield|one authorization/i);
  const review=await invoke('timeline_read',{review_role:'editor',review_query:'장면 연속성'});
  expect(review.review_brief).toMatchObject({read_only:true,revision:1,video_references:{refs:[
   expect.objectContaining({id:winners+'/templates/scene-map.md',skill:'cuts'})
  ]}});
  const visual=await resolve({role:'art_director',intent:'레퍼런스 역할과 정체성 참조'});
  expect(refs(visual)[0].decision).toContain('구도(거리·배치), 스타일(색·빛·질감), 정체성');
  const timing={role:'director',intent:'샷 타이밍과 시간별 동작·카메라·대사'};
  expect(refs(await resolve({...timing,starting_point:'script'}))[0].decision).toContain('새 샷의 시간 구간');
  expect(refs(await resolve({...timing,starting_point:'partial_edit'}))[0].decision).toContain('현재 컷의 출력 시간');
  expect(await resolve({...repair,blind_source:true})).not.toHaveProperty('video_references');
  expect(await resolve({...repair,role:'sound'})).not.toHaveProperty('video_references');
  expect(await resolve({...repair,library:{id:winners+'/SKILL.md'},blind_source:true})).toMatchObject({status:'forbidden'});
  const source=await resolve({intent:'공개 자료실',library:{id:winners+'/SKILL.md'}});
  expect(source).toMatchObject({status:'ok',document:{id:winners+'/SKILL.md',author:'Liam Johnston'}});
  expect(source.note).toContain('approve costs');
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
