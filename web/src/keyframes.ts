import type {Insert} from './videoLayers';

export type Pose=Pick<Insert,'x'|'y'|'size'|'opacity'>;
export type Ease='linear'|'in'|'out'|'smooth';
export type MotionKey=Pose&{ms:number;ease?:Ease;curve?:[number,number]};
export function easeAt(u:number,ease:Ease='linear',curve?:MotionKey['curve']){
 if(curve){
  const [a,b]=curve;
  return 3*u*(1-u)*((1-u)*a+u*b)/100+u*u*u;
 }
 if(ease==='in')return u*u;
 if(ease==='out')return u*(2-u);
 if(ease==='smooth')return u*u*(3-2*u);
 return u;
}
export const maxKeys=32;
export function poseAt(v:Insert,ms:number):Pose{
 const keys=v.keyframes;
 const {x,y,size,opacity}=v;
 if(!keys?.length)return {x,y,size,opacity};
 const i=keys.findIndex(k=>k.ms>=ms);
 const b=keys[i<0?keys.length-1:i],a=i<=0?b:keys[i-1];
 const u=a===b?0:easeAt((ms-a.ms)/(b.ms-a.ms),a.ease,a.curve);
 const mix=(key:keyof Pose)=>a[key]+(b[key]-a[key])*u;
 return {x:mix('x'),y:mix('y'),size:mix('size'),opacity:mix('opacity')};
}
export function setPose(v:Insert,ms:number,patch:Partial<Pose>,force=false):Insert{
 if(!force&&!v.keyframes?.length)return {...v,...patch};
 const keys=v.keyframes??[];
 const t=Math.round(ms);
 const kept=keys.filter(k=>k.ms!==t);
 if(kept.length>=maxKeys||t<0||t>=v.duration)return v;
 const pose={...poseAt(v,t),...patch};
 const ease=keys.find(k=>k.ms===t)?.ease;
 const curve=keys.find(k=>k.ms===t)?.curve;
 const key={ms:t,...(curve?{curve}:{}),...(ease?{ease}:{}),x:Math.round(pose.x),y:Math.round(pose.y),size:Math.round(pose.size),opacity:Math.round(pose.opacity)};
 return {...v,keyframes:[...kept,key].sort((a,b)=>a.ms-b.ms)};
}
export function removeKey(v:Insert,ms:number):Insert{
 const keyframes=v.keyframes?.filter(k=>k.ms!==ms);
 if(keyframes?.length)return {...v,keyframes};
 return {...v,...poseAt(v,ms),keyframes:undefined};
}
// Off-screen keys are retained so extending a trimmed clip recovers the original motion.
export function rebaseKeys(v:Insert,trim:number):Insert{
 return v.keyframes?.length&&trim?{...v,keyframes:v.keyframes.map(k=>({...k,ms:k.ms-trim}))}:v;
}
