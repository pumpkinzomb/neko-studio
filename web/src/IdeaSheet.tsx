import {useEffect,useRef,useState} from 'react'
import {ChevronDown,Ellipsis,Play} from 'lucide-react'
import {useI18n} from './LocaleContext'
import {seekCut,type Board} from './CutBoard'
import './ideaSheet.css'

type Source={source_id:string;start_ms?:number;end_ms?:number}
export type Beat={id:string;state:'observed'|'planned';situation:string;source?:Source;viewer?:string;role?:'space'|'event'|'reaction'|'talk';needs?:string[];devices?:{kind:string;line?:string;note?:string}[];reaction?:{what:'keep'|'change'|'drop';text?:string}}
/** by: the creator on this card, or told: an agent that heard it in its own conversation. */
type Answer={ask?:string;text:string;by?:'creator'|'told'}
type Design={promise?:string;runtime_s?:number;captions?:{policy:string;note?:string};opening?:{kind:string;note?:string};ending?:{beat?:string;note:string};left_out?:{what:string;why:string}[];
 asks?:{id:string;q:string;options?:string[]}[];answers?:Answer[];beats:Beat[]}
/** The saved sheet and where its rows are in the cut, both as they are now. */
export type Sheet={revision:number;design:Design;link:{beat:string;in_cut:{clip_id:string;out_ms:number}[]}[];not_in_cut:string[];captions?:{cues?:number};
 /** Every clip of the cut in edit order. Absent before there is a cut. */
 board?:Board}
/** What the creator does to it: a mark on one row, or an answer in their words. */
export type Mark={beat:string;what:'drop'|'change'|'keep';text?:string}|{ask:string;text:string}
type Words=[string,string]

/** The sheet of a project, or undefined while there is none. A failed read changes nothing on the page. */
export function useSheet(id:string,version=0){
 return useSheetState(id,version,false).sheet;
}

export function useSheetState(id:string,version=0,strict=true){
 const [record,set]=useState<{id:string;sheet?:Sheet;status:'loading'|'ready'|'error'}>()
 useEffect(()=>{
  if(!id)return
  let current:AbortController|undefined,minTimeline=0,minSheet=0
  function accept(sheet:Sheet){
   if((sheet.board && sheet.board.timeline_revision<minTimeline)||(sheet.revision??0)<minSheet)return false
   minSheet=Math.max(minSheet,sheet.revision??0)
   minTimeline=Math.max(minTimeline,sheet.board?.timeline_revision??0)
   set({id,status:'ready',sheet:sheet.design?sheet:undefined})
   return true
  }
  function read(){
   current?.abort()
   const c=current=new AbortController()
   if(strict)set({id,status:'loading'})
   void fetch('/api/sheet?session='+encodeURIComponent(id),{signal:c.signal,cache:'no-store'}).then(r=>r.ok?r.json():Promise.reject(Error()))
    .then((d:Sheet)=>{if(!c.signal.aborted&&!accept(d)&&strict)set({id,status:'error'})})
    .catch(()=>{if(!c.signal.aborted&&strict)set({id,status:'error'})})
  }
  function changed(e:Event){
   const d=(e as CustomEvent).detail
   if(d?.id!==id)return
   if(e.type==='studio-timeline-change'&&Number.isSafeInteger(d.revision)){
    minTimeline=Math.max(minTimeline,d.revision)
   }
   if(d.sheet){current?.abort();if(accept(d.sheet))return}
   read()
  }
  read()
  window.addEventListener('focus',read);window.addEventListener('studio-timeline-change',changed);window.addEventListener('studio-sheet-change',changed)
  return()=>{current?.abort();window.removeEventListener('focus',read);window.removeEventListener('studio-timeline-change',changed);window.removeEventListener('studio-sheet-change',changed)}
 },[id,version,strict])
 return record?.id===id?record:{status:'loading' as const,sheet:undefined}
}

