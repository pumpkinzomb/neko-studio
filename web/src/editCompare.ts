import type {Clip,Draft} from './manualModel';
import {checkTimeline} from '../timeline.mjs';

export function stable(x:unknown):string|undefined{
 return JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
   Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
}
export type Side='local'|'remote';
export type Delta={id:string;clip?:string;cue?:number;field:string;local:unknown;remote:unknown;auto?:Side;kind:'add'|'remove'|'change'|'conflict'};
type Node=Record<string,unknown>;
const keys=(a:object,b:object)=>[...new Set([...Object.keys(a),...Object.keys(b)])];
const map=(d?:Draft)=>new Map(d?.clips.map(c=>[c.id,c]));
const cueKeys=(c:Clip)=>c.cues.map(q=>q.startMs+':'+q.endMs).join(',');
const eq=(a:unknown,b:unknown)=>stable(a)===stable(b);
export function compareEdits(local:Draft,remote:Draft,base?:Draft){
 const a=map(local),b=map(remote),origin=map(base);
 const changes:Delta[]=[];
 function add(field:string,x:unknown,y:unknown,z:unknown,clip?:string,cue?:number,known=!!base){
   if(eq(x,y))return;
   const auto=known?(eq(x,z)?'remote':eq(y,z)?'local':undefined):undefined;
   const kind=!auto?'conflict':x===undefined?'add':y===undefined?'remove':'change';
   changes.push({field,id:JSON.stringify([clip,cue,field]),clip,cue,local:x,remote:y,auto,kind});
 }
 function fields(x:Node,y:Node,z:Node|undefined,skip:string[],clip?:string,cue?:number){
   for(const k of keys(x,y))if(!skip.includes(k))add(k,x[k],y[k],z?.[k],clip,cue,!!z);
 }
 fields(local,remote,base,['clips']);
 const common=(d:Draft)=>d.clips.filter(c=>a.has(c.id)&&b.has(c.id)).map(c=>c.id);
 const order=common(local);
 add('$order',order,common(remote),base&&common(base));
 for(const id of new Set([...a.keys(),...b.keys()])){
   const x=a.get(id),y=b.get(id),z=origin.get(id);
   if(!x||!y){add('$clip',x,y,z,id);continue}
   fields(x,y,z,['id','cues'],id);
   // Legacy cues lack stable IDs: changed boundaries or counts are one atomic list.
   if(cueKeys(x)!==cueKeys(y)||z&&cueKeys(x)!==cueKeys(z)){
     add('cues',x.cues,y.cues,z?.cues,id);continue;
   }
   x.cues.forEach((q,i)=>fields(q,y.cues[i],z?.cues[i],[],id,i));
 }
 return changes;
}
export function combineEdits(local:Draft,remote:Draft,changes:Delta[],choices:Record<string,Side>){
 const result=structuredClone(local),target=map(result);
 let order=local.clips.map(c=>c.id);
 let byServer=false;
 for(const d of changes){
   const side=choices[d.id]??d.auto;
   if(!side)throw Error('unresolved');
   if(side==='local')continue;
   const value=structuredClone(d.remote);
   if(d.field==='$order'){byServer=true;continue}
   if(d.field==='$clip'&&d.clip){
     if(value)target.set(d.clip,value as Clip);else target.delete(d.clip);
     continue;
   }
   const c=d.clip?target.get(d.clip):undefined;
   const obj:Node=c?(d.cue===undefined?c:c.cues[d.cue]):result;
   if(value===undefined)delete obj[d.field];
   else Object.defineProperty(obj,d.field,{value,enumerable:true,writable:true,configurable:true});
 }
 if(byServer)order=remote.clips.map(c=>c.id);
 const included=new Set(order);
 // Preserve the selected common order. Insert single-sided clips by their nearest predecessor.
 let after=-1;
 for(const c of (byServer?local:remote).clips){
   if(!target.has(c.id))continue;
   if(included.has(c.id))after=order.indexOf(c.id);
   else order.splice(++after,0,c.id);
 }
 result.clips=order.flatMap(id=>target.has(id)?[target.get(id)!]:[]);
 return checkTimeline(result);
}
