import './clipWave.css';
import {memo,useEffect,useRef,useState,useMemo} from 'react';
import {mainAccents,wavePath,type MusicMap} from './musicMap';

export function visibleRange(left:number,width:number,viewport:number):[number,number,number]{
 const a=Math.max(0,Math.floor(-left/64)*64-64);
 const b=Math.min(width,Math.ceil((viewport-left)/64)*64+64);
 return b>a?[a,b,width]:[0,0,0];
}

export const VisibleWave=memo(function VisibleWave({map,sourceMs,span,muted,ko,beats=false}:{
 map:MusicMap;sourceMs:number;span:number;muted:boolean;ko:boolean;beats?:boolean
}){
 const ref=useRef<SVGSVGElement>(null);
 const [[a,b,w],set]=useState([0,0,0]);
 useEffect(()=>{
  const el=ref.current!,root=el.closest('.mx-scroll');
  if(!root)return;
  let frame=0;
  const update=()=>{
   cancelAnimationFrame(frame);
   frame=requestAnimationFrame(()=>{
    const box=el.getBoundingClientRect(),r=root.getBoundingClientRect();
    const next=visibleRange(box.left-r.left,box.width,r.width);
    set(prev=>prev.every((x,i)=>x===next[i])?prev:next);
   });
  };
  const observer=new ResizeObserver(update);
  observer.observe(el);observer.observe(root);
  root.addEventListener('scroll',update,{passive:true});update();
  return ()=>{observer.disconnect();root.removeEventListener('scroll',update);cancelAnimationFrame(frame)};
 });
 const columns=Math.max(1,Math.min(3200,Math.ceil(b-a)));
 const path=useMemo(()=>w?wavePath(map.wave,(sourceMs+a*span/w)/1000,(b-a)*span/w/1000,columns,true):'',[map,sourceMs,span,a,b,w,columns]);
 const hits=useMemo(()=>beats?mainAccents(map):[],[beats,map]);
 return <svg ref={ref} className={beats?undefined:'clip-wave'} data-muted={muted} role="img"
  aria-label={muted?(ko?'원본 파형 · 보조 영상 음소거':'Source waveform · overlay muted'):(ko?'원본 오디오 파형':'Source audio waveform')}
  viewBox={'0 0 '+(w||1)+' 66'} preserveAspectRatio="none">
  {w>0&&<g transform={'translate('+a+' 0) scale('+((b-a)/columns)+' 1)'}><path d={path} stroke="currentColor" strokeWidth={1.4} fill="none"/></g>}
  {w>0&&hits.map(p=>{const x=(p.time*1000-sourceMs)*w/span;return x>=a&&x<b?<rect key={p.time} x={x} y={0} width={2} height={22} fill="#ecb75d"/>:null})}
 </svg>;
});
