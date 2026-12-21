import {expect,it} from 'vitest';
import {tracks,timelineRows,addRow,patchRow,orderRow,removeRow,outputItems,lockedChange} from './tracks';
import {place} from './laneEdit';
import type {Draft} from './manualModel';
const base:Draft={version:1,heading:'',clips:[{id:'a',name:'a',startMs:0,durationMs:8000,path:'uploads/a.mp4',fit:true,focusX:.5,cues:[]}]};
it('folds unused V3/V2 without overwriting explicit preferences, drop targets or content',()=>{
 const folded=(d:Draft,hover?:number)=>timelineRows(d,false,hover).filter(t=>t.collapsed).map(t=>t.id);
 expect(folded(base)).toEqual([3,2]);
 expect(folded(base,2)).toEqual([3]);
 expect(folded(patchRow(base,3,{collapsed:false}))).toEqual([2]);
 expect(folded(patchRow(base,3,{collapsed:true}),3)).toEqual([3,2]);
 const placed=place(base,{path:'uploads/a.mp4'},2,0);
 if(typeof placed==='string')throw Error(placed);
 expect(folded(placed.draft)).toEqual([3]);
 expect(folded(addRow(base,'visual',false))).toEqual([3,2]);
 expect(tracks(base).every(t=>t.collapsed===undefined)).toBe(true);
});
function insert(d:Draft,path:string,at:number){
 const result=place(d,{path:'uploads/'+path},4,at);
 if(typeof result==='string')throw Error(result);
 return result.draft;
}
it('preserves legacy tracks and accepts nonoverlapping pictures and video',()=>{
 expect(tracks(base).map(r=>r.id)).toEqual([3,2]);
 const d=insert(insert(addRow(base,'visual',false),'a.jpg',0),'b.mp4',3100);
 expect(outputItems(d).map(i=>i.kind)).toEqual(['picture','video']);
 expect(place(d,{path:'uploads/x.png'},4,100)).toBe('occupied');
 expect(outputItems(patchRow(d,4,{hidden:true}))).toEqual([]);
});
it('renames, duplicates and reorders by stable ID; protects locked items',()=>{
 const d=patchRow(insert(addRow(base,'visual',true),'a.png',0),4,{name:'포스터'});
 const dup=addRow(d,'visual',true,tracks(d)[0]);
 expect(outputItems(dup).map(i=>i.lane)).toEqual([4,5]);
 expect(outputItems(orderRow(dup,4,5)).map(i=>i.lane)).toEqual([5,4]);
 expect(outputItems(removeRow(dup,5))).toEqual(outputItems(d));
 const locked=patchRow(d,4,{locked:true});
 expect(removeRow(locked,4)).toBe(locked);
 expect(lockedChange(locked,{...locked,clips:base.clips})).toBe(true);
});
