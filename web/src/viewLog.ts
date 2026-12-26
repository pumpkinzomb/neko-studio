import {useEffect,useRef} from 'react';
import {currentAccount} from './accountStorage';

// Which parts of which saved revision the creator played here, in output time. A quiet record: it never waits, asks or
// reports a failure. What is on screen without playing, and an edit nobody saved yet, are not in it.
export type Span={revision:number;from_ms:number;to_ms:number};
const EVERY=10_000,MOST=50;

export class ViewLog{
 private open?:Span&{clock:number};
 private spans:Span[]=[];
 constructor(private send:(spans:Span[])=>void,private now=()=>performance.now()){}
 /** The playhead is here while playing. Going back, or ahead faster than time passes, is a jump: a new stretch. */
 at(revision:number,ms:number){
  const o=this.open,clock=this.now(),at=Math.round(ms);
  if(o&&o.revision===revision&&at>=o.to_ms-250&&at-o.to_ms<=clock-o.clock+1000){o.to_ms=Math.max(o.to_ms,at);o.clock=clock;return}
  this.stop();
  this.open={revision,from_ms:at,to_ms:at,clock};
 }
 stop(){this.keep();this.open=undefined}
 flush(){
  this.keep();
  while(this.spans.length)this.send(this.spans.splice(0,MOST));
 }
 private keep(){
  const o=this.open;
  if(o&&o.to_ms>o.from_ms)this.spans.push({revision:o.revision,from_ms:o.from_ms,to_ms:o.to_ms});
  if(o)o.from_ms=o.to_ms;
 }
}

const put=(id:string)=>(spans:Span[])=>{
 void fetch('/api/studio-views?session='+encodeURIComponent(id),{method:'PUT',keepalive:true,headers:{'Content-Type':'application/json'},body:JSON.stringify({spans})}).catch(()=>{});
};
/** revision: the saved revision that is playing; undefined while nothing plays or it is not saved. */
export function useViewLog(id:string,revision:number|undefined,ms:number){
 const log=useRef<ViewLog>(undefined);
 useEffect(()=>{
  if(!revision||!currentAccount())return;
  const l=log.current=new ViewLog(put(id)),flush=()=>l.flush(),hide=()=>{if(document.hidden)l.flush()};
  const timer=setInterval(flush,EVERY);
  document.addEventListener('visibilitychange',hide);window.addEventListener('pagehide',flush);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',flush);l.stop();l.flush();log.current=undefined};
 },[id,revision]);
 useEffect(()=>{if(revision)log.current?.at(revision,ms)},[revision,ms]);
}
