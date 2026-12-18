import {ExportSettings,useOutput} from './ExportSettings';
import {adjustedInsets, parseSafePrefs, safeAreaStorageKey, SAFE_PLATFORMS} from './safeArea/safeModel';
import {initPreviewVolume} from './previewVolume';
import {ShortReview} from './ShortReview';
import {stageText,type RenderStage} from './EditMonitor';
import {useRef,useState,useEffect} from 'react';
import {createPortal} from 'react-dom';
import {Clapperboard, X} from 'lucide-react';
import {shotTimeline, type Production} from './production';
import {readCues,validateCues,countIssues} from './captions/captionModel';
import {shotMediaIndex} from './shotGraphMedia';
import {useI18n} from './LocaleContext';
import type {Artifact} from './types';
import type {Transition} from './cut/cutModel';
import {uploadWorkspaceFile,getArtifacts} from './api';
import './cutOutput.css';
import {CaptionLooks,lookKey,readLook} from './captions/CaptionLooks';

type Props={sources?:Map<string,{file?:Artifact;clip:import('./manualModel').Clip}>;production:Production;projectId:string;files:Artifact[];transitions:Transition[];selectedIndex:number};
type Binding={path:string;startMs:number;fit?:boolean;focusX?:number};
export function CutOutput(props:Props) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [open,setOpen]=useState(false);
  const ko=useI18n().locale==='ko';
  return <><button type="button" className="cut-launch" onClick={()=>{setOpen(true);dialog.current?.showModal()}}>
    <Clapperboard size={14}/>{ko?'미리보기 · 내보내기':'Preview & export'}</button>
    {createPortal(<dialog ref={dialog} className="cut-dialog" onClose={()=>setOpen(false)}>
      {open&&<Output {...props} close={()=>dialog.current?.close()}/>}
    </dialog>,document.body)}</>;
}
function Output({sources,production,projectId,files,transitions,selectedIndex,close}:Props&{close:()=>void}) {
  const ko=useI18n().locale==='ko';
  const tx=(en:string,kr:string)=>ko?kr:en;
  const work=production.scenes[0].id;
  const key='neko-studio.sources.v1.'+encodeURIComponent(projectId)+'.'+work;
  const appearance=lookKey(projectId,work);
  const [look,setLook]=useState(()=>readLook(appearance));
  const [links,setLinks]=useState<Record<string,Binding>>(()=>{
    const inherited:Record<string,Binding>={};
    sources?.forEach(({file,clip},id)=>{
      if(file?.path.startsWith('uploads/'))inherited[id]={path:file.path,startMs:clip.startMs,fit:clip.fit,focusX:clip.focusX};
    });
    try{return {...inherited,...JSON.parse(localStorage.getItem(key)||'{}')}}catch{return inherited}
  });
  const [pool,setPool]=useState(files);
  const [track,setTrack]=useState(()=>localStorage.getItem(key+'.music')||'');
  const [offset,setOffset]=useState(()=>Number(localStorage.getItem(key+'.start'))||0);
  const [normalize,setNormalize]=useState(false);
  const [layout,setLayout]=useState(()=>parseSafePrefs(localStorage.getItem(safeAreaStorageKey(projectId))));
  const [output,configure]=useOutput(projectId);
  const [portrait,setPortrait]=useState(true);
  const [stage,setStage]=useState<RenderStage>();
  useEffect(()=>{
    const update=(e:Event)=>{const d=(e as CustomEvent).detail;if(d.id===projectId)setStage(d.stage??undefined)};
    window.addEventListener('studio-render',update);
    return ()=>window.removeEventListener('studio-render',update);
  },[projectId]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [result,setResult]=useState<{url:string;name:string}>();
  const media=shotMediaIndex(pool);
  const timeline=shotTimeline(production);
  const cues=readCues(window.localStorage,projectId,work);
  const available=pool.filter(f=>f.path.startsWith('uploads/')&&/\.(webp|png|jpe?g|mp4|m4v|mov|webm)$/i.test(f.name));
  const rows=timeline.map(({shot,sceneIndex,shotIndex,number})=>{
    const m=media.get('production/vimax/scene_'+sceneIndex+'/shots/'+shotIndex);
    const native=m?.clip||m?.first||m?.last;
    const link=links[shot.id];
    const source=link?.path?available.find(f=>f.path===link.path):native;
    return {id:shot.id,number,native,source,startMs:link?.startMs||0,durationMs:Math.round(shot.plan.duration*1000),
      cues:cues.filter(c=>c.shotId===shot.id)};
  });
  function bind(id:string,path:string,startMs=0,framing:Partial<Binding>={}){
    const next={...links,[id]:{...links[id],path,startMs,...framing}};
    setLinks(next);setResult(undefined);
    try{localStorage.setItem(key,JSON.stringify(next))}catch{setError(tx('Only saved until close','닫기 전까지만 유지됩니다'))}
  }
  async function upload(file:File) {
    setBusy(true);setError('');
    try{const {file:stored}=await uploadWorkspaceFile(projectId,file);
      setPool((await getArtifacts(projectId)).artifacts);
      bind(rows[selectedIndex].id,stored.path);
    }catch(e){setError(String(e))}finally{setBusy(false)}
  }
  const from=Math.max(0,Math.min(selectedIndex,rows.length-2));
  const pair=rows.slice(from,from+2);
  async function render(preview:boolean){
    const chosen=preview?pair:rows;
    const errors=countIssues(validateCues(cues,rows.map(r=>({id:r.id,label:String(r.number),seconds:r.durationMs/1000}))));
    if(errors.errors||chosen.some(r=>r.cues.some(c=>c.endMs>r.durationMs))){
      setError(tx('Fix caption timing or text before rendering.','자막 시간과 내용을 먼저 확인해 주세요.'));return;
    }
    setBusy(true);setError('');setResult(undefined);
    try{
      const response=await fetch('/api/cut',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        sessionId:projectId,portrait,preview,look:{...look,output,safe:portrait&&layout.platform!=="off"?adjustedInsets(layout.platform,layout.extra):undefined},normalize,
        music:track?{path:track,startMs:Math.round(offset*1000)+(preview?rows.slice(0,from).reduce((t,r,i)=>t+r.durationMs-transitions[i].durationMs,0):0)}:undefined,
        transitions:preview?transitions.slice(from,from+1):transitions,
        shots:chosen.map(r=>({path:r.source?.path,startMs:r.startMs,durationMs:r.durationMs,cues:r.cues,fit:links[r.id]?.fit??true,focusX:links[r.id]?.focusX??0.5}))})});
      const data=await response.json();
      if(!response.ok)throw Error(data.error);
      setResult(data);
    }catch(e){setError(String(e))}finally{setBusy(false)}
  }
  return <section>
    <header><strong>{production.title}</strong><button className="icon-button" aria-label={tx('Close','닫기')} onClick={close}><X size={17}/></button></header>
    <div className="cut-layout">
      <div className="cut-screen">{result?<video onLoadStart={initPreviewVolume} key={result.url} src={result.url} controls playsInline/>:
        rows[selectedIndex]?.source?.kind==='video'?<video onLoadStart={initPreviewVolume} src={rows[selectedIndex].source?.url} controls playsInline/>:
        rows[selectedIndex]?.source?<img alt="" src={rows[selectedIndex].source?.url}/>:tx('Select media for this shot','이 샷에 미디어를 연결하세요')}</div>
      <fieldset disabled={busy}>
        <strong>{result?tx('Rendered version','렌더링 결과'):tx('Source clip','원본 클립')} · {cues.length} {tx('captions','자막')}</strong>
        <p>{tx('Sources & in points · saved in this browser. Still images hold for the shot duration.','소스와 시작점은 이 브라우저에 저장돼요. 이미지는 샷 길이만큼 유지돼요.')}</p>
        <div hidden={!portrait}><ShortReview key={key} storageKey={key+'.review'} idea={production.idea} rows={rows} overlaps={transitions.map(t=>t.durationMs)}/></div>
        <CaptionLooks storageKey={appearance} sample={cues[0]?.text} onChange={v=>{setLook(v);setResult(undefined)}}/>
        <div className="cut-sources">{rows.map(r=><div key={r.id} data-active={r.number===selectedIndex+1}>
          <b>{String(r.number).padStart(2,'0')}</b>
          <select aria-label={'Shot '+r.number} value={links[r.id]?.path||''} onChange={e=>bind(r.id,e.target.value)}>
            <option value="">{r.native?.name||tx('Missing source','소스 없음')}</option>
            {available.map(f=><option key={f.path} value={f.path}>{f.name}</option>)}
          </select>
          <input aria-label={tx('In point (seconds)','시작점(초)')+' '+r.number} type="number" min={0} step={0.1} disabled={r.source?.kind!=='video'} value={r.startMs/1000} onChange={e=>bind(r.id,links[r.id]?.path||'',Math.max(0,Math.round(Number(e.target.value)*1000)))}/>s
          <select style={{gridColumn:'2/5'}} aria-label={tx('Framing','구도')+' '+r.number}
            value={links[r.id]?.fit===false?String(links[r.id]?.focusX??.5):'fit'}
            onChange={e=>bind(r.id,links[r.id]?.path||'',r.startMs,{fit:e.target.value==='fit',focusX:Number(e.target.value)||0})}>
            <option value="fit">{tx('Fit · keep whole frame','전체 보존 · 가운데 배치')}</option>
            {[0,.25,.5,.75,1].map(x=><option key={x} value={x}>{tx('Fill · focus','채우기 · 초점')} {x*100}%</option>)}
          </select>
        </div>)}</div>
        <label>{tx('Import to shot','샷에 가져오기')} {selectedIndex+1}<input type="file" accept=".jpg,.jpeg,.webp,.png,.mp4,.mov,.webm,.m4v" onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file)}}/></label>
        <label>{tx('Level','음량')}
          <select value={normalize?'match':'original'} onChange={e=>{setNormalize(e.target.value==='match');setResult(undefined)}}>
            <option value="original">{tx('Original level','원본 음량 유지')}</option>
            <option value="match">{tx('Match loudness · −15 LUFS','음량 맞추기 · −15 LUFS')}</option>
          </select>
        </label>
        <label>{tx('Audio track' ,'오디오 트랙')}
          <select value={track} onChange={e=>{setTrack(e.target.value);setResult(undefined);localStorage.setItem(key+'.music',e.target.value)}}>
            <option value="">{tx('Clip mix','샷별 오디오')}</option>
            {available.filter(f=>/\.(mp4|mov)$/i.test(f.name)).map(f=><option key={f.path} value={f.path}>{f.name}</option>)}
          </select>
        </label>
        {track&&<label>{tx('Music start (s)','원곡 시작점(초)')}<input type="number" min="0" step=".01" value={offset} onChange={e=>{setOffset(Number(e.target.value));setResult(undefined);localStorage.setItem(key+'.start',e.target.value)}}/></label>}
        {portrait&&<label>{tx('Caption safe area','자막 안전영역')}<select value={layout.platform} onChange={e=>{const platform=SAFE_PLATFORMS.find(p=>p===e.target.value);if(platform){setLayout({...layout,platform});setResult(undefined)}}}>
          {SAFE_PLATFORMS.map(p=><option key={p} value={p}>{p==='off'?tx('Off','끄기'):p+' +'+Math.round(layout.extra*100)+'%'}</option>)}
        </select></label>}
        <ExportSettings output={output} onChange={v=>{configure(v);setResult(undefined)}} ko={ko} portrait={portrait} busy={busy}/>
        <select aria-label={tx('Format','비율')} value={portrait?'9:16':'16:9'} onChange={e=>{setPortrait(e.target.value==='9:16');setResult(undefined)}}><option>9:16</option><option>16:9</option></select>
        <button disabled={pair.some(r=>!r.source)} onClick={()=>void render(true)}>{tx('Preview','미리보기')} {pair.map(r=>r.number).join(' → ')}</button>
        <button className="cut-launch" disabled={rows.some(r=>!r.source)} onClick={()=>void render(false)}>{tx('Render MP4','MP4 만들기')} · {output.resolution}p</button>
        {busy&&<p role="status">{stage?stageText(stage,ko):tx('Processing locally…','로컬 처리 중…')}</p>}
        {error&&<p role="alert">{error}</p>}
        {result&&<a download={result.name} href={result.url}>{tx('Download MP4','MP4 다운로드')}</a>}
      </fieldset>
    </div>
  </section>;
}
