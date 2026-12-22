import {isStill,isSound} from './tracks';
import type {Artifact} from './types';
export type ImportSource=(file:Artifact,lane?:number,ms?:number)=>void;

export function sourceLength(file:Artifact):Promise<number>{
 if(isStill(file.path))return Promise.resolve(5000);
 return new Promise((resolve,reject)=>{
   const el=document.createElement(isSound(file.path)?'audio':'video');
   const done=(ok:boolean)=>{
     const ms=Math.round(el.duration*1000);
     clearTimeout(timer);el.onloadedmetadata=null;el.onerror=null;
     el.removeAttribute('src');el.load();
     if(ok&&Number.isSafeInteger(ms)&&ms>0)resolve(ms);
     else reject(Error('Invalid media duration'));
   };
   const timer=setTimeout(()=>done(false),15000);
   el.preload='metadata';el.muted=true;
   el.onloadedmetadata=()=>done(true);el.onerror=()=>done(false);if(file.url.startsWith('http://127.0.0.1:'))el.crossOrigin='anonymous';el.src=file.url;
 });
}
