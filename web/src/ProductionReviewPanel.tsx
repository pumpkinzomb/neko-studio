import {useEffect,useRef,useState,useMemo} from 'react'
import {effectivePhase,unresolved} from '../review-state.mjs'
import {previousFixes,revisionDraft,reviewRoles,reviewChecks,type ReviewRole,advance,begin,canProduce,editDigest,type Book,type Finding,type Brief} from './productionReview'
import type {Production} from './production'
import {localId} from './localMedia'
import './productionReview.css'
import {currentAccount} from './accountStorage'
import {viewerCheck,printKey} from '../viewer-check.mjs'
import type {Evidence} from './productionReview'
const prompts={
 title_promise:['제목이 약속한 내용이 어느 장면에서 풀리나요?','Which moment delivers the title’s promise?'],
 scene_continuity:['앞 장면에서 다음 장면으로 넘어가는 이유가 보이나요?','Why does one scene lead to the next?'],
 reading_and_placement:['한 번에 읽고 표정까지 볼 수 있나요? 원본에 찍힌 글자와 겹치지 않나요?','Can you read once and see the reaction? Check baked-in text too.'],
 exit_and_reaction:['말끝과 자막이 사라진 직후의 여백이 자연스러운가요?','Check the last syllable and the beat after text disappears.']
}
const blank:Evidence={title_promise:'',scene_continuity:'',reading_and_placement:'',exit_and_reaction:''}
import {PdMemory} from './PdMemory'

