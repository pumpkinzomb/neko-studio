import {useEffect,useRef,useState,useMemo} from 'react'
import {stable} from './editCompare'
import {reviewRoles,type Book,type ReviewRole} from './productionReview'

type Lesson={id:string;state:'candidate'|'approved'|'superseded';rule:string;scope:string;channel:string;evidence:{before:number;after:number;role:ReviewRole;scene:string;oldAt:number;at:number;version:number}}
type Memory={embeddingConfigured?:boolean;semantic:boolean;revision:number;channel:string;paused:boolean;book:Book|null;lessons:Lesson[]}
type Send=(a:Record<string,unknown>)=>void
function Rule({lesson:l,ko,send,channel,book}:{book:Book|null;lesson:Lesson;ko:boolean;send:Send;channel:string}){
 const t=(k:string,e:string)=>ko?k:e
 const [rule,set]=useState(l.rule),[scope,choose]=useState(l.scope)
 const e=l.evidence
 const approved=l.state==='approved'
 return <article>
  <strong>{approved?t('승인됨','Approved'):t('검토 후보','Candidate')} · {reviewRoles[e.role][ko?0:1]}</strong>
  <small>v{e.version} · {e.scene} · {e.oldAt.toFixed(2)}s → {e.at.toFixed(2)}s</small>
  <details><summary>{t('검수 근거','Review evidence')}</summary>
   {([[e.before,e.oldAt],[e.after,e.at]] as const).map(([i,at])=><p key={i}>{book?.log[i]?.findings?.find(f=>f.id===e.scene&&f.at===at&&(f.role??'direction')===e.role)?.note}</p>)}
  </details>
  <textarea aria-label={t('연출 원칙','Editing lesson')} maxLength={800} value={rule} onChange={ev=>set(ev.target.value)}/>
  <select aria-label={t('적용 범위','Scope')} value={scope} onChange={ev=>choose(ev.target.value)}>
   <option value="project">{t('이 프로젝트만','This project')}</option>
   <option value="channel" disabled={!channel}>{t('같은 채널','Same channel')} · {channel||'—'}</option>
   <option value="creator">{t('내 모든 프로젝트','All my projects')}</option>
  </select>
  {approved&&l.scope==='channel'&&channel!==l.channel&&<small>{t('이전 채널','Previous channel')}: {l.channel}</small>}
  <footer>
   <button disabled={!rule.trim()||(scope==='channel'&&!channel)||(approved&&rule===l.rule&&scope===l.scope&&(scope!=='channel'||channel===l.channel))} onClick={()=>send({type:'approve',id:l.id,scope,rule})}>{approved?t('수정 승인','Approve changes'):t('승인','Approve')}</button>
   <button onClick={()=>{if(!approved||confirm(t('이 원칙을 삭제할까요?','Remove this lesson?')))send({type:'remove',id:l.id})}}>{approved?t('삭제','Remove'):t('제외','Dismiss')}</button>
  </footer>
 </article>
}

