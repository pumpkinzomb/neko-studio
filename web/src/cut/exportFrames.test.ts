import {expect,it} from 'vitest';
import {previewTimes} from './exportFrames';
it('samples inside both long and subsecond shots without crossing a cut',()=>{
  expect(previewTimes([{startMs:0,endMs:20000},{startMs:20000,endMs:20300}])).toEqual([1.2,20.15]);
  expect(previewTimes([])).toEqual([]);
});
