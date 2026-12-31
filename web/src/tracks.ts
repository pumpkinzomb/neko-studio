import type {Draft,Clip} from './manualModel';
import type {Insert} from './videoLayers';
export type Kind='visual'|'text'|'audio';
export type Track={id:number;name:string;customName?:boolean;type:Kind;role:'overlay'|'main'|'captions'|'source'|'effects';locked?:boolean;hidden?:boolean;collapsed?:boolean};
export const isStill=(path:string)=>/\.(png|jpe?g|webp|gif)$/i.test(path);
export const isSound=(path:string)=>/\.(mp3|m4a|aac|wav|ogg|flac)$/i.test(path);
/** Saved text layers and shapes can have no source path. */
export function layerName(v:Insert,ko:boolean){
 if(v.shape)return (ko?{arrow:'화살표',ring:'원',box:'상자'}:{arrow:'Arrow',ring:'Ring',box:'Box'})[v.shape.kind];
 return v.label||v.path?.split('/').pop()||(ko?'레이어':'Layer');
}
export function tracks(d:Draft):Track[]{
 if(d.tracks)return d.tracks;
 const used=new Set([...d.clips.flatMap(c=>c.inserts??[]),...(d.overlays??[])].map(v=>v.lane));
 return [3,2].filter(id=>d.lanes?.includes(id)||used.has(id)).map((id):Track=>({id,name:'V'+id,type:'visual',role:'overlay'}));
}
// A display hint only. Never write automatic folding into a timeline or export.
export function timelineRows(d:Draft,narrow:boolean,hover?:number){
 const occupied=new Set([...d.clips.flatMap(c=>c.inserts??[]),...(d.overlays??[])].map(v=>v.lane));
 return tracks(d).map(t=>{
   const automatic=narrow;
   return automatic&&t.collapsed===undefined&&t.id!==hover&&!occupied.has(t.id)?{...t,collapsed:true}:t;
 });
}
export function roleName(type:Kind,ko:boolean){
 return type==='visual'?(ko?'비디오':'Video'):type==='text'?(ko?'텍스트':'Text'):(ko?'오디오':'Audio');
}
export function addRow(d:Draft,type:Kind,ko:boolean,source?:Track):Draft{
 const rows=tracks(d);
 const id=Math.max(d.nextTrack??4,4,...rows.map(t=>t.id+1));
 const row:Track={id,type,role:'overlay',name:source?source.name+' ②':roleName(type,ko)+' '+(rows.filter(r=>r.type===type).length+2)};
 const out=rows.slice();
 out.splice(source?rows.indexOf(source):0,0,row);
 return {...d,tracks:out,nextTrack:id+1,clips:!source?d.clips:d.clips.map(c=>({...c,inserts:[...(c.inserts??[]),...(c.inserts??[]).filter(v=>v.lane===source.id).map(v=>({...v,lane:id}))]}))};
}
export function patchRow(d:Draft,id:number,patch:Partial<Pick<Track,'name'|'locked'|'hidden'|'collapsed'>>):Draft{
 return {...d,tracks:tracks(d).map(t=>t.id===id?{...t,...patch,...(patch.name!==undefined?{customName:true}:{})}:t)};
}
export function removeRow(d:Draft,id:number):Draft{
 if(!tracks(d).some(t=>t.id===id&&!t.locked))return d;
 return {...d,tracks:tracks(d).filter(t=>t.id!==id),clips:d.clips.map(c=>({...c,inserts:c.inserts?.filter(v=>v.lane!==id)}))};
}
export function orderRow(d:Draft,from:number,to:number):Draft{
 const rows=tracks(d).slice(),a=rows.findIndex(t=>t.id===from),b=rows.findIndex(t=>t.id===to);
 if(a<0||b<0||a===b||rows[a].locked)return d;
 rows.splice(b,0,...rows.splice(a,1));return {...d,tracks:rows};
}
export function activeItems(c:Clip,rows:Track[]){
 return rows.slice().reverse().flatMap((t,z)=>t.hidden?[]:(c.inserts??[]).flatMap((v,i)=>v.lane===t.id&&!v.hidden&&v.at<c.durationMs?
  [{v:{...v,duration:Math.min(v.duration,c.durationMs-v.at)},i,t,z}]:[]));
}
export function outputItems(d:Draft){
 const rows=tracks(d);
 const items=d.clips.flatMap((c,shot)=>activeItems(c,rows).map(({t,v,z})=>({...v,shot,z,kind:t.type==='text'?'title':t.type==='audio'?'audio':v.shape?'shape':isStill(v.path)?'picture':'video'})));
 if(items.length>40||items.filter(i=>i.kind==='video'||i.kind==='audio').length>12)throw Error('Max 40 layers / 12 video or audio inserts');
 return items;
}
export function canPlace(c:Clip,v:Insert,skip?:Insert){
 return v.at>=0&&v.duration>0&&v.at+v.duration<=c.durationMs&&
 !c.inserts?.some(x=>x!==skip&&x.lane===v.lane&&x.at<v.at+v.duration&&x.at+x.duration>v.at);
}
export function lockedChange(a:Draft,b:Draft){
 return tracks(a).some(t=>t.locked&&tracks(b).some(r=>r.id===t.id&&r.locked)&&
  a.clips.some((c,i)=>{
   const old=c.inserts?.filter(v=>v.lane===t.id)??[];
   if(!old.length)return false;
   const next=b.clips[i];
   return next?.id!==c.id||JSON.stringify(old)!==JSON.stringify(next.inserts?.filter(v=>v.lane===t.id));
  }));
}


