import {stable} from './editCompare';
import {checkTimeline} from '../timeline.mjs';
import type {Draft} from './manualModel';

// A mismatched or missing ancestor is never permission to replace a browser edit.
export function reviewSource(local:Draft|null,server:Draft,revision:number,base:string|null){
 if(!local||stable(local)===stable(server))return 'server';
 try{
  const old=JSON.parse(base??'null');
  if(Number.isSafeInteger(old?.revision)&&old.revision>0&&old.revision<revision&&
    stable(checkTimeline(old.data))===stable(local))return 'server';
 }catch{/* Preserve an unverified local draft. */}
 return 'both';
}
export function warnOnUnload(e:BeforeUnloadEvent){
 e.preventDefault();
 if(typeof BeforeUnloadEvent!=='undefined'&&e instanceof BeforeUnloadEvent)e.returnValue=true;
}

// Project-scoped invalidations; no timer and no draft payload in the stream.
export function watchTimeline(id:string,current:()=>number,refresh:(revision?:number)=>void){
 const changed=(event:Event)=>{
   const detail=(event as CustomEvent<{id:string;revision?:number}>).detail;
   if(detail?.id===id&&(detail.revision===undefined||Number.isSafeInteger(detail.revision)&&detail.revision>current()))refresh(detail.revision);
 };
 window.addEventListener('studio-timeline-change',changed);
 return ()=>window.removeEventListener('studio-timeline-change',changed);
}

// Both the displayed edit and the persisted browser draft must still match the server baseline.
export function canPull(rev:number|undefined,next:number,baseline:string,current:string,stored:string|null){
 return rev!==undefined&&rev>0&&next>rev&&!!baseline&&baseline===current&&current===stored;
}
