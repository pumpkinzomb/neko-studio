import {useEffect,useRef,useState,useMemo} from 'react'
import {bound,effectivePhase,proven,renderProof,settled,unresolved,type RenderProof} from '../review-state.mjs'
import type {RenderCheck} from './alternativeState'
import {previousFixes,revisionDraft,reviewRoles,reviewChecks,type ReviewRole,advance,begin,canProduce,editDigest,type Book,type Finding,type Brief} from './productionReview'
import type {Production} from './production'
import {localId} from './localMedia'
import {checkRender,exportUrl,linkExport,readLinks,type LinkIssue,type LinkProblem,type LinkView} from './renderLink'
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

const issues:Record<LinkIssue,string[]>={
 no_record:['편집본 기록 없음 · 다시 내보내기','No record of its cut · export again'],partial:['부분 출력','Partial render'],
 other_format:['원본 비율 출력 아님','Not original ratio'],other_version:['다른 버전의 편집본','Another version of the cut']
}
const problems:Record<LinkProblem,string[]>={
 no_record:['이 파일은 어떤 편집본에서 나왔는지 기록이 없어 연결하지 않았어요. 저장된 편집본을 다시 내보내세요.','Not linked: no record of which cut made this file. Export the saved cut again.'],
 partial:['부분 출력은 연결할 수 없어요. 전체 구간을 내보내세요.','Not linked: this is a partial render. Export the full timeline.'],
 other_format:['원본 비율로 내보낸 파일만 연결할 수 있어요.','Not linked: only original-ratio exports can be linked.'],
 other_version:['다른 버전에서 나온 파일이에요. 저장된 편집본을 다시 내보내세요.','Not linked: rendered from another version. Export the saved cut again.'],
 unsaved_changes:['화면의 편집본이 서버에 저장된 편집본과 달라 연결하지 않았어요. 저장한 뒤 다시 연결하세요.','Not linked: the open edit differs from the saved cut. Save it, then link again.'],
 changed_file:['내보낸 뒤 파일이 바뀌었어요. 다시 내보내세요.','Not linked: the file changed after export. Export again.'],
 unavailable:['이 환경에서는 출력본을 연결할 수 없어요. 로컬 시사는 그대로 쓸 수 있어요.','Linking is not available here. Local screening still works.'],
 not_shared:['먼저 편집본을 서버에 저장하세요.','Save the cut to the server first.'],
 paused:['PD 기억이 중지되어 있어요. 재개한 뒤 연결하세요.','PD memory is paused. Resume it to link a render.'],
 restore_first:['서버에 더 최근 검수 기록이 있어요. PD 기억에서 먼저 불러오세요.','The server has newer reviews. Restore them in PD memory first.'],
 different:['서버와 이 브라우저의 검수 기록이 서로 달라 연결하지 않았어요.','Not linked: server and browser reviews differ.'],
 conflict:['그 사이 편집본이나 검수 기록이 바뀌었어요. 다시 시도하세요.','The cut or its reviews changed meanwhile. Try again.'],
 busy:['다른 출력본을 검사 중이에요. 잠시 후 다시 시도하세요.','Another export is being checked. Try again shortly.'],
 rejected:['연결 조건이 맞지 않아요. 수정 판정을 받은 편집본은 고친 뒤 새로 내보내야 합니다.','Not accepted. A cut marked for revision must be edited and exported again.'],
 failed:['처리하지 못했어요. 바뀐 것은 없습니다.','Could not complete. Nothing was changed.']
}
const proofs:Record<RenderProof|'baseline',string[]>={
 baseline:['처음 지적이 연결 전 출력본에서 나와 수정 전후를 증명할 수 없음 · 비교용','First seen on an unlinked render, so the fix cannot be proven · comparison only'],
 pass:['렌더 대조 통과','Render check passed'],fail:['렌더 대조 불일치 · 비교용','Render check failed · comparison only'],
 unverified:['렌더 대조 미검증 · 비교용','Render check unverified · comparison only'],missing:['렌더 대조 기록 없음 · 비교용','No render check · comparison only'],
 unbound:['서버 편집본과 연결되지 않은 출력본 · 비교용','Render not linked to a server revision · comparison only']
}
/** Both the render a fix was retested on and the signed-off one must have passed. The server checks again. */
export function adoptionProof(renders:RenderCheck[]|undefined,retest:Book['print'],final:Book['print']):RenderProof{
 const states=[renderProof(renders,retest),renderProof(renders,final)]
 return (['fail','unbound','missing','unverified'] as const).find(s=>states.includes(s))??'pass'
}
const name=(id:string)=>'neko.review.v1.'+id
/** Every open moment gets its own row, even when several share one scene. */
const openRows=(book:Book,seconds:number):Finding[]=>{
 const pending=[...unresolved(book)]
 return book.plan.scenes.flatMap((s):Finding[]=>{
  const open=pending.filter(([,x])=>x.finding.id===s.id)
  return open.length?open.map(([issue,{finding:f}])=>({id:s.id,role:f.role,issue,at:f.at<seconds?f.at:0,note:'',verdict:'hold'})):[{id:s.id,at:0,note:'',verdict:'hold'}]
 })
}
const phases={draft:['기획 작성','Draft'],review:['기획 검토','Plan review'],approved:['제작 승인','Approved'],screening:['시사 중','Screening'],revise:['수정 필요','Revise'],verified:['최종 확인 대기','Awaiting sign-off'],complete:['완료','Complete']}
export function ProductionReview({id,title,production,ko,edit,onDraft,exported}:{exported?:number;onDraft?:(text:string)=>void;id:string;title?:string;production?:Production;ko:boolean;edit:string}){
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
 const pendingChecks=useMemo(()=>Array.from(unresolved(book),([issue,x])=>({...x.finding,issue,linked:bound(x.print)})),[book])
 const fixed=useMemo(()=>[...settled(book).values()],[book])
 const [adopt,choose]=useState<string[]>([])
 const account=typeof document!=='undefined'&&!!currentAccount()
 // null: asked, and the server has no saved cut or cannot check renders.
 const [server,serve]=useState<LinkView|null>(),[file,pickFile]=useState(''),[synced,resync]=useState(0)
 const renders=server===undefined?undefined:server?.renders??[]
 const asked=useRef(0)
 async function readRenders(){
  const turn=++asked.current,view=await readLinks(id)??null
  if(turn===asked.current)serve(view)
  return view?.renders??[]
 }
 useEffect(()=>{
  if(!active||!account)return
  const load=()=>void readRenders()
  const changed=(e:Event)=>{if((e as CustomEvent).detail?.id===id)load()}
  load();window.addEventListener('focus',load);window.addEventListener('studio-timeline-change',changed)
  return()=>{asked.current++;window.removeEventListener('focus',load);window.removeEventListener('studio-timeline-change',changed)}
 },[id,book,active,account,exported])
 const proofOf=(c:(typeof fixed)[number],list=renders)=>{
  const state=adoptionProof(list,c.print,book.print)
  return state!=='unbound'&&!proven(c)?'baseline':state
 }
 // A check may have changed since the box was ticked, so look again before signing.
 async function signOff(){
  if(adopt.length){
   wait(true)
   const latest=await readRenders();wait(false)
   const lost=adopt.filter(k=>{const c=fixed.find(x=>x.key===k);return !c||proofOf(c,latest)!=='pass'})
   if(lost.length){choose(adopt.filter(k=>!lost.includes(k)));fail(t('렌더 대조가 통과되지 않은 개선은 채택에서 뺐어요. 확인 후 다시 승인하세요.','Fixes without a passed render check were unticked. Check and sign off again.'));return}
  }
  save({type:'finish',note,...(adopt.length?{adopt}:{})})
 }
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
    localStorage.setItem(key,json);localStorage.removeItem(work);touch(false);choose([]);store(json);set(next);say('');fail('');return true
   }catch{fail(t('빈 항목·시간·저장 공간을 확인하세요.','Check required fields, timing and storage.'));return false}
 }
 useEffect(()=>{
  let live=true;stamp('')
  if(active){
   // A linked render is judged by the cut alone. Export settings or the preview format on screen do not outdate it.
   const input=bound(book.print)?printKey(JSON.parse(edit).draft,book.print!.output!):edit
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
    if(!existing||!rows.length)find(openRows(book,v.duration))
    fail('')
   }catch{URL.revokeObjectURL(u);fail(t('출력 파일 또는 편집본을 확인하세요','Check output file and edit'))}finally{wait(false)}
 }
 async function link(){
  if(!file||busy)return
  wait(true);fail('')
  try{
   const result=await linkExport(id,book,file,JSON.parse(edit).draft)
   if('problem' in result)return fail(problems[result.problem][ko?0:1])
   if(localStorage.getItem(key)!==raw)return fail(t('다른 창에서 변경됨 · 다시 열어주세요','Changed in another tab. Reopen first.'))
   const json=JSON.stringify(result.book)
   localStorage.setItem(key,json);localStorage.removeItem(work);localStorage.setItem('neko.review.sync.'+id,'on')
   touch(false);choose([]);say('');record(blank);store(json);set(result.book);open(false)
   find(openRows(result.book,result.book.print!.seconds));preview(exportUrl(id,file));resync(n=>n+1);pickFile('')
  }catch{fail(t('빈 항목·시간·저장 공간을 확인하세요.','Check required fields, timing and storage.'))}finally{wait(false)}
 }
 async function compare(print:NonNullable<Book['print']>,name:string){
  wait(true);fail('')
  const problem=await checkRender(id,name,print.timelineRevision!)
  await readRenders();wait(false)
  if(problem)fail(problems[problem][ko?0:1])
 }
 const linked=bound(book.print)
 const fileOf=(print:Book['print'])=>server?.exports.find(e=>e.hash===print?.hash)?.name
 const unlinkedChecks=pendingChecks.filter(f=>!f.linked)
 // Every linked render an adoption would rest on, so each can be checked from here.
 const evidencePrints=[...new Map([book.print,...(current==='verified'?fixed.map(c=>c.print):[])].filter(bound).map(p=>[p!.hash,p!])).values()]
 const patch=(i:number,p:Partial<Finding>)=>{touch(true);find(rows.map((r,j)=>i===j?{...r,...p}:r))}
 const put=(i:number,p:Partial<Brief['scenes'][number]>)=>update({...plan,scenes:plan.scenes.map((s,j)=>i===j?{...s,...p}:s)})
 const can=canProduce(book)
 return <details className="pd-review">
 <summary>{t('제작 검토','Production review')} · {active?'v'+book.version+' '+phases[current][ko?0:1]:t('시작','Start')}</summary>
 <small>{t('기획과 검수는 선택 사항입니다. 언제든 편집하고 내보낼 수 있어요.','Planning and review are optional. Edit and export anytime.')}</small>
 {typeof document!=='undefined'&&currentAccount()&&<PdMemory key={id+':'+synced} id={id} ko={ko} book={active?book:null} restore={next=>{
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
 {pendingChecks.map(f=><p key={f.issue}>{f.id} · {reviewRoles[f.role??'direction'][ko?0:1]} · {f.at.toFixed(2)}s · {f.note}</p>)}</details>}
 {can&&book.print&&<small>{book.print.name} · {book.print.seconds.toFixed(1)}s {stale&&t('· 편집 변경 · 재검수 필요','· Edit changed · review again')}</small>}
 {can&&<label>{t('현재 편집본의 출력 영상 연결 (로컬)','Attach this edit’s render (local)')}<input type="file" disabled={busy||!digest} accept="video/*" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void attach(f)}}/></label>}
 {can&&account&&server?.available.print_attach&&<fieldset disabled={busy}><legend>{t('서버 출력본 연결 (선택)','Link a server export (optional)')}</legend>
 <small>{t('저장된 편집본을 원본 비율·전체 구간으로 내보낸 파일만 연결돼요. 연결하면 기획·검수 메모와 해시가 계정에 저장되고 자동 동기화가 켜집니다. 기기에 있는 파일은 올리지 않으며 위의 로컬 시사로 계속 볼 수 있어요.','Only full, original-ratio exports of the saved cut can be linked. Linking saves plans, notes and hashes to your account and turns on auto-sync. Files on this device are never uploaded; keep screening them locally above.')}</small>
 <select aria-label={t('서버 출력본','Server export')} value={file} onChange={e=>pickFile(e.target.value)}>
  <option value="">{server.exports.length?t('출력본 선택','Choose an export'):t('서버에 내보낸 파일이 없어요','No exports on the server')}</option>
  {server.exports.map(e=><option key={e.name} value={e.name} disabled={!e.linkable}>{new Date(e.createdAt).toLocaleString()} · {e.output?e.output.resolution+'p '+e.output.fps+'fps · ':''}{e.linkable?t('저장된 편집본과 일치','Matches the saved cut')+' r'+server.revision:issues[e.issue??'no_record'][ko?0:1]} · {e.name.slice(4,12)}</option>)}
 </select>
 <button type="button" disabled={!file} onClick={()=>void link()}>{t('이 출력본 연결','Link this export')}</button>
 <button type="button" onClick={()=>void readRenders()}>{t('목록 새로고침','Refresh')}</button>
 {evidencePrints.map(p=>{const from=fileOf(p),proof=renderProof(renders,p);return <div key={p.hash}><small>{t('연결됨','Linked')} r{p.timelineRevision} · {proofs[proof][ko?0:1]}</small>
  {from?<>{proof!=='pass'&&<button type="button" onClick={()=>void compare(p,from)}>{busy?t('처리 중…','Working…'):t('실제 대조','Check render')+' r'+p.timelineRevision}</button>}
   {p.hash===book.print?.hash&&current==='screening'&&!stale&&!url&&<button type="button" onClick={()=>{if(!rows.length)find(openRows(book,p.seconds));preview(exportUrl(id,from))}}>{t('연결된 출력본 시사','Screen linked export')}</button>}</>:
   <small>{t('서버에서 파일을 찾을 수 없어요.','The file is no longer on the server.')}</small>}</div>})}
 </fieldset>}
 {linked&&unlinkedChecks.length>0&&<p role="note">{t('연결 전 출력본에서 나온 지적 '+unlinkedChecks.length+'건은 그대로 남아 있어요. 이 출력본에서도 보이면 ‘수정’으로 표시하세요. 그때부터 이 편집본이 새 기준선이 되어, 고친 뒤 재검하면 실제 수정으로 확인됩니다. ‘통과’는 최종 승인을 위한 판정으로만 남아요.',unlinkedChecks.length+' finding(s) from an unlinked render are still open. If you still see one here, mark it Revise: this cut becomes the new baseline and a later edit can be proven. Pass only settles it for sign-off.')}</p>}
 {book.print&&!linked&&pendingChecks.some(f=>f.linked)&&<p role="note">{t('연결된 출력본에서 나온 지적은 고친 편집본을 다시 연결해 재검해야 닫혀요.','Findings from a linked render close only on a newly linked render.')}</p>}
 {audit&&audit.total>0&&<details open={current==='screening'}><summary>{t('자막 시사 지점','Caption checkpoints')} · {audit.attentionCount}</summary>
 <small>{t('시간은 참고치예요. 원본 자막과 표정까지 실제 속도로 확인하세요.','Timing is advisory. Watch at normal speed, including baked-in captions and reactions.')}</small>
 {audit.attention.map(c=><button type="button" key={c.clip+':'+c.index} disabled={!url||stale||current!=='screening'} onClick={()=>{
   const v=video.current;if(!v)return;v.currentTime=Math.max(0,c.start/1000-1);v.playbackRate=1;void v.play().catch(()=>fail(t('재생 버튼을 눌러 주세요','Press play')))
 }}>{(c.start/1000).toFixed(2)}–{(c.end/1000).toFixed(2)}s · {c.text} · {c.reasons.map(r=>({reading:t('읽을 시간','Reading time'),edge:t('화면 가장자리','Edge'),lines:t('줄 수','Lines'),placement:t('제목 위치','Title placement'),overlap:t('겹침','Overlap'),flash:t('깜빡임','Flash')}[r])).join(' · ')||t('제목','Title')}</button>)}
 {audit.attentionCount>60&&<small>{t('처음 60개 표시','First 60 shown')}</small>}</details>}
 {(current==='verified'||current==='revise')&&book.log.at(-1)?.findings?.map((f,i)=><p key={i}>{f.at.toFixed(2)}s · {f.verdict} · {f.note}</p>)}
 {current==='verified'&&book.log.at(-1)?.evidence&&Object.entries(book.log.at(-1)!.evidence!).map(([k,v])=><p key={k}>{prompts[k as keyof Evidence][ko?0:1]} · {v}</p>)}
 {url&&current==='screening'&&!stale&&<>
 <video src={url} ref={video} controls playsInline/>
 {(Object.keys(prompts) as (keyof Evidence)[]).map(k=><label key={k}>{prompts[k][ko?0:1]}<textarea maxLength={1000} value={evidence[k]} onChange={e=>{touch(true);record({...evidence,[k]:e.target.value})}}/></label>)}
 {!!questions.length&&<details open><summary>{t('연출 시사 질문','Direction checks')}</summary>
 {questions.map(m=><button key={m.id} type="button" disabled={m.at>=book.print!.seconds*1000} onClick={()=>{const v=video.current;if(v){v.pause();v.currentTime=m.at/1000}}}>{(m.at/1000).toFixed(2)}s · {m.label}</button>)}</details>}
 {rows.map((r,i)=><div key={i}><strong>#{book.plan.scenes.findIndex(s=>s.id===r.id)+1} {book.plan.scenes.find(s=>s.id===r.id)?.intent}</strong>
 {r.issue?<small>{t('이 지적을 재확인','Retesting this finding')} · {pendingChecks.filter(f=>f.issue===r.issue).map(f=>f.at.toFixed(2)+'s — '+f.note).join('')}</small>:fixes.has(r.id)&&<small>{t('이전 출력에서 재확인할 점','Recheck from previous export')} · {fixes.get(r.id)!.at.toFixed(2)}s — {fixes.get(r.id)!.note}</small>}
 <select aria-label={t('검수 분야','Review focus')} disabled={!!r.issue} value={r.role??'direction'} onChange={e=>patch(i,{role:e.target.value as ReviewRole})}>
 {(Object.keys(reviewRoles) as ReviewRole[]).map(role=><option key={role} value={role}>{reviewRoles[role][ko?0:1]}</option>)}
 </select>
 <small>{reviewChecks[r.role??'direction'][ko?0:1]}</small>
 <button onClick={()=>patch(i,{at:video.current?.currentTime??0})}>{t('시점 기록','Mark time')} · {r.at.toFixed(2)}s</button>
 <select value={r.verdict} onChange={e=>patch(i,{verdict:e.target.value as Finding['verdict']})}><option value="hold">{t('보류','Hold')}</option><option value="revise">{t('수정','Revise')}</option><option value="pass">{t('통과','Pass')}</option></select>
 <textarea placeholder={t('근거 · 수정점','Evidence · fixes')} value={r.note} onChange={e=>patch(i,{note:e.target.value})}/>
 <button type="button" onClick={()=>{touch(true);find([...rows.slice(0,i+1),{id:r.id,role:r.role,at:video.current?.currentTime??0,note:'',verdict:'hold'},...rows.slice(i+1)])}}>+ {t('이 장면의 다른 시점','Another moment in this scene')}</button>
 {rows.filter(x=>x.id===r.id).length>1&&!r.issue&&<button type="button" onClick={()=>{touch(true);find(rows.filter((_,j)=>j!==i))}}>{t('이 항목 삭제','Remove this row')}</button>}</div>)}</>}
 <textarea value={note} onChange={e=>say(e.target.value)} placeholder={editing?t('PD 사전 검토 · 도입, 전환, 결말과 위험 요소','PD review: opening, turn, ending, risks'):t('판정 이유 · 합의 내용','Decision and rationale')}/>
 {editing?<button onClick={()=>{if(save({type:'submit',plan,note}))open(false)}}>{t('기획 저장','Save plan')}</button>:<>
 {current==='review'&&<button onClick={()=>save({type:'approve',note})}>{t('이 기획 승인','Approve this plan')}</button>}
 {can&&current==='screening'&&url&&!stale&&<button disabled={rows.some(r=>r.verdict==='pass')&&Object.values(evidence).some(v=>!v.trim())} onClick={()=>save({type:'review',findings:rows,note,...(rows.some(r=>r.verdict==='pass')?{evidence}:{})})}>{t('시사 판정 기록','Record review')}</button>}
 {current==='verified'&&!stale&&fixed.length>0&&<fieldset><legend>{t('경험 후보로 채택할 개선 (선택)','Improvements to adopt as lessons (optional)')}</legend>
 <small>{t('처음 지적된 출력본이 서버에 연결되어 있고, 재검한 출력본과 최종 출력본이 모두 실제 렌더 대조를 통과한 개선만 고를 수 있어요. 나머지는 비교 기록으로 남고, 최종 승인은 그대로 할 수 있습니다. 채택한 후보도 PD 기억에서 따로 승인해야 쓰입니다.','Only fixes first seen on a linked render, whose retest and final renders both passed the rendered file check, can be picked. The rest stay as comparison history and do not block sign-off. Adopted candidates still need approval in PD memory.')}</small>
 <button type="button" disabled={busy} onClick={()=>void readRenders()}>{t('렌더 대조 상태 다시 확인','Refresh render checks')}</button>
 {fixed.map(c=>{const proof=proofOf(c);return <label key={c.key}><input type="checkbox" disabled={busy||proof!=='pass'} checked={proof==='pass'&&adopt.includes(c.key)} onChange={e=>choose(e.target.checked?[...adopt,c.key]:adopt.filter(k=>k!==c.key))}/>{c.before.finding.at.toFixed(2)}s {c.before.finding.note} → {c.finding.at.toFixed(2)}s {c.finding.note}<small>{renders?proofs[proof][ko?0:1]:'…'}</small></label>})}</fieldset>}
 {current==='verified'&&!stale&&<button disabled={busy} onClick={()=>void signOff()}>{t('최종 승인','Sign off')}</button>}
 <button disabled={busy} onClick={()=>{if(save({type:'return',note})){open(true);find([]);preview('')}}}>{t('기획 수정으로 되돌리기','Reopen planning')}</button></>}
 {onDraft&&!stale&&!editing&&book.log.at(-1)?.findings?.map((f,i)=>{
   const text=revisionDraft(book,digest,f.id,ko,i)
   if(!text)return null
   return <button type="button" key={i} onClick={()=>onDraft(text)}>{f.at.toFixed(2)}s · {f.verdict==='hold'?t('확인 질문 초안','Draft question'):t('AI PD 수정안 A/B 요청 초안','Draft A/B revision request')}</button>
 })}
 {!!error&&<small role="alert">{error}</small>}
 {active&&<details><summary>{t('판정 이력','Review history')}</summary>{book.log.slice().reverse().map((l,i)=><div key={i}><b>v{l.version} · {phases[l.phase][ko?0:1]}</b><small>{new Date(l.date).toLocaleString()}</small>{l.plan&&<details><summary>{l.plan.title}</summary><p>{l.plan.goal}</p>{l.plan.scenes.map(s=><p key={s.id}>{s.seconds}s · {s.intent}</p>)}</details>}<p>{l.note}</p>{l.findings?.map((r,j)=><small key={j}>{r.at.toFixed(2)}s · {r.verdict} · {r.note}</small>)}</div>)}</details>}
 </details>
}
