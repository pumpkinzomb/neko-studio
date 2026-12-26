import {useEffect,useRef,useState,useMemo} from 'react'
import {stable} from './editCompare'
import type {Book} from './productionReview'

type Words=[string,string]
type Scope='project'|'channel'|'creator'
type Reaction={at:string;video:string|null;act:Words;thing?:Words;old?:boolean}
export type Point={id:string;line:Words;quoted:boolean;shared:boolean;scope?:Scope;written?:string;counts:Words;kinds:Words[];relayed?:boolean;mixed?:boolean;before?:string[];reactions?:Reaction[]}
/** What kind of video this is, in a few labelled lines. pinned: the creator wrote it, and nothing else changes it. */
export type Character={text:string;pinned:boolean}
/** Whose understanding something is, in a word. The page says it in its own words; the distinction never goes. */
export type Basis='own'|'agent'|'told'|'words'|'both'|'reading'|'none'
/**
 * One thing that happened while a video was made. acts: what the creator's hand did, in words. gist: what was done.
 * reading: what was off for the viewer, and basis says whose reading that is. fact: the same with its values.
 */
export type Happened={id:string;here:boolean;at:string;craft:string;situation:string;gist:string;fact:string;acts?:string[];backing?:string;basis?:Basis;reading:string;told:string;brought:string;tally:boolean;once:boolean}
type Other={id:string;text:string;lead?:string;pinned?:boolean;settled:boolean;settled_by:''|'creator'|'told'}
/**
 * A memory. lead: what it means in a few words, where it has them. basis: what it rests on. here: from videos like this
 * one. kind: the kind of video it is from. hand: what the creator did by hand, in how many videos. agent: what only an
 * agent's edits did. exceptions: when it goes otherwise, each a memory of its own.
 */
export type Remembered={id:string;text:string;lead?:string;pinned:boolean;writer:'provider'|'agent'|'creator';stale:boolean;basis:Basis;here:boolean;kind:string;kinds?:number;
 hand?:{what:string;videos:number;once:boolean}|null;agent?:{what:string}|null;told?:number;of?:{id:string;text:string;settled:boolean}|null;exceptions:Other[]}
/** more: how many living memories are not in the list (the creator's own always are). */
export type Learned={weighed:Point[];noticed:Point[];flat?:boolean;total:number;character?:Character|null;happened?:Happened[];memories?:Remembered[];more?:number}
/** changed: something else was saved first. failed: nothing was saved. {now}: this point was rewritten elsewhere and is that one now. gone: it is not there any more. */
export type Outcome='done'|'changed'|'failed'|'gone'|{now:string}
/** What became of a point after somebody else was first. `before` lists the versions a point came from. */
export function after(l:Learned|undefined,id:string):Outcome{
 const all=[...l?.weighed??[],...l?.noticed??[]],heir=all.find(p=>p.before?.includes(id))
 return all.some(p=>p.id===id)?'changed':heir?{now:heir.id}:'gone'
}
export type Draft={id:string;text:string;scope:Scope}
type Act=(action:Record<string,unknown>&{type:'approve'|'remove'|'remove_experience'|'rewrite_character'|'remove_character'|'remove_memory'|'rewrite_memory';id?:string})=>Promise<Outcome>
type Memory={embeddingConfigured?:boolean;semantic:boolean;revision:number;channel:string;paused:boolean;book:Book|null;learned:Learned}
const FIRST=8,SHOWN=3
/** What the text box starts from. A channel that is no longer set here cannot be kept. */
export const draftOf=(p:Point,ko:boolean,channel:string):Draft=>({id:p.id,text:p.line[ko?0:1],scope:p.scope==='channel'&&!channel?'project':p.scope??'creator'})
export const canSave=(d:Draft,from:Draft)=>!!d.text.trim()&&(d.text.trim()!==from.text.trim()||d.scope!==from.scope)
type Hands={ko:boolean;channel:string;draft:Draft|null;error:string;edit:(d:Draft|null)=>void;save:(p:Point)=>void;remove:(p:Point)=>void}

