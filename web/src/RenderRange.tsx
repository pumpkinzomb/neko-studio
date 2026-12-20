import {useRef,type PointerEvent} from 'react';

export type Region={startFrame:number;endFrame:number};
export type RangeProps={region?:Region;setRegion:(r?:Region)=>void};
export function regionAt(a:number,b:number,count:number):Region{
 const startFrame=Math.max(0,Math.min(count-1,Math.round(Math.min(a,b))));
 return {startFrame,endFrame:Math.min(count,Math.max(startFrame+1,Math.round(Math.max(a,b))))};
}
export function rangeText(r:Region,fps:number){
 const format=(n:number)=>Math.floor(n/fps/60)+':'+(Math.floor(n/fps)%60).toString().padStart(2,'0')+'.'+Math.round((n%fps)*1000/fps).toString().padStart(3,'0');
 return format(r.startFrame)+' – '+format(r.endFrame)+' · '+((r.endFrame-r.startFrame)/fps).toFixed(2)+' s';
}
export function RenderRange({region,setRegion,count,fps,ko,busy,pause}:RangeProps&{count:number;fps:number;ko:boolean;busy:boolean;pause:()=>void}){
 const drag=useRef<{pointer:number;fixed:number;before?:Region;edge?:string}>();
 const frame=(e:PointerEvent<HTMLDivElement>)=>{
  const r=e.currentTarget.getBoundingClientRect();
  return Math.round((e.clientX-r.left)*count/Math.max(1,r.width));
 };
 const hint=ko?'드래그로 렌더 구간 지정 · 두 번 클릭하면 전체':'Drag to select a render range · double-click to clear';
 const at=(n:number)=>100*n/count+'%';
 return <div className="render-range" title={region?rangeText(region,fps)+' · '+hint:hint}
   onClick={e=>e.stopPropagation()} onDoubleClick={()=>!busy&&setRegion()}
   onPointerDown={e=>{
    if(busy||e.button!==0)return;
    e.stopPropagation();pause();
    const edge=(e.target as HTMLElement).dataset.edge;
    const fixed=region&&edge?(edge==='in'?region.endFrame:region.startFrame):frame(e);
    drag.current={pointer:e.pointerId,fixed,edge,before:region};
    e.currentTarget.setPointerCapture(e.pointerId);
    if(!edge)setRegion(regionAt(fixed,fixed,count));
   }}
   onPointerMove={e=>{
    const d=drag.current;if(!d||d.pointer!==e.pointerId)return;
    const pos=frame(e);
    setRegion(regionAt(d.fixed,d.edge==='in'?Math.min(pos,d.fixed-1):d.edge==='out'?Math.max(pos,d.fixed+1):pos,count));
   }}
   onPointerUp={()=>{drag.current=undefined}}
   onPointerCancel={()=>{if(drag.current)setRegion(drag.current.before);drag.current=undefined}}>
  {region?<><span className="render-band" style={{left:at(region.startFrame),width:at(region.endFrame-region.startFrame)}}/>
   {(['in','out'] as const).map(edge=>{
    const start=edge==='in',value=start?region.startFrame:region.endFrame;
    return <button key={edge} type="button" data-edge={edge} disabled={busy} aria-label={start?(ko?'렌더 시작':'Render start'):(ko?'렌더 끝':'Render end')}
     style={{left:at(value)}} onKeyDown={e=>{
      if(!['ArrowLeft','ArrowRight','Escape'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();if(e.key==='Escape')return setRegion();
      const next=value+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?10:1);
      setRegion(start?regionAt(Math.min(next,region.endFrame-1),region.endFrame,count):regionAt(region.startFrame,Math.max(next,region.startFrame+1),count));
     }}/>;
   })}</>:<span className="range-label">{ko?'끌어서 렌더 구간 지정':'Drag to set render range'}</span>}
 </div>;
}