// Base layers project the original edit; never render these a second time.
export function baseLayers(ko:boolean):Track[]{
 return (['visual','text','audio'] as const).map((type,i)=>({
  id:-1-i,type,role:(['main','captions','source'] as const)[i],name:roleName(type,ko)+' 1'
 }));
}
export function detachAudio(d:Draft,index:number,at:number,ko:boolean):Draft{
 const c=d.clips[index];
 if(!c||c.muted||(c.gain??100)>100||isStill(c.path)||!Number.isSafeInteger(at)||at<0)return d;
 const next=addRow(d,'audio',ko);
 const item:Insert={lane:next.nextTrack!-1,at,path:c.path,sourceMs:c.startMs,duration:c.durationMs,
  gain:c.gain??100,rate:c.rate??1,x:50,y:50,size:100,opacity:100};
 return {...next,overlays:[...(d.overlays??[]),item],clips:d.clips.map((v,i)=>i===index?{...v,muted:true}:v)};
}

// Old projects may store auto-generated Visual N names or user supplied aliases.
// Derive the display number from creation order, never from the vertical stack.
export function trackLabel(row:Track,rows:Track[],ko:boolean){
 const n=2+rows.filter(t=>t.type===row.type&&t.id<row.id).length;
 if(ko&&row.name==='Direction')return '연출'; // devices.mjs names its tracks so
 const name=roleName(row.type,ko)+' '+n;
 const generated=/^(?:Visual|Video|비주얼|비디오|Audio|오디오|Text|텍스트) [0-9]+$|^V[23]$/i.test(row.name);
 const savedName=row.name?.trim();
 return savedName&&(!generated||row.customName)?savedName:name;
}


export function detachInsertAudio(d:Draft,v:Insert,ko:boolean):Draft{
 const row=tracks(d).find(t=>t.id===v.lane);
 if(!v.sourceAudio||row?.type!=='visual'||row.locked||isStill(v.path)||!d.overlays?.includes(v))return d;
 const next=addRow(d,'audio',ko);
 const {at,duration,sourceMs,path,rate,gain,hidden}=v;
 const audio:Insert={lane:next.nextTrack!-1,path,at,duration,sourceMs,rate,gain,hidden,x:50,y:50,size:100,opacity:100};
 return {...next,overlays:[...d.overlays.map(x=>x===v?{...x,sourceAudio:false}:x),audio]};
}
