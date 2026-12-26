import {useEffect,useRef,useState} from 'react'
import {useI18n} from './LocaleContext'
import './ideaSheet.css'

type Source={source_id:string;start_ms?:number;end_ms?:number}
export type Beat={id:string;state:'observed'|'planned';situation:string;source?:Source;viewer?:string;devices?:{kind:string;line?:string;note?:string}[];reaction?:{what:'keep'|'change'|'drop';text?:string}}
type Design={promise?:string;runtime_s?:number;captions?:{policy:string;note?:string};opening?:{kind:string;note?:string};ending?:{note:string};left_out?:{what:string;why:string}[];
 asks?:{id:string;q:string;options?:string[]}[];answers?:{ask:string;text:string}[];beats:Beat[]}
/** The saved sheet and where its rows are in the cut, both as they are now. */
export type Sheet={revision:number;design:Design;link:{beat:string;in_cut:{clip_id:string;out_ms:number}[]}[];not_in_cut:string[];captions?:{cues?:number}}
/** What the creator does to it: a mark on one row, or an answer in their words. */
export type Mark={beat:string;what:'drop'|'change'|'keep';text?:string}|{ask:string;text:string}
type Words=[string,string]

/** The sheet of a project, or undefined while there is none. A failed read changes nothing on the page. */
export function useSheet(id:string,version=0){
 const [record,set]=useState<{id:string;sheet:Sheet|undefined}>()
 useEffect(()=>{
  if(!id)return
  let current:AbortController|undefined
  function read(){
   current?.abort()
   const c=current=new AbortController()
   void fetch('/api/sheet?session='+encodeURIComponent(id),{signal:c.signal,cache:'no-store'}).then(r=>r.ok?r.json():Promise.reject(Error()))
    .then((d:Sheet)=>{if(!c.signal.aborted)set({id,sheet:d.design?d:undefined})}).catch(()=>{/* What was shown stays. */})
  }
  function changed(e:Event){
   const d=(e as CustomEvent).detail
   if(d?.id!==id)return
   if(d.sheet){current?.abort();set({id,sheet:d.sheet})}else read()
  }
  read()
  window.addEventListener('focus',read);window.addEventListener('studio-timeline-change',changed);window.addEventListener('studio-sheet-change',changed)
  return()=>{current?.abort();window.removeEventListener('focus',read);window.removeEventListener('studio-timeline-change',changed);window.removeEventListener('studio-sheet-change',changed)}
 },[id,version])
 return record?.id===id?record.sheet:undefined
}

const clock=(ms:number)=>{const s=Math.round(ms/1000),h=Math.floor(s/3600);return (h?h+':'+String(Math.floor(s%3600/60)).padStart(2,'0'):Math.floor(s/60))+':'+String(s%60).padStart(2,'0')}
const POLICY:Record<string,Words>={every_line:['전부','Every line'],where_needed:['필요한 곳만','Only where needed'],none:['없음','None']}
const OPENING:Record<string,Words>={cold_open:['뒤의 장면을 먼저','A later moment first'],title_card:['제목부터','Title first'],straight:['바로 시작','Straight in']}
const DEVICE:Record<string,Words>={replay:['다시 보기','Replay'],arrow:['화살표','Arrow'],punch_in:['확대','Close-up'],notice:['예고','Heads-up'],title_card:['제목','Title'],cold_open:['먼저 보여주기','Shown first'],
 emphasis:['강조 자막','Emphasis'],hold:['여운','Hold'],counter:['횟수','Counter'],sound_cue:['효과음','Sound']}
const length=(s:number,ko:boolean)=>[s>=60&&Math.floor(s/60)+(ko?'분':' min'),s%60>0&&s%60+(ko?'초':' s')].filter(Boolean).join(' ')