/** The box that takes the place of the two actions. Enter is a new line, Escape leaves it as it was. */
function Rewrite({point:p,draft:d,hands:{ko,channel,error,edit,save}}:{point:Point;draft:Draft;hands:Hands}){
 const t=(k:string,e:string)=>ko?k:e,box=useRef<HTMLTextAreaElement>(null)
 useEffect(()=>{const b=box.current;for(let d=b?.closest('details');d;d=d.parentElement?.closest('details'))d.open=true;b?.focus();b?.setSelectionRange(b.value.length,b.value.length)},[])
 return <section onKeyDown={e=>{if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.stopPropagation();e.preventDefault();edit(null)}}}>
  <textarea ref={box} aria-label={t('기억할 문장','What to remember')} maxLength={800} value={d.text} onChange={e=>edit({...d,text:e.target.value})}/>
  <select aria-label={t('떠올릴 곳','Where to bring it up')} value={d.scope} onChange={e=>edit({...d,scope:e.target.value as Scope})}>
   <option value="creator">{t('내 모든 영상에서','In all my videos')}</option>
   {channel&&<option value="channel">{t('같은 채널에서','In this channel')}</option>}
   <option value="project">{t('이 영상에서만','In this video only')}</option>
  </select>
  {error&&<p role="alert">{error}</p>}
  <p className="point-actions"><button disabled={!canSave(d,draftOf(p,ko,channel))} onClick={()=>save(p)}>{t('저장','Save')}</button><button onClick={()=>edit(null)}>{t('취소','Cancel')}</button></p>
 </section>
}
/** One point and, opened, the reactions it comes from. The server words it, so every place counts the same. */
const REMOVE_POINT:Words=['이 기록을 지울까요? 지금까지의 반응은 다시 쓰지 않아요. 앞으로 새로 보인 반응에서는 다시 생길 수 있어요.','Remove this record? The reactions so far are not used again. It can come back only from new ones.']
function Noted({point:p,hands}:{point:Point;hands:Hands}){
 const {ko,draft,edit,remove}=hands,t=(k:string,e:string)=>ko?k:e,k=ko?0:1,[asking,asked]=useState(false)
 const now=(p.reactions??[]).filter(r=>!r.old),old=(p.reactions??[]).filter(r=>r.old),before=t('고치기 전의 반응','Reactions from before')+' · '+old.length
 const list=(rows:Reaction[])=>rows.map((r,i)=><small key={i}>{[dayOf(r.at,ko),r.video??t('지금은 없는 프로젝트','A project that is gone')].filter(Boolean).join(' · ')}<br/>{r.act[k]+(r.thing?': '+r.thing[k]:'')}</small>)
 return <article data-point={p.id}>
  <strong>{p.quoted?'“'+p.line[k]+'”':p.line[k]}</strong>
  <small>{[p.written&&t('직접 쓴 문장','In your words')+' · '+dayOf(p.written,ko),p.counts[k],p.relayed&&t('연결한 AI가 전해 준 이야기예요','Passed on by a connected AI'),p.mixed&&t('다른 변화와 함께 나타났어요','Changed together with something else')].filter(Boolean).join(' · ')}</small>
  <details><summary>{t('자세히','Details')}</summary>
   {list(now)}
   {now.length>0&&old.length>0&&<strong>{before}</strong>}
   {list(old)}
   {draft?.id===p.id?<Rewrite point={p} draft={draft} hands={hands}/>:
    // Asked in the row, as a memory asks (Change): nothing of the browser covers what is being removed.
    asking?<section role="group" aria-label={t('지우기 확인','Confirm removal')} onKeyDown={stop(()=>asked(false))}>
     <p>{REMOVE_POINT[k]}</p>
     <p className="point-actions"><button onClick={()=>{asked(false);remove(p)}}>{t('지우기','Remove')}</button><button onClick={()=>asked(false)}>{t('취소','Cancel')}</button></p>
    </section>:
    <p className="point-actions"><button onClick={()=>edit(draftOf(p,ko,hands.channel))}>{t('고쳐 쓰기','Rewrite')}</button><button onClick={()=>asked(true)}>{t('지우기','Remove')}</button></p>}
  </details>
 </article>
}
/** A day as people say it: the year only when it is another one. */
export function dayOf(at:string,ko:boolean,now=new Date()){
 const [y,m,d]=at.split('-').map(Number)
 if(!y||!m||!d)return at
 const other=y!==now.getFullYear()
 return ko?(other?y+'년 ':'')+m+'월 '+d+'일':new Date(Date.UTC(y,m-1,d)).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC',...(other?{year:'numeric'}:{})})
}
/** Whose understanding it is, said to the creator. What rests on their hand, their words, an agent or the PD's reading stays apart. */
const BASIS:Record<Basis,Words>={reading:['PD가 이렇게 이해했어요','How the PD understood it'],words:['나눈 이야기에서 알게 됐어요','Learned from what we talked about'],
 both:['나눈 이야기와 영상을 보고 알게 됐어요','Learned from what we talked about and from the footage'],agent:['연결한 AI가 정리했어요','Put together by a connected AI'],
 told:['연결한 AI가 전해 준 이야기예요','Passed on by a connected AI'],own:['직접 쓴 기억','In your words'],none:['','']}
