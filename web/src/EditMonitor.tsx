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
import {useRef,useState,useEffect} from 'react';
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
export function EditMonitor({projectId,files,production,stage,refresh}:{projectId:string;files:Artifact[];production:Production;stage?:RenderStage;refresh:()=>void}){
  const ko=useI18n().locale==='ko';
  const [prefs,setPrefs]=useState(DEFAULT_SAFE_PREFS);
  const cuts=files.filter(f=>f.kind==='video'&&/^exports\/cut-[\w-]+\.mp4$/.test(f.path)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  const [picked,setPicked]=useState('');
  const clip=cuts.find(c=>c.path===picked)||cuts[0];
  const ref=useRef<HTMLVideoElement>(null);
  const [play,setPlay]=useState({url:'',at:0,length:0});
  const rows=shotTimeline(production);
  const same=clip&&play.url===clip.url&&Math.abs(play.length-(rows.at(-1)?.end??0))<.15;
  const [editing,edit]=useState(false);
  const [visited,visit]=useState(false);
  const startAt=useRef(0);
  const [selected,select]=useState('');
  const [bindings,bind]=useState<Clip[]>([]);
  const seed=files.find(f=>f.path==='production/manual-edit.json')?.url;
  useEffect(()=>{
    if(editing)return;
    let ignore=false;
    (async()=>{
      const raw=localStorage.getItem('neko.manual.v1.'+projectId);
      const data=raw?JSON.parse(raw):seed?await fetch(seed).then(r=>r.json()):null;
      if(!ignore)bind(Array.isArray(data?.clips)?data.clips:[]);
    })().catch(()=>{if(!ignore)bind([])});
    return()=>{ignore=true};
  },[editing,seed,projectId]);
  function selectShot(shot:string,fromGraph=false){
    select(shot);
    const row=rows.find(r=>r.shot.id===shot);
    if(row&&same&&ref.current)ref.current.currentTime=row.start;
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
      const {id,at}=(e as CustomEvent).detail;
      if(id!==projectId||!Number.isFinite(at))return;
      ref.current?.pause();startAt.current=at;visit(true);edit(true);
    }
    window.addEventListener('neko-open-cut',open);
    return()=>window.removeEventListener('neko-open-cut',open);
  },[projectId]);
  function toggle(){
    if(!editing){
      ref.current?.pause();
      startAt.current=ref.current?.currentTime||0;
      visit(true);
    }
    edit(!editing);
  }
  return <section className="edit-monitor" data-editing={editing}>
    <div className="edit-head"><strong>{ko?'편집 결과':'Edit review'}</strong>
      <button type="button" className="edit-switch" aria-pressed={editing} onClick={toggle}>{editing?(ko?'수정 마치기':'Done editing'):(ko?'수정':'Edit')}</button>
      {stage&&<span role="status">{stageText(stage,ko)}</span>}
      {clip&&!editing&&<select aria-label={ko?'편집 버전':'Cut version'} value={picked===clip.path?picked:''} onChange={e=>setPicked(e.target.value)}>
        <option value="">{ko?'최신':'Latest'} · {cuts[0].name.match(/-(shorts|reels|tiktok)\.mp4$/)?.[1] || 'v'+cuts.length}</option>
        {cuts.slice(1).map((c,i)=><option key={c.path} value={c.path}>{c.name.match(/-(shorts|reels|tiktok)\.mp4$/)?.[1] || 'v'+(cuts.length-i-1)} · {new Date(c.updatedAt).toLocaleDateString()}</option>)}
      </select>}
      <button type="button" onClick={refresh}>{ko?'새로고침':'Refresh'}</button>
      {clip&&!editing&&<a download={clip.name} href={clip.url}>{ko?'MP4 저장':'Download MP4'}</a>}
    </div>
    {visited&&<div hidden={!editing}><ManualEditor key={projectId} id={projectId} files={files} refresh={refresh} active={editing} startAt={startAt.current} onPosition={s=>{if(ref.current&&Number.isFinite(ref.current.duration)&&Math.abs(ref.current.duration-s.total)<.15)ref.current.currentTime=s.at}}/></div>}
    {clip&&<div className="edit-screen">
      <SafeArea projectId={projectId} onPlatform={(platform,extra)=>setPrefs({platform,extra})}><video onLoadStart={initPreviewVolume} ref={ref} key={clip.url} src={clip.url+'#t=0.05'} playsInline controls preload="metadata"
        onLoadedMetadata={e=>setPlay({url:clip.url,at:0,length:e.currentTarget.duration})}
        onTimeUpdate={e=>setPlay({url:clip.url,at:e.currentTarget.currentTime,length:e.currentTarget.duration})}/></SafeArea>
      <div className="edit-list"><strong>{ko?'현재 기획 기준':'Current plan'}</strong>
        {!same&&<p>{ko?'길이가 일치할 때 구간 이동이 가능해요.':'Seeking available for matching durations.'}</p>}
        {rows.map(({shot,number,start,end})=><button key={shot.id} type="button" disabled={!same}
          aria-current={same&&play.at>=start&&play.at<end?'step':undefined}
          onClick={()=>{if(ref.current)ref.current.currentTime=start}}>
          <b>{number} · {start}–{end}s</b> {shot.plan.scene}
          <small>{shot.plan.beats.map(b=>b.camera).join(' · ')}</small>
        </button>)}
      </div>
    </div>}
    {!editing&&rows.length>0&&<CutTimeline exportUrl={same?clip.url:undefined} production={production} projectId={projectId} files={files}
      media={shotMediaIndex(files)} nodeForShot={new Map(cutShots(production).map(s=>[s.id,s.boardDir]))}
      sources={new Map(bindings.map(c=>[c.id,{clip:c,file:files.find(f=>f.path===c.path)}]))}
      at={same?play.at*1000:0}
      video={same?ref:undefined}
      seek={same?(ms)=>{if(ref.current){ref.current.pause();ref.current.currentTime=ms/1000}}:undefined}
      selectedShotId={same?rows.find(r=>play.at>=r.start&&play.at<r.end)?.shot.id:selected}
      onSelectShot={shot=>selectShot(shot)} />}
    {clip&&<MusicDesk key={projectId+clip.url} id={projectId} video={ref} url={clip.url} at={play.url===clip.url?play.at:0} duration={play.url===clip.url?play.length:0} ko={ko}/>}
    {clip&&<div className="edit-output-review"><ExportReview key={projectId+clip.url} session={projectId} name={clip.path.split('/').pop()!} prefs={prefs} portrait={!!ref.current&&ref.current.videoHeight>ref.current.videoWidth} seek={t=>{if(ref.current){ref.current.pause();ref.current.currentTime=t}}}/></div>}
  </section>;
}
