import {compareEdits} from './editCompare';
import {EditComparison} from './EditComparison';
import type {Artifact} from './types';
import {PDUsage} from "./PDUsage";
import {useMemo,useState} from 'react';
import type {Draft,Target} from './manualModel';
import {withReviewMarks,pdCandidate,pdRequest,storyBrief,type PDOptions} from './pdEdit';
export function EditPD({projectId,assets,jump,draft,target,ko,apply,sample,energy}:PDOptions & {assets:Artifact[];jump:(id:string,at:number)=>void;projectId:string;draft:Draft;target:Target;ko:boolean;apply:(d:Draft)=>boolean}){
 const [review,show]=useState(false);
 const [split,setSplit]=useState(true),[chosen,setSample]=useState<PDOptions["sample"]>();
 const [story,chooseStory]=useState(false);
 const [intent,set]=useState(''),[busy,wait]=useState(false),[error,fail]=useState('');
 const [candidate,offer]=useState<ReturnType<typeof pdCandidate>&{base:Draft;target:Target;energy:PDOptions["energy"]}>();
 const t=(k:string,e:string)=>ko?k:e;
 async function ask(){
   wait(true);fail('');offer(undefined);
   try{
     const body=JSON.stringify(pdRequest(draft,target,intent,ko,story));
     if(new TextEncoder().encode(body).length>8192)throw Error(t('씬·자막 요약이 8KB를 초과해요.','Scene summary exceeds 8 KB.'));
     const meta=await (await fetch('/api/director')).json();
     if(!meta.configured)throw Error(t('설정에서 LLM 키를 연결하세요.','Set an LLM key in Settings.'));
     if(!confirm(meta.model+' · '+meta.host+'\n'+t('의도·제목·씬 이름·길이·자막을 전송합니다. 원본 미디어는 보내지 않아요. BYOK 요금이 발생할 수 있어요.','Send intent, title, scene labels, timings and captions only. Your provider may charge.')))return;
     const res=await fetch('/api/director',{method:'POST',headers:{'Content-Type':'application/json','x-neko-billing':'byok','x-neko-project':projectId},body});
     const result=await res.json();
     if(!res.ok)throw Error(result.error||'PD');
     // Freeze the local timing data while the user compares the options.
     const bins=new Map(draft.clips.map(c=>[c.path,energy?.(c.path)]));
     offer({...pdCandidate(draft,result.edit,story),base:draft,target,energy:path=>bins.get(path)});
   }catch(e){fail(String(e))}finally{wait(false)}
 }
 const c=useMemo(()=>candidate?.base===draft&&candidate.target===target?
   pdCandidate(draft,candidate.plan,story,{split,energy:candidate.energy,sample:chosen===sample?sample:undefined}):null,
   [candidate,draft,target,story,split,chosen,sample]);
 const changes=useMemo(()=>c?compareEdits(draft,c.next):[],[draft,c]);
 return <details className="type-panel"><summary>AI PD · {t('편집 제안','Edit proposal')}</summary>
   <PDUsage projectId={projectId} ko={ko} busy={busy}/>
   <label><input type="checkbox" checked={story} disabled={busy} onChange={e=>{chooseStory(e.target.checked);offer(undefined)}}/> {t('질문으로 열고 행동으로 답하기','Question → visual answer')}</label>
   {story&&<small>{storyBrief(ko)} {t('강조는 민트색으로 최대 세 곳.','Up to three mint accents.')}</small>}
   <label><input type="checkbox" checked={split} onChange={e=>setSplit(e.target.checked)}/> {t('대사 호흡에 맞춰 긴 자막 나누기','Split long dialogue by phrase')}</label>
   {sample&&<label><input type="checkbox" checked={chosen===sample} onChange={e=>setSample(e.target.checked?sample:undefined)}/> {t('강조 구간에 복사한 자막 서식과 위치 사용','Use copied caption style and position for accents')}</label>}
   <textarea maxLength={600} value={intent} onChange={e=>{set(e.target.value);offer(undefined)}} placeholder={t('예: 첫 반응부터 시작해 45초 안에 반전으로 끝내줘','Open with a reaction and reveal the twist in 45 seconds')} disabled={busy}/>
   <button type="button" disabled={busy||(!story&&!intent.trim())||!draft.clips.length} onClick={ask}>{busy?'…':t('편집안 요청','Request plan')}</button>
   {error&&<small role="alert">{error}</small>}
   {c&&<div><p>{c.plan.intent}</p><p>{c.plan.hook} → {c.plan.ending}</p>
    {c.plan.cuts.map(x=><p key={x.id}>#{x.id} · {x.from/1000}–{x.to/1000}s · {x.join} {x.accent}<br/>{x.why}</p>)}
    {!!c.screening.length&&<details open><summary>{t('연출 시사표 · 편집 후 시점','Direction review · proposed cut')}</summary>
     {c.screening.map(b=><div key={b.clip}>
      <button type="button" onClick={()=>jump(b.clip,b.atMs)} title={t('원본 편집에서 확인','Inspect original edit')}>#{b.sourceId} · {(b.outputMs/1000).toFixed(2)}s · {ko?({person:'인물',line:'대사',pause:'여백',turn:'반전'})[b.focus]:b.focus}</button>
      <p>{b.evidence}<br/><strong>{b.check}</strong></p>
     </div>)}
    </details>}
    {c.plan.closingTitle&&<p>{t('엔딩 제목','Closing title')} · {c.plan.closingTitle} {(!draft.storyLayout||target==='none')&&t('· 제안만','· suggestion only')}</p>}
    {c.directions.map(({id,line,note:n})=><p key={id+':'+n.cue}>#{id} 「{line}」 · {ko?({preserve:'서식 유지',plain:'기본',quiet:'차분하게',aside:'여운',punch:'강조',breath:'담백하게'})[n.tone]:n.tone} / {ko?({upper:'화면 위 · 가림 확인',keep:'위치 유지',lower:'아래',picture:'화면 안',middle:'중앙'})[n.place]:n.place}<br/>{n.reason}</p>)}
    {split&&<small>{t('문장 길이로 시점 추정 · 파형의 쉼 반영','Estimated from text · waveform-assisted breaks')}: {c.pauses}</small>}
    {c.pacing.map(({id,original,parts},i)=><details key={i}>
     <summary>#{id} · {t('자막 나누기','Split')} 1 → {parts.length} · {original}</summary>
     {parts.map(q=><p key={q.startMs}>{(q.startMs/1000).toFixed(2)}–{(q.endMs/1000).toFixed(2)}s · {q.text}</p>)}
    </details>)}
    {c.accents.map(({id,line,sample},i)=><p key={i}>#{id} · {(line.startMs/1000).toFixed(2)}s · {sample?t('복사한 서식','Copied style'):t('강조','Accent')} · {line.text}</p>)}
    <p>{draft.clips.length} → {c.next.clips.length} · {c.main/1000}s</p>
    <small>{t('메인 컷만 대체합니다. 보조 트랙 시간은 그대로예요.','Replaces the main cut. Overlay timing is fixed.')}{c.overhang&&t(' 메인 뒤에 보조 클립이 남아요.',' Overlays extend past the edit.')}</small>
    {!!changes.length&&<button type="button" onClick={()=>show(true)}>{t('변경 비교','Compare edits')} · {changes.length}</button>}
    {review&&!!changes.length&&<EditComparison local={draft} remote={c.next} proposal changes={changes} ko={ko} assets={assets} jump={jump} close={()=>show(false)} apply={next=>{if(apply(next)){show(false);offer(undefined)}}}/>}
    {!!c.screening.length&&<button type="button" disabled={(c.next.markers?.length??0)+c.screening.length>500} onClick={()=>{if(apply(withReviewMarks(c)))offer(undefined)}}>{t('시사 질문을 마커로 남기고 적용','Apply with review markers')}</button>}
    <button type="button" onClick={()=>{if(apply(c.next))offer(undefined)}}>{t('편집안 적용','Apply edit')}</button></div>}
 </details>
}
