// React wiring shared by the review cut timeline and the manual editor:
// window-level timeline keys scoped to an editor, playhead scrubbing with pointer
// capture and snapping, a J/K/L shuttle, and a quiet aria-live time readout.
// The math lives in timelineKeys.ts.
import {useEffect,useRef,useState,type MouseEvent as ReactMouseEvent,type PointerEvent as ReactPointerEvent} from 'react';
import {formatTimecode,scrubMs,shuttleSpeed,timelineAction,type ActionType,type TimelineAction} from './timelineKeys';

export type KeyHandlers={[K in ActionType]?:(action:Extract<TimelineAction,{type:K}>,event:KeyboardEvent)=>boolean|void};
const NO_REPEAT=new Set<ActionType>(['playPause','split','delete','markIn','markOut','help']);

/**
 * Listens on window so the keys work while the editor has focus or nothing has
 * focus (body). A handler that returns false leaves the key alone; an action
 * without a handler is not prevented, so other listeners (the browser, the
 * editor's own undo) still get it.
 */
export function useTimelineKeys(scope:()=>Element|null|undefined,enabled:boolean,handlers:KeyHandlers){
 const live=useRef(handlers);live.current=handlers;
 const where=useRef(scope);where.current=scope;
 useEffect(()=>{
   if(!enabled)return;
   function onKey(e:KeyboardEvent){
     const root=where.current();
     if(!root)return;
     const target=e.target instanceof Element?e.target:null;
     const idle=!target||target===document.body||target===document.documentElement;
     if(idle){if(document.querySelector('dialog[open],[aria-modal="true"]'))return}
     else if(!root.contains(target)||target.closest('dialog,[role=dialog],[role=menu],[role=listbox]:not([data-timeline-surface])'))return;
     const action=timelineAction(e,target);
     if(!action||(e.repeat&&NO_REPEAT.has(action.type)))return;
     const handle=live.current[action.type] as ((a:TimelineAction,e:KeyboardEvent)=>boolean|void)|undefined;
     if(!handle||handle(action,e)===false)return;
     e.preventDefault();
   }
   window.addEventListener('keydown',onKey);
   return ()=>window.removeEventListener('keydown',onKey);
 },[enabled]);
}

type ScrubOptions={total:number;fps:number;points:number[];seek:(ms:number)=>void;onStart?:()=>void;disabled?:boolean};

/**
 * Pointer handlers for anything that scrubs (ruler, playhead grip, empty track).
 * `box` returns the element whose width spans 0..total. Seeks are coalesced to
 * one per animation frame; the final position is always applied on release.
 * Hold Alt to scrub without snapping.
 */
