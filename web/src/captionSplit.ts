import type {Caption} from './captionDirection';
import {MAX_CUES} from '../timeline.mjs';

const width=(s:string)=>Array.from(s).reduce((n,c)=>n+(c===' '?.32:c.charCodeAt(0)<128?.55:1),0);
function slice(q:Caption,from:number,to:number,startMs:number,endMs:number):Caption{
 const text=Array.from(q.text).slice(from,to).join('');
 const marks=q.typography?.marks;
 const runs=marks?.text===q.text?marks.runs.filter(r=>r.to>from&&r.from<to)
  .map(r=>({...r,from:Math.max(0,r.from-from),to:Math.min(to,r.to)-from})):[];
 return {...q,text,startMs,endMs,reaction:from?undefined:q.reaction,
  typography:q.typography&&{...q.typography,marks:runs.length?{text,runs}:undefined}};
}

// Energy bins are 100 ms in source time. Only trust a dip relative to both neighbours.
export function splitScene(cues:Caption[],offset=0,energy:number[]=[],eligible:(index:number)=>boolean=()=>true,rate=1){
 let budget=MAX_CUES-cues.length,pauses=0;
 const changes:{index:number;original:string;parts:Caption[]}[]=[];
 function split(q:Caption,depth=0):Caption[]{
  const span=q.endMs-q.startMs;
  if(budget<=0||depth>=6||q.styleLocked||span<1700||/[\r\n]/.test(q.text)||width(q.text)<=16)return [q];
  let best:{from:number;to:number;ms:number;cost:number;dip:boolean}|undefined;
  for(const m of q.text.matchAll(/\s+/gu)){
   const a=q.text.slice(0,m.index),b=q.text.slice(m.index!+m[0].length);
   const left=width(a),right=width(b);
   if(Math.min(left,right)<3)continue;
   const ratio=left/(left+right);
   const ideal=q.startMs+span*ratio;
   const lo=Math.max(q.startMs+850,ideal-250),hi=Math.min(q.endMs-850,ideal+250);
   if(lo>hi)continue;
   let ms=Math.round(Math.min(hi,Math.max(lo,ideal))),dip=false;
   let cost=Math.abs(ratio-.5)*4;
   if(/[.!?…,。！？]$/.test(a))cost-=.7;
   else if(/(요|다|지만|는데|니까|면서|고|면)$/.test(a))cost-=.34;
   if(/^(수|것|게|때|줄|등|뿐|중|걸|좀|거)(\s|$)/.test(b))cost+=1.4;
   for(let i=Math.max(2,Math.ceil((offset+lo*rate-50)/100));i+2<energy.length&&100*i+50<=offset+hi*rate;i++){
    const t=Math.round((100*i+50-offset)/rate);
    if(energy[i]<.55*Math.min(energy[i-2],energy[i+2])&&(!dip||Math.abs(t-ideal)<Math.abs(ms-ideal))){
     ms=t;dip=true;
    }
   }
   if(dip)cost-=.35;
   if(!best||cost<best.cost)best={cost,ms,dip,from:Array.from(a).length,to:Array.from(a+m[0]).length};
  }
  if(!best)return [q];
  budget--;if(best.dip)pauses++;
  return [...split(slice(q,0,best.from,q.startMs,best.ms),depth+1),
          ...split(slice(q,best.to,Array.from(q.text).length,best.ms,q.endMs),depth+1)];
 }
 const next=cues.flatMap((q,index)=>{
  if(!eligible(index))return [q];
  const parts=split(q);
  if(parts.length>1)changes.push({index,original:q.text,parts});
  return parts;
 });
 return {next,changes,pauses};
}