/** The lines of a character under the names the creator reads them by. The first line needs none. */
const LINES:Record<string,Words>={'보러 오는 것':['보는 이유','Why people watch'],'리듬':['호흡','Pace'],'재료':['쓰인 재료','Made from'],'끌고 가는 것':['끝까지 보게 하는 것','What keeps people watching']}
const stop=(write:()=>void)=>(e:React.KeyboardEvent)=>{if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.stopPropagation();e.preventDefault();write()}}
/**
 * The two quiet ways to change one memory, and what takes their place: the box to rewrite it, or the question before
 * it is removed. Asked here and not in a window of the browser, so nothing covers what is being removed.
 */
function Change({text,ko,rewrite,remove,ask,label}:{text:string;ko:boolean;rewrite:(text:string)=>Promise<Outcome|undefined>;remove?:()=>Promise<Outcome|undefined>;ask:string;label:string}){
 const t=(k:string,e:string)=>ko?k:e,[draft,write]=useState<string|null>(null),[asking,asked]=useState(false),[note,say]=useState('')
 async function send(run:()=>Promise<Outcome|undefined>){
  const outcome=await run()
  if(outcome==='done'){write(null);asked(false)}
  say(outcome==='done'?'':outcome==='failed'||!outcome?t('저장하지 못했어요.','Could not save.'):t('그 사이 기억이 바뀌었어요. 다시 해 주세요.','This changed meanwhile. Try again.'))
 }
 return <>
  {draft!==null?<section onKeyDown={stop(()=>write(null))}>
   <textarea autoFocus aria-label={label} maxLength={400} rows={Math.min(8,Math.max(3,Math.ceil(draft.length/24)))} value={draft} onChange={e=>write(e.target.value)}/>
   <small>{t('쓴 그대로 기억해요.','It is remembered as you write it.')}</small>
   <p className="point-actions"><button disabled={!draft.trim()||draft.trim()===text} onClick={()=>void send(()=>rewrite(draft.trim()))}>{t('저장','Save')}</button><button onClick={()=>write(null)}>{t('취소','Cancel')}</button></p>
  </section>:asking&&remove?<section role="group" aria-label={t('지우기 확인','Confirm removal')} onKeyDown={stop(()=>asked(false))}>
   <p>{ask}</p>
   <p className="point-actions"><button onClick={()=>void send(remove)}>{t('지우기','Remove')}</button><button onClick={()=>asked(false)}>{t('취소','Cancel')}</button></p>
  </section>:<p className="point-actions"><button onClick={()=>{say('');write(text)}}>{text?t('고쳐 쓰기','Rewrite'):t('적어 두기','Write it down')}</button>{remove&&<button onClick={()=>{say('');asked(true)}}>{t('지우기','Remove')}</button>}</p>}
  {note&&<small role="status">{note}</small>}
 </>
}
/** What kind of video this is: one line, and opened, the rest. Written by the creator, it stays as written. */
function Kind({character:c,ko,act}:{character:Character|null;ko:boolean;act?:Act}){
 const t=(k:string,e:string)=>ko?k:e,lines=(c?.text??'').split('\n').filter(Boolean),name=t('이 영상의 성격','What kind of video this is')
 const change=<Change text={c?.text??''} ko={ko} label={name} rewrite={async text=>act?.({type:'rewrite_character',text})} remove={c?.text?async()=>act?.({type:'remove_character'}):undefined}
  ask={t('이 영상의 성격을 지울까요? 작업이 쌓이면 다시 적혀요.','Remove this? It is written again as work goes on.')}/>
 if(!lines.length)return <div data-character><small>{t('어떤 영상인지 직접 적어 둘 수도 있어요.','You can write down what kind of video this is.')}</small>{change}</div>
 return <details data-character>
  <summary aria-label={name}><span>{lines[0].replace(/^[^:：]{1,12}[:：]\s*/,'')}</span>{c?.pinned&&<small>{BASIS.own[ko?0:1]}</small>}</summary>
  {lines.slice(1).map((line,i)=>{const [,label,rest]=/^([^:：]{1,12})[:：]\s*(.*)$/.exec(line)??[];return <p key={i}>{label?<><small>{LINES[label]?.[ko?0:1]??label}</small>{rest}</>:line}</p>})}
  {change}
 </details>
}
const REMOVE:Words=['이 기억을 지울까요? 바탕이 된 작업의 설명도 함께 지워지고, 같은 내용은 다시 기억하지 않아요. 편집한 영상은 그대로예요.','Remove this? The notes on the work behind it go too, and the same thing is not remembered again. Your edits stay as they are.']
const REMOVE_OTHER:Words=['이 예외를 지울까요? 바탕이 된 작업의 설명도 함께 지워지고, 같은 내용은 다시 기억하지 않아요. 편집한 영상은 그대로예요.','Remove this exception? The notes on the work behind it go too, and the same thing is not remembered again. Your edits stay as they are.']
/**
 * One memory: what it means first, and opened, the sentence, what it rests on and what was done. When it goes
 * otherwise is inside it, once, each with its own two ways to change it. Rewritten by the creator, it is theirs and stays.
 */
