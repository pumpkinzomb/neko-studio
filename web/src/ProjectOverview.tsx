import {useEffect,useRef,useState,type ReactNode} from 'react';
import {canRemember,pickLocalFiles} from './localLinks';
import {Clapperboard,Film} from 'lucide-react';
import type {Artifact} from './types';
import type {LibraryTab} from './ArtifactViews';
import type {Brief} from './productionReview';
import type {Draft} from './manualModel';
import {useI18n} from './LocaleContext';
import {reviewExport} from './cutSeed';
import {isStoryboardArtifact} from './artifactPresentation';
import {initPreviewVolume} from './previewVolume';
import './projectOverview.css';

export type OverviewActions={projectId:string;brief?:Brief;open:(tab:LibraryTab)=>void;report:(visible:boolean)=>void};
export function overviewVideo(files:Artifact[]){
 return reviewExport(files.filter(f=>f.size>0));
}
export function sceneStops(draft:Draft,starts:number[],total:number){
 const markers=draft.markers?.filter(m=>m.at>=0&&m.at<total).sort((a,b)=>a.at-b.at);
 return markers?.length?markers.map(m=>({at:m.at,label:m.label||m.id})):
  draft.clips.map((c,i)=>({at:starts[i],label:c.name||String(i+1)}));
}

type Sources={sourceState?:'checking'|'offline';reconnect?:()=>void;sources?:Artifact[];onSource?:(file:File)=>Promise<Artifact[]>};
function SourcePreview({ko,projectId,sources=[],onSource,sourceState,reconnect}:{ko:boolean;projectId:string}&Sources){
 const [selected,select]=useState('');
 const [error,fail]=useState(false);
 const item=sources.find(s=>s.path===selected)??(sources.length===1?sources[0]:undefined);
 const source=item?.url;
 async function add(file:File){
  fail(false);
  const result=await onSource?.(file);
  const video=result?.find(f=>f.kind==='video');
  if(video)select(video.path);else fail(true);
 }
 return <section className="edit-monitor" data-editing={false}>
  <div className="edit-head studio-card-row">
   <span className="studio-card-icon"><Film size={16}/></span>
   <div className="studio-card-copy"><strong>{ko?'원본 미리보기':'Source preview'}</strong>
    <span>{item?.name??(ko?'아직 편집본이 없어요. 원본은 업로드하지 않고 이 기기에서만 재생해요.':'No edit yet. Preview a local video without uploading it.')}</span>
   </div>
   <label className="studio-btn preview-source" onClick={e=>{
    if(!canRemember())return;
    e.preventDefault();
    void pickLocalFiles().then(files=>{if(files[0])return add(files[0])}).catch(err=>{if(err?.name!=='AbortError')fail(true)});
   }}>{ko?'원본 선택':'Choose video'}
    <input type="file" accept="video/*" aria-label={ko?'원본 선택':'Choose video'} onChange={e=>{
     const file=e.target.files?.[0];if(file)void add(file);e.target.value='';
    }}/>
   </label>
  </div>
  {sourceState&&<p role="status">{sourceState==='checking'?(ko?'원본 연결 중…':'Connecting to originals…'):
   <>{ko?'일부 원본을 열 수 없어요. 기기 연결과 파일을 확인하세요.':'Some originals are unavailable. Check the device and files.'}
   <button type="button" className="studio-btn" onClick={reconnect}>{ko?'다시 연결':'Reconnect'}</button></>}</p>}
  {sources.length>1&&<select className="studio-select" aria-label={ko?'연결된 원본':'Linked sources'} value={item?.path??''} onChange={e=>select(e.target.value)}>
   <option value="" disabled>{ko?'연결된 원본 선택':'Select linked source'}</option>
   {sources.map(s=><option key={s.path} value={s.path}>{s.name}</option>)}
  </select>}
  {error&&<p role="alert">{ko?'영상을 열 수 없어요.':'Unable to open video.'}</p>}
  {source&&<video key={source} src={source} crossOrigin={source.startsWith('http://127.0.0.1:')?'anonymous':undefined} onError={()=>fail(true)} onLoadedData={()=>fail(false)} data-cover-source={projectId} controls playsInline preload="metadata" onLoadStart={initPreviewVolume}/>}
 </section>;
}

