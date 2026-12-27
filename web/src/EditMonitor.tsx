import type {CutPoint} from './shotGraphTrace';
import {shownClips} from './draftSync';
import {watchTimeline} from './timelinePull';
import {useContext} from 'react';
import {AssetUse} from './assetUse';
import CutTimeline from './cut/CutTimeline';
import {cutShots} from './cut/cutModel';
import {shotMediaIndex} from './shotGraphMedia';
import type {Clip} from './manualModel';
import {ManualEditor} from './ManualEditor';
import {MusicDesk} from './MusicDesk';
import {SafeArea} from './safeArea/SafeArea';
import {DEFAULT_SAFE_PREFS} from './safeArea/safeModel';
import {ExportReview} from './ExportReview';
import {initPreviewVolume} from './previewVolume';
import {useMemo,useRef,useState,useEffect,useImperativeHandle,type Ref} from 'react';
import {Download,Eye,Film,Maximize2,RefreshCw,Scissors} from 'lucide-react';
import {useI18n} from './LocaleContext';
import {shotTimeline,type Production} from './production';
import type {Artifact} from './types';

export type RenderStage={phase:string;index:number;total:number;preview:boolean};
export function stageText(stage:RenderStage,ko:boolean){
  const label=stage.phase==='shot'?(ko?'샷 편집':'Editing shot')+' '+stage.index+' / '+stage.total:
    stage.phase==='encode'?(ko?'영상·음향 합성 중':'Encoding video and audio'):
    stage.phase==='error'?(ko?'렌더링 실패':'Render failed'):(ko?'소스 확인 중':'Checking sources');
  return (stage.preview?(ko?'미리보기 · ':'Preview · '):'')+label;
}
export function EditMonitor({projectId,title,files,production,stage,refresh,editVideo}:{editVideo?:Ref<(shotId:string)=>void>;projectId:string;title?:string;files:Artifact[];production:Production;stage?:RenderStage;refresh:()=>void}){
  const ko=useI18n().locale==='ko';
  const [prefs,setPrefs]=useState(DEFAULT_SAFE_PREFS);
  const cuts=files.filter(f=>f.kind==='video'&&/^exports\/cut-[\w-]+\.mp4$/.test(f.path)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  const [picked,setPicked]=useState('');
  const clip=cuts.find(c=>c.path===picked)||cuts[0];
  const ref=useRef<HTMLVideoElement>(null);
  const [play,setPlay]=useState({url:'',at:0,length:0});
  const rows=shotTimeline(production);
  // Keep only live file references, scoped to this mounted project. Each monitor owns its own blob URLs.
  const sessionFiles=useMemo(()=>new Map<string,File>(),[projectId]);
  const [preview,showPreview]=useState(true);
  const [reload,bump]=useState(0);
  const reviewAt=useRef(0);
  const autoCompare=useRef(true);
  const same=!preview&&clip&&play.url===clip.url&&Math.abs(play.length-(rows.at(-1)?.end??0))<.15;
  const [editing,edit]=useState(false);
  const [visited,visit]=useState(false);
  const startAt=useRef(0);
  const [entry,setEntry]=useState<{shot?:string;path?:string;point?:CutPoint}>({});
  const [selected,select]=useState('');
  const [bindings,bind]=useState<Clip[]>([]);
  const seed=files.find(f=>f.path==='production/manual-edit.json')?.url;
  useEffect(()=>{
    if(editing)return;
    let turn=0;
    const read=()=>{
      const now=++turn;
      void shownClips(projectId,seed).catch(()=>[]).then(clips=>{if(now===turn)bind(clips)});
    };
    read();
    const stop=watchTimeline(projectId,()=>0,read);
    return()=>{turn=-1;stop()};
  },[editing,seed,projectId]);
  function selectShot(shot:string,fromGraph=false){
    select(shot);
    const row=rows.find(r=>r.shot.id===shot);
    if(row&&same&&ref.current){
      ref.current.pause();ref.current.currentTime=row.start;
      setPlay(p=>({...p,at:row.start}));
    }
    if(!fromGraph)window.dispatchEvent(new CustomEvent('neko-timeline-select',{detail:{id:projectId,shot}}));
  }
  useEffect(()=>{
    function fromGraph(e:Event){
      const d=(e as CustomEvent).detail;
      if(d.id===projectId&&d.shot)selectShot(d.shot,true);
    }
    window.addEventListener('neko-graph-select',fromGraph);
    return()=>window.removeEventListener('neko-graph-select',fromGraph);
  },[projectId,production,same]);
  useEffect(()=>{
    function open(e:Event){
      const {id,at,point}=(e as CustomEvent).detail;
      if(id!==projectId||!Number.isFinite(at))return;
      ref.current?.pause();startAt.current=at;setEntry({point});visit(true);edit(true);
    }
    window.addEventListener('neko-open-cut',open);
    return()=>window.removeEventListener('neko-open-cut',open);
  },[projectId]);
  function toggle(shotId?:string){
    if(!editing){
      ref.current?.pause();
      if(preview&&!shotId){
        startAt.current=reviewAt.current;setEntry({});visit(true);edit(true);return;
      }
      const at=ref.current?.currentTime??0;
      const explicit=shotId||selected;
      const row=explicit?rows.find(r=>r.shot.id===explicit):rows.find(r=>at>=r.start&&at<r.end);
      startAt.current=shotId||!same||row&&(at<row.start||at>=row.end)?row?.start??0:at;
      setEntry({shot:row?.shot.id,path:clip?.path});
      visit(true);
    }
    edit(!editing);
  }
  const {request}=useContext(AssetUse);
  useEffect(()=>{
    if(request?.project===projectId&&!editing)toggle();
  },[request?.token,projectId]);
  useImperativeHandle(editVideo,()=>shotId=>{
    if(!editing&&rows.some(r=>r.shot.id===shotId))toggle(shotId);
  });
  return <section className="edit-monitor"  data-editing={editing}>
    <div className="edit-head studio-card-row">
      <span className="studio-card-icon" aria-hidden="true"><Film size={16}/></span>
      <div className="studio-card-copy"><strong>{ko?'편집':'Edit'}</strong>
        <span>{ko?'편집본을 재생하고 선택한 위치에서 편집을 이어가세요.':'Review your current edit and continue editing at the playhead.'}</span></div>
      <div className="edit-views" role="tablist" aria-label={ko?'편집 화면 선택':'Edit view'}>
        <button type="button" role="tab" aria-selected={!editing} onClick={()=>{if(editing)toggle()}}><Eye size={14} aria-hidden="true"/>{ko?'검토 화면':'Review'}</button>
        <button type="button" role="tab" className="edit-switch" aria-selected={editing} onClick={()=>{if(!editing)toggle()}}><Scissors size={14} aria-hidden="true"/>{ko?'편집 화면':'Editor'}<Maximize2 size={12} aria-hidden="true"/></button>
      </div>
      <div className="studio-card-actions">
        {!editing&&<button type="button" className="studio-btn" aria-pressed={!preview} onClick={()=>{ref.current?.pause();autoCompare.current=false;showPreview(v=>!v)}}>{preview?(ko?'기획안·출력본 비교':'Compare plan & exports'):(ko?'편집본 보기':'Current edit')}</button>}
        {stage&&<span role="status" className="studio-status">{stageText(stage,ko)}</span>}
        {clip&&!preview&&!editing&&<select className="studio-select" aria-label={ko?'편집 버전':'Cut version'} value={picked===clip.path?picked:''} onChange={e=>{select('');setPicked(e.target.value)}}>
          <option value="">{ko?'최신':'Latest'} · {cuts[0].name.match(/-(shorts|reels|tiktok)\.mp4$/)?.[1] || 'v'+cuts.length}</option>
          {cuts.slice(1).map((c,i)=><option key={c.path} value={c.path}>{c.name.match(/-(shorts|reels|tiktok)\.mp4$/)?.[1] || 'v'+(cuts.length-i-1)} · {new Date(c.updatedAt).toLocaleDateString()}</option>)}
        </select>}
        <button type="button" className="studio-btn" onClick={()=>{refresh();if(preview)bump(n=>n+1)}}><RefreshCw size={13} aria-hidden="true"/>{ko?'새로고침':'Refresh'}</button>
        {clip&&!preview&&!editing&&<a className="studio-btn" download={clip.name} href={clip.url}><Download size={13} aria-hidden="true"/>{ko?'MP4 저장':'Download MP4'}</a>}
      </div>
    </div>
    {visited&&<div hidden={!editing}><ManualEditor sessionFiles={sessionFiles} key={projectId} id={projectId} title={title} production={production} onClose={toggle} files={files} refresh={refresh} active={editing} startAt={startAt.current} entry={entry} onPosition={s=>{if(preview)reviewAt.current=s.at;if(ref.current&&Number.isFinite(ref.current.duration)&&Math.abs(ref.current.duration-s.total)<.15)ref.current.currentTime=s.at}}/></div>}
    {preview&&!editing&&<ManualEditor key={'preview:'+projectId+':'+reload} reviewOnly onEmptyReview={()=>{if(autoCompare.current)showPreview(false)}} sessionFiles={sessionFiles} onOpenEditor={()=>toggle()} id={projectId} title={title} files={files} refresh={refresh} active startAt={reviewAt.current} onPosition={s=>{reviewAt.current=s.at}}/>}
    {clip&&!preview&&<div className="edit-screen">
      <SafeArea projectId={projectId} onPlatform={(platform,extra)=>setPrefs({platform,extra})}><video data-cover-source={projectId} onLoadStart={initPreviewVolume} ref={ref} key={clip.url} src={clip.url+'#t=0.05'} playsInline controls preload="metadata"
        onPlay={()=>select('')} onSeeked={e=>{
          if(!same||editing)return;
          const at=e.currentTarget.currentTime;
          select(rows.find(r=>at>=r.start&&at<r.end)?.shot.id??'');
        }} onLoadedMetadata={e=>setPlay({url:clip.url,at:0,length:e.currentTarget.duration})}
        onTimeUpdate={e=>{if(!e.currentTarget.paused)select('');setPlay({url:clip.url,at:e.currentTarget.currentTime,length:e.currentTarget.duration})}}/></SafeArea>
      <div className="edit-list"><strong>{ko?'현재 기획 기준':'Current plan'}</strong>
        {!same&&<p>{ko?'길이가 일치할 때 구간 이동이 가능해요.':'Seeking available for matching durations.'}</p>}
        {rows.map(({shot,number,start,end})=><button key={shot.id} type="button" disabled={!same}
          aria-current={same&&play.at>=start&&play.at<end?'step':undefined}
          onClick={()=>selectShot(shot.id)}>
          <b>{number} · {start}–{end}s</b> {shot.plan.scene}
          <small>{shot.plan.beats.map(b=>b.camera).join(' · ')}</small>
        </button>)}
      </div>
    </div>}
    {!editing&&!preview&&rows.length>0&&<CutTimeline exportUrl={same?clip.url:undefined} production={production} projectId={projectId} files={files}
      media={shotMediaIndex(files)} nodeForShot={new Map(cutShots(production).map(s=>[s.id,s.boardDir]))}
      sources={new Map(bindings.map(c=>[c.id,{clip:c,file:files.find(f=>f.path===c.path)}]))}
      at={same?play.at*1000:0}
      video={same?ref:undefined}
      seek={same?(ms)=>{if(ref.current){
        select(rows.find(r=>ms>=r.start*1000&&ms<r.end*1000)?.shot.id??'');
        ref.current.pause();ref.current.currentTime=ms/1000;
      }}:undefined}
      selectedShotId={selected||(same?rows.find(r=>play.at>=r.start&&play.at<r.end)?.shot.id:undefined)}
      onEditShot={shot=>toggle(shot)} onSelectShot={shot=>selectShot(shot)} />}
    {clip&&!preview&&<MusicDesk key={projectId+clip.url} id={projectId} video={ref} url={clip.url} at={play.url===clip.url?play.at:0} duration={play.url===clip.url?play.length:0} ko={ko}/>}
    {clip&&!preview&&<div className="edit-output-review studio-sub"><div className="studio-sub-head"><strong>{ko?'컷 검수':'Check cut'}</strong><span>{ko?'내보낸 MP4에서 배너·얼굴·글자 가림 위험을 이 기기에서 찾아요.':'Finds banners and covered faces or text in the exported MP4, on this device.'}</span></div><ExportReview key={projectId+clip.url} session={projectId} name={clip.path.split('/').pop()!} prefs={prefs} portrait={!!ref.current&&ref.current.videoHeight>ref.current.videoWidth} seek={t=>{if(ref.current){ref.current.pause();ref.current.currentTime=t}}}/></div>}
  </section>;
}
