import {expect,it} from 'vitest';
import {localPaths,localId} from './localMedia';
import {checkTimeline,applyTimeline} from '../timeline.mjs';
const clip={id:'c1',name:'clip',path:'local/test.mp4',startMs:0,durationMs:3000,fit:false,focusX:.5,cues:[]};
const draft={version:1 as const,heading:'A',clips:[clip]};
it('identifies reselected bytes, not filenames',async()=>{
  const path=(name:string,data:string)=>localId(new File([data],name));
  expect(await path('x.mp4','abc')).toEqual(await path('y.mp4','abc'));
  expect(await path('x.mp4','abc')).not.toEqual(await path('x.mp4','abd'));
  await expect(path('x.exe','abc')).rejects.toThrow();
});
it('collects local overlays and main files without attaching media to metadata',()=>{
  expect(localPaths({...draft,overlays:[{path:'local/track.wav'} as never]})).toEqual(['local/test.mp4','local/track.wav']);
  expect(checkTimeline(draft)).toEqual(draft);
  for(const path of ['../file','uploads/../secret','file:///file','blob:test','/etc/test'])
    expect(()=>checkTimeline({...draft,clips:[{...clip,path}]})).toThrow();
  expect(()=>checkTimeline({...draft,url:'blob:file'})).toThrow();
});
it('keeps original edits immutable and refuses invalid focus',()=>{
  expect(applyTimeline(draft,{type:'title',text:'B'}).heading).toEqual('B');
  expect(draft.heading).toBe('A');
  expect(()=>applyTimeline(draft,{type:'focus',x:2,clipId:'c1'})).toThrow();
});

import {connectFile} from './localMedia';
import {droppedHandles,filesWithHandles} from './localLinks';
it('relink accepts only missing content and never imports a similarly named export',async()=>{
  const source=new File(['original'],'A.mp4');
  const expected=new Set([await localId(source)]);
  expect(await connectFile(new File(['export'],'A.mp4'),expected)).toBeUndefined();
  const match=await connectFile(new File(['original'],'renamed.mp4'),expected);
  expect(match?.path).toBe(await localId(source));
  if(match)URL.revokeObjectURL(match.url);
});
it('preserves file drops when browser handles are unavailable',async()=>{
  const file=new File(['media'],'test.mp4');
  for(const items of [[],[{getAsFile:()=>file,getAsFileSystemHandle(){throw Error('unsupported')}}]]){
    const data={items,files:[file]} as unknown as DataTransfer;
    expect(await filesWithHandles(droppedHandles(data))).toEqual([file]);
  }
});
