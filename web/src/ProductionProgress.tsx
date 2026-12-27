import {useId,useEffect,useState} from 'react';
import {ChevronDown,RefreshCw} from 'lucide-react';
import {useI18n} from './LocaleContext';
import {IdeaSheet,sheetSentence,useSheet} from './IdeaSheet';
import './productionProgress.css';

const items=[
 ['plan','기획','Plan'],['sources','원본','Sources'],['cut','편집본','Cut'],['captions','자막','Captions'],
 ['screening','시사','Review'],['thumbnail','썸네일','Thumbnail'],['export','출력본','Export'],
] as const;
const labels={
 present:['있음','Available'],registered:['등록됨','Registered'],none:['없음','None'],
 pending:['검토 중','In review'],verified:['검증됨','Verified'],recheck:['재확인 권장','Check again'],
 revise:['수정 의견','Feedback'],unknown:['미확인','Unknown']
};
type Progress=Record<typeof items[number][0],keyof typeof labels>&{revision:number;clips:number;scenes:number;captionCount:number;captionChecks:number};
export function ProductionProgress({id}:{id:string}){
 const cardId=useId();
 const ko=useI18n().locale==='ko';
 const [open,setOpen]=useState(false),[tick,refresh]=useState(0);
 const [data,show]=useState<Progress>();
 const sheet=useSheet(open?id:''),[card,showCard]=useState(false);
 const [failed,fail]=useState(false);
 useEffect(()=>{
  if(!open)return;
  let controller:AbortController|undefined;
  function read(e?:Event){
   if(e?.type.startsWith('studio-')&&(e as CustomEvent).detail?.id!==id)return;
   controller?.abort();
   const c=controller=new AbortController();
   fail(false);
   void fetch('/api/production-progress?session='+encodeURIComponent(id),{signal:c.signal,cache:'no-store'})
    .then(r=>{if(!r.ok)throw Error();return r.json()})
    .then(d=>{if(!c.signal.aborted)show(d)})
    .catch(()=>{if(!c.signal.aborted)fail(true)});
  }
  const events=['focus','studio-sources-change','studio-timeline-change','studio-pd-review'];
  read();events.forEach(name=>window.addEventListener(name,read));
  return()=>{controller?.abort();events.forEach(name=>window.removeEventListener(name,read))};
 },[id,open,tick]);
 return <><section className="production-progress">
  <button type="button" aria-expanded={open} onClick={()=>setOpen(x=>!x)}>
   <ChevronDown size={14}/>{ko?'제작 현황':'Project status'}
  </button>
  {open&&<>
   <button type="button" aria-label={ko?'현황 새로고침':'Refresh status'} onClick={()=>refresh(n=>n+1)}><RefreshCw size={14}/></button>
   {failed?<small role="status">{ko?'현황을 불러오지 못했어요.':'Could not load status.'}</small>:!data?<small>…</small>:
   <dl>{items.map(([key,kr,en])=>{
    const state=data[key],n=key==='cut'?data.clips:key==='plan'?data.scenes:key==='captions'?data.captionCount:0;
    const captions=ko?n+'개'+(data.captionChecks?' · 살펴볼 '+data.captionChecks:''):n+(data.captionChecks?' · '+data.captionChecks+' unsure':'');
    if(key==='plan'&&sheet)return <div key={key}><dt>{ko?kr:en}</dt>
     <dd><button type="button" className="progress-sheet" aria-controls={cardId} aria-expanded={card} onClick={()=>showCard(x=>!x)}><span>{sheetSentence(sheet,ko)}</span><strong>{card?(ko?'시트 접기':'Hide sheet'):(ko?'시트 보기':'View sheet')}<ChevronDown size={14} aria-hidden/></strong></button></dd></div>;
    return <div key={key}><dt>{ko?kr:en}</dt>
     <dd data-state={state}>{n>0?key==='captions'?captions:(key==='cut'?(ko?n+'클립':n+' clips'):(ko?n+'장면':n+' scenes')):(labels[state]??labels.unknown)[ko?0:1]}</dd>
    </div>;
   })}</dl>}
  </>}
 </section>{open&&sheet&&<div className="production-progress-sheet" id={cardId} hidden={!card}>{card&&<IdeaSheet id={id} sheet={sheet}/>}</div>}</>;
}
