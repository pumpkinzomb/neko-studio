import {expect,it} from 'vitest';
import {insertionPoint,offlineSources} from './mediaPlacement';
import type {Clip} from './manualModel';
it('inserts at the nearest cut for unequal shots, including the ends and empty edits',()=>{
 expect([-10,499,500,2499,2500,4100].map(t=>insertionPoint([0,1000],4000,t))).toEqual([0,0,1,1,2,2]);
 expect(insertionPoint([],0,0)).toBe(0);
});
it('shows one row per original including music, without assuming a clip name is a filename',()=>{
 const a='local/1234567890.mp4',b='local/0987654321.m4a';
 expect(offlineSources([a,b],[{path:a,name:'1 F'},{path:a,name:'2 F'}] as Clip[])).toEqual([
  {path:a,count:2,label:'12345678….mp4'},{path:b,count:0,label:'09876543….m4a'}]);
});
