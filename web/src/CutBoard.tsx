import {useEffect,useMemo,useRef,useState,type HTMLAttributes,type KeyboardEvent,type PointerEvent} from 'react'
import {ChevronDown,ChevronLeft,ChevronRight,Film,ImageOff,Play} from 'lucide-react'
import {useI18n} from './LocaleContext'
import {useBoardThumbs,type Shot,type Thumb} from './boardThumbs'
import type {Artifact} from './types'
import type {CutPoint} from './shotGraphTrace'
import type {Sheet} from './IdeaSheet'
import './cutBoard.css'

export type Place={clip_id:string;out_ms:number}
type Role='space'|'event'|'reaction'|'talk'
/** One clip of the cut. out_ms and ms are the cut; source is the original footage. */
export type Segment={clip_id:string;name?:string;index:number;out_ms:number;ms:number;shown_ms?:number;rate?:number;
 source:{source_id:string;path:string;start_ms:number;end_ms:number};state:'linked'|'partial'|'unlinked';
 beats:{beat:string;out_ms:number;ms:number}[];covered_ms:number;watched_ms:number;role_ms:Record<string,number>;role?:Role;reuse_of?:Place[];reused_at?:Place[]}
type Count={clips:number;ms:number}
type Reaction={beat:string;out_ms?:number;causes:{beat:string;clip_id?:string;out_ms?:number}[];state:'ok'|'no_cause'|'not_in_cut'|'cause_not_in_cut'|'cause_after'}
/** Every clip in edit order beside the sheet, worked out by the server (sheetBoard in scene-design.mjs). */
export type Board={timeline_revision:number;total_ms:number;segments:Segment[];
 beats:{beat:string;state:'in'|'partial'|'out'|'no_footage';parts:(Place&{ms:number})[];go?:Place;reused?:boolean}[];
 totals:{clips:number;linked:Count;partial:Count;unlinked:Count;reused:Count};
 checks:{role_ms:Record<string,number>;evidence:{watched_ms:number;not_watched_ms:number;no_row_ms:number};reactions:Reaction[];
  talk_runs:(Place&{ms:number;clips:number})[];longest_talk_ms:number;beats_out:string[];beats_partial:string[];beats_without_role:number}}
type Filter='all'|'unlinked'|'reused'

const clock=(ms:number)=>{const s=Math.round(ms/1000),h=Math.floor(s/3600);return (h?h+':'+String(Math.floor(s%3600/60)).padStart(2,'0'):Math.floor(s/60))+':'+String(s%60).padStart(2,'0')}
/** A length, which must never read like a place in the cut. */
export const lasts=(ms:number,ko:boolean)=>{const s=Math.max(1,Math.round(ms/1000)),m=Math.floor(s/60);return [m>0&&m+(ko?'분':'m'),(s%60>0||!m)&&s%60+(ko?'초':'s')].filter(Boolean).join(' ')}
const ROLE:Record<string,[string,string]>={space:['공간','Space'],event:['사건','Event'],reaction:['반응','Reaction'],talk:['토크','Talk'],mixed:['여러 구분','Mixed'],unknown:['구분 안 됨','Not classified'],unlinked:['기획에 없음','Not in the plan']}
const WHY:Record<Reaction['state'],[string,string]>={ok:['',''],no_cause:['원인 화면이 적혀 있지 않아요','No cause named'],not_in_cut:['반응이 편집본에 없어요','The reaction is not in the cut'],
 cause_not_in_cut:['원인 화면이 편집본에 없어요','Its cause is not in the cut'],cause_after:['원인 화면이 반응보다 뒤에 나와요','Its cause comes after it']}

/** Shows a place of the cut in the editor when it is open, and opens the cut there when it is not. */
export function seekCut(id:string,clip_id:string,at_ms:number,source_ms?:number,path?:string){
 const open=window.dispatchEvent(new CustomEvent('studio-seek',{cancelable:true,detail:{id,clip_id,source_ms,at_ms,...(path?{path}:{})}}))
 if(open)window.dispatchEvent(new CustomEvent('neko-open-cut',{detail:{id,at:at_ms/1000,...(path&&source_ms!==undefined?{point:{clip_id,source_ms,path} satisfies CutPoint}:{})}}))
}
/** Moves among the buttons of one group with the arrow keys, as in a toolbar. Returns the one to go to. */
export function step(key:string,at:number,n:number,keys:[string,string]){
 return key===keys[1]?Math.min(n-1,at+1):key===keys[0]?Math.max(0,at-1):key==='Home'?0:key==='End'?n-1:-1
}

