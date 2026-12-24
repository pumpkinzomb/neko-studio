import {generatedAsset} from '../asset-paths.mjs';
import {spanInsert} from './spanInsert';
import {tracks,isStill,isSound,canPlace} from './tracks';
import {arrangement,type Draft} from './manualModel';
import type {Insert} from './videoLayers';

export type Lane=Insert['lane'];
export const lanes:Lane[]=[3,2];
export const activeLanes=(draft:Draft)=>lanes.filter(l=>tracks(draft).some(t=>t.id===l));
export function setLane(draft:Draft,lane:Lane,enabled:boolean):Draft {
  const active=activeLanes(draft);
  return {...draft,tracks:enabled?[...tracks(draft),{id:lane,type:"visual",role:"overlay",name:"V"+lane}]:tracks(draft).filter(t=>t.id!==lane),lanes:lanes.filter(l=>l===lane?enabled:active.includes(l)),
    clips:enabled?draft.clips:draft.clips.map(c=>({...c,inserts:c.inserts?.filter(v=>v.lane!==lane)}))};
}

export type Source={id:string;lane:Lane;slot?:number}|{path:string;label?:string;sourceMs?:number;rate?:number;duration?:number};
export function sceneAt(draft:Draft,ms:number){
  const {starts}=arrangement(draft.clips);
  let i=0;
  while(i+1<starts.length&&ms>=starts[i+1])i++;
  return i;
}
export function place(draft:Draft,source:Source,lane:Lane,ms:number){
  const {clips}=draft;
  const {starts,total}=arrangement(clips);
  if(!clips.length||!tracks(draft).some(t=>t.id===lane)||!Number.isFinite(ms))return 'invalid';
  const i=sceneAt(draft,ms), target=clips[i];
  const room=(starts[i+1]??total)-starts[i];
  const from='id' in source?clips.find(c=>c.id===source.id):undefined;
  const rows=tracks(draft),row=rows.find(t=>t.id===lane);
  if(!row||row.locked)return 'locked';
  const old='id' in source?(source.slot===undefined?from?.inserts?.find(v=>v.lane===source.lane):from?.inserts?.[source.slot]):undefined;
  let item:Insert;
  if('path' in source){
    if(row.type==='text'?!source.label:!generatedAsset(source.path)&&!/^(?:uploads|local)\/[^/\\]+\.(mp4|mov|m4v|webm|png|webp|gif|jpe?g|wav|mp3|aac|m4a|ogg|flac)$/i.test(source.path))return 'invalid';
    if(row.type==='audio'&&isStill(source.path)||row.type==='visual'&&isSound(source.path))return 'invalid';
    const full=!!draft.overlays&&row.type!=='text';
    if(full&&(!source.duration||source.duration<1))return 'invalid';
    const at=full?Math.max(0,Math.round(ms-starts[i])):Math.max(0,Math.min(room-100,Math.round(ms-starts[i])));
    const gap=Math.min(room,...(target.inserts??[]).filter(v=>v.lane===lane&&v.at>at).map(v=>v.at))-at;
    item={lane,at,rate:source.rate,path:source.path,label:source.label,sourceMs:source.sourceMs??0,duration:full?source.duration!:Math.min(source.duration??3000,gap),
      x:50,y:50,size:100,opacity:100};
    if(row.type==='visual'&&!isStill(source.path))item.sourceAudio=true;
    if(row.type==='text')Object.assign(item,{x:50,y:50,size:60});
  }else{
    if(!old||old.lane!==source.lane)return 'invalid';
    const src=rows.find(t=>t.id===source.lane);
    if(src?.locked)return 'locked';
    if(src?.type!==row.type)return 'invalid';
    if(source.slot!=null){
      const start=Math.round(ms);
      if(draft.overlays&&start>=0){
        item={...old,lane,at:start};
        if(!canPlace({...target,durationMs:Math.max(room,start+old.duration)},item,old))return 'occupied';
        return {draft:{...draft,tracks:rows,clips:[{...target,durationMs:Math.max(room,start+old.duration),inserts:target.inserts?.map(v=>v===old?item:v)}]},ms:start,item};
      }
      if(start<0||start+old.duration>total)return 'short';
      item={...old,lane,at:start-starts[i]};
      const next=spanInsert(draft,old,item,start);
      return next?{draft:{...next,tracks:rows},ms:start,item}:'occupied';
    }
    if(old.duration>room)return 'short';
    item={...old,lane,at:Math.max(0,Math.min(room-old.duration,Math.round(ms-starts[i])))};
  }
  if(!canPlace(draft.overlays?{...target,durationMs:Math.max(room,item.at+item.duration)}:target,item,old))return 'occupied';
  if(item.duration<=0)return 'short';
  const next=clips.map(c=>{
    if(c!==from&&c!==target)return c;
    const inserts=(c.inserts??[]).filter(v=>v!==old);
    if(c===target)inserts.push(item);
    return {...c,inserts};
  });
  return {draft:{...draft,tracks:rows,clips:next},ms:starts[i]+item.at,item};
}

// Move independent clips as a single edit on their original tracks. Reject, never trim, a collision.
export function shiftGroup(view:Draft,slots:number[],delta:number){
  const interval=view.clips[0],items=interval?.inserts;
  const picked=new Set(slots);
  if(view.clips.length!==1||!items||picked.size<2||!Number.isSafeInteger(delta)||
    slots.some(i=>!Number.isInteger(i)||!items[i]))return 'invalid';
  const rows=tracks(view);
  if(slots.some(i=>!rows.some(r=>r.id===items[i].lane&&!r.locked)))return 'locked';
  const inserts=items.map((item,i)=>picked.has(i)?{...item,at:item.at+delta}:item);
  if(slots.some(i=>inserts[i].at<0))return 'negative';
  const next={...interval,inserts,durationMs:inserts.reduce((end,v)=>Math.max(end,v.at+v.duration),interval.durationMs)};
  if(slots.some(i=>!canPlace(next,inserts[i],inserts[i])))return 'occupied';
  return {...view,clips:[next]};
}
