import {initPreviewVolume} from './previewVolume';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Columns2, X} from 'lucide-react';
import {getSessions,getArtifacts} from './api';
import type {SessionSummary,Artifact} from './types';
import {useI18n} from './LocaleContext';
import './cutOutput.css';

function Monitor({sessions,initial,ko}:{sessions:SessionSummary[];initial:string;ko:boolean}){
  const [id,setId]=useState(initial);
  const [clips,setClips]=useState<Artifact[]>([]);
  const [index,setIndex]=useState(0);
  const [state,setState]=useState('loading');
  useEffect(()=>{
    let active=true;
    setIndex(0);setClips([]);setState('loading');
    getArtifacts(id).then(({artifacts})=>{
      if(!active)return;
      const cuts=artifacts.filter(f=>f.kind==='video'&&/^exports\/cut-[\w-]+\.mp4$/.test(f.path))
        .sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
      setClips(cuts);setState(cuts.length?'ready':'empty');
    }).catch(()=>{if(active)setState('error')});
    return ()=>{active=false};
  },[id]);
  const clip=clips[index];
  return <article>
    <select aria-label={ko?'프로젝트':'Project'} value={id} onChange={e=>setId(e.target.value)}>
      {sessions.map(s=><option key={s.sessionId} value={s.sessionId}>{s.projectName || s.sessionId}</option>)}
    </select>
    {clip?<video onLoadStart={initPreviewVolume} controls playsInline preload="auto" key={clip.url} src={clip.url+'#t=0.4'}
      onPlay={e=>{const playing=e.currentTarget;playing.closest('dialog')?.querySelectorAll('video').forEach(v=>{if(v!==playing)v.pause()})}}/>:
      <p role="status">{state==='loading'?'…':state==='error'?(ko?'불러오지 못했어요':'Failed to load'):(ko?'내보낸 컷이 없습니다':'No exported cuts')}</p>}
    {clip&&<footer><select aria-label={ko?'버전':'Version'} value={index} onChange={e=>setIndex(Number(e.target.value))}>
      {clips.map((f,i)=><option key={f.path} value={i}>v{clips.length-i} · {new Date(f.updatedAt).toLocaleString(ko?'ko-KR':'en-US')}</option>)}
    </select><a download={clip.name} href={clip.url}>{ko?'저장':'Download'}</a></footer>}
  </article>;
}
export function CompareCuts({projectId}:{projectId?:string}){
  const ko=useI18n().locale==='ko';
  const dialog=useRef<HTMLDialogElement>(null);
  const [sessions,setSessions]=useState<SessionSummary[]>([]);
  const [failed,setFailed]=useState(false);
  async function show(){
    dialog.current?.showModal();setFailed(false);
    try{
      const {sessions:all}=await getSessions();
      if(dialog.current?.open)setSessions(all);
    }catch{setFailed(true)}
  }
  const a=sessions.find(s=>s.sessionId===projectId)??sessions[0];
  const b=sessions.find(s=>s!==a)??a;
  return <><button className="compare-launch" type="button" onClick={show}><Columns2 size={14}/>{ko?'완성본 비교':'Compare cuts'}</button>
    {createPortal(<dialog ref={dialog} className="cut-dialog compare-dialog" onClose={()=>setSessions([])}>
      <header><strong>{ko?'완성본 비교':'Compare cuts'}</strong>
        <button type="button" className="icon-button" aria-label={ko?'닫기':'Close'} onClick={()=>dialog.current?.close()}><X size={18}/></button></header>
      {a&&b?<div className="compare-grid">{[a,b].map((s,i)=><Monitor sessions={sessions} initial={s.sessionId} key={i} ko={ko}/>)}</div>:
        <p>{failed?(ko?'프로젝트를 열 수 없어요':'Cannot load projects'):'…'}</p>}
    </dialog>,document.body)}</>;
}
