import {useLayoutEffect,useRef,useState,type RefObject} from 'react';
import {Minus,Plus,Maximize2} from 'lucide-react';

export const frameStep=(ms:number,step:number,total:number,fps=30)=>
 Math.max(0,Math.min(total,Math.round((Math.round(ms*fps/1000)+step)*1000/fps)));
export function useZoom(ref:RefObject<HTMLDivElement>,at:number,total:number){
 const [zoom,set]=useState(1);
 const [width,resize]=useState(0);
 const old=useRef({zoom:0,width:0,at:-1});
 useLayoutEffect(()=>{
   const el=ref.current;if(!el)return;
   const update=()=>resize(el.clientWidth);update();
   const observer=new ResizeObserver(update);observer.observe(el);return()=>observer.disconnect();
 },[ref]);
 useLayoutEffect(()=>{
   const el=ref.current;if(!el||!width)return;
   const pos=at/Math.max(1,total)*el.scrollWidth;
   const prev=old.current;
   if(zoom===1)el.scrollLeft=0;
   else if(prev.width!==width||prev.zoom!==zoom)el.scrollLeft=pos-width/2;
   else if(prev.at!==at&&(pos<el.scrollLeft||pos>el.scrollLeft+width-2))el.scrollLeft=pos-width*.3;
   old.current={zoom,width,at};
 },[zoom,width,at,total,ref]);
 return {zoom,width,set};
}
export function Zoom({zoom,set,ko}:{zoom:number;set:(n:number)=>void;ko:boolean}){
 return <div className="timeline-zoom">
 <button type="button" aria-label={ko?'축소':'Zoom out'} disabled={zoom===1} onClick={()=>set(zoom/2)}><Minus size={13}/></button>
 <button type="button" aria-label={ko?'전체 맞춤':'Fit timeline'} title={ko?'전체 맞춤':'Fit timeline'} onClick={()=>set(1)}><Maximize2 size={12}/>{zoom===1?(ko?'전체':'Fit'):zoom+'×'}</button>
 <button type="button" aria-label={ko?'확대':'Zoom in'} disabled={zoom>=64} onClick={()=>set(zoom*2)}><Plus size={13}/></button></div>
}