function Memo({memory:m,ko,act}:{memory:Remembered;ko:boolean;act?:Act}){
 const t=(k:string,e:string)=>ko?k:e,k=ko?0:1
 const beside=m.stale?t('바탕이 된 작업이 지워져 잠시 쓰지 않고 있어요.','The work behind it was removed, so it is not in use for now.')
  :[m.basis==='own'&&BASIS.own[k],m.hand&&!m.hand.once&&m.hand.videos>1&&t(`영상 ${m.hand.videos}편`,`${m.hand.videos} videos`),m.exceptions.length>0&&t(`예외 ${m.exceptions.length}개`,m.exceptions.length===1?'1 exception':`${m.exceptions.length} exceptions`)].filter(Boolean).join(' · ')
 const did=[m.hand&&(m.hand.once?t(`한 번 ${m.hand.what} 고쳤어요`,`You changed it once: ${m.hand.what}`):t(`영상 ${m.hand.videos}편에서 ${m.hand.what} 고쳤어요`,`You changed it in ${m.hand.videos} videos: ${m.hand.what}`)),
  m.agent&&t(`AI가 ${m.agent.what} 편집했어요`,`An AI edited it: ${m.agent.what}`)].filter(Boolean) as string[]
 const hands=(id:string,text:string,ask=REMOVE)=><Change text={text} ko={ko} label={t('기억 문장','Memory sentence')} ask={ask[k]} rewrite={async text=>act?.({type:'rewrite_memory',id,text})} remove={async()=>act?.({type:'remove_memory',id})}/>
 return <details data-memory={m.id}>
  <summary><span>{m.lead||m.text}</span>{beside&&<small>{beside}</small>}</summary>
  {m.lead&&<p>{m.text}</p>}
  {m.basis!=='own'&&!m.stale&&<small>{BASIS[m.basis][k]}</small>}
  {did.map(line=><small key={line}>{line}</small>)}
  {m.of&&<><strong>{t('이럴 땐 달라요','It goes otherwise here')}</strong><small>{t('원래는','Usually')}: {m.of.text}</small></>}
  {hands(m.id,m.text)}
  {m.exceptions.length>0&&<section data-exceptions><strong>{t('이럴 땐 달라요','When it goes otherwise')}</strong>
   {m.exceptions.map(x=><div key={x.id} data-memory={x.id}><p>{x.text}</p>{x.settled_by==='told'&&<small>{BASIS.told[k]}</small>}{x.pinned&&<small>{BASIS.own[k]}</small>}{hands(x.id,x.text,REMOVE_OTHER)}</div>)}
  </section>}
 </details>
}
/**
 * One piece of past work: when and where, and what was done. Opened: what was off and whose reading that is. The
 * record line with its values is written for an agent ("에이전트: 클립 6.0초→1.5초") and is not shown here.
 */
