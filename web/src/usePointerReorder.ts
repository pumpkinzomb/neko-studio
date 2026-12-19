// Pointer Events reorder for clip lists: one code path for mouse, trackpad,
// pen and touch. Mouse/pen drag after a few px (so a click still selects);
// touch drags after a long press (so a swipe still scrolls). The pointer is
// captured, the scroller auto-scrolls near its edges, Escape cancels, and the
// drop commits once through onMove(from, to) with splice semantics.
import {useEffect,useRef,useState,type MouseEvent as ReactMouseEvent,type PointerEvent as ReactPointerEvent,type RefObject} from 'react';
import {LONG_PRESS_MS,autoScrollSpeed,dragState,gapAt,gapPosition,isNoop,targetIndex,type Span} from './reorder';
import './reorder.css';

type Options={
 axis:'x'|'y';
 /** Element holding the items (each marked by bind(i)); the indicator is positioned inside it. */
 container:RefObject<HTMLElement>;
 /** Element that scrolls along the axis, for auto-scroll. */
 scroller:()=>HTMLElement|null|undefined;
 disabled?:boolean;
 onMove:(from:number,to:number)=>void;
 onStart?:()=>void;
};
type Press={id:number;from:number;type:string;x:number;y:number;pos:number;scroll:number;held:boolean;active:boolean;timer:number;frame:number;el:HTMLElement};
export type ReorderDrag={from:number;gap:number;offset:number;indicator:number;noop:boolean};

const along=(axis:'x'|'y',r:DOMRect):Span=>axis==='x'?{start:r.left,end:r.right}:{start:r.top,end:r.bottom};

export function usePointerReorder({axis,container,scroller,disabled,onMove,onStart}:Options){
 const [drag,setDrag]=useState<ReorderDrag>();
 const press=useRef<Press>();
 const opts=useRef({axis,scroller,onMove,onStart});opts.current={axis,scroller,onMove,onStart};
 const box=useRef(container);box.current=container;

 function spans(){
   const root=box.current.current;
   if(!root)return [];
   return [...root.querySelectorAll<HTMLElement>('[data-reorder]')]
     .sort((a,b)=>Number(a.dataset.reorder)-Number(b.dataset.reorder))
     .map(el=>along(opts.current.axis,el.getBoundingClientRect()));
 }
 const scrollOf=(el?:HTMLElement|null)=>el?(opts.current.axis==='x'?el.scrollLeft:el.scrollTop):0;

 function refresh(p:Press){
   const items=spans(),root=box.current.current;
   if(!root||!items.length)return;
   const gap=gapAt(p.pos,items);
   const origin=along(opts.current.axis,root.getBoundingClientRect()).start;
   setDrag({from:p.from,gap,offset:p.pos-(opts.current.axis==='x'?p.x:p.y)+scrollOf(opts.current.scroller())-p.scroll,
     indicator:gapPosition(gap,items)-origin+scrollOf(root),noop:isNoop(p.from,gap)});
 }
 // While dragging by touch, stop the page from panning (needs a non-passive listener).
 const blockTouch=useRef((e:TouchEvent)=>{if(press.current?.active)e.preventDefault()});
 function stop(commit:boolean){
   const p=press.current;
   if(!p)return;
   press.current=undefined;
   window.clearTimeout(p.timer);cancelAnimationFrame(p.frame);
   document.removeEventListener('touchmove',blockTouch.current);
   try{if(p.el.hasPointerCapture(p.id))p.el.releasePointerCapture(p.id)}catch{/* already released */}
   if(!p.active)return;
   // A drag is not a click: swallow the click that follows this pointerup.
   const swallow=(e:Event)=>{e.stopPropagation();e.preventDefault()};
   window.addEventListener('click',swallow,true);
   window.setTimeout(()=>window.removeEventListener('click',swallow,true),0);
   const items=spans();
   const gap=items.length?gapAt(p.pos,items):p.from;
   setDrag(undefined);
   if(commit&&!isNoop(p.from,gap))opts.current.onMove(p.from,targetIndex(p.from,gap));
 }
 function activate(p:Press){
   p.active=true;
   opts.current.onStart?.();
   navigator.vibrate?.(8);
   refresh(p);
   const tick=()=>{
     const cur=press.current;if(cur!==p||!p.active)return;
     const el=opts.current.scroller();
     if(el){
       const r=along(opts.current.axis,el.getBoundingClientRect());
       const speed=autoScrollSpeed(p.pos,r.start,r.end);
       if(speed){
         if(opts.current.axis==='x')el.scrollLeft+=speed;else el.scrollTop+=speed;
         refresh(p);
       }
     }
     p.frame=requestAnimationFrame(tick);
   };
   p.frame=requestAnimationFrame(tick);
 }
 useEffect(()=>{
   function escape(e:KeyboardEvent){if(e.key==='Escape'&&press.current?.active){e.preventDefault();e.stopPropagation();stop(false)}}
   const blur=()=>stop(false);
   window.addEventListener('keydown',escape,true);window.addEventListener('blur',blur);
   return ()=>{window.removeEventListener('keydown',escape,true);window.removeEventListener('blur',blur);stop(false)};
 },[]);
 useEffect(()=>{if(disabled)stop(false)},[disabled]);

 function bind(index:number){
   return {
     'data-reorder':index,
     'data-dragging':drag?.from===index||undefined,
     onPointerDown(e:ReactPointerEvent<HTMLElement>){
       if(disabled||press.current||(e.pointerType!=='touch'&&e.button!==0)||e.ctrlKey||e.metaKey||e.shiftKey)return;
       const el=e.currentTarget;
       try{el.setPointerCapture(e.pointerId)}catch{/* pointer may be gone */}
       const p:Press={id:e.pointerId,from:index,type:e.pointerType,x:e.clientX,y:e.clientY,pos:opts.current.axis==='x'?e.clientX:e.clientY,
         scroll:scrollOf(opts.current.scroller()),held:false,active:false,timer:0,frame:0,el};
       press.current=p;
       if(e.pointerType==='touch'){
         document.addEventListener('touchmove',blockTouch.current,{passive:false});
         p.timer=window.setTimeout(()=>{if(press.current===p&&!p.active){p.held=true;activate(p)}},LONG_PRESS_MS);
       }
     },
     onPointerMove(e:ReactPointerEvent<HTMLElement>){
       const p=press.current;
       if(!p||p.id!==e.pointerId)return;
       p.pos=opts.current.axis==='x'?e.clientX:e.clientY;
       if(p.active){refresh(p);return}
       const state=dragState(p.type,e.clientX-p.x,e.clientY-p.y,p.held);
       if(state==='cancel')stop(false);
       else if(state==='drag')activate(p);
     },
     onPointerUp(e:ReactPointerEvent<HTMLElement>){if(press.current?.id===e.pointerId)stop(true)},
     onPointerCancel(e:ReactPointerEvent<HTMLElement>){if(press.current?.id===e.pointerId)stop(false)},
     onLostPointerCapture(e:ReactPointerEvent<HTMLElement>){if(press.current?.id===e.pointerId&&press.current.active)stop(false)},
     // Long-press opens the context menu on touch browsers; not while holding a clip.
     onContextMenu(e:ReactMouseEvent<HTMLElement>){if(press.current){e.preventDefault();e.stopPropagation()}},
   };
 }
 return {drag,bind,cancel:()=>stop(false)};
}
