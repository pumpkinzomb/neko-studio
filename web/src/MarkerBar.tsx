import {useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Flag,Trash2} from 'lucide-react';
import type {Draft} from './manualModel';
import {frameStep} from './TimelineZoom';
import './markerBar.css';

type Marker=NonNullable<Draft['markers']>[number];
const colors=['#f6bc54','#66bcff','#ea8aaa','#69d4ab'];
const stamp=(at:number)=>Math.floor(at/60000)+':'+(at/1000%60).toFixed(2).padStart(5,'0');
export function useMarkers({draft,at,total,ko,commit,jump,pause,busy,fps}:{
 draft:Draft;at:number;total:number;ko:boolean;commit:(d:Draft)=>void;jump:(ms:number)=>void;pause:()=>void;busy:boolean;fps:number
}){
 const list=draft.markers??[];
 const [editing,edit]=useState<Marker>();
 const dialog=useRef<HTMLDialogElement>(null);
 const label=ko?'마커':'Marker';
 const here=frameStep(at,0,total,fps);
 function put(markers:Marker[]){
   if(!busy)commit({...draft,markers:markers.sort((a,b)=>a.at-b.at)});
 }
 function open(m?:Marker){
   pause();edit(m);dialog.current?.showModal();
 }
 function add(){
   if(busy)return;
   const found=list.find(m=>m.at===here);
   if(found)return open(found);
   if(list.length>=500)return open();
   put([...list,{id:crypto.randomUUID(),at:here,label:label+' '+(list.length+1),color:0}]);
 }
 const controls=<>
  <button type="button" disabled={busy} title={ko?'재생 위치에 마커 추가 (M)':'Add marker at playhead (M)'} onClick={add}><Flag size={13}/> M</button>
  <button type="button" disabled={!list.length||busy} onClick={()=>open()}>{label} · {list.length}</button>
  {createPortal(<dialog ref={dialog} className="mx-marker-list" aria-label={label} onClose={()=>edit(undefined)}>
   <header><strong>{label} · {list.length}</strong><button type="button" aria-label={ko?'닫기':'Close'} onClick={()=>dialog.current?.close()}>×</button></header>
   {editing?<form onSubmit={e=>{e.preventDefault();put(list.map(m=>m.id===editing.id?editing:m));dialog.current?.close()}}>
    <input autoFocus aria-label={label} required maxLength={100} value={editing.label} onChange={e=>edit({...editing,label:e.target.value})}/>
    <div>{colors.map((color,i)=><button type="button" key={color} aria-label={label+' '+(i+1)} aria-pressed={editing.color===i} style={{color}} onClick={()=>edit({...editing,color:i})}>◆</button>)}</div>
    <button type="submit" disabled={busy||!editing.label.trim()}>{ko?'저장':'Save'}</button>
   </form>:list.map(m=><div key={m.id}>
    <button type="button" disabled={m.at>total} onClick={()=>{dialog.current?.close();jump(m.at)}}><span style={{color:colors[m.color]}}>◆</span> {stamp(m.at)}</button>
    <button type="button" onClick={()=>edit(m)}>{m.label}</button>
    <button type="button" aria-label={(ko?'삭제 ':'Remove ')+m.label} onClick={()=>{put(list.filter(x=>x.id!==m.id));if(list.length===1)dialog.current?.close()}}><Trash2 size={14}/></button>
   </div>)}
   <small>{ko?'시간을 누르면 이동 · 이름을 누르면 편집':'Time to jump · name to edit'}</small>
  </dialog>,document.body)}
 </>;
 const pins=list.filter(m=>m.at<=total).map(m=><button type="button" key={m.id} className="mx-pin" title={stamp(m.at)+' · '+m.label}
   aria-label={m.label} style={{left:'clamp(6px,'+100*m.at/Math.max(1,total)+'%,calc(100% - 6px))',color:colors[m.color]}}
   onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();jump(m.at)}}
   onContextMenu={e=>{e.stopPropagation();e.preventDefault();open(m)}}>◆</button>);
 return {controls,pins,add};
}