export function PdMemory({id,book,ko,restore}:{id:string;book:Book|null;ko:boolean;restore:(b:Book)=>boolean}){
 const t=(k:string,e:string)=>ko?k:e
 const url='/api/pd-memory?session='+encodeURIComponent(id)
 const [remote,set]=useState<Memory>(),[busy,wait]=useState(false),[error,fail]=useState(''),[channel,name]=useState('')
 const lock=useRef(false)
 const key='neko.review.sync.'+id
 const [auto,toggle]=useState(()=>localStorage.getItem(key)==='on')
 function enable(value:boolean){localStorage.setItem(key,value?'on':'off');toggle(value)}
 async function request(action?:Record<string,unknown>){
  if(lock.current)return
  lock.current=true;wait(true);fail('')
  try{
   const offset=action?.type==='sync'&&status==='append'?remote?.book?.log.length:undefined
   const payload=offset&&book?{...action,compact:true,offset,book:{...book,log:book.log.slice(offset)}}:action
   const r=await fetch(url,action?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,revision:remote?.revision})}:{cache:'no-store'})
   if(!r.ok)throw Error((await r.json().catch(()=>null))?.code==='render_evidence'?'render_evidence':String(r.status))
   const result=await r.json()
   const data:Memory=result.ack&&remote&&offset?{...remote,book,revision:result.revision}:result
   set({...data,embeddingConfigured:data.embeddingConfigured??remote?.embeddingConfigured})
   if(!action||action.type==='settings'||action.type==='forget')name(data.channel)
   if(action?.type==='forget'||!data.book)enable(false)
   else if(action?.type==='sync')enable(true)
  }catch(e){
   fail(action?.type==='sync'&&e instanceof Error&&e.message==='render_evidence'?t('채택한 개선에 통과한 렌더 대조 기록이 없어 동기화하지 않았어요. 재검한 출력본과 최종 출력본을 모두 대조한 뒤 다시 동기화하세요.','Not synced: an adopted fix has no passed render check. Check both its retest render and the final render, then sync again.'):e instanceof Error&&e.message==='409'?t('서버 기록이 바뀌었어요. 다시 확인하세요.','Server changed. Reload first.'):t('동기화 실패 · 브라우저 기록은 유지됩니다.','Sync failed. Local reviews are safe.'))
  }finally{lock.current=false;wait(false)}
 }
 useEffect(()=>{void request()},[id])
 const status=useMemo(()=>!remote?'loading':!remote.book?'empty':!book?'restore':stable(remote.book)===stable(book)?'same':
   stable(remote.book.log)===stable(book.log.slice(0,remote.book.log.length))?'append':stable(book.log)===stable(remote.book.log.slice(0,book.log.length))?'newer':'different',[remote?.book,!!remote,book])
 useEffect(()=>{
  if(auto&&!busy&&!error&&status==='append')void request({type:'sync',book})
 },[book,status,auto,busy,error])
 const lessons=remote?.lessons.filter(x=>x.state!=='superseded').sort((a,b)=>a.state===b.state?0:a.state==='candidate'?-1:1)??[]
 return <details className="pd-memory">
  <summary>{t('PD 기억','PD memory')} · {lessons.filter(l=>l.state==='candidate').length} {t('검토 후보','to review')}{remote?.paused?' · '+t('사용 중지','Paused'):''}</summary>
  {error&&<p role="alert">{error}</p>}
  <fieldset disabled={busy}>
   <button onClick={()=>request()}>{t('서버 기록 다시 확인','Refresh server state')}</button>
   {remote&&<>
    <small>{t('동기화하면 기획·검수 메모와 파일명·해시를 계정에 저장합니다. 영상은 제외하며 승인한 원칙만 AI PD가 참고합니다.','Sync saves plans, notes, file names and hashes to your account, not videos. AI PD uses approved lessons only.')}</small>
    {(status==='restore'||status==='newer')&&remote.book&&<button onClick={()=>{if(!restore(remote.book!))fail(t('작성 중인 초안이나 다른 창을 확인하세요.','Check local drafts or other tabs.'))}}>{t('검수 기록 불러오기','Restore reviews')}</button>}
    {status==='different'&&<p role="alert">{t('검수 기록이 달라 자동 병합하지 않았어요.','Different histories. Nothing overwritten.')}</p>}
    {book&&status!=='different'&&status!=='newer'&&<button onClick={()=>auto?enable(false):request({type:'sync',book})}>{auto?t('자동 동기화 끄기','Stop auto-sync'):t('검수 기록 동기화 시작','Start review sync')}</button>}
    <label>{t('채널 이름 (선택)','Channel (optional)')}<input value={channel} maxLength={80} onChange={e=>name(e.target.value)}/></label>
    <footer><button disabled={channel.trim()===remote.channel} onClick={()=>request({type:'settings',channel,paused:remote.paused})}>{t('채널 저장','Save channel')}</button>
    <button onClick={()=>request({type:'settings',channel:remote.channel,paused:!remote.paused})}>{remote.paused?t('기억 사용 재개','Resume recall'):t('기억 사용 중지','Pause recall')}</button></footer>
    <small>{t('의미 검색은 설정한 임베딩 서비스에 질문과 승인된 원칙만 보냅니다. 공유하려면 양쪽 프로젝트에서 켜세요. 설정이 없거나 연결 실패 시 문구로 검색합니다.','Semantic search sends queries and approved rules to your embedding provider. Enable in both projects for shared rules. Missing or offline provider: text matching only.')}</small>
    {!remote.embeddingConfigured&&<small>{t('현재 문구 검색만 사용 중 · 설정에서 임베딩 서비스와 키를 먼저 등록하세요.','Text matching only. Configure the embedding service and its key in Settings first.')}</small>}
    <button disabled={!remote.semantic&&!remote.embeddingConfigured} aria-pressed={remote.semantic} onClick={()=>request({type:'semantic',enabled:!remote.semantic})}>{remote.semantic?t('의미 검색 끄기','Disable semantic search'):t('의미 검색 켜기','Enable semantic search')}</button>
    {lessons.map(l=><Rule key={l.id+':'+l.state} lesson={l} book={remote.book} ko={ko} channel={remote.channel} send={request}/>)}
    {remote.book&&<button onClick={()=>{if(confirm(t('이 프로젝트의 서버 검수 기록과 원칙을 삭제할까요? 브라우저 기록은 유지됩니다.','Forget server reviews and lessons? Local reviews stay.')))void request({type:'forget'})}}>{t('서버 기억 삭제','Forget server memory')}</button>}
   </>}
  </fieldset>
 </details>
}
