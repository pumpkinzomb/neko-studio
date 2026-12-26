import {useContext} from 'react';
import {GridContext,snapAxis,lowerCenters} from './GridSnap';
import {richText,useTextRange} from './TextSelection';
import {useRef,useState,type ReactNode,type CSSProperties} from 'react';
import './stageTools.css';

export type Point={x:number;y:number;size?:number};
const bound=(x:number,r:number)=>Math.max(r,Math.min(1-r,x));
export function StageItem({edgeless,typography,point,save,style,children,text,edit,label,locked,pause,limit=500,min=30}:{
 /** The point itself stays in the frame, not the whole box around it. */ edgeless?:boolean;
 typography?:import('./Typography').Typography;point?:Point;save:(p:Point)=>void;style:CSSProperties;children?:ReactNode;text?:string;
 edit?:(s:string,style?:import('./Typography').Typography)=>void;label:string;locked?:boolean;pause:()=>void;limit?:number;min?:number;
}){
 const grid=useContext(GridContext);
 const [pos,preview]=useState<Point>();
 const [writing,write]=useState(false);
 const cancel=useRef(false);
 const drag=useRef<{x:number;y:number;px:number;py:number;w:number;h:number;rx:number;ry:number;centers:ReturnType<typeof lowerCenters>}>();
 const p=pos??point;
 const selection=useTextRange(typography,edit?(value,style)=>{
   if(!value.trim()||value.length>limit||(limit===70&&value.split('\n').length>2))return;
   write(false);edit(value,style);
 }:undefined);
 const display=text?richText(text,typography,!writing):text;
 const resize=useRef<{start:number;px:number;py:number;w:number;h:number;radius:number;id:number}>();
 const sizing=useRef<Point>();
 const endSize=(apply:boolean)=>{
   if(apply&&sizing.current)save(sizing.current);
   resize.current=undefined;sizing.current=undefined;preview(undefined);
 };
 const cursor=useRef<{x:number;y:number}>();
 const start=()=>{if(edit&&!locked&&!writing){pause();cancel.current=false;write(true)}};
 const focusText=(el:HTMLDivElement|null)=>{
   if(!el||!writing||el.dataset.ready)return;
   el.dataset.ready='1';
   el.setAttribute('contenteditable','plaintext-only');
   el.focus({preventScroll:true});
   const doc=el.ownerDocument, sel=doc.getSelection(),at=cursor.current;
   cursor.current=undefined;
   const hit=at?doc.caretRangeFromPoint?.(at.x,at.y):null;
   const range=doc.createRange();
   if(hit&&el.contains(hit.startContainer))range.setStart(hit.startContainer,hit.startOffset);
   else range.selectNodeContents(el);
   range.collapse(!!hit&&el.contains(hit.startContainer));
   sel?.removeAllRanges();sel?.addRange(range);
 };
 const css={...style,...(edit&&p?.size?{fontSize:'calc(var(--frame-width)*'+p.size/1000+')'}:{}),...(p?{left:p.x*100+'%',top:p.y*100+'%',bottom:'auto',right:'auto',transform:'translate(-50%,-50%)'}:{})};
 return <div className={'stage-item'+(edit?' stage-word':'')+(limit===70?' stage-heading'+(style.color!=='#ffdb70'?' custom-ink':''):'')+(locked?' frozen':'')} style={css} tabIndex={locked?-1:0} aria-label={label}
 onPointerDown={e=>{
   if(locked||writing||e.button!==0)return;
   pause();const node=e.currentTarget;node.focus({preventScroll:true});
   const r=node.getBoundingClientRect(),f=node.parentElement!.getBoundingClientRect();
   drag.current={centers:lowerCenters(node),x:e.clientX,y:e.clientY,px:r.left+r.width/2-f.left,py:r.top+r.height/2-f.top,w:f.width,h:f.height,rx:edgeless?0:Math.min(.5,r.width/2/f.width),ry:edgeless?0:Math.min(.5,r.height/2/f.height)};
   try{node.setPointerCapture(e.pointerId)}catch{}
 }}
 onPointerMove={e=>{
   const g=drag.current;if(!g||Math.hypot(e.clientX-g.x,e.clientY-g.y)<2)return;
   const x=bound((g.px+e.clientX-g.x)/g.w,g.rx),y=bound((g.py+e.clientY-g.y)/g.h,g.ry);
   const enabled=grid.enabled&&!e.altKey;
   const sx=bound(snapAxis(x,g.w,enabled,g.centers.x),g.rx),sy=bound(snapAxis(y,g.h,enabled,g.centers.y),g.ry);
   grid.lines({x:enabled&&g.centers.x.includes(sx)?sx:undefined,y:enabled&&g.centers.y.includes(sy)?sy:undefined});
   preview({size:point?.size,x:sx,y:sy});
 }} onPointerUp={()=>{if(drag.current&&pos)save(pos);drag.current=undefined;grid.lines({});preview(undefined)}}
 onPointerCancel={()=>{drag.current=undefined;grid.lines({});preview(undefined)}}
 onDoubleClick={e=>{if(!writing){cursor.current={x:e.clientX,y:e.clientY};start()}}} onKeyDown={e=>{
   if(writing)return;
   if(e.key==='Enter')start();
   if(e.key==='Escape'){endSize(false);drag.current=undefined;grid.lines({});preview(undefined)}
 }}>
 {edit?<div key={writing?'editing':'display'} className="stage-copy" ref={focusText}
   role={writing?'textbox':undefined} aria-label={writing?label:undefined} aria-multiline={writing||undefined}
   onPointerDown={e=>{if(writing)e.stopPropagation()}}
   onPointerUp={e=>{if(writing)selection.select(e.currentTarget)}}
   onKeyUp={e=>{if(writing&&e.shiftKey)selection.select(e.currentTarget)}}
   onInput={()=>selection.clear()}
   onKeyDown={e=>{if(!writing)return;e.stopPropagation();if(e.nativeEvent.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();cancel.current=true;e.currentTarget.blur()}
    if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();e.currentTarget.blur()}}}
   onBlur={e=>{
     if(!writing)return;
     const value=e.currentTarget.innerText.trim();
     if(!cancel.current&&(value.length>limit||(limit===70&&value.split('\n').length>2))){
       e.currentTarget.setAttribute('aria-invalid','true');
       e.currentTarget.title=limit===70?'최대 2줄 · 70자 / 2 lines · 70 characters':String(limit);
       e.currentTarget.focus({preventScroll:true});return;
     }
     write(false);if(!cancel.current&&value&&value!==text)edit(value);
   }}>{display}</div>:children}
 {selection.toolbar}
 {edit&&!locked&&!writing&&<span className="stage-resize" title="글자 크기 조절 / Resize text"
 onDoubleClick={e=>e.stopPropagation()}
 onPointerDown={e=>{
   if(e.button!==0)return;
   e.preventDefault();e.stopPropagation();pause();
   const el=e.currentTarget.parentElement!;el.focus({preventScroll:true});
   const r=el.getBoundingClientRect(),f=el.parentElement!.getBoundingClientRect();
   const px=r.left+r.width/2,py=r.top+r.height/2;
   resize.current={start:parseFloat(getComputedStyle(el).fontSize)*1000/f.width,px,py,w:f.left,h:f.top,radius:Math.max(6,Math.hypot(e.clientX-px,e.clientY-py)),id:e.pointerId};
   try{e.currentTarget.setPointerCapture(e.pointerId)}catch{}
 }}
 onPointerMove={e=>{
   const g=resize.current;if(!g||e.pointerId!==g.id)return;
   const f=e.currentTarget.parentElement!.parentElement!.getBoundingClientRect();
   const size=Math.max(min,Math.min(100,Math.round(g.start*Math.hypot(e.clientX-g.px,e.clientY-g.py)/g.radius)));
   sizing.current={x:bound((g.px-g.w)/f.width,0),y:bound((g.py-g.h)/f.height,0),size};preview(sizing.current);
 }}
 onPointerUp={e=>{e.stopPropagation();endSize(true)}} onPointerCancel={()=>endSize(false)} />}
 </div>
}