const clock=(ms:number)=>{const s=Math.round(ms/1000),h=Math.floor(s/3600);return (h?h+':'+String(Math.floor(s%3600/60)).padStart(2,'0'):Math.floor(s/60))+':'+String(s%60).padStart(2,'0')}
const POLICY:Record<string,Words>={every_line:['전부','Every line'],where_needed:['필요한 곳만','Only where needed'],none:['없음','None']}
const OPENING:Record<string,Words>={cold_open:['뒤의 장면을 먼저','A later moment first'],title_card:['제목부터','Title first'],straight:['바로 시작','Straight in']}
export const DEVICE:Record<string,Words>={replay:['다시 보기','Replay'],arrow:['화살표','Arrow'],punch_in:['확대','Close-up'],notice:['예고','Heads-up'],title_card:['제목','Title'],cold_open:['먼저 보여주기','Shown first'],
 emphasis:['강조 자막','Emphasis'],hold:['여운','Hold'],counter:['횟수','Counter'],reaction_insert:['상황 짤','Reaction insert'],sound_cue:['효과음','Sound']}
const length=(s:number,ko:boolean)=>[s>=60&&Math.floor(s/60)+(ko?'분':' min'),s%60>0&&s%60+(ko?'초':' s')].filter(Boolean).join(' ')

/** The sheet in one sentence, for a place with room for no more. */
export function sheetSentence({design:d,not_in_cut:out,captions}:Sheet,ko:boolean){
 const n=d.beats.length,cues=captions?.cues,policy=d.captions&&POLICY[d.captions.policy]?.[ko?0:1]
 return [ko?`시트 장면 ${n}개`:`Sheet: ${n} ${n===1?'scene':'scenes'}`,out.length>0&&(ko?`편집본에 없는 장면 ${out.length}개`:`${out.length} not in the cut`),
  policy&&(ko?`자막 ${policy}`:`captions: ${policy.toLowerCase()}`)+(cues===undefined?'':ko?`, 지금 ${cues}개`:`, ${cues} now`)].filter(Boolean).join(' · ')
}
/** The choices as one short line, which breaks between them and not inside one. */
export function choices(d:Design,ko:boolean){
 const k=ko?0:1,policy=d.captions&&POLICY[d.captions.policy]?.[k],n=d.left_out?.length??0
 return [d.runtime_s&&length(d.runtime_s,ko),policy&&(ko?`자막 ${policy}`:`captions ${policy.toLowerCase()}`),d.opening&&OPENING[d.opening.kind]?.[k],n>0&&(ko?`뺀 것 ${n}개`:`${n} left out`)].filter(Boolean).map(x=>String(x).replaceAll(' ','\u00a0')).join(' · ')
}
/** What that line leaves unsaid, for whoever opens it. Empty when it already says everything. */
export function details(d:Design,ko:boolean):[string,string][]{
 const k=ko?0:1,t=(a:string,b:string)=>ko?a:b,and=(a?:string,b?:string)=>[a,b].filter(Boolean).join(' · ')
 return ([[t('자막','Captions'),d.captions?.note&&and(POLICY[d.captions.policy]?.[k],d.captions.note)],
  [t('오프닝','Opening'),d.opening?.note&&and(OPENING[d.opening.kind]?.[k],d.opening.note)],[t('엔딩','Ending'),d.ending?.note]] as [string,string|undefined][]).filter((x):x is [string,string]=>!!x[1])
}

/** One box is open at a time: on a row, or on a question. */
export type Draft={at:string;text:string}|null
/** more: the row whose actions were asked for by tap. The same disclosure works with touch, pointer and keyboard. */
type Hands={ko:boolean;more?:string;ask:(beat?:string)=>void;draft:Draft;write:(d:Draft)=>void;mark:(m:Mark)=>void;seek:(b:Beat)=>void;at?:(clip_id:string,out_ms:number)=>void}

