import {it,expect} from 'vitest';
import {ruler,initial} from './timelineRuler';
it('positions exact frame and timecode marks at project fps',()=>{
 expect(ruler(1000,4,24,{...initial,mode:'frames'}).at(-1)?.text).toBe('24f');
 expect(ruler(1000,4,30,{...initial,mode:'tc'}).at(-1)?.text).toBe('00:00:01:00');
 expect(ruler(3000,1,30,initial)[0].text).toBe('0s');
});
it('keeps bar one pinned while zooming and handles an upbeat',()=>{
 const s={...initial,mode:'beats' as const,zero:500,meter:3};
 for(const px of [2,.1]){
  const list=ruler(5000,px,24,s);
  expect(list).toContainEqual({ms:500,text:'1.1'});
  expect(list).toContainEqual({ms:2000,text:'2.1'});
 }
 expect(ruler(3000,1,30,s)[0].text).toBe('0.3');
});
