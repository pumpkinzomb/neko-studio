import {arrangement,type Draft,type Clip} from './manualModel';
import type {Insert} from './videoLayers';

// Migrate the old scene pieces in memory only. Never combine separate timeline clips.
export function independent(d:Draft):Draft {
 if(d.overlays)return d;
 const {starts}=arrangement(d.clips);
 const overlays:Insert[]=[];
 const tails=new Map<number,{scene:number;item:Insert}>();
 const clips=d.clips.map(({inserts,...clip},i)=>{
   for(const v of inserts??[]){
     const last=tails.get(v.lane),p=last?.item;
     if(last&&p&&!p.mask&&!v.mask&&!p.keyframes&&!v.keyframes&&last.scene===i-1&&v.at===0&&p.at+p.duration===starts[i]&&
       p.rate===v.rate&&p.sourceMs+Math.round(p.duration*(p.rate??1))===v.sourceMs&&
       (['path','label','gain','x','y','size','opacity','hidden'] as const).every(k=>p[k]===v[k])){
       p.duration+=v.duration;
       last.scene=i;
     }else{
       const item={...v,at:starts[i]+v.at};
       overlays.push(item);
       tails.set(v.lane,{scene:i,item});
     }
   }
   return clip;
 });
 return {...d,clips,overlays};
}

// Reuse the editing math with a timeline-wide interval. Never persist this adapter as a scene.
export function timelineLength(d:Draft){
 return (d.overlays??[]).reduce((end,v)=>Math.max(end,v.at+v.duration),arrangement(d.clips).total);
}
export function trackView(d:Draft):Draft {
 const total=timelineLength(d);
 const interval:Clip={id:'timeline',name:'Timeline',path:'',durationMs:total,startMs:0,fit:true,focusX:.5,cues:[],inserts:d.overlays??[]};
 return {...d,clips:[interval]};
}
export function applyTrackView(d:Draft,view:Draft):Draft {
 return {...d,tracks:view.tracks,nextTrack:view.nextTrack,lanes:view.lanes,overlays:view.clips[0].inserts??[]};
}