function Happening({happened:h,ko,remove}:{happened:Happened;ko:boolean;remove:()=>Promise<Outcome|undefined>}){
 const t=(k:string,e:string)=>ko?k:e,k=ko?0:1,[asking,asked]=useState(false)
 const did=h.backing==='hand'&&h.acts?.length?t(`${h.acts.join(', ')} 고쳤어요`,`You changed it: ${h.acts.join(', ')}`):h.backing==='told'?t('연결한 AI가 전해 준 이야기','Passed on by a connected AI')
  :h.backing==='words'&&!h.reading?t('기억을 직접 고쳐 썼어요','You rewrote a memory yourself'):h.backing==='words'?t('이야기해 주신 것','Something you said'):h.gist
 return <details data-happened={h.id}>
  <summary><span>{[dayOf(h.at,ko),h.situation].filter(Boolean).join(' · ')}</span><small>{[did,h.tally&&t('자잘한 수정','Small fixes'),!h.here&&t('다른 영상에서','In another video')].filter(Boolean).join(' · ')}</small></summary>
  {h.reading&&<><p>{h.reading}</p>{!(h.told&&h.basis==='told')&&<small>{BASIS[h.basis&&h.basis!=='none'?h.basis:'reading'][k]}</small>}</>}
  {h.told&&<small>{t('연결한 AI가 전해 준 이야기','Passed on by a connected AI')}: {h.told}</small>}
  {h.brought&&<small>{t('연결한 AI가 찾아온 자료','Found by a connected AI')}: {h.brought}</small>}
  {asking?<section role="group" aria-label={t('지우기 확인','Confirm removal')} onKeyDown={stop(()=>asked(false))}>
   <p>{t('이 작업의 설명을 지울까요? 같은 내용은 다시 남지 않아요. 편집한 영상은 그대로예요.','Remove the notes on this? The same thing is not kept again. Your edits stay as they are.')}</p>
   <p className="point-actions"><button onClick={()=>void remove().then(()=>asked(false))}>{t('지우기','Remove')}</button><button onClick={()=>asked(false)}>{t('취소','Cancel')}</button></p>
  </section>:<p className="point-actions"><button onClick={()=>asked(true)}>{t('지우기','Remove')}</button></p>}
 </details>
}
/** What Studio has noted, to look at. Nothing here waits for an answer; each point can be rewritten or removed. */
export function LearnedView({learned:l,ko,channel='',busy=false,act,catchUp}:{learned:Learned;ko:boolean;channel?:string;busy?:boolean;act?:Act;catchUp?:()=>void}){
 const t=(k:string,e:string)=>ko?k:e,hidden=l.total-l.weighed.length-l.noticed.length
 const [draft,write]=useState<Draft|null>(null),[error,fail]=useState(''),[status,say]=useState('')
 const root=useRef<HTMLElement>(null),next=useRef<(()=>void)|null>(null)
 const cards=()=>[...root.current?.querySelectorAll<HTMLElement>('article[data-point]')??[]]
 // The fieldset is disabled during a request and drops the focus, so it is set once that is over.
 useEffect(()=>{if(!busy){next.current?.();next.current=null}},[busy,draft])
 function land(card:HTMLElement|undefined,open=false){
  for(let d=card?.parentElement?.closest('details');d;d=d.parentElement?.closest('details'))d.open=true
  const own=card?.querySelector('details');if(own&&open)own.open=true
  ;(own??root.current?.closest('details'))?.querySelector('summary')?.focus()
 }
 function edit(d:Draft|null){
  fail('');say('')
  if(!d&&draft){
   const id=draft.id
   catchUp?.()
   next.current=()=>{const card=cards().find(c=>c.dataset.point===id);if(card)card.querySelector<HTMLElement>('.point-actions button')?.focus();else land(undefined)}
  }
  write(d)
 }
 async function save(p:Point){
  if(!act||!draft)return
  const known=new Set(cards().map(c=>c.dataset.point));fail('');say('')
  next.current=null
  const outcome=await act({type:'approve',id:p.id,rule:draft.text.trim(),scope:draft.scope})
  if(outcome==='done'){next.current=()=>land(cards().find(c=>!known.has(c.dataset.point))??cards().find(c=>c.dataset.point===p.id),true);write(null);say(t('고쳐 두었어요.','Updated.'))}
  else{
   next.current=()=>root.current?.querySelector('textarea')?.focus()
   // The box moves into the point as it is now, with the text in it: the creator sees both. Cancel keeps the other one, Save theirs.
   if(typeof outcome==='object')write({...draft,id:outcome.now})
   fail(typeof outcome==='object'?t('다른 곳에서 먼저 고친 기억이에요. 쓰던 문장을 복사해 두고 취소하면 새 문장이 보여요.','This was rewritten somewhere else first. Copy your text, then cancel to see the new version.')
    :outcome==='gone'?t('다른 곳에서 먼저 지운 기억이에요. 쓰던 문장을 복사해 두고 취소하면 지금 목록이 보여요.','This was removed somewhere else first. Copy your text, then cancel to see the current list.')
    :outcome==='changed'?t('그 사이 기억이 바뀌었어요. 쓰던 문장은 그대로 있어요.','This changed meanwhile. Your text is still here.'):t('저장하지 못했어요. 쓰던 문장은 그대로 있어요.','Could not save. Your text is still here.'))
  }
 }
 async function remove(p:Point){
  if(!act)return
  const seen=cards().filter(c=>c.checkVisibility()),at=seen.findIndex(c=>c.dataset.point===p.id),near=[...seen.slice(at+1),...seen.slice(0,at).reverse()].map(c=>c.dataset.point)
  fail('');say('')
  const outcome=await act({type:'remove',id:p.id})
  next.current=()=>{const left=cards(),id=[...(outcome==='done'?[]:[p.id]),...near].find(id=>left.some(c=>c.dataset.point===id));land(left.find(c=>c.dataset.point===id))}
  if(outcome==='done')write(d=>d?.id===p.id?null:d)
  say(outcome==='done'?t('지웠어요.','Removed.'):outcome!=='failed'?t('그 사이 기억이 바뀌었어요.','This changed meanwhile.'):t('지우지 못했어요. 기억은 그대로 있어요.','Could not remove. It is still here.'))
 }
 async function drop(h:Happened){
  if(!act)return undefined
  fail('');say('')
  const outcome=await act({type:'remove_experience',id:h.id})
  say(outcome==='done'?t('지웠어요.','Removed.'):outcome!=='failed'?t('그 사이 기억이 바뀌었어요.','This changed meanwhile.'):t('지우지 못했어요. 그대로 있어요.','Could not remove. It is still here.'))
  return outcome
 }
 const hands:Hands={ko,channel,draft,error,edit,save:p=>void save(p),remove:p=>void remove(p)},of=(p:Point)=><Noted key={p.id} point={p} hands={hands}/>,happened=l.happened??[]
 // When it goes otherwise is shown once, inside what it is an exception of. The rest: videos like this one first.
 const memories=l.memories??[],inside=new Set(memories.flatMap(m=>m.exceptions.map(x=>x.id))),top=memories.filter(m=>!inside.has(m.id)),here=top.filter(m=>m.here),away=top.filter(m=>!m.here)
 const groups=[...new Set(away.map(m=>m.kind))].map(kind=>({kind,list:away.filter(m=>m.kind===kind)})),memo=(m:Remembered)=><Memo key={m.id} memory={m} ko={ko} act={act}/>
 // A point that formed from one thing changed is an edit that was made, not what it meant: it is past work.
 const points=[...l.weighed,...l.noticed],past=happened.length+points.length,empty=!l.character?.text&&!memories.length&&!past
 return <section ref={root}>
  <small role="status">{status}</small>
  {empty&&<small>{t('아직 기억이 없어요. 함께 편집하다 보면 어떤 걸 좋아하는지 조금씩 알아갈게요.','Nothing remembered yet. Working on edits together, the PD gets to know what you like, a little at a time.')}</small>}
  {l.character!==undefined&&<Kind character={l.character} ko={ko} act={act}/>}
  {!empty&&<>
   <strong data-group>{t('이런 영상에서 알게 된 것','From videos like this one')}</strong>
   {here.length?<>{here.slice(0,SHOWN).map(memo)}{here.length>SHOWN&&<details><summary>{t(here.length-SHOWN+'개 더 보기',here.length-SHOWN+' more')}</summary>{here.slice(SHOWN).map(memo)}</details>}</>
    :<small>{t('이런 영상은 아직 알아가는 중이에요.','Still getting to know videos like this one.')}</small>}
  </>}
  {away.length>0&&<details data-group><summary>{t('다른 영상에서 알게 된 것','From other videos')} · {away.length}</summary>
   {groups.map(g=><section key={g.kind}>{g.kind&&<small>{g.kind}</small>}{g.list.map(memo)}</section>)}
  </details>}
  {(l.more??0)>0&&<small>{t('이 밖에 기억 '+l.more+'개가 더 있어요. 직접 쓴 기억은 모두 위에 있어요.',l.more+' more memories are kept. Everything you wrote yourself is above.')}</small>}
  {past>0&&<details data-group><summary>{t('지난 작업','Past work')} · {past}</summary>
   {happened.map(h=><Happening key={h.id} happened={h} ko={ko} remove={()=>drop(h)}/>)}
   {points.slice(0,FIRST).map(of)}
   {points.length>FIRST&&<details><summary>{t(points.length-FIRST+'개 더 보기',points.length-FIRST+' more')}</summary>{points.slice(FIRST).map(of)}</details>}
   {hidden>0&&<small>{t('이 밖에 '+hidden+'개가 더 있어요.',hidden+' more are kept.')}</small>}
  </details>}
  {!empty&&<small>{t('다르게 하고 싶으면 AI PD에게 말해 주세요.','To go another way, tell the AI PD.')}</small>}
 </section>
}

