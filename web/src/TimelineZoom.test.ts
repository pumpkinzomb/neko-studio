import {it,expect} from 'vitest';
import {frameStep} from './TimelineZoom';
it('steps on the 30 fps output grid without accumulating rounding errors',()=>{
 let n=0;for(let i=0;i<30;i++)n=frameStep(n,1,90000);
 expect(n).toBe(1000);expect(frameStep(15000,1,90000)).toBe(15033);
 expect(frameStep(15033,-1,90000)).toBe(15000);
});
it('clamps frame and ten-frame seeks to the edit',()=>{
 expect(frameStep(4,-1,1500)).toBe(0);expect(frameStep(1450,10,1500)).toBe(1500);
});
it('advances one second at every selectable frame rate',()=>{
 for(const fps of [24,25,30,50,60]){
  let ms=0;
  for(let i=0;i<fps;i++)ms=frameStep(ms,1,10000,fps);
  expect(ms).toBe(1000);
 }
});
import {wheelScale,zoomOffset} from './TimelineZoom';
it('zooms under the pointer without moving the time under it',()=>{
 const before=7.5,after=wheelScale(before,-80,false);
 expect(after).toBeGreaterThan(before);
 const left=zoomOffset(410,125,after/before);
 expect((left+125)/after).toBeCloseTo((410+125)/before);
 expect(wheelScale(after,80,false)).toBeCloseTo(before);
 expect(wheelScale(64,-100,true)).toBe(64);
 expect(wheelScale(1,100,false)).toBe(1);
});
