import {useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {splitScene} from './captionSplit';
import type {LaneProps} from './LaneMenu';

export function SplitPreview({ko,draft,commit,busy,selected,energy,pause}:LaneProps&{
 ko:boolean;selected:number;energy?:number[];pause:()=>void
}){
 const c=draft.clips[selected];
 const dialog=useRef<HTMLDialogElement>(null);
 const [view,set]=useState<{source:typeof c;plan:ReturnType<typeof splitScene>}>();
 const t=(k:string,e:string)=>ko?k:e;
 const plan=view?.plan;
 return <>
  <button type="button" disabled={busy||!c?.cues.length} onClick={()=>{
   pause();set({source:c,plan:splitScene(c.cues,c.startMs,energy,undefined,c.rate)});dialog.current?.showModal();
  }}>{t('자막 나누기','Split captions')}</button>
  {createPortal(<dialog className="split-review" ref={dialog} onClose={()=>set(undefined)}
   aria-label={t('자막 나누기','Split captions')} onKeyDown={e=>e.stopPropagation()}>
   {plan&&<>
    <strong>{view.source.name} · {view.source.cues.length} → {plan.next.length}</strong>
    <p>{t('잠긴 자막과 여러 줄 자막은 유지해요. 시간은 문장 길이로 추정해요.','Locked and multiline captions stay intact. Times are estimated from text length.')}</p>
    <p>{t('파형의 쉼을 반영한 지점','Waveform-assisted breaks')}: {plan.pauses}</p>
    {!plan.changes.length&&<p>{t('나눌 수 있는 긴 자막이 없어요.','No eligible long captions.')}</p>}
    {plan.changes.map(({original,parts},i)=><section key={i}>
     <p>{original}</p>
     {parts.map(p=><div key={p.startMs}><small>{(p.startMs/1000).toFixed(2)}–{(p.endMs/1000).toFixed(2)}s</small> {p.text}</div>)}
    </section>)}
    <footer><button type="button" onClick={()=>dialog.current?.close()}>{t('취소','Cancel')}</button>
    <button type="button" disabled={busy||!plan.changes.length||view.source!==c} onClick={()=>{
     if(!busy&&view.source===c)commit({...draft,clips:draft.clips.map(x=>x===c?{...x,cues:plan.next}:x)});
     dialog.current?.close();
    }}>{t('현재 장면에 적용','Apply to scene')}</button></footer>
   </>}
  </dialog>,document.body)}
 </>;
}
