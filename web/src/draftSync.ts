import {stable} from './editCompare';
import {checkTimeline} from '../timeline.mjs';
import {reviewSource} from './timelinePull';
import type {Clip,Draft} from './manualModel';

// What this browser holds always belongs to one version. `Origin` is the server revision a draft was made from.
// Every undo step keeps the origin it had, so undoing past an opened version saves into the version it came from.
export type Synced={revision:number;data:Draft};
export type Origin={revision?:number};
export type ServerCut={revision:number;data:Draft;opened_at?:number};
export const draftKey=(id:string)=>'neko.manual.v1.'+id;
export const baseKey=(id:string)=>'neko.compare.base.'+id;
const originKey=(id:string)=>'neko.manual.origin.'+id;

export function readSynced(id:string):Synced|undefined{
 try{
  const old=JSON.parse(localStorage.getItem(baseKey(id))??'null');
  if(Number.isSafeInteger(old?.revision)&&old.revision>0)return {revision:old.revision,data:checkTimeline(old.data)};
 }catch{/* Unknown ancestor: nothing is assumed about it. */}
}
export function writeSynced(id:string,value:Synced){
 try{localStorage.setItem(baseKey(id),JSON.stringify(value))}catch{try{localStorage.removeItem(baseKey(id))}catch{/* no persistent baseline */}}
}
export function readOrigin(id:string):Origin{
 try{
  const raw=localStorage.getItem(originKey(id));
  if(raw!==null)return /^\d+$/.test(raw)?{revision:Number(raw)}:{};
 }catch{return {}}
 return {revision:readSynced(id)?.revision};
}
export function writeOrigin(id:string,origin:Origin){
 try{localStorage.setItem(originKey(id),String(origin.revision??''))}catch{/* The server then puts the open version aside instead of guessing. */}
}
/** A draft is stored together with where it came from: another tab may have written a different origin meanwhile. */
export function writeDraft(id:string,draft:string,origin:Origin){
 localStorage.setItem(draftKey(id),draft);
 writeOrigin(id,origin);
}
/** The draft now is the server's cut. The same version moves on together with its undo steps; another version starts its own. */
export function follow(origin:Origin,{revision,opened_at}:Pick<ServerCut,'revision'|'opened_at'>):{origin:Origin;opened:boolean}{
 const opened=origin.revision!==undefined&&opened_at!==undefined&&opened_at>origin.revision;
 if(opened)return {origin:{revision},opened};
 origin.revision=revision;
 return {origin,opened};
}
export const saveBody=(id:string,revision:number,origin:Origin,data:Draft)=>JSON.stringify({session:id,revision,base:origin.revision,data:checkTimeline(data)});

export type Saved='clean'|'saved'|'conflict'|'failed';
const url=(id:string)=>'/api/studio-timeline?session='+encodeURIComponent(id);
/** Puts an edit that only this browser has on the server, in the version it belongs to. Changes nothing when it cannot. */
export async function saveDraft(id:string):Promise<Saved>{
 try{
  const raw=localStorage.getItem(draftKey(id));
  if(raw===null)return 'clean';
  const draft=checkTimeline(JSON.parse(raw)) as Draft,synced=readSynced(id);
  if(synced?stable(synced.data)===stable(draft):!draft.clips.length&&!draft.heading&&!draft.overlays?.length&&!draft.tracks?.length&&!draft.markers?.length)return 'clean';
  const origin=readOrigin(id);
  const keep=(next:ServerCut)=>{writeSynced(id,{revision:next.revision,data:checkTimeline(next.data)});writeOrigin(id,{revision:next.revision})};
  const same=async()=>{
   const res=await fetch(url(id),{cache:'no-store'});
   if(!res.ok)throw Error();
   const next:ServerCut=await res.json();
   if(next.revision&&stable(checkTimeline(next.data))===stable(draft)){keep(next);return {revision:next.revision,same:true}}
   return {revision:next.revision,same:false};
  };
  let revision=synced?.revision;
  if(revision===undefined){
   const now=await same();
   if(now.same)return 'clean';
   if(now.revision)return 'conflict';
   revision=0;
  }
  const res=await fetch('/api/studio-timeline',{method:'PUT',headers:{'Content-Type':'application/json'},body:saveBody(id,revision,origin,draft)});
  if(res.status===409)return (await same()).same?'clean':'conflict';
  if(!res.ok)return 'failed';
  keep(await res.json());
  return 'saved';
 }catch{return 'failed'}
}

/** The scenes to show where no editor is live: the server's open cut, unless this browser has edits of its own. */
export async function shownClips(id:string,seed?:string):Promise<Clip[]>{
 const raw=localStorage.getItem(draftKey(id)),local=raw?JSON.parse(raw):null;
 const server=await fetch(url(id),{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);
 const data=server?.revision>0&&reviewSource(local,server.data,server.revision,localStorage.getItem(baseKey(id)))==='server'?server.data:
  local??(seed?await fetch(seed).then(r=>r.json()):null);
 return Array.isArray(data?.clips)?data.clips:[];
}
