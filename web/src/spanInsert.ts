import {rebaseKeys} from './keyframes';
import {arrangement,type Draft} from './manualModel';
import type {Insert} from './videoLayers';

// The timeline has a single clock; the renderer and inspector store source offsets per scene.
export function spanInsert(d:Draft,old:Insert,item:Insert,start:number){
 const {starts,total}=arrangement(d.clips);
 const end=start+item.duration;
 if(start<0||end>total||end<=start)return;
 const clips=d.clips.slice();
 for(let i=0;i<clips.length;i++){
   const c=clips[i],a=Math.max(start,starts[i]),b=Math.min(end,starts[i+1]??total);
   if(a>=b&&!c.inserts?.includes(old))continue;
   const inserts=(c.inserts??[]).filter(v=>v!==old);
   if(a<b){
     const at=a-starts[i],duration=b-a;
     if(inserts.some(v=>v.lane===item.lane&&v.at<at+duration&&v.at+v.duration>at))return;
     const piece={...rebaseKeys(item,a-start),at,duration,sourceMs:item.sourceMs+Math.round((a-start)*(item.rate??1))};
     const slot=c.inserts?.indexOf(old)??-1;
     inserts.splice(slot<0?inserts.length:slot,0,piece);
   }
   clips[i]={...c,inserts};
 }
 return {...d,clips};
}
