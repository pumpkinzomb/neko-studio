import {poseAt,type MotionKey} from './keyframes';
import {TEXT_MIN} from '../timeline.mjs';
import type {Insert} from './videoLayers';
import type {LayerMask} from './layerMask';

type Props={v:Insert;segment:number;ko:boolean;locked?:boolean;pause:()=>void;jump:(t:number)=>void;put:(p:Partial<Insert>)=>void;text:boolean};
export function MotionTools({v,segment,ko,locked,pause,jump,put,text}:Props){
 const keys=v.keyframes??[],key=keys[segment];
 const t=(a:string,b:string)=>ko?a:b;
 const [a,b]=key?.curve??({linear:[33,67],smooth:[0,100],in:[0,33],out:[67,100]}[key?.ease??'linear']);
 const change=(index:number,patch:Partial<MotionKey>)=>{
  if(!locked)put({keyframes:keys.map((k,i)=>index===i?{...k,...patch}:k)});
 };
 return <details className="motion-graph"><summary>{t('속성별 키프레임 · 곡선','Property lanes · curve')}</summary>
 {(['x','y','size','opacity'] as const).map((prop,i)=><div key={prop}>
  <small>{(ko?['가로','세로','크기','불투명도']:['X','Y','Size','Opacity'])[i]}</small>
  <svg viewBox="0 0 200 44" preserveAspectRatio="none">
   <polyline fill="none" stroke="currentColor" points={Array.from({length:101},(_,n)=>(4+n*1.92)+','+(40-.36*poseAt(v,n*v.duration/100)[prop])).join(' ')}/>
   {keys.map((k,j)=>k.ms<0||k.ms>=v.duration?null:<circle key={k.ms} cx={4+192*k.ms/v.duration} cy={40-.36*k[prop]} r="4"
     onPointerDown={e=>{pause();jump(v.at+k.ms);e.currentTarget.setPointerCapture(e.pointerId)}}
     onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)){
       const r=e.currentTarget.ownerSVGElement!.getBoundingClientRect();
       const value=Math.round((40-44*(e.clientY-r.top)/r.height)/.36);
       change(j,{[prop]:Math.max(prop==='size'?(text?TEXT_MIN:10):0,Math.min(100,value))});
     }}}><title>{k.ms} ms · {k[prop]}%</title></circle>)}
  </svg>
 </div>)}
 {key?<><small>{t('다음 키까지 · 손잡이를 위아래로 이동','To next key · drag handles vertically')}</small>
 <svg viewBox="-6 -6 112 112" style={{maxHeight:145}}>
  <path d={'M0 100L33.333 '+(100-a)+' M100 0L66.667 '+(100-b)} stroke="currentColor" opacity=".5"/>
  <path d={'M0 100C33.333 '+(100-a)+' 66.667 '+(100-b)+' 100 0'} stroke="var(--blue)" fill="none" strokeWidth="2"/>
  {[a,b].map((n,i)=><circle key={i} cx={100*(i+1)/3} cy={100-n} r="5"
   onPointerDown={e=>{pause();e.currentTarget.setPointerCapture(e.pointerId)}}
   onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)){
    const el=e.currentTarget.ownerSVGElement!,matrix=el.getScreenCTM();if(!matrix)return;
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
    const y=Math.max(0,Math.min(100,Math.round(100-p.y)));
    change(segment,{curve:i?[a,y]:[y,b]});
   }}}/>)}
 </svg>
 {[a,b].map((n,i)=><label key={i}>P{i+1} · {n}<input type="range" min={0} max={100} value={n} disabled={locked} onChange={e=>change(segment,{curve:i?[a,+e.target.value]:[+e.target.value,b]})}/></label>)}
 </>:<small>{t('두 키 사이로 재생 헤드를 옮기세요.','Move playhead between keys.')}</small>}
 </details>
}

export function MaskPad({mask,ko,locked,put,pause}:{mask:LayerMask;ko:boolean;locked?:boolean;put:Props['put'];pause:Props['pause']}){
 const {cx=50,cy=50,rotation=0}=mask;
 function move(e:React.PointerEvent<HTMLDivElement>){
  if(locked)return;
  const r=e.currentTarget.getBoundingClientRect();
  const pct=(n:number)=>Math.round(Math.min(1,Math.max(0,n))*100);
  put({mask:{...mask,cx:pct((e.clientX-r.left)/r.width),cy:pct((e.clientY-r.top)/r.height)}});
 }
 return <>
 <div className="mask-pad" title={ko?'드래그로 마스크 중심 이동':'Drag mask center'}
  onPointerDown={e=>{pause();e.currentTarget.setPointerCapture(e.pointerId);move(e)}}
  onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))move(e)}}>
  <span style={{left:cx+'%',top:cy+'%',width:mask.size+'%',height:mask.size+'%',transform:'translate(-50%,-50%) rotate('+(rotation+(mask.shape==='diamond'?45:0))+'deg) scale('+(mask.shape==='diamond'?.707:1)+')',borderRadius:['ellipse','circle'].includes(mask.shape)?'50%':0}}/>
 </div>
 <button type="button" disabled={locked} onClick={()=>put({mask:{...mask,cx:50,cy:50,rotation:0}})}>{ko?'중앙 복원':'Recenter'} · {cx}, {cy}</button>
 {mask.shape!=='circle'&&<label>{ko?'회전':'Rotation'} {rotation}°<input type="range" min={-180} max={180} value={rotation} disabled={locked} onPointerDown={pause} onChange={e=>put({mask:{...mask,rotation:+e.target.value}})}/></label>}
 </>;
}
