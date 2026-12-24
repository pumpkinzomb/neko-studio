import {expect,it} from 'vitest';
import {mkdtemp,rm,mkdir,writeFile,utimes} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createProjectTools} from './project-tools.mjs';

it('keeps board decisions scoped, versioned and independent of thumbnail layers',async()=>{
 const home=await mkdtemp(path.join(tmpdir(),'visual-board-'));
 try{
  const root=path.join(home,'.working_dir','p1');
  const add=async name=>{
   const file=path.join(root,name);
   await mkdir(path.dirname(file),{recursive:true});
   await writeFile(file,'fixture');
   return file;
  };
  const image=await add('idea2video/character_portraits/0_A/turnaround.png');
  await add('idea2video/reference_assets/prop/clock.jpg');
  await add('idea2video/reference_assets/background/bg.png');
  await add('script2video/scene_2/shots/3/first_frame_candidates/candidate_0.png');
  await add('uploads/mood.png');
  await add('uploads/audio.mp3');
  const tools=createProjectTools({home,stores:{edits:()=>({read:async()=>({revision:0,data:{clips:[{path:'idea2video/character_portraits/0_A/turnaround.png'}],overlays:[{path:'uploads/audio.mp3'}]}})})},readProjects:async()=>({sessions:[{sessionId:'p1'}]})});
  const call=(name,args={},source='mcp',scopes=['read','edit'])=>tools.call(name,{project_id:'p1',...args},{projects:['p1'],scopes,source});
  const read=()=>call('visual_board_read');
  const b=await read();
  expect(b.items.map(i=>i.category).sort()).toEqual(['character','keyframe','location','prop','reference']);
  expect(b.items.find(i=>i.shot)).toMatchObject({scene:'2',shot:'3'});
  expect(JSON.stringify(b)).not.toContain('/api/artifact');
  const {mediaId,updatedAt}=b.items.find(i=>i.category==='character');
  const choice={revision:0,mediaId,updatedAt,category:'character',decision:'adopted'};
  const save='visual_board_update';
  expect((await call(save,choice,'mcp',['read'])).status).toBe('forbidden');
  expect((await call(save,{...choice,project_id:'p2'})).status).toBe('not_found');
  expect((await Promise.all([call(save,choice),call(save,choice)])).map(x=>x.status).sort()).toEqual(['conflict','saved']);
  const view=await call('visual_board_read',{decision:'adopted'},'studio');
  expect(view.items).toHaveLength(1);
  expect(view.uses[view.items[0].url]).toEqual({clip:1,layer:0,thumbnail:0});
  expect(Object.values(view.uses)).toContainEqual({clip:0,layer:1,thumbnail:0});
  expect(b.uses).toBeUndefined();
  expect(view.items[0].url).toContain('session=p1');
  expect((await call('thumbnail_read')).revision).toBe(0);
  expect((await call('thumbnail_save',{revision:0,layers:[]})).status).toBe('saved');
  expect((await read()).revision).toBe(1);
  await utimes(image,123,123);
  expect((await read()).items.find(i=>i.mediaId===mediaId).decision).toBe('pending');
  expect((await call(save,{...choice,revision:1})).status).toBe('conflict');
 }finally{await rm(home,{recursive:true,force:true})}
});
