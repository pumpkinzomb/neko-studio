import {expect,it} from 'vitest';
import {posterWindow} from './useClipPosters';

it('follows visible cuts when scrolling away from the playhead',()=>{
  const starts=Array.from({length:51},(_,i)=>1000*i);
  expect(posterWindow(starts,0,41000,45000)).toEqual([35,51]);
  expect(posterWindow(starts,0,0,51000)).toEqual([0,51]);
  expect(posterWindow([],0,0,0)).toEqual([0,0]);
});
it('bounds a very long timeline without losing the visible selection',()=>{
  const starts=Array.from({length:5000},(_,i)=>1000*i);
  for(const i of [0,500,4999]){
    const [a,b]=posterWindow(starts,i,0,5000000);
    expect(b-a).toBeLessThanOrEqual(96);
    expect(a<=i&&i<b).toBe(true);
  }
});