const matches=(s:Segment,f:Filter)=>f==='all'||(f==='unlinked'?s.state==='unlinked':!!s.reuse_of)
/** The clip before or after a place among those shown, so that stepping under a filter visits only what was asked for. */
export function neighbour(segments:Segment[],filter:Filter,at:number,by:-1|1){
 for(let i=at+by;i>=0&&i<segments.length;i+=by)if(matches(segments[i],filter))return segments[i]
}

type View={sheet:Sheet&{board:Board};ko:boolean;thumbs?:Record<string,Thumb>;current?:string;filter?:Filter;pick?:(f:Filter)=>void;
 go:(seg:Segment,at_ms?:number)=>void;rail?:(e:KeyboardEvent<HTMLElement>,i:number)=>void;rows?:(e:KeyboardEvent<HTMLElement>)=>void;failed?:(clip:string)=>void;
 /** What the list shows now, first and last clip by index; the clip under the pointer on the rail; what follows that pointer. */
 seen?:[number,number];preview?:number;scrub?:HTMLAttributes<HTMLDivElement>}
/** The page itself, with nothing that needs a browser: what is shown is all in its props. */
export function CutBoardView({sheet,ko,thumbs={},current,filter='all',pick,go,rail,rows,failed,seen,preview,scrub}:View){
 const t=(a:string,e:string)=>ko?a:e,{board,design}=sheet,{segments,totals,checks}=board
 const said=new Map(design.beats.map(b=>[b.id,b])),byClip=new Map(segments.map(s=>[s.clip_id,s])),placed=new Map(board.beats.map(b=>[b.beat,b]))
 const ending=design.ending?.beat?placed.get(design.ending.beat)?.go?.clip_id:undefined
 const shown=segments.filter(s=>matches(s,filter))
 // The clip named under the rail: the one pointed at, else the one last gone to, else the first in view.
 const held=segments.findIndex(s=>s.clip_id===current),at=preview??(held>=0?held:seen?.[0]??0),now=segments[at]
 // Clips cut from one take often share a name; a small count tells them apart.
 const names=new Map<string,string[]>()
 for(const s of segments)if(s.name)names.set(s.name,[...names.get(s.name)??[],s.clip_id])
 const leadOf=(s:Segment)=>ending===s.clip_id&&s.beats.find(b=>b.beat===design.ending?.beat)||s.beats[0]
 const titleOf=(s:Segment)=>s.name||said.get(leadOf(s)?.beat)?.situation||t('컷 ','Clip ')+(s.index+1)
 const stepTo=(by:-1|1)=>{
  const to=neighbour(segments,filter,held>=0?held:at,by),kind=filter==='unlinked'?t('미연결 컷','unlinked clip'):filter==='reused'?t('재사용 컷','reused clip'):t('컷','clip')
  return <button type="button" className="cb-step" data-end={to?undefined:true} onClick={()=>to&&go(to)}
   aria-label={(by<0?t('이전 ','Previous '):t('다음 ','Next '))+kind+(to?'':t(' 없음',': none'))}>{by<0?<ChevronLeft size={16} aria-hidden/>:<ChevronRight size={16} aria-hidden/>}</button>
 }
 const jump=(p:Place)=>{const s=byClip.get(p.clip_id);if(s)go(s,p.out_ms)}
 const odd=checks.reactions.filter(r=>r.state!=='ok'),named=Object.entries(checks.role_ms).filter(([k])=>k in ROLE&&k!=='unknown'&&k!=='unlinked')
 const chip=(f:Filter,label:string,title?:string)=><button type="button" data-kind={f} aria-pressed={filter===f} title={title} onClick={()=>pick?.(filter===f?'all':f)}>{label}</button>
 return <section className="cut-board" aria-label={t('편집 순서','Edit order')}>
  {/* Stays in view while the list scrolls, so every clip is one press away from anywhere. */}
  <div className="cb-nav">
  <header className="cb-head">
   <strong>{t(`편집본 ${totals.clips}컷`,`${totals.clips} ${totals.clips===1?'clip':'clips'}`)}<span> · {lasts(board.total_ms,ko)}</span></strong>
   {(totals.unlinked.clips>0||totals.reused.clips>0)&&<div className="cb-filters" role="group" aria-label={t('골라 보기','Show only')}>
    {totals.unlinked.clips>0&&chip('unlinked',t(`미연결 ${totals.unlinked.clips}`,`${totals.unlinked.clips} unlinked`),t(`기획에 없는 구간 ${totals.unlinked.clips}개, ${lasts(totals.unlinked.ms,true)}`,`${totals.unlinked.clips} clips no scene of the plan covers, ${lasts(totals.unlinked.ms,false)}`))}
    {totals.reused.clips>0&&chip('reused',t(`재사용 ${totals.reused.clips}`,`${totals.reused.clips} reused`),t('앞에 나온 원본을 다시 쓴 구간','Footage already shown earlier'))}
   </div>}
  </header>
  {/* The whole cut to scale. One tab stop; the arrow keys walk it. */}
  <div className="cb-rail" role="group" data-dense={segments.length>70||undefined} {...scrub} aria-label={t('전체 흐름. 좌우 화살표로 구간을 옮기고 Enter로 이동해요.','The whole cut. Arrow keys move between clips, Enter goes there.')}>
   {segments.map((s,i)=><button type="button" key={s.clip_id} data-rail={i} data-state={s.state} data-reuse={s.reuse_of?true:undefined} data-dim={matches(s,filter)?undefined:true}
    data-seen={seen&&i>=seen[0]&&i<=seen[1]&&matches(s,filter)||undefined} data-preview={preview===i||undefined}
    aria-current={current===s.clip_id||undefined} tabIndex={(current?current===s.clip_id:i===0)?0:-1} style={{flexGrow:Math.max(1,s.ms)}}
    aria-label={`${clock(s.out_ms)} · ${s.name??t('컷 ','Clip ')+(i+1)} · ${lasts(s.ms,ko)}${s.state==='unlinked'?t(' · 미연결',' · unlinked'):''}${s.reuse_of?t(' · 재사용',' · reused'):''}`}
    onClick={()=>go(s)} onKeyDown={e=>rail?.(e,i)}/>)}
  </div>
  {/* What a sliver of the rail is, before pressing it, and an exact way to the clip beside it. */}
  {now&&<div className="cb-now">{stepTo(-1)}
   <button type="button" className="cb-spot" aria-label={clock(now.out_ms)+' · '+titleOf(now)+t(' 보기',': show')} onClick={()=>go(now)}><i>{now.index+1}</i><b>{clock(now.out_ms)}</b><span>{titleOf(now)}</span></button>
   {stepTo(1)}
  </div>}
  </div>
  <details className="cb-checks">
   <summary><span>{t('검수 메모','Review notes')}</span><small>{t(`화면 확인 ${lasts(checks.evidence.watched_ms,true)}`,`${lasts(checks.evidence.watched_ms,false)} watched`)}</small><ChevronDown size={14} aria-hidden/></summary>
   <dl>
    <div><dt>{t('확인 근거','Evidence')}</dt><dd>
     <span>{t('화면으로 확인','Watched as frames')} <b>{lasts(checks.evidence.watched_ms,ko)}</b></span>
     {checks.evidence.not_watched_ms>0&&<span>{t('대본·소리로만 적음','From transcript or sound only')} <b>{lasts(checks.evidence.not_watched_ms,ko)}</b><small>{t(' 화면 확인으로 세지 않아요',' not counted as watched')}</small></span>}
     {checks.evidence.no_row_ms>0&&<span>{t('기획에 없는 구간','No scene of the plan')} <b>{lasts(checks.evidence.no_row_ms,ko)}</b></span>}
    </dd></div>
    <div><dt>{t('장면 구분','Kinds')}</dt><dd>
     {named.length?<span>{named.map(([k,ms])=>ROLE[k][ko?0:1]+' '+lasts(ms,ko)).join(' · ')}</span>:<span>{t('아직 구분한 장면이 없어요.','No scene has a kind yet.')}</span>}
     {checks.beats_without_role>0&&<small>{t(`구분 안 된 장면 ${checks.beats_without_role}개. 자막이나 소리로 추정하지 않아요.`,`${checks.beats_without_role} without a kind. Captions and sound are not used to guess.`)}</small>}
    </dd></div>
    {odd.length>0&&<div><dt>{t('반응','Reactions')}</dt><dd>{odd.map(r=>{
     const cause=r.causes.find(c=>c.out_ms!==undefined),seg=r.out_ms!==undefined&&placed.get(r.beat)?.go
     return <span key={r.beat}>{seg?<button type="button" onClick={()=>jump(seg)}>{clock(seg.out_ms)}</button>:null} {said.get(r.beat)?.situation}<small> {WHY[r.state][ko?0:1]}</small>
      {cause&&<button type="button" onClick={()=>jump(cause as Place)}>{t('원인 ','Cause ')+clock(cause.out_ms!)}</button>}</span>
    })}</dd></div>}
    {checks.talk_runs.length>0&&<div><dt>{t('토크','Talk')}</dt><dd>{checks.talk_runs.map(r=><span key={r.clip_id}>
     <button type="button" onClick={()=>jump(r)}>{clock(r.out_ms)}</button> {t(`토크만 ${lasts(r.ms,true)} 이어져요`,`${lasts(r.ms,false)} of talk in a row`)}</span>)}</dd></div>}
    {(checks.beats_out.length>0||checks.beats_partial.length>0)&&<div><dt>{t('누락','Missing')}</dt><dd>
     {checks.beats_out.length>0&&<span>{t(`편집본에 없는 장면 ${checks.beats_out.length}개`,`${checks.beats_out.length} not in the cut`)}<small> {checks.beats_out.map(k=>said.get(k)?.situation).filter(Boolean).join(' / ')}</small></span>}
     {checks.beats_partial.length>0&&<span>{t(`일부만 들어간 장면 ${checks.beats_partial.length}개`,`${checks.beats_partial.length} only partly in`)}<small> {checks.beats_partial.map(k=>said.get(k)?.situation).filter(Boolean).join(' / ')}</small></span>}
    </dd></div>}
   </dl>
   <p>{t('살펴볼 거리예요. 맞춰야 하는 비율은 없어요.','Things to look at. There is no ratio to meet.')}</p>
  </details>
  <ol className="cb-list" onKeyDown={rows}>
   {shown.map((s,n)=>{
    // The ending clip is described by the ending, whatever else is on the same footage.
    const lead=leadOf(s),on=current===s.clip_id
    const th=thumbs[s.clip_id],first=lead&&said.get(lead.beat),title=titleOf(s)
    const plan=first&&first.situation!==title?first.situation:'',more=s.beats.length-1
    // The same sentence on row after row hides what differs, so it is said once and again on the row gone to.
    const again=!!plan&&!on&&n>0&&leadOf(shown[n-1])?.beat===lead!.beat
    const twins=names.get(s.name??'')??[],nth=twins.length>1?`${twins.indexOf(s.clip_id)+1}/${twins.length}`:''
    const reacts=s.beats.flatMap(b=>checks.reactions.filter(r=>r.beat===b.beat)),told=s.state!=='unlinked'&&s.watched_ms===0
    const tags=[s.state==='unlinked'&&['unlinked',t('미연결','Unlinked')],s.state==='partial'&&['partial',t('일부 연결','Partly linked')],s.reuse_of&&['reuse',t('재사용','Reused')],
     ending===s.clip_id&&['ending',t('엔딩','Ending')],s.role&&['role',ROLE[s.role][ko?0:1]]].filter((x):x is [string,string]=>!!x)
    const src=t('원본 ','Source ')+clock(s.source.start_ms)+'–'+clock(s.source.end_ms)+(s.rate?` ×${s.rate}`:'')
    return <li key={s.clip_id} data-clip={s.clip_id} data-state={s.state} data-reuse={s.reuse_of?true:undefined} aria-current={on||undefined}>
     <button type="button" className="cb-row" title={title.length+plan.length>40?title+(plan?'\n'+plan:''):undefined} aria-label={t('편집본 ','Go to ')+clock(s.out_ms)+t('로 이동',' in the cut')+' · '+title+(nth?t(` (같은 이름 ${nth})`,` (same name ${nth})`):'')+' · '+lasts(s.ms,ko)+tags.map(x=>' · '+x[1]).join('')+' · '+src} onClick={()=>go(s)}>
      <span className="cb-thumb" data-thumb={th?.state??'idle'}>
       {th?.src?<img src={th.src} alt="" loading="lazy" decoding="async" onError={()=>failed?.(s.clip_id)}/>:th?.state==='failed'?<ImageOff size={16} aria-hidden/>:<Film size={16} aria-hidden/>}
       <i aria-hidden>{s.index+1}</i><Play className="cb-play" size={18} fill="currentColor" aria-hidden/>
      </span>
      <span className="cb-main">
       <span className="cb-when"><span className="cb-at">{clock(s.out_ms)}</span><span className="cb-len">{lasts(s.ms,ko)}</span>
        {tags.map(([k,label])=><em key={k} data-tag={k}>{label}</em>)}</span>
       <span className="cb-title">{title}{nth&&<small> {nth}</small>}</span>
       {again?<span className="cb-plan" data-again>{t('앞 컷과 같은 장면','Same scene as above')}</span>:plan&&<span className="cb-plan">{plan}{more>0&&<small> {t(`외 ${more}장면`,`+${more} more`)}</small>}</span>}
       <span className="cb-src">{src}{told&&<> · {t('화면 미확인','not watched')}</>}</span>
      </span>
     </button>
     {(s.reuse_of||s.reused_at||reacts.length>0)&&<p className="cb-links">
      {s.reuse_of&&<button type="button" onClick={()=>jump(s.reuse_of![0])}>{t('처음 나온 곳 ','First shown at ')+clock(s.reuse_of[0].out_ms)}</button>}
      {s.reused_at?.map(p=><button type="button" key={p.clip_id} onClick={()=>jump(p)}>{t('다시 나오는 곳 ','Shown again at ')+clock(p.out_ms)}</button>)}
      {reacts.map(r=>{const cause=r.causes.find(c=>c.out_ms!==undefined)
       return cause?<button type="button" key={r.beat} onClick={()=>jump(cause as Place)}>{t('원인 화면 ','Cause at ')+clock(cause.out_ms!)}</button>:<span key={r.beat}>{WHY[r.state][ko?0:1]}</span>})}
     </p>}
    </li>
   })}
  </ol>
 </section>
}
/** The cut in edit order: where each clip is, what of the plan it shows, and a way to it. It changes nothing. */
export function CutBoard({id,sheet,files=[]}:{id:string;sheet:Sheet&{board:Board};files?:Artifact[]}){
 const ko=useI18n().locale==='ko',root=useRef<HTMLDivElement>(null),{segments}=sheet.board
 const [current,point]=useState<string>(),[filter,choose]=useState<Filter>('all'),[wanted,want]=useState<ReadonlySet<string>>(new Set())
 const shots=useMemo<Shot[]>(()=>segments.map(s=>({clip_id:s.clip_id,path:s.source.path,start_ms:s.source.start_ms,end_ms:s.source.end_ms})),[segments])
 const [thumbs,fail]=useBoardThumbs(id,sheet.board.timeline_revision,shots,files,wanted)
 // What was asked for belongs to one cut of one project; the rows in view ask again.
 useEffect(()=>{want(new Set())},[id,sheet.board.timeline_revision])
 // Only rows near the view ask for a picture.
 useEffect(()=>{
  const el=root.current
  if(!el||typeof IntersectionObserver==='undefined')return
  const seen=new IntersectionObserver(entries=>{
   const ids=entries.flatMap(e=>e.isIntersecting?[(e.target as HTMLElement).dataset.clip!]:[])
   if(ids.length)want(old=>ids.every(k=>old.has(k))?old:new Set([...old,...ids]))
  },{rootMargin:'240px 0px'})
  el.querySelectorAll('li[data-clip]').forEach(li=>seen.observe(li))
  return()=>seen.disconnect()
 },[segments,filter,id,sheet.board.timeline_revision])
 const [seen,see]=useState<[number,number]>(),[preview,hover]=useState<number>(),down=useRef<number>()
 /** First and last clip whose row is really in view: below the part that stays, above the end of the panel. */
 function inView():[number,number]|undefined{
  const el=root.current,nav=el?.querySelector('.cb-nav')
  if(!el||!nav)return
  const top=nav.getBoundingClientRect().bottom,end=Math.min(window.innerHeight,el.closest('.library-scroll')?.getBoundingClientRect().bottom??Infinity)
  const ids=[...el.querySelectorAll<HTMLElement>('li[data-clip]')].filter(li=>{const r=li.getBoundingClientRect();return r.top+r.height/2>top&&r.top+r.height/2<end}).map(li=>li.dataset.clip)
  return ids.length?[segments.findIndex(s=>s.clip_id===ids[0]),segments.findIndex(s=>s.clip_id===ids.at(-1))]:undefined
 }
 useEffect(()=>{
  let frame=0
  const look=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{
   // What stays on top is taller when its line wraps; a row gone to stops below it.
   const nav=root.current?.querySelector<HTMLElement>('.cb-nav'),v=inView()
   if(nav)root.current!.style.setProperty('--cb-clear',nav.offsetHeight+4+'px')
   see(old=>old?.[0]===v?.[0]&&old?.[1]===v?.[1]?old:v)
  })}
  look()
  window.addEventListener('scroll',look,{capture:true,passive:true});window.addEventListener('resize',look)
  return()=>{cancelAnimationFrame(frame);window.removeEventListener('scroll',look,{capture:true});window.removeEventListener('resize',look)}
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[segments,filter])
 /** Changes what is listed and stays at the same part of the cut. */
 function pick(f:Filter){
  const at=inView()?.[0]??0
  choose(f)
  if(at>0)requestAnimationFrame(()=>{const s=segments.slice(at).find(s=>matches(s,f))??segments.filter(s=>matches(s,f)).at(-1);if(s)row(s.clip_id)?.scrollIntoView({block:'start'})})
 }
 /** The clip under a point of the rail. Between two, the nearer one. */
 function under(e:PointerEvent<HTMLElement>){
  let best=0,near=Infinity
  e.currentTarget.querySelectorAll<HTMLElement>('[data-rail]').forEach((b,i)=>{const r=b.getBoundingClientRect(),d=Math.max(r.left-e.clientX,e.clientX-r.right,0);if(d<near){near=d;best=i}})
  return best
 }
 const letGo=()=>{down.current=undefined;hover(undefined)}
 // Pressing a clip is a click on it. Dragging names each clip on the way and goes to the one let go on.
 const scrub:HTMLAttributes<HTMLDivElement>={onPointerDown:e=>{down.current=under(e);hover(down.current)},onPointerMove:e=>hover(under(e)),onPointerCancel:letGo,
  onPointerLeave:letGo,onPointerUp:e=>{const from=down.current,to=under(e);letGo();if(from!==undefined&&from!==to){reveal(segments[to]);go(segments[to])}}}
 const reveal=(s:Segment)=>{if(!matches(s,filter))choose('all')}
 const row=(clip:string)=>root.current?.querySelector<HTMLElement>(`li[data-clip="${CSS.escape(clip)}"]`)
 function go(s:Segment,at=s.out_ms){
  point(s.clip_id)
  // A place inside the clip is found from the footage, which holds when the open draft has moved the clip.
  seekCut(id,s.clip_id,at,Math.round(s.source.start_ms+(at-s.out_ms)*(s.rate??1)))
  requestAnimationFrame(()=>row(s.clip_id)?.scrollIntoView({block:'nearest'}))
 }
 function rail(e:KeyboardEvent<HTMLElement>,i:number){
  const next=step(e.key,i,segments.length,['ArrowLeft','ArrowRight'])
  if(next<0)return
  e.preventDefault()
  const s=segments[next]
  hover(undefined);reveal(s)
  point(s.clip_id)
  requestAnimationFrame(()=>{root.current?.querySelector<HTMLElement>(`[data-rail="${next}"]`)?.focus();row(s.clip_id)?.scrollIntoView({block:'nearest'})})
 }
 function rows(e:KeyboardEvent<HTMLElement>){
  const all=[...root.current?.querySelectorAll<HTMLElement>('.cb-row')??[]],at=all.indexOf(e.target as HTMLElement)
  const next=at<0?-1:step(e.key,at,all.length,['ArrowUp','ArrowDown'])
  if(next<0)return
  e.preventDefault();all[next].focus()
 }
 return <div ref={root} className="cut-board-host"><CutBoardView sheet={sheet} ko={ko} thumbs={thumbs} current={current} filter={filter} pick={pick} go={go} seen={seen} preview={preview} scrub={scrub} rail={rail} rows={rows}
  failed={fail}/></div>
}
