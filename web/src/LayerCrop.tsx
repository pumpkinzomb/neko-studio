import {useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {maskStyle,pictureBox,type LayerMask} from './layerMask';
import type {Crop,Frame,Insert} from './videoLayers';

const whole:Crop={x:0,y:0,w:100,h:100};
const isWhole=(c:Crop)=>c.w===100&&c.h===100;
const clamp=(n:number,a:number,b:number)=>Math.round(Math.max(a,Math.min(b,n)));

/** The media element inside LayerPicture: the source scaled up so that only the crop is in view. */
export function cropStyle(crop:Crop=whole):CSSProperties{
 const {x,y,w,h}=crop;
 return {position:'absolute',maxWidth:'none',maxHeight:'none',objectFit:'fill',width:10000/w+'%',height:10000/h+'%',left:-100*x/w+'%',top:-100*y/h+'%'};
}
/** A cropped, framed picture, contained in its layer box as edit_layers.py scales it. ratio: the source's, once known. */
export function LayerPicture({crop=whole,frame,mask,ratio,children,edit}:{crop?:Crop;frame?:Frame;mask?:LayerMask;ratio?:number;children:ReactNode;edit?:(c:Crop)=>void}){
 const seen=edit?whole:crop;
 return <div className="layer-picture" style={{...pictureBox,...(edit?{}:maskStyle(mask)),overflow:'hidden',visibility:ratio?undefined:'hidden','--media-ratio':(ratio??1)*seen.w/seen.h} as CSSProperties}>
  {children}
  {!edit&&frame&&<i className="layer-frame" style={{boxShadow:'inset 0 0 0 max(1px,calc(var(--frame-width)*'+frame.width/1000+')) '+frame.color}}/>}
  {edit&&<CropBox crop={crop} save={edit}/>}
 </div>;
}

const corners=[[0,0],[1,0],[0,1],[1,1]] as const;
/** Moves the crop, or one corner of it, by a drag of dx,dy percent. */
export function dragCrop(c:Crop,dx:number,dy:number,corner?:readonly [number,number]):Crop{
 if(!corner)return {...c,x:clamp(c.x+dx,0,100-c.w),y:clamp(c.y+dy,0,100-c.h)};
 const [right,low]=corner;
 const side=(at:number,size:number,d:number,far:number)=>{
  if(far)return [at,clamp(size+d,5,100-at)];
  const start=clamp(at+d,0,at+size-5);
  return [start,at+size-start];
 };
 const [x,w]=side(c.x,c.w,dx,right),[y,h]=side(c.y,c.h,dy,low);
 return {x,y,w,h};
}
function CropBox({crop,save}:{crop:Crop;save:(c:Crop)=>void}){
 const [draft,show]=useState<Crop>();
 const drag=useRef<{x:number;y:number;w:number;h:number;corner?:readonly [number,number]}>();
 const c=draft??crop;
 const grab=(e:React.PointerEvent<HTMLElement>,corner?:readonly [number,number])=>{
  if(e.button!==0)return;
  e.preventDefault();e.stopPropagation();
  const r=e.currentTarget.closest('.layer-picture')!.getBoundingClientRect();
  drag.current={x:e.clientX,y:e.clientY,w:r.width,h:r.height,corner};
  e.currentTarget.setPointerCapture(e.pointerId);
 };
 // The release has its own position: the last move may not have been drawn yet.
 const moved=(e:React.PointerEvent)=>{const g=drag.current;return g&&dragCrop(crop,(e.clientX-g.x)*100/g.w,(e.clientY-g.y)*100/g.h,g.corner)};
 const events={
  onPointerMove:(e:React.PointerEvent)=>{const next=moved(e);if(next){e.stopPropagation();show(next)}},
  onPointerUp:(e:React.PointerEvent)=>{
   e.stopPropagation();
   const next=moved(e);
   if(next&&JSON.stringify(next)!==JSON.stringify(crop))save(next);
   drag.current=undefined;show(undefined);
  },
  onPointerCancel:()=>{drag.current=undefined;show(undefined)},
 };
 return <div className="crop-box" style={{left:c.x+'%',top:c.y+'%',width:c.w+'%',height:c.h+'%'}} onPointerDown={e=>grab(e)} {...events}>
  {corners.map(k=><i key={k.join()} style={{left:k[0]*100+'%',top:k[1]*100+'%',cursor:k[0]===k[1]?'nwse-resize':'nesw-resize'}} onPointerDown={e=>grab(e,k)} {...events}/>)}
 </div>;
}

export function PictureFields({v,ko,locked,pause,put,cropping,setCropping}:{v:Insert;ko:boolean;locked?:boolean;pause:()=>void;put:(p:Partial<Insert>)=>void;cropping:boolean;setCropping:(on:boolean)=>void}){
 const t=(k:string,e:string)=>ko?k:e;
 const crop=v.crop??whole;
 const set=(c:Crop)=>{pause();put({crop:isWhole(c)?undefined:c})};
 const names={x:t('왼쪽','Left'),y:t('위','Top'),w:t('너비','Width'),h:t('높이','Height')};
 return <>
  <div className="motion-keys">
   <button type="button" disabled={locked} aria-pressed={cropping} onClick={()=>{pause();setCropping(!cropping)}}>{cropping?t('자르기 완료','Done cropping'):t('화면에서 자르기','Crop on screen')}</button>
   {v.crop&&<button type="button" disabled={locked} onClick={()=>set(whole)}>{t('원본 전체','Whole picture')}</button>}
  </div>
  <div className="crop-fields">{(['x','y','w','h'] as const).map(k=><label key={k}>{names[k]} %
   <input type="number" disabled={locked} min={k==='w'||k==='h'?5:0} max={k==='x'?100-crop.w:k==='y'?100-crop.h:k==='w'?100-crop.x:100-crop.y} value={crop[k]}
    onChange={e=>{const n=+e.target.value;set({...crop,[k]:k==='x'?clamp(n,0,100-crop.w):k==='y'?clamp(n,0,100-crop.h):clamp(n,5,100-(k==='w'?crop.x:crop.y))})}}/></label>)}</div>
  <label className="frame-row"><input type="checkbox" disabled={locked} checked={!!v.frame} onChange={e=>{pause();put({frame:e.target.checked?{width:4,color:'#ffffff'}:undefined})}}/>{t('테두리','Border')}</label>
  {v.frame&&<>
   <label>{t('테두리 두께','Border width')} {v.frame.width}<input type="range" disabled={locked} min={1} max={12} value={v.frame.width} onPointerDown={pause} onChange={e=>put({frame:{...v.frame!,width:+e.target.value}})}/></label>
   <label className="frame-row">{t('테두리 색','Border color')}<input type="color" disabled={locked} value={v.frame.color} onChange={e=>put({frame:{...v.frame!,color:e.target.value}})}/></label>
  </>}
 </>;
}
