import './clipWave.css';
import {memo,useEffect,useRef,useState,useMemo} from 'react';
import {mainAccents,peakWave,type MusicMap} from './musicMap';

export function visibleRange(left:number,width:number,viewport:number):[number,number,number]{
 const a=Math.max(0,Math.floor(-left/64)*64-64);
 const b=Math.min(width,Math.ceil((viewport-left)/64)*64+64);
 return b>a?[a,b,width]:[0,0,0];
}

// A timeline has many waveform tiles but only one viewport. Batch all reads
// before scheduling state updates; never attach one scroll listener per clip.
type Range = ReturnType<typeof visibleRange>;
type Subscriber = (range:Range)=>void;
function viewport(root:Element){
 const tiles=new Map<SVGSVGElement,Subscriber>();
 let frame:number|undefined;
 function schedule(){
   if(frame!==undefined)return;
   frame=requestAnimationFrame(()=>{
     frame=undefined;
     const view=root.getBoundingClientRect();
     const updates=Array.from(tiles,([el,put])=>{
       const box=el.getBoundingClientRect();
       return {put,range:visibleRange(box.left-view.left,box.width,view.width)};
     });
     for(const {put,range} of updates)put(range);
   });
 }
 const observer=new ResizeObserver(schedule);
 observer.observe(root);
 root.addEventListener('scroll',schedule,{passive:true});
 return (el:SVGSVGElement,put:Subscriber)=>{
   tiles.set(el,put);
   observer.observe(el);
   schedule();
   return ()=>{
     observer.unobserve(el);
     tiles.delete(el);
     if(tiles.size)return;
     if(frame!==undefined)cancelAnimationFrame(frame);
     observer.disconnect();
     root.removeEventListener('scroll',schedule);
     viewports.delete(root);
   };
 };
}
const viewports=new WeakMap<Element,ReturnType<typeof viewport>>();

export function observeWave(root:Element,el:SVGSVGElement,put:Subscriber){
 const subscribe=viewports.get(root)??viewport(root);
 viewports.set(root,subscribe);
 return subscribe(el,put);
}

export function WaveBands({body,tips,near,muted,width}:{body:string;tips:string;near:string;muted:boolean;width:number}){
 return <>
  {!muted&&<>
    <rect y={10} width={width} height={46} fill="#44caaa" opacity=".09"/>
    <path d={'M0 33H'+width} stroke="currentColor" opacity=".4" vectorEffect="non-scaling-stroke"/>
  </>}
  <path d={body} stroke="currentColor" strokeWidth={1.05} fill="none"/>
  {near&&<path d={near} stroke="#efb950" strokeWidth={1.02} fill="none"/>}
  {!muted&&<path d={'M0 10H'+width+'M0 56H'+width} stroke="currentColor" strokeOpacity=".8" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" fill="none"/>}
  {tips&&<path d={tips} stroke="#ff4055" strokeWidth={1} fill="none"/>}
 </>
}

export const VisibleWave=memo(function VisibleWave({map,sourceMs,span,muted,ko,gain=100,beats=false}:{
 map:MusicMap;sourceMs:number;span:number;muted:boolean;ko:boolean;gain?:number;beats?:boolean
}){
 const ref=useRef<SVGSVGElement>(null);
 const [[a,b,w],set]=useState([0,0,0]);
 useEffect(()=>{
  const el=ref.current!,root=el.closest('.mx-scroll');
  if(!root)return;
  return observeWave(root,el,next=>set(prev=>prev.every((x,i)=>x===next[i])?prev:next));
 },[]);
 const columns=Math.max(1,Math.min(3200,Math.ceil(b-a)));
 const {body,tips,near}=useMemo(()=>w?peakWave(map.wave,(sourceMs+a*span/w)/1000,(b-a)*span/w/1000,columns,gain,muted):{body:'',tips:'',near:''},[map,sourceMs,span,a,b,w,columns,gain,muted]);
 const hits=useMemo(()=>beats?mainAccents(map):[],[beats,map]);
 return <svg ref={ref} className={beats?undefined:'clip-wave'} data-muted={muted} role="img"
  aria-label={muted?(ko?'원본 파형 · 보조 영상 음소거':'Source waveform · overlay muted'):(ko?'원본 오디오 파형':'Source audio waveform')}
  viewBox={'0 0 '+(w||1)+' 66'} preserveAspectRatio="none">
  {w>0&&<g transform={'translate('+a+' 0) scale('+((b-a)/columns)+' 1)'}><WaveBands {...{body,tips,near,muted}} width={columns}/></g>}
  {w>0&&hits.map(p=>{const x=(p.time*1000-sourceMs)*w/span;return x>=a&&x<b?<rect key={p.time} x={x} y={0} width={2} height={22} fill="#ecb75d"/>:null})}

 </svg>;
});