const name=(id:string)=>'neko.review.v1.'+id
const phases={draft:['기획 작성','Draft'],review:['기획 검토','Plan review'],approved:['제작 승인','Approved'],screening:['시사 중','Screening'],revise:['수정 필요','Revise'],verified:['최종 확인 대기','Awaiting sign-off'],complete:['완료','Complete']}
export function ProductionReview({id,title,production,ko,edit,onDraft}:{onDraft?:(text:string)=>void;id:string;title?:string;production?:Production;ko:boolean;edit:string}){
 const t=(k:string,e:string)=>ko?k:e
 const questions=useMemo(()=>{
  try{
   const markers=JSON.parse(edit).draft?.markers??[];
   return (markers as {id:string;label:string;at:number}[]).filter(m=>m.id.startsWith('pd-review:'));
  }catch{return []}
 },[edit]);
 const key=name(id),video=useRef<HTMLVideoElement>(null)
 const [raw,store]=useState(()=>localStorage.getItem(key))
 const [book,set]=useState<Book>(()=>raw?JSON.parse(raw):begin({title:production?.title||title||'',goal:production?.idea||'',scenes:production?.scenes?.length?production.scenes.map(s=>({id:s.id,seconds:Math.ceil(production.targetSeconds/production.scenes.length),intent:s.title+' · '+s.summary})):[{id:'s1',seconds:10,intent:''}]}))
 const work=key+'.draft'
 const [saved]=useState(()=>{try{const d=JSON.parse(localStorage.getItem(work)||'null');return d?.revision===book.log.length?d:null}catch{return null}})
 const [plan,update]=useState<Brief>(saved?.plan??book.plan),[note,say]=useState<string>(saved?.note??''),[error,fail]=useState(''),[url,preview]=useState(''),[digest,stamp]=useState('')
 const [rows,find]=useState<Finding[]>(saved?.rows??[]),[busy,wait]=useState(false)
 const [touched,touch]=useState(!!saved)
 const [evidence,record]=useState<Evidence>(saved?.evidence??blank)
 const audit=useMemo(()=>{try{return viewerCheck(JSON.parse(edit).draft)}catch{return null}},[edit])
 const [editing,open]=useState(book.phase==='draft')
 const fixes=useMemo(()=>previousFixes(book),[book])
 const active=!!raw,current=effectivePhase(book)
 const pendingChecks=useMemo(()=>Array.from(unresolved(book).values(),x=>x.finding),[book])
 useEffect(()=>{
  try{
   if(localStorage.getItem(key)===raw&&(note||touched||JSON.stringify(plan)!==JSON.stringify(book.plan))){
    localStorage.setItem(work,JSON.stringify({revision:book.log.length,plan,note,rows,evidence}))
   }
  }catch{fail(t('초안을 저장할 수 없어요.','Draft could not be saved.'))}
 },[note,rows,plan,book,raw,key,work,ko,evidence,touched])
 const stale=!!book.print&&book.print.edit!==digest
 const save=(action:Parameters<typeof advance>[1])=>{
   try{
    if(localStorage.getItem(key)!==raw){fail(t('다른 창에서 변경됨 · 다시 열어주세요','Changed in another tab. Reopen first.'));return false}
    const next=advance(book,action),json=JSON.stringify(next)
    localStorage.setItem(key,json);localStorage.removeItem(work);touch(false);store(json);set(next);say('');fail('');return true
   }catch{fail(t('빈 항목·시간·저장 공간을 확인하세요.','Check required fields, timing and storage.'));return false}
 }
 useEffect(()=>{
  let live=true;stamp('')
  if(active){
   const {draft,output,view,region}=JSON.parse(edit)
   const input=book.print?.timelineRevision&&view==='none'&&!region?printKey(draft,output):edit
   void editDigest(input).then(v=>{if(live)stamp(v)})
  }
  return()=>{live=false}
 },[edit,active,book.print])
 useEffect(()=>()=>{if(url)URL.revokeObjectURL(url)},[url])
 const live=useRef(edit);live.current=edit
 async function attach(file:File){
   const u=URL.createObjectURL(file)
   wait(true)
   try{
    const v=document.createElement('video');v.preload='metadata'
    const ready=new Promise<void>((resolve,reject)=>{v.onloadedmetadata=()=>resolve();v.onerror=reject})
    v.src=u
    const [content]=await Promise.all([localId(file),ready])
    if(live.current!==edit||!digest)throw Error()
    const hash=content.slice(6,70)
    const existing=book.print?.hash===hash&&book.print.edit===digest&&current==='screening'
    if(book.print?.timelineRevision&&current==='revise'&&!stale)throw Error()
    const localDigest=existing?digest:await editDigest(edit)
    if(live.current!==edit)throw Error()
    if(!existing&&!save({type:'attach',print:{hash,name:file.name,seconds:v.duration,edit:localDigest}})){URL.revokeObjectURL(u);return}
    if(!existing)record(blank)
    preview(u)
    if(!existing||!rows.length){
      const prior=book.log.slice().reverse().find(l=>l.version===book.version&&l.findings)?.findings
      const focus=new Map(prior?.filter(f=>f.verdict==='revise').map(f=>[f.id,f.role]))
      for(const f of pendingChecks)focus.set(f.id,f.role??'direction')
      find(book.plan.scenes.map(s=>({id:s.id,role:focus.get(s.id),at:0,note:'',verdict:'hold'})))
    }
    fail('')
   }catch{URL.revokeObjectURL(u);fail(t('출력 파일 또는 편집본을 확인하세요','Check output file and edit'))}finally{wait(false)}
 }
 const patch=(i:number,p:Partial<Finding>)=>{touch(true);find(rows.map((r,j)=>i===j?{...r,...p}:r))}
 const put=(i:number,p:Partial<Brief['scenes'][number]>)=>update({...plan,scenes:plan.scenes.map((s,j)=>i===j?{...s,...p}:s)})
 const can=canProduce(book)
 return <details className="pd-review">
 <summary>{t('제작 검토','Production review')} · {active?'v'+book.version+' '+phases[current][ko?0:1]:t('시작','Start')}</summary>
 <small>{t('기획과 검수는 선택 사항입니다. 언제든 편집하고 내보낼 수 있어요.','Planning and review are optional. Edit and export anytime.')}</small>
 {typeof document!=='undefined'&&currentAccount()&&<PdMemory key={id} id={id} ko={ko} book={active?book:null} restore={next=>{
  try{
   if(busy||note||localStorage.getItem(key)!==raw||localStorage.getItem(work)||JSON.stringify(plan)!==JSON.stringify(book.plan))return false
   if(raw&&next.log.length<=book.log.length)return false
   preview('');find([]);record(blank)
   const json=JSON.stringify(next)
   localStorage.setItem(key,json);store(json);set(next);update(next.plan);open(next.phase==='draft');fail('');return true
  }catch{return false}
 }}/>}
 {editing?<><input aria-label={t('제목','Title')} value={plan.title} onChange={e=>update({...plan,title:e.target.value})}/>
 <textarea placeholder={t('관객에게 남길 감정과 마지막 장면','Audience, intent and ending')} value={plan.goal} onChange={e=>update({...plan,goal:e.target.value})}/>
 {plan.scenes.map((s,i)=><div key={s.id}><label>#{i+1} · {t('초','seconds')} <input type="number" min="1" value={s.seconds} onChange={e=>put(i,{seconds:+e.target.value})}/></label>
 <textarea value={s.intent} placeholder={t('장면 목적 · 화면 · 소리 · 검수 기준','Purpose · picture · sound · checks')} onChange={e=>put(i,{intent:e.target.value})}/>
 <button disabled={plan.scenes.length===1} onClick={()=>update({...plan,scenes:plan.scenes.filter(x=>x!==s)})}>{t('씬 삭제','Remove scene')}</button></div>)}
 <button onClick={()=>update({...plan,scenes:[...plan.scenes,{id:crypto.randomUUID(),seconds:10,intent:''}]})}>+ {t('씬','Scene')}</button></>:<>
 <strong>{book.plan.title}</strong><p>{book.plan.goal}</p>
 {book.plan.scenes.map((s,i)=><p key={s.id}>#{i+1} · {s.seconds}s　{s.intent}</p>)}</>}
 <small>{plan.scenes.length} {t('씬','scenes')} · {plan.scenes.reduce((n,s)=>n+s.seconds,0)}s</small>
 {book.print?.output&&<small>{book.print.output.resolution}p · {book.print.output.fps} fps · {book.print.output.quality} · {t('원본 비율 · 전체 구간','Original ratio · full timeline')}</small>}
 {current==='screening'&&pendingChecks.length>0&&<details open><summary>{t('재검수 필요','Recheck required')} · {pendingChecks.length}</summary>
 {pendingChecks.map(f=><p key={JSON.stringify([f.id,f.role])}>{f.id} · {reviewRoles[f.role??'direction'][ko?0:1]} · {f.at.toFixed(2)}s · {f.note}</p>)}</details>}
 {can&&book.print&&<small>{book.print.name} · {book.print.seconds.toFixed(1)}s {stale&&t('· 편집 변경 · 재검수 필요','· Edit changed · review again')}</small>}
 {can&&<label>{t('현재 편집본의 출력 영상 연결 (로컬)','Attach this edit’s render (local)')}<input type="file" disabled={busy||!digest} accept="video/*" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void attach(f)}}/></label>}
 {audit&&audit.total>0&&<details open={current==='screening'}><summary>{t('자막 시사 지점','Caption checkpoints')} · {audit.attentionCount}</summary>
 <small>{t('시간은 참고치예요. 원본 자막과 표정까지 실제 속도로 확인하세요.','Timing is advisory. Watch at normal speed, including baked-in captions and reactions.')}</small>
 {audit.attention.map(c=><button type="button" key={c.clip+':'+c.index} disabled={!url||stale||current!=='screening'} onClick={()=>{
   const v=video.current;if(!v)return;v.currentTime=Math.max(0,c.start/1000-1);v.playbackRate=1;void v.play().catch(()=>fail(t('재생 버튼을 눌러 주세요','Press play')))
 }}>{(c.start/1000).toFixed(2)}–{(c.end/1000).toFixed(2)}s · {c.text} · {c.reasons.map(r=>({reading:t('읽을 시간','Reading time'),edge:t('화면 가장자리','Edge'),lines:t('줄 수','Lines'),placement:t('제목 위치','Title placement'),overlap:t('겹침','Overlap'),flash:t('깜빡임','Flash')}[r])).join(' · ')||t('제목','Title')}</button>)}
 {audit.attentionCount>60&&<small>{t('처음 60개 표시','First 60 shown')}</small>}</details>}
 {(current==='verified'||current==='revise')&&book.log.at(-1)?.findings?.map(f=><p key={f.id}>{f.at.toFixed(2)}s · {f.verdict} · {f.note}</p>)}
 {current==='verified'&&book.log.at(-1)?.evidence&&Object.entries(book.log.at(-1)!.evidence!).map(([k,v])=><p key={k}>{prompts[k as keyof Evidence][ko?0:1]} · {v}</p>)}
 {url&&current==='screening'&&!stale&&<>
 <video src={url} ref={video} controls playsInline/>
 {(Object.keys(prompts) as (keyof Evidence)[]).map(k=><label key={k}>{prompts[k][ko?0:1]}<textarea maxLength={1000} value={evidence[k]} onChange={e=>{touch(true);record({...evidence,[k]:e.target.value})}}/></label>)}
 {!!questions.length&&<details open><summary>{t('연출 시사 질문','Direction checks')}</summary>
 {questions.map(m=><button key={m.id} type="button" disabled={m.at>=book.print!.seconds*1000} onClick={()=>{const v=video.current;if(v){v.pause();v.currentTime=m.at/1000}}}>{(m.at/1000).toFixed(2)}s · {m.label}</button>)}</details>}
 {rows.map((r,i)=><div key={r.id}><strong>#{i+1} {plan.scenes[i].intent}</strong>
 {fixes.has(r.id)&&<small>{t('이전 출력에서 재확인할 점','Recheck from previous export')} · {fixes.get(r.id)!.at.toFixed(2)}s — {fixes.get(r.id)!.note}</small>}
 <select aria-label={t('검수 분야','Review focus')} value={r.role??'direction'} onChange={e=>patch(i,{role:e.target.value as ReviewRole})}>
 {(Object.keys(reviewRoles) as ReviewRole[]).map(role=><option key={role} value={role}>{reviewRoles[role][ko?0:1]}</option>)}
 </select>
 <small>{reviewChecks[r.role??'direction'][ko?0:1]}</small>
 <button onClick={()=>patch(i,{at:video.current?.currentTime??0})}>{t('시점 기록','Mark time')} · {r.at.toFixed(2)}s</button>
 <select value={r.verdict} onChange={e=>patch(i,{verdict:e.target.value as Finding['verdict']})}><option value="hold">{t('보류','Hold')}</option><option value="revise">{t('수정','Revise')}</option><option value="pass">{t('통과','Pass')}</option></select>
 <textarea placeholder={t('근거 · 수정점','Evidence · fixes')} value={r.note} onChange={e=>patch(i,{note:e.target.value})}/></div>)}</>}
 <textarea value={note} onChange={e=>say(e.target.value)} placeholder={editing?t('PD 사전 검토 · 도입, 전환, 결말과 위험 요소','PD review: opening, turn, ending, risks'):t('판정 이유 · 합의 내용','Decision and rationale')}/>
 {editing?<button onClick={()=>{if(save({type:'submit',plan,note}))open(false)}}>{t('기획 저장','Save plan')}</button>:<>
 {current==='review'&&<button onClick={()=>save({type:'approve',note})}>{t('이 기획 승인','Approve this plan')}</button>}
 {can&&current==='screening'&&url&&!stale&&<button disabled={rows.some(r=>r.verdict==='pass')&&Object.values(evidence).some(v=>!v.trim())} onClick={()=>save({type:'review',findings:rows,note,...(rows.some(r=>r.verdict==='pass')?{evidence}:{})})}>{t('시사 판정 기록','Record review')}</button>}
 {current==='verified'&&!stale&&<button onClick={()=>save({type:'finish',note})}>{t('최종 승인','Sign off')}</button>}
 <button disabled={busy} onClick={()=>{if(save({type:'return',note})){open(true);find([]);preview('')}}}>{t('기획 수정으로 되돌리기','Reopen planning')}</button></>}
 {onDraft&&!stale&&!editing&&book.log.at(-1)?.findings?.map(f=>{
   const text=revisionDraft(book,digest,f.id,ko)
   if(!text)return null
   return <button type="button" key={f.id} onClick={()=>onDraft(text)}>{f.at.toFixed(2)}s · {f.verdict==='hold'?t('확인 질문 초안','Draft question'):t('AI PD 수정안 A/B 요청 초안','Draft A/B revision request')}</button>
 })}
 {!!error&&<small role="alert">{error}</small>}
 {active&&<details><summary>{t('판정 이력','Review history')}</summary>{book.log.slice().reverse().map((l,i)=><div key={i}><b>v{l.version} · {phases[l.phase][ko?0:1]}</b><small>{new Date(l.date).toLocaleString()}</small>{l.plan&&<details><summary>{l.plan.title}</summary><p>{l.plan.goal}</p>{l.plan.scenes.map(s=><p key={s.id}>{s.seconds}s · {s.intent}</p>)}</details>}<p>{l.note}</p>{l.findings?.map(r=><small key={r.id}>{r.at.toFixed(2)}s · {r.verdict} · {r.note}</small>)}</div>)}</details>}
 </details>
}
