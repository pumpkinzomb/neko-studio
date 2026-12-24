import {useMemo,useRef,useSyncExternalStore} from 'react';
import {usePointerReorder} from './usePointerReorder';
import {arrangement,type Clip} from './manualModel';
import {TRANSITION_TYPES,type Transition} from './cut/cutModel';
export type Live={rangeForCut?:(clipId:string)=>void;rewire?:(ids:string[],from:string,file:import('./types').Artifact)=>Promise<void>;id:string;clips:Clip[];index:number;pick:(i:number)=>void;move:(a:number,b:number)=>void;join:(i:number,t:Transition)=>void};
const entries=new Map<string,Live>();
const watchers=new Set<()=>void>();
export function publish(d:Live){
 entries.set(d.id,d);watchers.forEach(w=>w());
 return ()=>{if(entries.get(d.id)===d){entries.delete(d.id);watchers.forEach(w=>w())}};
}
export function useLive(id:string){
 return useSyncExternalStore(cb=>{watchers.add(cb);return()=>{watchers.delete(cb)}},()=>entries.get(id));
}
export function Join({clips,i,ko,onChange,layout}:{layout?:ReturnType<typeof arrangement>;clips:Clip[];i:number;ko:boolean;onChange:(t:Transition)=>void}){
 const t=(layout??arrangement(clips)).transitions[i];if(!t)return null;
 const cap=Math.min(1500,Math.floor(Math.min(clips[i].durationMs,clips[i+1].durationMs)/2));
 return <div className="mix-join"><span>{ko?'전환':'Transition'} · {i+1} → {i+2}</span>
 <select aria-label={ko?'씬 전환':'Transition'} value={t.type} onChange={e=>onChange({type:e.target.value as Transition['type'],durationMs:e.target.value==='cut'?0:Math.min(cap,t.durationMs||400)})}>
 {TRANSITION_TYPES.map((v,k)=><option key={v} value={v} disabled={!!k&&cap<100}>{(ko?['컷','디졸브','암전','와이프','슬라이드']:['Cut','Dissolve','Black','Wipe','Slide'])[k]}</option>)}</select>
 {t.type!=='cut'&&<><input aria-label="Transition ms" type="range" min={100} max={cap} step={10} value={t.durationMs} onChange={e=>onChange({...t,durationMs:Number(e.target.value)})}/>{t.durationMs}ms</>}</div>
}
export function LiveGraph({live,ko}:{live:Live;ko:boolean}){
 const {clips,index,pick,move,join}=live;
 const layout=useMemo(()=>arrangement(clips),[clips]);
 const {starts,total}=layout;
 const list=useRef<HTMLDivElement>(null);
 const reorder=usePointerReorder({axis:'y',container:list,scroller:()=>list.current,onMove:move});
 return <div className="live-order" ref={list}><small>{ko?'실제 출력 순서 · 드래그로 이동':'Export order · Drag to move'} · {(total/1000).toFixed(2)}s</small>
 {clips.map((c,i)=><div key={c.id}><button {...reorder.bind(i)} style={reorder.drag?.from===i?{transform:'translateY('+reorder.drag.offset+'px)',position:'relative'}:undefined} aria-pressed={index===i} onClick={()=>pick(i)}>
 <small>{i+1} · {(starts[i]/1000).toFixed(2)}s</small><b>{c.name}</b><small>{c.cues.length} {ko?'자막':'CC'} · {c.fx?.length||0} FX</small></button>
 <Join layout={layout} clips={clips} i={i} ko={ko} onChange={v=>join(i,v)}/></div>)}
 {reorder.drag&&<span className="reorder-indicator" data-axis="y" data-noop={reorder.drag.noop||undefined} style={{top:reorder.drag.indicator}}/>}</div>
}