/** The sheet in one sentence, for a place with room for no more. */
export function sheetSentence({design:d,not_in_cut:out,captions}:Sheet,ko:boolean){
 const n=d.beats.length,cues=captions?.cues,policy=d.captions&&POLICY[d.captions.policy]?.[ko?0:1]
 return [ko?`시트 장면 ${n}개`:`Sheet: ${n} ${n===1?'scene':'scenes'}`,out.length>0&&(ko?`편집본에 없는 장면 ${out.length}개`:`${out.length} not in the cut`),
  policy&&(ko?`자막 ${policy}`:`captions: ${policy.toLowerCase()}`)+(cues===undefined?'':ko?`, 지금 ${cues}개`:`, ${cues} now`)].filter(Boolean).join(' · ')
}
/** The lines above the rows: only what somebody wrote. */
export function topLines(d:Design,ko:boolean):[string,string][]{
 const k=ko?0:1,t=(a:string,b:string)=>ko?a:b,and=(a?:string,b?:string)=>[a,b].filter(Boolean).join(' · ')
 return ([[t('약속','Promise'),d.promise],[t('길이','Length'),d.runtime_s&&length(d.runtime_s,ko)],[t('자막','Captions'),d.captions&&and(POLICY[d.captions.policy]?.[k],d.captions.note)],
  [t('오프닝','Opening'),d.opening&&and(OPENING[d.opening.kind]?.[k],d.opening.note)],[t('엔딩','Ending'),d.ending?.note]] as [string,string|undefined][]).filter((x):x is [string,string]=>!!x[1])
}

/** One box is open at a time: on a row, or on a question. */
export type Draft={at:string;text:string}|null
type Hands={ko:boolean;draft:Draft;write:(d:Draft)=>void;mark:(m:Mark)=>void;seek:(b:Beat)=>void}

