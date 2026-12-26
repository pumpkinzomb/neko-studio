import {useEffect,useState} from 'react';
import type {Brief} from './productionReview';
import {useI18n} from './LocaleContext';
import type {LibraryTab} from './ArtifactViews';
import {IdeaSheet,SheetSequence,type Sheet} from './IdeaSheet';
import {CutBoard,type Board} from './CutBoard';
import type {Artifact} from './types';
import {ArrowDown,Download} from 'lucide-react';

export function usePlanningBrief(id:string, panelOpen:boolean, busy:boolean){
 const [record,set]=useState<{id:string;plan?:Brief}>();
 useEffect(()=>{
  if(!id)return;
  let current:AbortController|undefined;
  async function read(){
   current?.abort();
   const controller=current=new AbortController();
   try{
    const res=await fetch('/api/pd-memory?view=plan&session='+encodeURIComponent(id),{signal:controller.signal,cache:'no-store'});
    if(!res.ok)return;
    const data=await res.json();
    const plan=data.paused?undefined:data.book?.plan;
    if(!controller.signal.aborted)set({id,plan:Array.isArray(plan?.scenes)&&plan.scenes.length?plan:undefined});
   }catch{/* Preserve the last known plan on transient errors. */}
  }
  void read();window.addEventListener('focus',read);
  return()=>{current?.abort();window.removeEventListener('focus',read)};
 },[id,panelOpen,busy]);
 return record?.id===id?record.plan:undefined;
}

export function PlanningBrief({plan,sheet,projectId='',tab,files}:{plan?:Brief;sheet?:Sheet;projectId?:string;tab:LibraryTab;files?:Artifact[]}){
 const ko=useI18n().locale==='ko';
 const graph=tab==='graph';
 // Storyboard is the cut as it is edited; changing the plan stays on Story. Before a cut there is only the planned order.
 if(tab==='storyboard'&&sheet?.board?.segments.length)return <CutBoard id={projectId} sheet={sheet as Sheet&{board:Board}} files={files}/>;
 if(tab==='storyboard'&&sheet&&(!plan||sheet.design.beats.length))return <SheetSequence id={projectId} sheet={sheet}/>;
 return <>{sheet&&<IdeaSheet id={projectId} sheet={sheet}/>}{plan&&<section className="planning-brief">
  <small>{graph?(ko?'기획 순서 · 편집 전':'Planned sequence · before editing'):(ko?'제작 기획':'Production plan')} · {plan.scenes.length}{ko?'장면':' scenes'}</small>
  <strong>{plan.title}</strong>
  {tab==='files'?<>
   <a download="scene-plan.json" href={'data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(plan,null,2))}><Download size={14}/>scene-plan.json</a>
   <p>{ko?'저장된 기획안을 내려받을 수 있어요. 아직 등록된 미디어는 없어요.':'Download the saved plan. No media files registered yet.'}</p>
  </>:<>
   <p>{plan.goal}</p>
   {tab!=='story'&&<ol>{plan.scenes.map((s,i)=><li key={s.id}>
    {graph&&i>0&&<ArrowDown size={15} aria-hidden/>}
    <div><b>{String(i+1).padStart(2,'0')}</b>{s.intent}</div>
   </li>)}</ol>}
  </>}
 </section>}</>
}
