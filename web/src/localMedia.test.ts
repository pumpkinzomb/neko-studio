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
