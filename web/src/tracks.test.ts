import {expect,it} from 'vitest';
import {tracks,timelineRows,addRow,patchRow,orderRow,removeRow,outputItems,lockedChange,trackLabel,layerName} from './tracks';
import {checkTimeline} from '../timeline.mjs';
import {place} from './laneEdit';
import type {Draft} from './manualModel';
const base:Draft={version:1,heading:'',clips:[{id:'a',name:'a',startMs:0,durationMs:8000,path:'uploads/a.mp4',fit:true,focusX:.5,cues:[]}]};
it('starts empty and keeps explicit and occupied legacy layers',()=>{
 expect(timelineRows(base,false)).toEqual([]);
 expect(tracks(addRow(base,'visual',false)).map(t=>t.id)).toEqual([4]);
 const legacy={...base,lanes:[3,2]};
 expect(timelineRows(legacy,false).map(t=>t.id)).toEqual([3,2]);
 expect(timelineRows(legacy,true,2).filter(t=>t.collapsed).map(t=>t.id)).toEqual([3]);
 const placed=place(legacy,{path:'uploads/a.mp4'},2,0);
 if(typeof placed==='string')throw Error(placed);
 expect(tracks({...placed.draft,tracks:undefined,lanes:undefined}).map(t=>t.id)).toEqual([2]);
});
function insert(d:Draft,path:string,at:number){
 const result=place(d,{path:'uploads/'+path},4,at);
 if(typeof result==='string')throw Error(result);
 return result.draft;
}
it('preserves legacy tracks and accepts nonoverlapping pictures and video',()=>{
 expect(tracks(base)).toEqual([]);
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

it('keeps linked media singular until explicitly detached',async()=>{
 const {detachAudio,baseLayers}=await import('./tracks');
 expect(baseLayers(false).map(t=>t.name)).toEqual(['Video 1','Text 1','Audio 1']);
 const d=detachAudio({...base,overlays:[]},0,0,false);
 expect(d.clips[0].muted).toBe(true);
 expect(d.overlays).toMatchObject([{lane:4,path:'uploads/a.mp4',at:0,duration:8000,sourceMs:0}]);
 expect(detachAudio(d,0,0,false)).toBe(d);
 expect(tracks(d).map(t=>t.name)).toEqual(['Audio 2']);
 expect(base.clips[0].muted).toBeUndefined();
});

it('labels old visual and music tracks by type without changing saved names',()=>{
 const rows=tracks(addRow(addRow(base,'audio',false),'visual',false));
 rows[0].name='Visual 1';rows[1].name='Music';
 expect(trackLabel(rows[0],rows,false)).toBe('Video 2');
 expect(trackLabel(rows[1],rows,false)).toBe('Music');
 expect(trackLabel({...rows[1],collapsed:true},rows,true)).toBe('Music');
 const renamed=tracks(patchRow({...base,tracks:rows},rows[1].id,{name:'Audio 7'}));
 expect(trackLabel(renamed[1],renamed,true)).toBe('Audio 7');
 expect(rows[1].name).toBe('Music');
});

it('displays generated names for unnamed tracks accepted in saved timelines',()=>{
 const unnamed={id:9,type:'visual',role:'overlay'};
 const saved=checkTimeline({...base,tracks:[{...unnamed,id:8,name:'Video 2'},unnamed]});
 const rows=tracks(saved);
 expect(trackLabel(rows[1],rows,false)).toBe('Video 3');
 expect(trackLabel(rows[1],rows,true)).toBe('비디오 3');
 expect(rows[1]).not.toHaveProperty('name');
});

it('labels a saved text overlay without a label or source path',()=>{
 const text={lane:9,at:0,duration:1000,sourceMs:0,x:50,y:50,size:30,opacity:100};
 const saved=checkTimeline({...base,tracks:[{id:9,type:'text',name:'Text',role:'overlay'}],overlays:[text]});
 const [layer]=saved.overlays!;
 expect(layerName(layer,false)).toBe('Layer');
 expect(layerName({...layer,label:'Lower third'},false)).toBe('Lower third');
 expect(layerName({...layer,path:'uploads/cut.mp4'},false)).toBe('cut.mp4');
 expect(layer).not.toHaveProperty('label');
 expect(layer).not.toHaveProperty('path');
});

it('links sound on new video inserts and detaches once without shifting source timing',async()=>{
 const {detachInsertAudio}=await import('./tracks');
 const placed=place(addRow(base,'visual',false),{path:'uploads/b.mp4',sourceMs:310,rate:1.25},4,500);
 if(typeof placed==='string')throw Error(placed);
 expect(placed.item.sourceAudio).toBe(true);
 const v={...placed.item,gain:37};
 const d={...base,tracks:placed.draft.tracks,overlays:[v]};
 const next=detachInsertAudio(d,v,false);
 expect(next.overlays).toMatchObject([{sourceAudio:false},{lane:5,path:v.path,sourceMs:310,rate:1.25,at:500,gain:37,duration:v.duration}]);
 expect(detachInsertAudio(next,next.overlays![0],false)).toBe(next);
 expect(v.sourceAudio).toBe(true);
});
