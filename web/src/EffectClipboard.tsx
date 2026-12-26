import {useState} from 'react';
import type {Caption} from './captionDirection';
import type {Insert} from './videoLayers';
import type {Kind} from './tracks';
import type {Typography} from './Typography';
import {poseAt,type MotionKey} from './keyframes';

function style(source?:Typography,target?:Typography){
 const {marks,keyword,...rest}=source??{};
 return {...rest,marks:target?.marks,keyword:target?.keyword};
}
export function capture(kind:Kind,v:Insert){
 if(kind==='audio')return {kind,gain:v.gain} as const;
 const {x,y,size,opacity,mask,frame,duration,keyframes}=v;
 const keys=new Map<number,MotionKey>();
 for(const k of keyframes??[]){
   const ms=Math.max(0,Math.min(duration-1,k.ms));
   const p=poseAt(v,ms);
   keys.set(ms,{ms,ease:k.ease,curve:k.curve,x:Math.round(p.x),y:Math.round(p.y),size:Math.round(p.size),opacity:Math.round(p.opacity)});
 }
 return structuredClone({kind,x,y,size,opacity,mask,frame,duration,keys:[...keys.values()],typography:style(v.typography)});
}
export function captionStyle(q:Caption){
 const {point,direction,comicRole}=q;
 return structuredClone({kind:'caption' as const,point,direction,comicRole,typography:style(q.typography)});
}
type Effects=ReturnType<typeof capture>|ReturnType<typeof captionStyle>;
export function pasteInsert(e:Effects,kind:Kind,v:Insert):Partial<Insert>{
 if(e.kind!==kind)return {};
 if(e.kind==='audio')return {gain:e.gain};
 const {x,y,size,opacity,mask,frame}=e;
 const keys=new Map<number,MotionKey>();
 for(const k of e.keys){
   const ms=Math.round(k.ms*(v.duration-1)/Math.max(1,e.duration-1));
   keys.set(ms,{...k,ms});
 }
 return {x,y,size,opacity,keyframes:keys.size?[...keys.values()]:undefined,
   ...(kind==='text'?{typography:style(e.typography,v.typography)}:{mask,frame})};
}
export function pasteCaption(e:Effects,q:Caption):Caption{
 if(e.kind!=='caption'||q.styleLocked)return q;
 return {...q,point:e.point,direction:e.direction,comicRole:e.comicRole,typography:style(e.typography,q.typography)};
}
export function useEffects(){
 const [value,copy]=useState<Effects>();
 return {value,copy};
}
export type EffectProps={effects:ReturnType<typeof useEffects>};
export function EffectButtons({effects,ko,kind,read,apply,locked}:EffectProps&{
 ko:boolean;kind:Effects['kind'];read:()=>Effects;apply:(e:Effects)=>void;locked?:boolean
}){
 const e=effects.value;
 return <div className="motion-keys">
  <button type="button" onClick={()=>effects.copy(read())}>{ko?'효과 복사':'Copy effects'}</button>
  <button type="button" disabled={locked||kind!==e?.kind} title={ko?'같은 종류에만 적용 · 내용과 구간 유지':'Same type only · keep content and timing'}
   onClick={()=>{if(!locked&&e?.kind===kind)apply(e)}}>{ko?'효과 붙여넣기':'Paste effects'}</button>
 </div>;
}
