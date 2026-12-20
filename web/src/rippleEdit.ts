import {arrangement,type Draft} from './manualModel';
import {tracks} from './tracks';

// For a main-track trim, removal or insertion at index. Independent media is never silently cut.
// The shift includes any change to the overlap at both joins.
export function rippleEdit(prev:Draft,next:Draft,index:number){
 const before=arrangement(prev.clips),after=arrangement(next.clips);
 const delta=after.total-before.total;
 if(!delta||!prev.clips[index])return next;
 const old=prev.clips[index],now=next.clips[index];
 const inTrim=now?.id===old.id&&old.startMs!==now.startMs;
 const anchor=next.clips.length>prev.clips.length?before.starts[index]:inTrim?before.starts[index]+Math.max(0,now.startMs-old.startMs):
   before.starts[index+1]??before.total;
 const locked=new Set(tracks(prev).filter(t=>t.locked).map(t=>t.id));
 const overlays=next.overlays?.map(v=>v.at>=anchor&&!locked.has(v.lane)?{...v,at:v.at+delta}:v);
 const end=new Map<number,number>();
 for(const v of [...(overlays??[])].sort((a,b)=>a.at-b.at)){
   if(v.at<(end.get(v.lane)??0))return null;
   end.set(v.lane,v.at+v.duration);
 }
 const markers=next.markers?.map(m=>m.at>=anchor?{...m,at:Math.max(0,m.at+delta)}:m);
 return {...next,overlays,markers};
}
