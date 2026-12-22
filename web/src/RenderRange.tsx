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
export function shiftRegion(r:Region,delta:number,count:number,edge='move'):Region{
 const {startFrame:a,endFrame:b}=r;
 if(edge==='in')return regionAt(Math.min(a+delta,b-1),b,count);
 if(edge==='out')return regionAt(a,Math.max(b+delta,a+1),count);
 const move=Math.max(-a,Math.min(count-b,Math.round(delta)));
 return {startFrame:a+move,endFrame:b+move};
}
export function RenderRange({region,setRegion,count,fps,ko,busy,pause}:RangeProps&{count:number;fps:number;ko:boolean;busy:boolean;pause:()=>void}){
 const drag=useRef<{pointer:number;origin:number;x:number;before?:Region;edge?:string;active:boolean}>();
 const frame=(e:PointerEvent<HTMLDivElement>)=>{
  const r=e.currentTarget.getBoundingClientRect();
  return Math.round((e.clientX-r.left)*count/Math.max(1,r.width));
 };
 const hint=ko?'가운데를 끌어 이동 · 양끝으로 길이 조절 · 두 번 클릭해 초기화':'Drag center to move · drag ends to resize · double-click to clear';
 const mid=region?100*(region.startFrame+region.endFrame)/(2*count)+'%':'50%';
 const at=(n:number)=>100*n/count+'%';
 return <div className="render-range" title={region?rangeText(region,fps)+' · '+hint:hint}
   onClick={e=>e.stopPropagation()} onDoubleClick={()=>!busy&&setRegion()}
   onPointerDown={e=>{
    if(busy||e.button!==0||drag.current)return;
    e.stopPropagation();pause();
    const edge=(e.target as HTMLElement).dataset.edge;
    drag.current={pointer:e.pointerId,origin:frame(e),x:e.clientX,edge,before:region,active:false};
    e.currentTarget.setPointerCapture(e.pointerId);
   }}
   onPointerMove={e=>{
    const d=drag.current;if(!d||d.pointer!==e.pointerId)return;
    if(busy||(!d.active&&Math.abs(e.clientX-d.x)<2))return;
    d.active=true;
    const pos=frame(e);
    setRegion(d.before&&d.edge?shiftRegion(d.before,pos-d.origin,count,d.edge):regionAt(d.origin,pos,count));
   }}
   onPointerUp={e=>{if(drag.current?.pointer===e.pointerId)drag.current=undefined}}
   onLostPointerCapture={e=>{if(drag.current?.pointer===e.pointerId)drag.current=undefined}}
   onPointerCancel={e=>{const d=drag.current;if(d?.pointer===e.pointerId){drag.current=undefined;if(d.active)setRegion(d.before)}}}>
  {region?<><span className="render-band" data-edge="move" style={{left:at(region.startFrame),width:at(region.endFrame-region.startFrame)}}/>
   <span className="range-grip" data-edge="move" style={{left:'clamp(12px,calc('+mid+' - 6px),100% - 24px)'}}/>
   {(['in','out'] as const).map(edge=>{
    const start=edge==='in',value=start?region.startFrame:region.endFrame;
    return <button key={edge} type="button" data-edge={edge} disabled={busy} aria-label={start?(ko?'렌더 시작':'Render start'):(ko?'렌더 끝':'Render end')}
     title={hint} style={{left:start?'clamp(0px,min('+at(value)+', '+mid+' - 18px),100% - 36px)':'clamp(24px,max('+at(value)+' - 12px, '+mid+' + 6px),100% - 12px)'}} onKeyDown={e=>{
      if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();e.stopPropagation();if(!busy)setRegion();return}
      if(!['ArrowLeft','ArrowRight','Escape'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();if(e.key==='Escape')return setRegion();
      const delta=(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?10:1);
      setRegion(shiftRegion(region,delta,count,edge));
     }}/>;
   })}</>:<span className="range-label">{ko?'끌어서 렌더 구간 지정':'Drag to set render range'}</span>}
 </div>;
}
