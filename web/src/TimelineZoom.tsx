import {useLayoutEffect,useRef,useState,type RefObject} from 'react';
import {Minus,Plus,Maximize2} from 'lucide-react';

export const frameStep=(ms:number,step:number,total:number,fps=30)=>
 Math.max(0,Math.min(total,Math.round((Math.round(ms*fps/1000)+step)*1000/fps)));
export function wheelScale(zoom:number,delta:number,pinch:boolean){
 return Math.max(1,Math.min(64,zoom*Math.exp(-delta*(pinch?.012:.0035))));
}
export const zoomOffset=(left:number,x:number,ratio:number)=>(left+x)*ratio-x;
export function useZoom(ref:RefObject<HTMLDivElement>,at:number,total:number){
 const [zoom,commit]=useState(1);
 const anchor=useRef<number>();
 const pending=useRef(1);
 function set(n:number){
   anchor.current=undefined;
   pending.current=Math.min(64,Math.max(1,n));
   commit(pending.current);
 }
 const [width,resize]=useState(0);
 const old=useRef({zoom:0,width:0,at:-1});
 useLayoutEffect(()=>{
   const el=ref.current;if(!el)return;
   const update=()=>resize(el.clientWidth);update();
   const wheel=(e:WheelEvent)=>{
     const pinch=e.ctrlKey||e.metaKey;
     if(!e.deltaY||(!pinch&&(e.shiftKey||Math.abs(e.deltaX)>=Math.abs(e.deltaY))))return;
     // Leave horizontal pans and the track-label column's vertical scroll native.
     e.preventDefault();
     const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?el.clientHeight:1);
     const next=wheelScale(pending.current,delta,pinch);
     if(next===pending.current)return;
     pending.current=next;
     anchor.current=Math.max(0,Math.min(el.clientWidth,e.clientX-el.getBoundingClientRect().left));
     commit(next);
   };
   el.addEventListener('wheel',wheel,{passive:false});
   const observer=new ResizeObserver(update);observer.observe(el);
   return()=>{observer.disconnect();el.removeEventListener('wheel',wheel)};
 },[ref]);
 useLayoutEffect(()=>{
   const el=ref.current;if(!el||!width)return;
   const pos=at/Math.max(1,total)*el.scrollWidth;
   const prev=old.current;
   if(zoom===1)el.scrollLeft=0;
   else if(anchor.current!=null&&prev.zoom&&prev.zoom!==zoom)
     el.scrollLeft=zoomOffset(el.scrollLeft,anchor.current,zoom/prev.zoom);
   else if(prev.width!==width||prev.zoom!==zoom)el.scrollLeft=pos-width/2;
   else if(prev.at!==at&&(pos<el.scrollLeft||pos>el.scrollLeft+width-2))el.scrollLeft=pos-width*.3;
   anchor.current=undefined;old.current={zoom,width,at};
 },[zoom,width,at,total,ref]);
 return {zoom,width,set};
}
export function Zoom({zoom,set,ko}:{zoom:number;set:(n:number)=>void;ko:boolean}){
 const label=ko?'타임라인 확대율':'Timeline zoom';
 const hint=ko?'위아래 스크롤 또는 핀치로 확대·축소 · 좌우로 이동':'Scroll vertically or pinch to zoom · scroll sideways to pan';
 return <div className="timeline-zoom" title={hint}>
 <button type="button" aria-label={ko?'축소':'Zoom out'} title={ko?'축소 (−)':'Zoom out (−)'} disabled={zoom<=1} onClick={()=>set(zoom/2)}><Minus size={13}/></button>
 <input type="range" aria-label={label} aria-valuetext={Number(zoom.toFixed(2))+'×'} min={0} max={6} step={.01} value={Math.log2(zoom)} onChange={e=>set(2**Number(e.target.value))}/>
 <button type="button" aria-label={ko?'확대':'Zoom in'} title={ko?'확대 (+)':'Zoom in (+)'} disabled={zoom>=64} onClick={()=>set(zoom*2)}><Plus size={13}/></button>
 <button type="button" aria-label={ko?'전체 맞춤':'Fit timeline'} title={ko?'전체 맞춤':'Fit timeline'} onClick={()=>set(1)}><Maximize2 size={12}/>{zoom===1?(ko?'전체':'Fit'):Number(zoom.toFixed(1))+'×'}</button></div>
}