export {PlatformGuide} from './PlatformGuide';

// Move in letterbox space for contain, pan the crop for cover.
export function StagePan({children,point,save,fit,pause,locked}:{children:ReactNode;point:Point;save:(p:Point)=>void;fit:boolean;pause:()=>void;locked?:boolean}){
 const grid=useContext(GridContext);
 const ref=useRef<HTMLDivElement>(null);
 const gesture=useRef<{x:number;y:number;dx:number;dy:number}>();
 const [offset,set]=useState<Point>();
 const pos=offset??point;
 return <div ref={ref} className="stage-base" style={{'--media-position':pos.x*100+'% '+pos.y*100+'%'} as CSSProperties}
  onPointerDown={e=>{
    if(locked||e.button!==0)return;
    const media=e.currentTarget.querySelector<HTMLImageElement|HTMLVideoElement>('video,img');if(!media)return;
    const w=media instanceof HTMLVideoElement?media.videoWidth:media.naturalWidth;
    const h=media instanceof HTMLVideoElement?media.videoHeight:media.naturalHeight;
    if(!w||!h)return;
    const r=e.currentTarget.getBoundingClientRect();
    const scale=(fit?Math.min:Math.max)(r.width/w,r.height/h);
    pause();e.preventDefault();
    try{e.currentTarget.setPointerCapture(e.pointerId)}catch{}
    gesture.current={x:e.clientX,y:e.clientY,dx:r.width-w*scale,dy:r.height-h*scale};
  }}
  onPointerMove={e=>{
    const g=gesture.current;if(!g)return;
    const enabled=grid.enabled&&!e.altKey;
    const x=Math.abs(g.dx)<1?point.x:snapAxis(bound(point.x+(e.clientX-g.x)/g.dx,0),Math.abs(g.dx),enabled);
    const y=Math.abs(g.dy)<1?point.y:snapAxis(bound(point.y+(e.clientY-g.y)/g.dy,0),Math.abs(g.dy),enabled);
    const r=e.currentTarget.getBoundingClientRect();
    grid.lines({x:enabled&&Math.abs(g.dx)>1&&x===.5?.5+(x-.5)*g.dx/r.width:undefined,
                y:enabled&&Math.abs(g.dy)>1&&y===.5?.5+(y-.5)*g.dy/r.height:undefined});
    set({x,y});
  }}
  onPointerUp={()=>{if(offset&&gesture.current)save(offset);gesture.current=undefined;grid.lines({});set(undefined)}}
  onPointerCancel={()=>{gesture.current=undefined;grid.lines({});set(undefined)}}>{children}</div>
}
