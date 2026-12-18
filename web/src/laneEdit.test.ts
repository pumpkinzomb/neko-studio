import {expect,it} from 'vitest';
import {activeLanes,place,setLane} from './laneEdit';
import type {Draft} from './manualModel';
const base:Draft={version:1,heading:'',clips:['a','b','c'].map((id,i)=>({
  id,name:id,startMs:0,durationMs:i===2?1000:5000,path:'uploads/a.mp4',fit:true,focusX:.5,cues:[],
}))};
const source={path:'uploads/b.mp4',sourceMs:2300};
const a=place(base,source,2,1000);
if(typeof a==='string')throw Error(a);
it('moves with source trim, no duplicate, no changes to the original draft',()=>{
 const b=place(a.draft,{id:'a',lane:2},3,6100);
 if(typeof b==='string')throw Error(b);
 expect(b.draft.clips[0].inserts).toEqual([]);
 expect(b.draft.clips[1].inserts).toEqual([{...a.item,lane:3,at:1100}]);
 expect(a.draft.clips[0].inserts).toEqual([a.item]);
 expect(place(b.draft,{id:'b',lane:3},3,7100)).toMatchObject({ms:7000});
});
it('refuses collisions, short destinations and unsupported inputs',()=>{
 expect(place(a.draft,source,2,3200)).toBe('occupied');
 expect(place(a.draft,{id:'a',lane:2},3,10500)).toBe('short');
 expect(place(a.draft,{path:'uploads/a.exe'},3,0)).toBe('invalid');
});
it('supports legacy drafts and removing or restoring a row independently',()=>{
 const b=setLane(a.draft,2,false);
 expect(activeLanes(base)).toEqual([3,2]);
 expect(activeLanes(b)).toEqual([3]);
 expect(b.clips[0].inserts).toEqual([]);
 expect(place(b,source,2,0)).toBe('invalid');
 expect(activeLanes(setLane(b,2,true))).toEqual([3,2]);
});
it('moves the grabbed overlay across cuts without restarting the source',()=>{
 const r=place(a.draft,{id:'a',lane:2,slot:0},2,4000);
 if(typeof r==='string')throw Error(r);
 expect(r.draft.clips[0].inserts).toMatchObject([{at:4000,duration:1000,sourceMs:2300}]);
 expect(r.draft.clips[1].inserts).toMatchObject([{at:0,duration:2000,sourceMs:3300}]);
});
