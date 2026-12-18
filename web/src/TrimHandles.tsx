import {useEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {Magnet} from 'lucide-react';
import {snapPoints,trimBounds,trimTo,type Target,type Track} from './trimModel';
import type {LaneProps} from './LaneMenu';
import {arrangement} from './manualModel';
import './trimHandles.css';

type Result=NonNullable<ReturnType<typeof trimTo>>;
type Gesture={id:number;target:Target;x:number;scale:number;origin:number;points:number[];result?:Result};

export function useTrim({fps,draft,commit,busy,at,ko,pause,layers,saveLayers}:LaneProps & {layers:LaneProps['draft'];saveLayers:LaneProps['commit'];fps:number;at:number;ko:boolean;pause:()=>void}){
 const model=(track:number)=>track===1?draft:layers;
 const save=(track:number)=>track===1?commit:saveLayers;
 const [snap,toggle]=useState(true);
 const [hint,setHint]=useState('');
 const [preview,show]=useState<Result>();
 const gesture=useRef<Gesture>();
 const {starts,transitions}=arrangement(draft.clips);
 const total=layers.clips[0].durationMs;
 const pct=(ms:number)=>ms*100/Math.max(1,total)+'%';
 function cancel(){setHint('');gesture.current=undefined;show(undefined)}
 useEffect(()=>{
   if(!hint)return;
   const timer=window.setTimeout(()=>setHint(''),2600);
   return ()=>window.clearTimeout(timer);
 },[hint]);
 useEffect(()=>{
   cancel();
   function escape(e:KeyboardEvent){if(e.key==='Escape')cancel()}
   window.addEventListener('keydown',escape);
   window.addEventListener('blur',cancel);
   return ()=>{window.removeEventListener('keydown',escape);window.removeEventListener('blur',cancel)};
 },[draft,busy,fps]);
 function start(e:ReactPointerEvent<HTMLSpanElement>,target:Target,origin:number){
   if(busy||e.button!==0||gesture.current)return;
   const width=e.currentTarget.closest('.mx-lanes')?.getBoundingClientRect().width;
   if(!width)return;
   e.preventDefault();e.stopPropagation();
   setHint('');pause();
   try{e.currentTarget.setPointerCapture(e.pointerId)}catch{/* Pointer may already be released. */}
   gesture.current={id:e.pointerId,target,x:e.clientX,scale:total/width,origin,points:[...snapPoints(draft,at),...snapPoints(layers,at)]};
 }
 function move(e:ReactPointerEvent<HTMLSpanElement>){
   const g=gesture.current;
   if(!g||g.id!==e.pointerId||busy)return;
   if(Math.abs(e.clientX-g.x)<2){g.result=undefined;show(undefined);setHint('');return}
   const raw=g.origin+(e.clientX-g.x)*g.scale;
   g.result=trimTo(model(g.target.track),g.target,raw,snap&&!e.altKey?g.points:[],Math.min(400,7*g.scale),fps);
   const v=g.target.slot==null?undefined:layers.clips[g.target.index].inserts?.[g.target.slot];
   setHint(v&&g.target.edge==='in'&&raw<g.origin&&!v.sourceMs&&!v.label&&/\.(mp4|mov|m4v|webm|mp3|wav|m4a|aac|flac|ogg)$/i.test(v.path)
      ?(ko?'원본 시작점 · 가운데를 잡고 이동':'Source start · drag center to move'):'');
   show(g.result);
 }
 function end(e:ReactPointerEvent<HTMLSpanElement>){
   const g=gesture.current;
   if(!g||g.id!==e.pointerId)return;
   move(e);gesture.current=undefined;show(undefined);
   if(!busy&&g.result?.delta)save(g.target.track)(g.result.draft,g.result.ms);
 }
 function handles(track:Track){
   if(busy)return null;
   return model(track).clips.flatMap((c,index)=>{
     return (track===1?[undefined]:(c.inserts??[]).filter(v=>v.lane===track)).flatMap(item=>{
     const slot=item?c.inserts?.indexOf(item):undefined;
     if(track!==1&&!item)return [];
     const from=starts[index]+(item?.at??0);
     const width=item?.duration??(c.durationMs-(transitions[index]?.durationMs??0));
     return (['in','out'] as const).map(edge=>{
       const target={track,index,edge,slot};
       const x=edge==='in'?from:from+width;
       const name='V'+track+' · '+c.name+' · '+(ko?(edge==='in'?'시작점 조절':'끝점 조절'):(edge==='in'?'Trim start':'Trim end'));
       const bounds=trimBounds(model(track),target);if(!bounds)return null;
       return <span key={c.id+edge+slot} className={'trim-edge trim-'+edge} role="slider" tabIndex={0}
         aria-label={name} title={name} aria-valuemin={bounds.min} aria-valuemax={bounds.max} aria-valuenow={x}
         aria-valuetext={(bounds.length/1000).toFixed(3)+'s'}
         style={{left:pct(x),width:'min(8px, '+pct(width*.28)+')'}}
         onPointerDown={e=>start(e,target,x)} onPointerMove={move} onPointerUp={end}
         onLostPointerCapture={cancel} onPointerCancel={cancel}
         onClick={e=>e.stopPropagation()} onKeyDown={e=>{
           if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
           e.preventDefault();e.stopPropagation();
           const result=trimTo(model(track),target,x+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?10:1)*1000/fps,[],0,fps);
           if(result?.delta)save(track)(result.draft,result.ms);
         }}/>;
     });
    });
   });
 }
 const tip=ko?'자동 스냅 · Option/Alt를 누르면 일시 해제':'Snap · Hold Option/Alt to bypass';
 return {snap,handles,toggle:<button className="trim-toggle" aria-pressed={snap} title={tip} onClick={()=>toggle(!snap)}>
   <Magnet size={13}/>{ko?'스냅':'Snap'}</button>,
   feedback:hint?<span role="status" className="trim-readout">{hint}</span>:preview&&<span className="trim-readout">{preview.snap!==undefined?'◆ ':''}{(preview.duration/1000).toFixed(3)}s</span>,
   guide:preview&&<i className="trim-guide" data-snapped={preview.snap!==undefined}
     style={{left:pct(Math.max(0,Math.min(total,preview.value)))}}/>};
}