/** Settings, not the way on: they look like the other secondary buttons. */
export function Switches({ko,same,paused,save,pause}:{ko:boolean;same:boolean;paused:boolean;save:()=>void;pause:()=>void}){
 const t=(k:string,e:string)=>ko?k:e
 return <footer><button className="m-secondary" disabled={same} onClick={save}>{t('채널 저장','Save channel')}</button>
  <button className="m-secondary" onClick={pause}>{paused?t('기억 사용 재개','Resume recall'):t('기억 사용 중지','Pause recall')}</button></footer>
}
export function PdMemory({id,book,ko,restore}:{id:string;book:Book|null;ko:boolean;restore:(b:Book)=>boolean}){
 const t=(k:string,e:string)=>ko?k:e
 const url='/api/pd-memory?session='+encodeURIComponent(id)
 const [remote,set]=useState<Memory>(),[busy,wait]=useState(false),[error,fail]=useState(''),[channel,name]=useState('')
 const lock=useRef(false),later=useRef<Memory>(undefined)
 const key='neko.review.sync.'+id
 const [auto,toggle]=useState(()=>localStorage.getItem(key)==='on')
 function enable(value:boolean){localStorage.setItem(key,value?'on':'off');toggle(value)}
 // A server from before this version sends no points.
 const accept=(data:Memory)=>set(m=>({...data,learned:data.learned??{weighed:[],noticed:[],total:0},embeddingConfigured:data.embeddingConfigured??m?.embeddingConfigured}))
 /** Rewrites or removes one point. After a conflict the current state is read, so that trying again can work. */
 const act:Act=async action=>{
  if(lock.current)return 'failed'
  lock.current=true;wait(true)
  try{
   const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...action,revision:remote?.revision})})
   if(r.ok){accept(await r.json());return 'done'}
   if(r.status!==409)return 'failed'
   const now=await fetch(url,{cache:'no-store'})
   if(now.ok){
    const data:Memory=await now.json(),outcome=action.id&&!['remove_experience','remove_memory','rewrite_memory'].includes(action.type)?after(data.learned,action.id):'changed'
    // Removed while it was being rewritten: the list stays until the creator lets go of the text, which is in it.
    if(outcome==='gone'&&action.type==='approve'){later.current=data;set(m=>m&&{...m,revision:data.revision})}else accept(data)
    return outcome
   }
   return 'changed'
  }catch{return 'failed'}finally{lock.current=false;wait(false)}
 }
 async function request(action?:Record<string,unknown>){
  if(lock.current)return
  lock.current=true;wait(true);fail('')
  try{
   const offset=action?.type==='sync'&&status==='append'?remote?.book?.log.length:undefined
   const payload=offset&&book?{...action,compact:true,offset,book:{...book,log:book.log.slice(offset)}}:action
   const r=await fetch(url,action?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,revision:remote?.revision})}:{cache:'no-store'})
   if(!r.ok)throw Error(String(r.status))
   const result=await r.json()
   const data:Memory=result.ack&&remote&&offset?{...remote,book,revision:result.revision}:result
   accept(data)
   if(!action||action.type==='settings')name(data.channel)
   if(!data.book)enable(false)
   else if(action?.type==='sync')enable(true)
  }catch(e){
   fail(e instanceof Error&&e.message==='409'?t('서버 기록이 바뀌었어요. 다시 확인하세요.','Server changed. Reload first.'):t('동기화 실패 · 브라우저 기록은 유지됩니다.','Sync failed. Local reviews are safe.'))
  }finally{lock.current=false;wait(false)}
 }
 useEffect(()=>{void request()},[id])
 const status=useMemo(()=>!remote?'loading':!remote.book?'empty':!book?'restore':stable(remote.book)===stable(book)?'same':
   stable(remote.book.log)===stable(book.log.slice(0,remote.book.log.length))?'append':stable(book.log)===stable(remote.book.log.slice(0,book.log.length))?'newer':'different',[remote?.book,!!remote,book])
 useEffect(()=>{
  if(auto&&!busy&&!error&&status==='append')void request({type:'sync',book})
 },[book,status,auto,busy,error])
 return <details className="pd-memory">
  <summary>{t('PD 기억','PD memory')}{remote?.paused?' · '+t('사용 중지','Paused'):''}</summary>
  {error&&<p role="alert">{error}</p>}
  <fieldset disabled={busy}>
   {remote&&<LearnedView learned={remote.learned} ko={ko} channel={remote.channel} busy={busy} act={act} catchUp={()=>{if(later.current)accept(later.current);later.current=undefined}}/>}
   {/* What has to be seen stays outside: a history that differs, and the way to bring reviews back. */}
   {remote&&<>
    {(status==='restore'||status==='newer')&&remote.book&&<button onClick={()=>{if(!restore(remote.book!))fail(t('작성 중인 초안이나 다른 창을 확인하세요.','Check local drafts or other tabs.'))}}>{t('검수 기록 불러오기','Restore reviews')}</button>}
    {status==='different'&&<p role="alert">{t('검수 기록이 달라 자동 병합하지 않았어요.','Different histories. Nothing overwritten.')}</p>}
   </>}
   <details data-settings><summary>{t('기억 설정','Memory settings')}</summary>
   <button onClick={()=>request()}>{t('서버 기록 다시 확인','Refresh server state')}</button>
   {remote&&<>
    <small>{t('동기화하면 기획·검수 메모와 파일명·해시를 계정에 저장해요. 영상은 저장하지 않아요.','Sync saves plans, notes, file names and hashes to your account. Videos are not saved.')}</small>
    {book&&status!=='different'&&status!=='newer'&&<button onClick={()=>auto?enable(false):request({type:'sync',book})}>{auto?t('자동 동기화 끄기','Stop auto-sync'):t('검수 기록 동기화 시작','Start review sync')}</button>}
    <label>{t('채널 이름 (선택)','Channel (optional)')}<input value={channel} maxLength={80} onChange={e=>name(e.target.value)}/></label>
    <Switches ko={ko} same={channel.trim()===remote.channel} paused={remote.paused} save={()=>request({type:'settings',channel,paused:remote.paused})} pause={()=>request({type:'settings',channel:remote.channel,paused:!remote.paused})}/>
    <small>{t('의미 검색은 설정한 임베딩 서비스에 질문과 기억 문장만 보냅니다. 공유하려면 양쪽 프로젝트에서 켜세요. 설정이 없거나 연결 실패 시 문구로 검색합니다.','Semantic search sends queries and memory text to your embedding provider. Enable in both projects for shared rules. Missing or offline provider: text matching only.')}</small>
    {!remote.embeddingConfigured&&<small>{t('현재 문구 검색만 사용 중 · 설정에서 임베딩 서비스와 키를 먼저 등록하세요.','Text matching only. Configure the embedding service and its key in Settings first.')}</small>}
    <button disabled={!remote.semantic&&!remote.embeddingConfigured} aria-pressed={remote.semantic} onClick={()=>request({type:'semantic',enabled:!remote.semantic})}>{remote.semantic?t('의미 검색 끄기','Disable semantic search'):t('의미 검색 켜기','Enable semantic search')}</button>
   </>}
   </details>
  </fieldset>
 </details>
}