export function ProjectOverview({actions,sources=[],onSource,sourceState,reconnect,files,draft,starts,total,jump,clock,pause,children,rail,ready}:{
 actions:OverviewActions;files:Artifact[];draft:Draft;starts:number[];total:number;
 jump:(ms:number)=>void;clock:(ms:number)=>string;pause:()=>void;children:ReactNode;rail:ReactNode;ready:boolean;
}&Sources){
 const {t,locale}=useI18n(),ko=locale==='ko';
 const output=overviewVideo(files),board=files.some(isStoryboardArtifact);
 const [compare,setCompare]=useState(false);
 const player=useRef<HTMLVideoElement>(null);
 const [scene,select]=useState(0);
 const cut=draft.clips.length>0;
 const {projectId,brief}=actions;
 const planned=!cut&&!!brief?.scenes?.length;
 const preview=!cut&&!output&&(planned||sources.length>0||!!sourceState);
 const visible=cut||!!output||board||preview;
 const showExport=!!output&&(!cut||compare);
 const {report}=actions;
 useEffect(()=>{report(visible)},[visible,report]);
 function review(){player.current?.pause();setCompare(false)}
 if(!visible&&ready)return null;
 return <section className="project-plan project-overview" hidden={!visible}>
  {(cut||board||planned)&&<section className="board-flow" aria-label={t('board.title')}>
   <div className="board-flow-main">
    <span className="board-flow-icon"><Clapperboard size={16}/></span>
    <div className="board-flow-copy"><strong>{t('board.title')}</strong>
     {planned&&<span>{ko?'기획 장면':'Planned scenes'} · {brief.scenes.length}</span>}
     {cut&&<span>{ko?'편집본 기준 · 클립 '+draft.clips.length+'개':'From current edit · '+draft.clips.length+' clips'}</span>}
    </div>
    {board&&<div className="board-flow-actions">{(['storyboard','graph'] as const).map(tab=>
     <button key={tab} type="button" className="board-flow-open" onClick={()=>actions.open(tab)}>{t(tab==='graph'?'tab.graph':'tab.storyboard')}</button>)}</div>}
   </div>
   {planned&&<div className="scene-brief">
    <strong>{brief.title}</strong><p>{brief.goal}</p>
    <div className="overview-stops">{brief.scenes.map((item,i)=>
     <button key={item.id} type="button" className="studio-btn" aria-pressed={i===(brief.scenes[scene]?scene:0)}
       onClick={()=>select(i)}>{ko?'장면':'Scene'} {i+1}</button>)}</div>
    <p>{(brief.scenes[scene]??brief.scenes[0]).intent}</p>
   </div>}
   {cut&&draft.markers?.length? <div className="overview-stops">
    {sceneStops(draft,starts,total).map(({at,label},i)=><button className="studio-btn" type="button" key={i}
     onClick={()=>{review();jump(at)}}>{clock(at)} · {label}</button>)}
   </div>:null}
   {cut&&<div className="manual nle review-monitor" onClickCapture={e=>{
    if((e.target as Element).closest('.review-clips>div>button'))review();
   }}>{rail}</div>}
  </section>}
  {preview&&<SourcePreview key={projectId} sourceState={sourceState} reconnect={reconnect} sources={sources} onSource={onSource} projectId={projectId} ko={ko}/>}
  {(cut||output)&&<section className="edit-monitor" data-editing={false}>
   <div className="edit-head studio-card-row">
    <span className="studio-card-icon"><Film size={16}/></span>
    <div className="studio-card-copy"><strong>{showExport?(ko?'최신 출력본':'Latest export'):(ko?'편집본':'Edit cut')}</strong>
     <span>{showExport?output?.name:clock(total)}</span></div>
    {cut&&output&&<button type="button" className="studio-btn" onClick={()=>{if(showExport)review();else{pause();setCompare(true)}}}>
     {showExport?(ko?'편집본 보기':'Current edit'):(ko?'최신 출력본':'Latest export')}</button>}
   </div>
   {showExport&&output&&<video data-cover-source={actions.projectId} ref={player} key={output.url} aria-label={output.name} src={output.url} onLoadStart={initPreviewVolume} controls playsInline preload="metadata"/>}
   {cut&&<div hidden={showExport}>{children}</div>}
  </section>}
 </section>;
}
