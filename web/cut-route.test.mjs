import {expect,it} from 'vitest';
import {validateCut} from './cut-route.mjs';
const shot={path:'production/vimax/scene_0/shots/1/video.mp4',startMs:0,durationMs:1000,cues:[{text:'빛',startMs:0,endMs:700}]};
const edit={sessionId:'test-1',portrait:true,preview:false,shots:[shot,shot],transitions:[{type:'black',durationMs:500}]};
it('accepts adjacent cuts and validated captions',()=>expect(validateCut(edit)).toBe(true));
it('rejects invalid sources and empty captions',()=>{
  for(const path of ['../video.mp4','uploads/../a.mp4','uploads/x\\y.mp4','https://example.com/a.mp4','.env'])
    expect(validateCut({...edit,shots:[{...shot,path},shot]})).toBe(false);
  expect(validateCut({...edit,shots:[{...shot,cues:[{startMs:0,endMs:500,text:' '}]},shot]})).toBe(false);
});
it('requires one bounded transition per join',()=>{
  for(const transitions of [[],[{type:'black',durationMs:501}],[{type:'cut',durationMs:10}],[{type:'other',durationMs:100}]])
    expect(validateCut({...edit,transitions})).toBe(false);
});
it('allows only supported export profiles',()=>{
  expect(validateCut({...edit,look:{output:{resolution:2160,fps:60,quality:'high'}}})).toBe(true);
  for(const option of [{resolution:480},{resolution:'1080'},{fps:0},{fps:29.97},{fps:null},{quality:'unknown'}])
    expect(validateCut({...edit,look:{output:option}})).toBe(false);
});
