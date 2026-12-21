import {addDialogue} from './dialogueImport';
import {useState} from 'react';
import {applyTimeline} from '../timeline.mjs';
import type {LaneProps} from './LaneMenu';
import type {Draft} from './manualModel';

export function SubtitleImport({draft,selected,commit,busy,ko,pause}:LaneProps&{selected:number;ko:boolean;pause:()=>void}){
 const [view,set]=useState<{base:Draft;next:Draft;index:number;all:boolean}>();
 const [all,whole]=useState(false);
 const [error,fail]=useState(false);
 const clip=draft.clips[selected];
 const t=(a:string,b:string)=>ko?a:b;
 const ready=view?.base===draft&&view.index===selected&&view.all===all?view.next:null;
 return <>
  <select aria-label={t('자막 시간 기준','Subtitle timing')} disabled={busy} value={all?'all':'clip'} onChange={e=>{whole(e.target.value==='all');set(undefined);fail(false)}}>
    <option value="clip">{t('선택 클립','Selected clip')}</option>
    <option value="all">{t('전체 영상','Full edit')}</option>
  </select>
  <label style={{cursor:'pointer'}}>＋ SRT / VTT<input hidden type="file" accept=".srt,.vtt" disabled={busy||!clip}
   onChange={async e=>{
    const file=e.currentTarget.files?.[0];e.currentTarget.value='';
    if(!file)return;
    set(undefined);fail(false);pause();
    try{
     if(file.size>262144)throw Error();
     const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
     const next=all?addDialogue(draft,text):applyTimeline(draft,{type:'subtitles',clipId:clip.id,text});
     set({base:draft,next,index:selected,all});
    }catch{fail(true)}
   }}/></label>
  {error&&<small role="alert">{all?t('영상 길이·잠금·기존 자막과 겹치는 시간을 확인하세요.','Check duration, locks and existing caption overlaps.'):t('현재 장면 기준 UTF-8 자막을 확인하세요. 보호된 자막·시간 초과·겹침·100개 초과는 교체할 수 없어요.','Check scene-relative UTF-8 cues: no locks, overflow or overlap, max 100.')}</small>}
  {ready&&<details open><summary>{all?t('전체 영상','Full edit'):clip.name} · {all?draft.clips.flatMap(c=>c.cues).length:clip.cues.length} → {all?ready.clips.flatMap(c=>c.cues).length:ready.clips[selected].cues.length}</summary>
   <div style={{maxHeight:120,overflow:'auto'}}>{(all?ready.clips:[ready.clips[selected]]).map(c=>c.cues.map(q=><p key={c.id+":"+q.startMs}>{c.name} · {q.startMs/1000}–{q.endMs/1000}s · {q.text}</p>))}</div>
   <button disabled={busy} onClick={()=>{commit(ready);set(undefined)}}>{all?t('전체 대사 추가','Add dialogue'):t('장면 자막 교체','Replace scene captions')}</button>
   <button onClick={()=>set(undefined)}>{t('취소','Cancel')}</button>
  </details>}
 </>;
}
