import {useState} from 'react';
import {applyTimeline} from '../timeline.mjs';
import type {LaneProps} from './LaneMenu';
import type {Draft} from './manualModel';

export function SubtitleImport({draft,selected,commit,busy,ko,pause}:LaneProps&{selected:number;ko:boolean;pause:()=>void}){
 const [view,set]=useState<{base:Draft;next:Draft;index:number}>();
 const [error,fail]=useState(false);
 const clip=draft.clips[selected];
 const t=(a:string,b:string)=>ko?a:b;
 const ready=view?.base===draft&&view.index===selected?view.next:null;
 return <>
  <label style={{cursor:'pointer'}}>＋ SRT / VTT<input hidden type="file" accept=".srt,.vtt" disabled={busy||!clip}
   onChange={async e=>{
    const file=e.currentTarget.files?.[0];e.currentTarget.value='';
    if(!file)return;
    set(undefined);fail(false);pause();
    try{
     if(file.size>262144)throw Error();
     const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
     const next=applyTimeline(draft,{type:'subtitles',clipId:clip.id,text});
     set({base:draft,next,index:selected});
    }catch{fail(true)}
   }}/></label>
  {error&&<small role="alert">{t('현재 장면 기준 UTF-8 자막을 확인하세요. 보호된 자막·시간 초과·겹침·100개 초과는 교체할 수 없어요.','Check scene-relative UTF-8 cues: no locks, overflow or overlap, max 100.')}</small>}
  {ready&&<details open><summary>{clip.name} · {clip.cues.length} → {ready.clips[selected].cues.length}</summary>
   <div style={{maxHeight:120,overflow:'auto'}}>{ready.clips[selected].cues.map(q=><p key={q.startMs}>{q.startMs/1000}–{q.endMs/1000}s · {q.text}</p>)}</div>
   <button disabled={busy} onClick={()=>{commit(ready);set(undefined)}}>{t('장면 자막 교체','Replace scene captions')}</button>
   <button onClick={()=>set(undefined)}>{t('취소','Cancel')}</button>
  </details>}
 </>;
}
