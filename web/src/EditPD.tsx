import {useState} from 'react';
import type {Draft,Target} from './manualModel';
import {pdCandidate,pdRequest,storyBrief} from './pdEdit';
export function EditPD({draft,target,ko,apply}:{draft:Draft;target:Target;ko:boolean;apply:(d:Draft)=>void}){
 const [story,chooseStory]=useState(false);
 const [intent,set]=useState(''),[busy,wait]=useState(false),[error,fail]=useState('');
 const [candidate,offer]=useState<ReturnType<typeof pdCandidate>&{base:Draft;target:Target}>();
 const t=(k:string,e:string)=>ko?k:e;
 async function ask(){
   wait(true);fail('');offer(undefined);
   try{
     const body=JSON.stringify(pdRequest(draft,target,intent,ko,story));
     if(new TextEncoder().encode(body).length>8192)throw Error(t('씬·자막 요약이 8KB를 초과해요.','Scene summary exceeds 8 KB.'));
     const meta=await (await fetch('/api/director')).json();
     if(!meta.configured)throw Error(t('설정에서 LLM 키를 연결하세요.','Set an LLM key in Settings.'));
     if(!confirm(meta.model+' · '+meta.host+'\n'+t('의도·제목·씬 이름·길이·자막을 전송합니다. 원본 미디어는 보내지 않아요. BYOK 요금이 발생할 수 있어요.','Send intent, title, scene labels, timings and captions only. Your provider may charge.')))return;
     const res=await fetch('/api/director',{method:'POST',headers:{'Content-Type':'application/json','x-neko-billing':'byok'},body});
     const result=await res.json();
     if(!res.ok)throw Error(result.error||'PD');
     offer({...pdCandidate(draft,result.edit,story),base:draft,target});
   }catch(e){fail(String(e))}finally{wait(false)}
 }
 const c=candidate?.base===draft&&candidate.target===target?candidate:null;
 return <details className="type-panel"><summary>AI PD · {t('편집 제안','Edit proposal')}</summary>
   <label><input type="checkbox" checked={story} disabled={busy} onChange={e=>{chooseStory(e.target.checked);offer(undefined)}}/> {t('질문으로 열고 행동으로 답하기','Question → visual answer')}</label>
   {story&&<small>{storyBrief(ko)} {t('강조는 민트색으로 최대 세 곳.','Up to three mint accents.')}</small>}
   <textarea maxLength={600} value={intent} onChange={e=>{set(e.target.value);offer(undefined)}} placeholder={t('예: 첫 반응부터 시작해 45초 안에 반전으로 끝내줘','Open with a reaction and reveal the twist in 45 seconds')} disabled={busy}/>
   <button type="button" disabled={busy||(!story&&!intent.trim())||!draft.clips.length} onClick={ask}>{busy?'…':t('편집안 요청','Request plan')}</button>
   {error&&<small role="alert">{error}</small>}
   {c&&<div><p>{c.plan.intent}</p><p>{c.plan.hook} → {c.plan.ending}</p>
    {c.plan.cuts.map(x=><p key={x.id}>#{x.id} · {x.from/1000}–{x.to/1000}s · {x.join} {x.accent}<br/>{x.why}</p>)}
    {c.plan.closingTitle&&<p>{t('엔딩 제목','Closing title')} · {c.plan.closingTitle} {(!draft.storyLayout||target==='none')&&t('· 제안만','· suggestion only')}</p>}
    {c.directions.map(({id,line,note:n})=><p key={id+':'+n.cue}>#{id} 「{line}」 · {ko?({preserve:'서식 유지',plain:'기본',quiet:'차분하게',aside:'여운',punch:'강조',breath:'담백하게'})[n.tone]:n.tone} / {ko?({upper:'화면 위 · 가림 확인',keep:'위치 유지',lower:'아래',picture:'화면 안',middle:'중앙'})[n.place]:n.place}<br/>{n.reason}</p>)}
    <p>{draft.clips.length} → {c.next.clips.length} · {c.main/1000}s</p>
    <small>{t('메인 컷만 대체합니다. 보조 트랙 시간은 그대로예요.','Replaces the main cut. Overlay timing is fixed.')}{c.overhang&&t(' 메인 뒤에 보조 클립이 남아요.',' Overlays extend past the edit.')}</small>
    <button type="button" onClick={()=>{apply(c.next);offer(undefined)}}>{t('편집안 적용','Apply edit')}</button></div>}
 </details>
}
