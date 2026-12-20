import {expect,it} from 'vitest';
import {rippleEdit} from './rippleEdit';
import {arrangement,type Draft} from './manualModel';
import {trimTo,snapPoints} from './trimModel';
import {checkTimeline,applyTimeline} from '../timeline.mjs';

const base:Draft={version:1,heading:'',clips:['a','b','c'].map(id=>({
 id,name:id,path:'uploads/test.mp4',durationMs:3000,startMs:500,fit:true,focusX:.5,cues:[]})),
 tracks:[2,3].map(id=>({id,name:'lane',type:'visual',role:'overlay',locked:id===3})),
 overlays:[2,3].map(lane=>({lane,at:6500,duration:800,sourceMs:30,path:'uploads/test.mp4',x:50,y:50,size:100,opacity:100})),
 markers:[{at:6633,label:'beat',color:2,id:'hit'}]};
it('respects both overlaps on delete, leaving locked rows and original data untouched',()=>{
 const prev=structuredClone(base);
 prev.clips[0].join={to:'b',type:'dissolve',durationMs:500};
 prev.clips[1].join={to:'c',type:'black',durationMs:300};
 const next={...prev,clips:[prev.clips[0],prev.clips[2]]};
 expect(arrangement(prev.clips).total).toBe(8200);
 const result=rippleEdit(prev,next,1)!;
 expect(result.overlays?.map(v=>v.at)).toEqual([4300,6500]);
 expect(result.markers?.[0].at).toBe(4433);
 expect(prev.overlays?.[0].at).toBe(6500);
});
it('shifts on in/out trim and extension with no drift to media source offsets',()=>{
 for(const [edge,ms,expected] of [['in',3500,6000],['out',5000,5500],['out',7000,7500]] as const){
  const next=trimTo(base,{track:1,index:1,edge},ms)!.draft;
  expect(rippleEdit(base,next,1)?.overlays?.[0]).toMatchObject({at:expected,sourceMs:30});
 }
});
it('blocks an overlap instead of overwriting a stationary clip',()=>{
 const d=structuredClone(base);
 d.overlays!.push({...d.overlays![0],at:2800});
 expect(rippleEdit(d,{...d,clips:d.clips.slice(1)},0)).toBeNull();
});
it('keeps markers in sync on MCP edits, validates IDs and includes snap targets',()=>{
 expect(applyTimeline(base,{type:'title',text:'x'}).markers).toEqual(base.markers);
 expect(snapPoints(base,0)).toContain(6633);
 expect(()=>checkTimeline({...base,markers:[...base.markers!,...base.markers!]})).toThrow();
 expect(()=>checkTimeline({...base,markers:[{...base.markers![0],at:-1}]})).toThrow();
});
it('inserts before the selected cut and keeps earlier markers and locked media in place',()=>{
 const prev={...base,markers:[{at:5999,label:'before',color:2,id:'before'},...base.markers!]};
 const next=applyTimeline(prev,{type:'clipAdd',index:2,clip:{...base.clips[0],id:'new'}});
 const result=rippleEdit(prev,next,2)!;
 expect(result.markers?.map(m=>m.at)).toEqual([5999,9633]);
 expect(result.overlays?.map(v=>v.at)).toEqual([9500,6500]);
});
