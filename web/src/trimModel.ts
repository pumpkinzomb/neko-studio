import {rebaseKeys} from './keyframes';
import {spanInsert} from './spanInsert';
import {tracks,canPlace,isStill} from './tracks';
import {arrangement,sliceScene,type Draft} from './manualModel';

export type Track=number;
export type Edge='in'|'out';
export type Target={index:number;track:Track;slot?:number;edge:Edge};
const clamp=(x:number,low:number,high:number)=>Math.max(low,Math.min(x,high));

export function snapPoints(d:Draft,playhead:number,exclude?:{id:string;lane:number}){
 const {starts,total}=arrangement(d.clips);
 const points=new Set([0,total,Math.round(playhead),...starts,...(d.markers??[]).map(m=>m.at)]);
 d.clips.forEach((clip,i)=>{
  const add=(a:number,b:number)=>{points.add(starts[i]+a);points.add(starts[i]+b)};
  clip.inserts?.forEach(v=>{if(!v.hidden&&!(exclude?.id===clip.id&&exclude.lane===v.lane)){
    add(v.at,v.at+v.duration);
    for(const k of v.keyframes??[])if(k.ms>=0&&k.ms<v.duration)points.add(starts[i]+v.at+k.ms);
  }});
  clip.cues.forEach(q=>add(q.startMs,q.endMs));
  clip.fx?.forEach(f=>add(f.at,f.at+f.duration));
 });
 return [...points];
}

export function trimBounds(d:Draft,{index:i,track,edge,slot}:Target){
 const {starts,transitions,total}=arrangement(d.clips);
 const c=d.clips[i],v=slot===undefined?c.inserts?.find(x=>x.lane===track):c.inserts?.[slot];
 if(tracks(d).some(t=>t.id===track&&t.locked))return;
 if(track!==1&&!v)return;
 const tail=transitions[i]?.durationMs??0;
 const start=starts[i]+(v?.at??0);
 const length=v?.duration??c.durationMs;
 const out=start+length-(v?0:tail);
 const min=v?Math.min(100,v.duration):Math.max(100,2*tail,2*(transitions[i-1]?.durationMs??0));
 const source=v?Math.floor(v.sourceMs/(v.rate??1)):Math.floor(c.startMs/(c.rate??1));
 if(v&&slot!=null){
   let low=Math.max(0,d.overlays?0:out-60000,v.label||v.shape||isStill(v.path)?0:start-source);
   let high=d.overlays?total:Math.min(total,start+60000);
   d.clips.forEach((clip,j)=>clip.inserts?.forEach(other=>{
     if(other===v||other.lane!==track)return;
     const a=starts[j]+other.at,b=a+other.duration;
     if(b<=start)low=Math.max(low,b);
     if(a>=out)high=Math.min(high,a);
   }));
   return {start,out,length,min:edge==='in'?low:out-length+min,
     max:edge==='in'?out-min:high,original:edge==='in'?start:out};
 }
 const mainLimit=Math.max(length,60000);
 const before=v?(v.label||v.shape||isStill(v.path)?v.at:Math.min(v.at,source)):Math.min(mainLimit-length,source);
 const after=v?c.durationMs-v.at-length:mainLimit-length;
 return {start,out,length,min:edge==='in'?start-before:out-length+min,
   max:edge==='in'?start+Math.min(length-min,86400000-source):out+after,
   original:edge==='in'?start:out};
}

// Compute every preview from the unmodified draft, never from the previous pointer event.
export function trimTo(d:Draft,target:Target,raw:number,points:number[]=[],radius=0,fps=30){
 const bounds=trimBounds(d,target);
 if(!bounds||bounds.min>bounds.max||!Number.isFinite(raw))return;
 const {index:i,track,edge}=target;
 let snap:number|undefined;
 for(const point of points){
  if(point===bounds.original||point<bounds.min||point>bounds.max)continue;
  if(Math.abs(point-raw)<=radius&&(snap===undefined||Math.abs(point-raw)<Math.abs(snap-raw)))snap=point;
 }
 const grid=Math.round(Math.round(raw*fps/1000)*1000/fps);
 const value=clamp(snap??grid,bounds.min,bounds.max);
 const delta=value-bounds.original;
 const left=edge==='in'?delta:0,right=edge==='out'?delta:0;
 const c=d.clips[i];
 if(track!==1&&target.slot!=null){
   const v=c.inserts?.[target.slot];if(!v||v.lane!==track)return;
   const duration=v.duration-left+right;
   const next=spanInsert(d,v,{...rebaseKeys(v,left),duration,sourceMs:Math.max(0,v.sourceMs+Math.round(left*(v.rate??1)))},bounds.start+left);
   if(!next)return;
   return {draft:next,value,delta,snap,ms:edge==='in'?value:Math.max(bounds.start,value-Math.round(1000/fps)),duration};
 }
 const next=track===1?sliceScene(c,left,c.durationMs+right):{...c,inserts:c.inserts?.map((v,j)=>
    v.lane!==track||(target.slot!=null&&j!==target.slot)?v:{...rebaseKeys(v,left),at:v.at+left,sourceMs:Math.max(0,v.sourceMs+Math.round(left*(v.rate??1))),duration:v.duration-left+right})};
 if(target.slot!=null&&next.inserts&&!canPlace(c,next.inserts[target.slot],c.inserts?.[target.slot]))return;
 const clips=d.clips.map((old,j)=>j===i?next:old);
 const {starts,total}=arrangement(clips);
 const end=starts[i+1]??total;
 const seek=edge==='in'?(track===1?starts[i]:value):value-Math.round(1000/fps);
 return {draft:{...d,clips},value,delta,snap,ms:clamp(seek,starts[i],end-1),duration:bounds.length-left+right};
}

// Use the nearer of both overlay edges, without changing scene ownership or shortening a move.
export function snapMove(raw:number,length:number,low:number,high:number,points:number[],radius:number){
 const origin=clamp(raw,low,Math.max(low,high-length));
 let distance=Infinity,ms=origin;
 for(const p of points){
   for(const edge of [p,p-length]){
     const d=Math.abs(edge-origin);
     if(edge>=low&&edge+length<=high&&d<=radius&&d<distance){ms=edge;distance=d}
   }
 }
 return {ms,snapped:Number.isFinite(distance)};
}