/** Takes the place of the quiet actions. Escape leaves everything as it was. */
export function Box({label,hint,from='',hands:{ko,draft,write},save}:{label:string;hint?:string;from?:string;hands:Hands;save:(text:string)=>void}){
 const text=draft?.text??'',said=text.trim()
 return <div className="sheet-box" onKeyDown={e=>{if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.stopPropagation();e.preventDefault();write(null)}}}>
  <textarea autoFocus aria-label={label} placeholder={hint} maxLength={300} rows={2} value={text} onChange={e=>write({at:draft!.at,text:e.target.value})}/>
  <p className="sheet-actions"><button type="button" disabled={!said||said===from} onClick={()=>save(said)}>{ko?'저장':'Save'}</button><button type="button" onClick={()=>write(null)}>{ko?'취소':'Cancel'}</button></p>
 </div>
}
/** One scene: when it is in the footage, what is seen, what a viewer needs there. */
export function Row({beat:b,source,missing,linked,hands}:{beat:Beat;source:string;missing:boolean;linked:boolean;hands:Hands}){
 const {ko,draft,write,mark,seek}=hands,t=(a:string,e:string)=>ko?a:e,r=b.reaction,dropped=r?.what==='drop',at='beat:'+b.id
 const s=b.source,time=s?s.start_ms===undefined||s.end_ms===undefined?t('원본','Source'):clock(s.start_ms)+'–'+clock(s.end_ms):t('새로 만들 장면','To be made')
 const state=[dropped&&t('뺐어요','Left out'),missing&&t('편집본에 없음','Not in the cut')].filter(Boolean).join(' · ')
 const body=<>
  <span className="sheet-when"><b>{b.id}</b><span>{source&&<>{source} </>}{time}</span></span>
  <span className="sheet-seen">{b.situation}</span>
  {b.viewer&&<span className="sheet-viewer"><small>{t('시청자에게 필요한 것','What the viewer needs')}</small>{b.viewer}</span>}
  {!!b.devices?.length&&<span className="sheet-devices">{b.devices.map((d,i)=><span key={i}>{DEVICE[d.kind]?.[ko?0:1]??d.kind}{(d.line||d.note)&&<> · {d.line||d.note}</>}</span>)}</span>}
 </>
 return <li data-beat={b.id} data-dropped={dropped||undefined} data-missing={missing||undefined}>
  {linked?<button type="button" className="sheet-beat" title={t('편집본에서 이 장면 보기','See this scene in the cut')} onClick={()=>seek(b)}>{body}</button>:<div className="sheet-beat">{body}</div>}
  <div className="sheet-foot">
   {r?.what==='change'&&r.text&&draft?.at!==at&&<p className="sheet-note"><small>{t('고칠 점','To change')}</small>{r.text}</p>}
   {state&&<small className="sheet-state">{state}</small>}
   {draft?.at===at?<Box label={t(`${b.id} 고칠 점`,`What to change in ${b.id}`)} hint={t('어떻게 바꾸면 좋을지 적어 주세요','How should it change?')} from={r?.what==='change'?r.text:''} hands={hands} save={text=>mark({beat:b.id,what:'change',text})}/>:
    <p className="sheet-actions">{dropped?<button type="button" aria-label={t(`${b.id} 다시 넣기`,`Put ${b.id} back`)} onClick={()=>mark({beat:b.id,what:'keep'})}>{t('다시 넣기','Put back')}</button>:
     <button type="button" aria-label={t(`${b.id} 빼기`,`Leave out ${b.id}`)} onClick={()=>mark({beat:b.id,what:'drop'})}>{t('빼기','Leave out')}</button>}
     <button type="button" data-at={at} aria-label={t(`${b.id} 고치기`,`Change ${b.id}`)} onClick={()=>write({at,text:r?.what==='change'?r.text??'':''})}>{t('고치기','Change')}</button></p>}
  </div>
 </li>
}
/** Something the agent could not decide. Tapped or answered in words, or left as it is. */
export function Ask({ask:a,answer,hands}:{ask:{id:string;q:string;options?:string[]};answer?:string;hands:Hands}){
 const {ko,draft,write,mark}=hands,t=(x:string,e:string)=>ko?x:e,at='ask:'+a.id,own=answer!==undefined&&!a.options?.includes(answer)
 return <div className="sheet-ask" role="group" aria-label={a.q}>
  <p>{a.q}</p>
  {own&&draft?.at!==at&&<p className="sheet-note">{answer}</p>}
  {draft?.at===at?<Box label={a.q} from={own?answer:''} hands={hands} save={text=>mark({ask:a.id,text})}/>:
   <p className="sheet-chips">{a.options?.map(o=><button type="button" key={o} aria-pressed={o===answer} onClick={()=>{if(o!==answer)mark({ask:a.id,text:o})}}>{o}</button>)}
    <button type="button" data-at={at} data-own aria-label={t('직접 답하기: ','Answer in words: ')+a.q} onClick={()=>write({at,text:own?answer:''})}>{own?t('고쳐 쓰기','Rewrite'):t('직접 쓰기','In my words')}</button></p>}
 </div>
}
const ROWS=12,LEFT=3
/** The card. It shows and offers; nothing in it waits, and leaving it alone is fine. */
export function SheetBody({sheet,words,hands}:{sheet:Sheet;words?:string;hands:Hands}){
 const {ko}=hands,t=(a:string,e:string)=>ko?a:e,{design:d}=sheet
 const sources=[...new Set(d.beats.flatMap(b=>b.source?[b.source.source_id]:[]))],linked=new Set(sheet.link.filter(l=>l.in_cut.length).map(l=>l.beat)),out=new Set(sheet.not_in_cut)
 // A time says nothing about which footage it is in once there are several.
 const row=(b:Beat)=><Row key={b.id} beat={b} source={b.source&&sources.length>1?t('원본 ','Source ')+(sources.indexOf(b.source.source_id)+1):''} missing={out.has(b.id)} linked={linked.has(b.id)} hands={hands}/>
 const left=d.left_out??[],gone=(x:{what:string;why:string},i:number)=><span key={i}>{x.what}<small> {x.why}</small></span>
 const more=(n:number)=>t(`${n}개 더 보기`,`${n} more`)
 return <>
  <small className="sheet-title">{t('구성 시트','Idea sheet')}</small>
  {words&&<p className="sheet-words">{words}</p>}
  <dl>{topLines(d,ko).map(([name,line])=><div key={name}><dt>{name}</dt><dd>{line}</dd></div>)}
   {left.length>0&&<div><dt>{t('뺀 것','Left out')}</dt><dd className="sheet-left">{left.slice(0,LEFT).map(gone)}{left.length>LEFT&&<details><summary>{more(left.length-LEFT)}</summary>{left.slice(LEFT).map(gone)}</details>}</dd></div>}</dl>
  <ol>{d.beats.slice(0,ROWS).map(row)}</ol>
  {d.beats.length>ROWS&&<details><summary>{more(d.beats.length-ROWS)}</summary><ol>{d.beats.slice(ROWS).map(row)}</ol></details>}
  {d.asks?.map(a=><Ask key={a.id} ask={a} answer={d.answers?.find(x=>x.ask===a.id)?.text} hands={hands}/>)}
 </>
}
/** Shows a moment of the cut in whichever player is on the page; a production opens its editor there. */
export function seekTo(id:string,sheet:Sheet,beat:Beat){
 const part=sheet.link.find(l=>l.beat===beat.id)?.in_cut[0]
 if(!part)return
 const open=window.dispatchEvent(new CustomEvent('studio-seek',{cancelable:true,detail:{id,clip_id:part.clip_id,source_ms:beat.source?.start_ms,at_ms:part.out_ms}}))
 if(open)window.dispatchEvent(new CustomEvent('neko-open-cut',{detail:{id,at:part.out_ms/1000}}))
}
export function IdeaSheet({id,sheet,words}:{id:string;sheet:Sheet;words?:string}){
 const ko=useI18n().locale==='ko',t=(a:string,e:string)=>ko?a:e
 const [draft,write]=useState<Draft>(null),[note,say]=useState(''),busy=useRef(false),root=useRef<HTMLElement>(null),left=useRef('')
 // Closing the box takes the focus with it; it goes back to where it was opened.
 useEffect(()=>{
  if(draft){left.current=draft.at;return}
  if(left.current)root.current?.querySelector<HTMLElement>(`[data-at="${CSS.escape(left.current)}"]`)?.focus({preventScroll:true})
  left.current=''
 },[draft])
 async function mark(m:Mark){
  if(busy.current)return
  busy.current=true;say('')
  try{
   const r=await fetch('/api/sheet',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...m,session:id,revision:sheet.revision,lang:ko?'ko':'en'})})
   if(r.status===409){
    window.dispatchEvent(new CustomEvent('studio-sheet-change',{detail:{id}}))
    say(t('그 사이 시트가 바뀌었어요. 다시 해 주세요.','The sheet changed meanwhile. Try again.'));return
   }
   if(!r.ok)throw Error()
   const {status:_,message,...next}=await r.json()
   window.dispatchEvent(new CustomEvent('studio-sheet-change',{detail:{id,sheet:next,message}}))
   write(null)
  }catch{say(t('저장하지 못했어요.','Could not save.'))}
  finally{busy.current=false}
 }
 return <section ref={root} className="idea-sheet" aria-label={t('구성 시트','Idea sheet')}>
  <SheetBody sheet={sheet} words={words} hands={{ko,draft,write:d=>{say('');write(d)},mark:m=>void mark(m),seek:b=>seekTo(id,sheet,b)}}/>
  <small role="status">{note}</small>
  <small className="sheet-free">{t('시트는 선택이에요. 그냥 편집해도 돼요.','The sheet is optional. You can just edit.')}</small>
 </section>
}
/** A proposal that points at a sheet. Until the sheet is here, and when there is none, it is the note it always was. */
export function SheetNote({id,revision,words,children}:{id:string;revision:number;words:string;children:React.ReactNode}){
 const sheet=useSheet(id,revision)
 return sheet?<IdeaSheet id={id} sheet={sheet} words={words}/>:<>{children}</>
}