/** Takes the place of the quiet actions. Escape leaves everything as it was. */
export function Box({label,hint,from='',hands:{ko,draft,write},save}:{label:string;hint?:string;from?:string;hands:Hands;save:(text:string)=>void}){
 const text=draft?.text??'',said=text.trim()
 return <div className="sheet-box" onKeyDown={e=>{if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.stopPropagation();e.preventDefault();write(null)}}}>
  <textarea autoFocus aria-label={label} placeholder={hint} maxLength={300} rows={2} value={text} onChange={e=>write({at:draft!.at,text:e.target.value})}/>
  <p className="sheet-save"><button type="button" disabled={!said||said===from} onClick={()=>save(said)}>{ko?'저장':'Save'}</button><button type="button" onClick={()=>write(null)}>{ko?'취소':'Cancel'}</button></p>
 </div>
}
/** One scene: what happens, then what a viewer needs there and how. When it is and what can be done to it stay at the edge. */
const ROLE:Record<string,Words>={space:['공간','Space'],event:['사건','Event'],reaction:['반응','Reaction'],talk:['토크','Talk']}
/** Where the picture a reaction answers is in the cut, or why it cannot be shown. */
export type Cause={at?:number;why?:Words;go?:()=>void}
export function Row({beat:b,source,missing,linked,hands,outputMs,cause}:{outputMs?:number;beat:Beat;source:string;missing:boolean;linked:boolean;hands:Hands;cause?:Cause}){
 const {ko,more,ask,draft,write,mark,seek}=hands,t=(a:string,e:string)=>ko?a:e,r=b.reaction,dropped=r?.what==='drop',at='beat:'+b.id,editing=draft?.at===at,open=more===b.id
 const s=b.source,timed=s&&s.start_ms!==undefined&&s.end_ms!==undefined,from=timed?clock(s.start_ms!):'',how=b.devices??[]
 const body=<>
  <span className="sheet-seen">{b.situation}</span>
  {dropped?<span className="sheet-state">{t('뺐어요','Left out')}</span>:<>
   {missing&&<span className="sheet-state">{t('편집본에 없음','Not in the cut')}</span>}
   {(b.viewer||how.length>0)&&<span className="sheet-why">
    {b.viewer&&<><span className="visually-hidden">{t('시청자에게 필요한 것: ','What the viewer needs: ')}</span>{b.viewer}</>}
    {how.length>0&&<><span className="visually-hidden">{t(' 편집 방법: ',' How: ')}</span>{b.viewer&&<span aria-hidden> → </span>}<span className="sheet-how">{how.map(d=>(DEVICE[d.kind]?.[ko?0:1]??d.kind)+(d.line?` “${d.line}”`:d.note?` ${d.note}`:'')).join(', ')}</span></>}
   </span>}</>}
 </>
 return <li data-beat={b.id} data-dropped={dropped||undefined} data-missing={missing||undefined} data-open={open||undefined} data-editing={editing||undefined}>
  <div className="sheet-tools">
   {linked?<button type="button" className="sheet-beat" aria-label={t('편집본에서 보기','View in cut')+' '+clock(outputMs??0)+' · '+b.situation} onClick={()=>seek(b)}>
    <Play size={11} fill="currentColor" aria-hidden/>{clock(outputMs??0)}
   </button>:null}
   <span className="sheet-when">{timed?<>{source||t('원본','Source')} {from}–{clock(s.end_ms!)}</>:s?source||t('원본','Source'):t('새로 만들 장면','To be made')}</span>
   {b.role&&ROLE[b.role]&&<span className="sheet-role">{ROLE[b.role][ko?0:1]}</span>}
   {cause?.go&&cause.at!==undefined?<button type="button" className="sheet-cause" onClick={cause.go}>{t('원인 화면 ','Cause at ')+clock(cause.at)}</button>:cause?.why&&<span className="sheet-cause">{cause.why[ko?0:1]}</span>}
   {!dropped&&!editing&&<button type="button" className="sheet-more" aria-expanded={open} aria-label={t('이 장면 바꾸기: ','Change this scene: ')+b.situation} onClick={()=>ask(open?undefined:b.id)}><Ellipsis size={18} aria-hidden/></button>}
  </div>
  <div className="sheet-body">{body}</div>
  {r?.what==='change'&&r.text&&!editing&&<p className="sheet-note"><small>{t('고칠 점','To change')}</small>{r.text}</p>}
  {editing?<Box label={t('고칠 점: ','What to change: ')+b.situation} hint={t('어떻게 바꾸면 좋을지 적어 주세요','How should it change?')} from={r?.what==='change'?r.text:''} hands={hands} save={text=>mark({beat:b.id,what:'change',text})}/>:<>
   <p className="sheet-actions" hidden={!open&&!dropped}><button type="button" data-at={at} aria-label={t('고치기: ','Change: ')+b.situation} onClick={()=>write({at,text:r?.what==='change'?r.text??'':''})}>{t('고치기','Change')}</button>
    <button type="button" data-out aria-label={(dropped?t('다시 넣기: ','Put back: '):t('빼기: ','Leave out: '))+b.situation} onClick={()=>mark({beat:b.id,what:dropped?'keep':'drop'})}>{dropped?t('다시 넣기','Put back'):t('빼기','Leave out')}</button></p></>}
 </li>
}
/** Something the agent could not decide. Tapped or answered in words, here or where the agent asked it, or left as it is. */
export function Ask({ask:a,answer,hands}:{ask:{id:string;q:string;options?:string[]};answer?:Answer;hands:Hands}){
 const {ko,draft,write,mark}=hands,t=(x:string,e:string)=>ko?x:e,at='ask:'+a.id,said=answer?.text,editing=draft?.at===at,own=said!==undefined&&!a.options?.includes(said)
 const chips=a.options?.map(o=><button type="button" key={o} aria-pressed={o===said} onClick={()=>{if(o===said)write(null);else mark({ask:a.id,text:o})}}>{o}</button>)
 const who=answer?.by==='creator'?t('여기서 답함','Answered here'):answer?.by==='told'?t('대화에서 답함','Answered in conversation'):''
 return <div className="sheet-ask" role="group" aria-label={a.q}>
  <p>{a.q}</p>
  {answer&&!editing?<><p className="sheet-note">{who&&<small>{who}</small>}{said}</p>
    <p className="sheet-chips"><button type="button" data-at={at} data-own aria-label={t('답 바꾸기: ','Change the answer: ')+a.q} onClick={()=>write({at,text:own?said!:''})}>{t('바꾸기','Change')}</button></p></>:
   editing?<>{answer&&chips&&<p className="sheet-chips">{chips}</p>}<Box label={a.q} from={own?said:''} hands={hands} save={text=>mark({ask:a.id,text})}/></>:
   <p className="sheet-chips">{chips}
    <button type="button" data-at={at} data-own aria-label={t('직접 답하기: ','Answer in words: ')+a.q} onClick={()=>write({at,text:''})}>{t('직접 쓰기','In my words')}</button></p>}
 </div>
}
const WHY:Record<string,Words>={no_cause:['원인 화면 없음','No cause named'],cause_not_in_cut:['원인이 편집본에 없음','Cause not in the cut'],cause_after:['원인이 뒤에 나옴','Cause comes later']}
function causeOf(sheet:Sheet,b:Beat,at?:(clip_id:string,out_ms:number)=>void):Cause|undefined{
 const r=b.role==='reaction'?sheet.board?.checks.reactions.find(x=>x.beat===b.id):undefined,c=r?.causes.find(x=>x.out_ms!==undefined)
 if(!r)return
 return c&&r.state!=='cause_after'?{at:c.out_ms,go:at&&(()=>at(c.clip_id!,c.out_ms!))}:c?{at:c.out_ms,go:at&&(()=>at(c.clip_id!,c.out_ms!)),why:WHY[r.state]}:WHY[r.state]?{why:WHY[r.state]}:undefined
}
/** Rows shown at once. One more is shown rather than folded: the fold would take its place. */
const ROWS=6
function Fold({ko,label,children}:{ko:boolean;label:string;children:React.ReactNode}){
 return <details className="sheet-rest"><summary><span>{label}</span><span>{ko?'접기':'Show less'}</span><ChevronDown size={14} aria-hidden/></summary>{children}</details>
}
/** The card. It shows and offers; nothing in it waits, and leaving it alone is fine. */
export function SheetBody({sheet,words,hands}:{sheet:Sheet;words?:string;hands:Hands}){
 const {ko}=hands,t=(a:string,e:string)=>ko?a:e,{design:d}=sheet
 const sources=[...new Set(d.beats.flatMap(b=>b.source?[b.source.source_id]:[]))],linked=new Map(sheet.link.filter(l=>l.in_cut.length).map(l=>[l.beat,scenePart(sheet,l)!.out_ms])),out=new Set(sheet.not_in_cut)
 // A time says nothing about which footage it is in once there are several.
 const row=(b:Beat)=><Row key={b.id} cause={causeOf(sheet,b,hands.at)} beat={b} source={b.source&&sources.length>1?t('원본 ','Source ')+(sources.indexOf(b.source.source_id)+1):''} missing={out.has(b.id)} linked={linked.has(b.id)} outputMs={linked.get(b.id)} hands={hands}/>
 const line=choices(d,ko),rest=details(d,ko),left=d.left_out??[]
 const shown=d.beats.length>ROWS+1?ROWS:d.beats.length,folded=d.beats.slice(shown),lost=folded.filter(b=>out.has(b.id)&&b.reaction?.what!=='drop').length
 const need=d.beats.some(b=>b.viewer),how=d.beats.some(b=>b.devices?.length)
 return <>
  <small className="sheet-title">{t('구성 시트','Idea sheet')}</small>
  {d.promise&&<p className="sheet-promise">{d.promise}</p>}
  {words&&<p className="sheet-words">{words}</p>}
  {rest.length||left.length?<details className="sheet-choices"><summary><span>{line||t('자세히','Details')}</span><ChevronDown size={14} aria-hidden/></summary>
   <dl>{rest.map(([name,x])=><div key={name}><dt>{name}</dt><dd>{x}</dd></div>)}
    {left.length>0&&<div><dt>{t('뺀 것','Left out')}</dt><dd>{left.map((x,i)=><span key={i}>{x.what}<small> {x.why}</small></span>)}</dd></div>}</dl>
  </details>:line&&<p className="sheet-choices">{line}</p>}
  {/* Says once how a row reads, so that no row has to. */}
  <p className="sheet-key"><span>{t(`장면 ${d.beats.length}개`,`${d.beats.length} ${d.beats.length===1?'scene':'scenes'}`)}</span>{need&&<span aria-hidden>{t('시청자에게 필요한 것','What the viewer needs')}{how&&t(' → 편집 방법',' → how')}</span>}</p>
  <ol>{d.beats.slice(0,shown).map(row)}</ol>
  {folded.length>0&&<Fold ko={ko} label={t(`나머지 ${folded.length}개 더 보기`,`${folded.length} more`)+(lost?t(` · 편집본에 없음 ${lost}개`,` · ${lost} not in the cut`):'')}><ol start={shown+1}>{folded.map(row)}</ol></Fold>}
  {!!d.asks?.length&&<div className="sheet-asks">{d.asks.map(a=><Ask key={a.id} ask={a} answer={d.answers?.find(x=>x.ask===a.id)} hands={hands}/>)}</div>}
 </>
}
/** Shows a moment of the cut in whichever player is on the page; a production opens its editor there. */
function scenePart(sheet:Sheet,link?:Sheet['link'][number]){
 if(!link)return
 return sheet.design.ending?.beat===link.beat?link.in_cut.at(-1):link.in_cut[0]
}
export function seekTo(id:string,sheet:Sheet,beat:Beat){
 const part=scenePart(sheet,sheet.link.find(l=>l.beat===beat.id))
 if(!part)return
 const open=window.dispatchEvent(new CustomEvent('studio-seek',{cancelable:true,detail:{id,clip_id:part.clip_id,source_ms:beat.source?.start_ms,at_ms:part.out_ms}}))
 if(open)window.dispatchEvent(new CustomEvent('neko-open-cut',{detail:{id,at:part.out_ms/1000}}))
}
/** Without generated boards, show the sequence of linked scenes, without duplicating the planning form. */
export function SheetSequence({id,sheet}:{id:string;sheet:Sheet}){
 const ko=useI18n().locale==='ko'
 const rows=sheet.design.beats.filter(b=>b.reaction?.what!=='drop').map(beat=>{
  const part=scenePart(sheet,sheet.link.find(l=>l.beat===beat.id))
  return {beat,at:part?.out_ms}
 }).sort((a,b)=>(a.at??Infinity)-(b.at??Infinity))
 const linked=rows.filter(r=>r.at!==undefined).length
 return <section className="idea-sheet sheet-sequence">
  <strong>{linked?(ko?'편집본 장면 순서':'Scenes in the cut'):(ko?'기획한 장면 순서':'Planned scenes')}</strong>
  <ol>{rows.map(({beat,at},i)=><li key={beat.id}>
   {linked>0&&i===linked&&<strong>{ko?'아직 연결되지 않은 장면':'Unlinked scenes'}</strong>}
   {at===undefined?<div><small>{String(i+1).padStart(2,'0')}</small>{beat.situation}</div>:
    <button type="button" onClick={()=>seekTo(id,sheet,beat)}><span><Play size={11} fill="currentColor" aria-hidden/>{clock(at)}</span>{beat.situation}</button>}
  </li>)}</ol>
  {!rows.length&&<p>{ko?'구성 시트에 장면을 추가하면 여기에 표시돼요.':'Add scenes in Story to see them here.'}</p>}
 </section>
}
export function IdeaSheet({id,sheet,words}:{id:string;sheet:Sheet;words?:string}){
 const ko=useI18n().locale==='ko',t=(a:string,e:string)=>ko?a:e
 const [draft,write]=useState<Draft>(null),[more,ask]=useState<string>(),[note,say]=useState(''),busy=useRef(false),root=useRef<HTMLElement>(null),left=useRef('')
 // Closing the box takes the focus with it; it goes back to where it was opened.
 useEffect(()=>{
  if(draft){left.current=draft.at;return}
  if(left.current)root.current?.querySelector<HTMLElement>(`[data-at="${CSS.escape(left.current)}"]`)?.focus({preventScroll:true})
  left.current=''
 },[draft,sheet])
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
   // The buttons that were tapped are gone with the answer; the one that takes their place gets the focus.
   if('ask' in m)left.current='ask:'+m.ask
   window.dispatchEvent(new CustomEvent('studio-sheet-change',{detail:{id,sheet:next,message}}))
   write(null)
  }catch{say(t('저장하지 못했어요.','Could not save.'))}
  finally{busy.current=false}
 }
 return <section ref={root} className="idea-sheet" aria-label={t('구성 시트','Idea sheet')}>
  <SheetBody sheet={sheet} words={words} hands={{ko,more,ask,draft,write:d=>{say('');write(d)},mark:m=>void mark(m),seek:b=>seekTo(id,sheet,b),at:(clip,ms)=>seekCut(id,clip,ms)}}/>
  <small role="status">{note}</small>
  <small className="sheet-free">{t('시트는 선택이에요. 그냥 편집해도 돼요.','The sheet is optional. You can just edit.')}</small>
 </section>
}
/** A proposal that points at a sheet. Until the sheet is here, and when there is none, it is the note it always was. */
export function SheetNote({id,revision,words,children}:{id:string;revision:number;words:string;children:React.ReactNode}){
 const sheet=useSheet(id,revision)
 return sheet?<IdeaSheet id={id} sheet={sheet} words={words}/>:<>{children}</>
}