export function usePlayheadScrub({total,fps,points,seek,onStart,disabled}:ScrubOptions){
 const [scrub,setScrub]=useState<{ms:number;snapped:boolean}>();
 const opts=useRef({total,fps,points,seek,onStart});opts.current={total,fps,points,seek,onStart};
 const drag=useRef<{id:number;box:()=>DOMRect|undefined;frame:number;ms:number}>();
 useEffect(()=>()=>{if(drag.current)cancelAnimationFrame(drag.current.frame)},[]);
 function at(e:{clientX:number;altKey:boolean},box:DOMRect){
   const o=opts.current;
   return scrubMs(e.clientX,box,o.total,o.points,{bypass:e.altKey,fps:o.fps});
 }
 function update(e:ReactPointerEvent){
   const d=drag.current;
   const box=d?.box();
   if(!d||!box)return;
   const next=at(e,box);
   d.ms=next.ms;setScrub(next);
   if(!d.frame)d.frame=requestAnimationFrame(()=>{if(drag.current){drag.current.frame=0;opts.current.seek(drag.current.ms)}});
 }
 function finish(e:ReactPointerEvent,apply:boolean){
   const d=drag.current;
   if(!d||d.id!==e.pointerId)return;
   if(d.frame)cancelAnimationFrame(d.frame);
   drag.current=undefined;setScrub(undefined);
   if(apply)opts.current.seek(d.ms);
 }
 function bind(box:()=>DOMRect|undefined){
   return {
     onPointerDown(e:ReactPointerEvent<HTMLElement>){
       if(disabled||drag.current||(e.pointerType==='mouse'&&e.button!==0))return;
       const rect=box();if(!rect)return;
       e.preventDefault();e.stopPropagation();
       try{e.currentTarget.setPointerCapture(e.pointerId)}catch{/* released already */}
       opts.current.onStart?.();
       drag.current={id:e.pointerId,box,frame:0,ms:0};
       update(e);
     },
     onPointerMove(e:ReactPointerEvent<HTMLElement>){if(drag.current?.id===e.pointerId)update(e)},
     onPointerUp(e:ReactPointerEvent<HTMLElement>){if(drag.current?.id===e.pointerId){update(e);finish(e,true)}},
     onPointerCancel(e:ReactPointerEvent<HTMLElement>){finish(e,true)},
     onLostPointerCapture(e:ReactPointerEvent<HTMLElement>){finish(e,true)},
     // The pointer sequence already sought; keep the click from reaching parents that seek too.
     onClick(e:ReactMouseEvent<HTMLElement>){e.stopPropagation()},
   };
 }
 return {scrub,bind};
}

type ShuttleOptions={getMs:()=>number;total:number;seek:(ms:number)=>void;play:()=>void;pause:()=>void;playing:boolean;setRate?:(rate:number)=>void};

/**
 * J/K/L. Forward speeds use the player's playbackRate when setRate is given
 * (otherwise forward is plain play). Reverse steps the playhead back on
 * animation frames, since browsers do not play video backwards.
 */
export function useShuttle({getMs,total,seek,play,pause,playing,setRate}:ShuttleOptions){
 const [speed,setSpeed]=useState(0);
 const opts=useRef({getMs,total,seek,play,pause,setRate});opts.current={getMs,total,seek,play,pause,setRate};
 const speedRef=useRef(0);speedRef.current=speed;
 // Playback stopped by something else (Space, end of clip): forward shuttle is over.
 useEffect(()=>{if(!playing&&speedRef.current>0){setSpeed(0);opts.current.setRate?.(1)}},[playing]);
 useEffect(()=>{
   if(speed>=0)return;
   let frame=0,last=performance.now(),ms=opts.current.getMs(),sought=0;
   const tick=(now:number)=>{
     ms=Math.max(0,ms-(now-last)*-speed);last=now;
     if(now-sought>=40||ms===0){sought=now;opts.current.seek(ms)}
     if(ms===0){setSpeed(0);return}
     frame=requestAnimationFrame(tick);
   };
   frame=requestAnimationFrame(tick);
   return ()=>cancelAnimationFrame(frame);
 },[speed]);
 function press(key:'J'|'K'|'L'){
   const o=opts.current;
   const next=shuttleSpeed(speedRef.current,key);
   if(next<=0){o.pause();o.setRate?.(1)}
   if(next>0){
     if(o.getMs()>=o.total-1)o.seek(0);
     o.setRate?.(next);o.play();
   }
   setSpeed(o.setRate||next<=0?next:Math.min(next,1));
 }
 function stop(){if(speedRef.current){setSpeed(0);opts.current.setRate?.(1)}}
 return {speed,press,stop};
}

/** Polite time announcements after keyboard moves, debounced so held keys do not flood a screen reader. */
export function useTimeAnnouncer(fps:number,delay=700){
 const [message,setMessage]=useState('');
 const timer=useRef(0);
 useEffect(()=>()=>window.clearTimeout(timer.current),[]);
 function announce(ms:number,prefix=''){
   window.clearTimeout(timer.current);
   timer.current=window.setTimeout(()=>setMessage(prefix+formatTimecode(ms,fps)),delay);
 }
 return {message,announce};
}
