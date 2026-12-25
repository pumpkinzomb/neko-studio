import {RenderRange,rangeText,type RangeProps} from './RenderRange';
import {frameRates,type OutputSettings} from './outputSettings';
import {useClipPosters} from './useClipPosters';
import {SplitPreview} from './SplitPreview';
import {type EffectProps,EffectButtons,captionStyle,pasteCaption} from './EffectClipboard';
import {useMarkers} from './MarkerBar';
import {recipes,recipeOf,styleCue} from '../cueDirection.mjs';
import {correctedCue} from '../timeline.mjs';
import {RangeInput} from './TextSelection';
import {typeStyle,TypePanel} from './Typography';
import type {ImportSource} from './sourceLength';
import {trackView,applyTrackView} from './independentTracks';
import {TrackHeader} from './TrackHeader';
import {useTrackSize} from './TrackRowHandles';
import {VisibleWave} from './VisibleWave';
import {SubtitleImport} from './SubtitleImport';
import {useTrim} from './TrimHandles';
import {useLaneMenu,type LaneProps} from './LaneMenu';
import {useZoom,Zoom,frameStep} from './TimelineZoom';
import {zoomStep} from './timelineKeys';
import {usePlayheadScrub,useTimelineKeys} from './usePlayheadScrub';
import {cutBoundaries} from './playheadEdit';
import {usePointerReorder} from './usePointerReorder';
import {ruler,readScale,type Scale} from './timelineRuler';
import {direct,defaultDirection,type Direction,checkText} from './captionDirection';
import {useEffect,useMemo,useState,useRef} from 'react';
import type {MusicMap} from './musicMap';
import {analyzeInBackground} from './audioAnalysis';
import {arrangement,type Clip,type Fx} from './manualModel';
import type {Artifact} from './types';
export function TrackStack({region,setRegion,dropLayer,onMaps,insertion,setFps,energyByUrl,ripple,toggleRipple,importSource,project,fps,pause,draft,commit,busy,clips,assets,at,selected,jump,move,ko,openCaptions}:LaneProps & RangeProps & {dropLayer:(e:React.DragEvent,lane:number,ms:number)=>void;onMaps:(maps:Record<string,MusicMap|null>)=>void;insertion?:number;setFps:(fps:OutputSettings["fps"])=>void;energyByUrl:{current:Record<string,MusicMap|null>};ripple:boolean;toggleRipple:()=>void;importSource:ImportSource;project:string;fps:number;pause:()=>void;clips:Clip[];assets:Artifact[];at:number;selected:number;openCaptions?:()=>void;jump:(n:number)=>void;move:(i:number,j:number)=>void;ko:boolean}){
 const layers=useMemo(()=>trackView(draft),[draft]);
 const saveLayers:LaneProps['commit']=(view,ms)=>commit(applyTrackView(draft,view),ms);
 const trim=useTrim({fps,draft,commit,busy,ko,at,pause,layers,saveLayers});
 const [maps,set]=useState<Record<string,MusicMap|null>>({});
 useEffect(()=>{energyByUrl.current=maps;onMaps(maps);return()=>{energyByUrl.current={}}},[maps,energyByUrl,onMaps]);
 const scroll=useRef<HTMLDivElement>(null);
 const byPath=useMemo(()=>new Map(assets.map(f=>[f.path,f])),[assets]);
 const sources=useMemo(()=>{
   const paths=new Set([...(draft.overlays??[]).map(v=>v.path),...clips.map(c=>c.path)]);
   return JSON.stringify([...new Set(Array.from(paths,path=>{
     const file=byPath.get(path);
     return file&&file.kind!=='image'&&file.size<=240*1024*1024?file.url:undefined;
   }).filter(Boolean))]);
 },[draft.overlays,clips,byPath]);
 useEffect(()=>{
  const abort=new AbortController();
  (async()=>{for(const url of JSON.parse(sources) as string[]){
   if(abort.signal.aborted)return;if(url in maps)continue;
   try{
    const r=await fetch(url,{signal:abort.signal});if(!r.ok||Number(r.headers.get('content-length'))>240*1024*1024){await r.body?.cancel();throw Error()}
    const buf=await new OfflineAudioContext(1,1,48000).decodeAudioData(await r.arrayBuffer());
    if(abort.signal.aborted)return;if(buf.duration>600)throw Error();
    // Detect signals in either stereo channel, without cancelling opposite phases.
    const samples=buf.getChannelData(0);
    for(let ch=1;ch<buf.numberOfChannels;ch++){
      const other=buf.getChannelData(ch);
      for(let i=0;i<samples.length;i++)if(Math.abs(other[i])>Math.abs(samples[i]))samples[i]=other[i];
    }
    const map=await analyzeInBackground(samples,buf.sampleRate,abort.signal);
    set(prev=>({...prev,[url]:map}));
   }catch{if(!abort.signal.aborted)set(prev=>({...prev,[url]:null}))}
  }})();
  return()=>abort.abort()
 },[sources]);
 const {starts,transitions,total:mainEnd}=useMemo(()=>arrangement(clips),[clips]);
 const total=layers.clips[0].durationMs;
 const {zoom,width,set:scaleZoom}=useZoom(scroll,at,total);
 const posters=useClipPosters(clips,assets,selected,scroll,starts,total,zoom,width);
 function clipWave(path:string,sourceMs:number,durationMs:number,muted=true,rate=1,gain=100){
   const file=byPath.get(path);
   const url=file?.kind!=='image'?file?.url:undefined;
   const map=url?maps[url]:null;
   return map?<VisibleWave map={map} sourceMs={sourceMs} span={durationMs*rate} gain={gain} muted={muted} ko={ko}/>:null;
 }
 const lane=useLaneMenu({dropLayer,importSource,fps,clipWave,snap:trim.snap,handles:trim.handles,draft:layers,main:draft,commit:saveLayers,busy,ko,assets,at,jump});
 const fxRows=useMemo(()=>['text',...(['image','sound'] as const).filter(r=>clips.some(c=>c.fx?.some(f=>(f.kind==='image'||f.kind==='badge')===(r==='image'))))],[clips]);
 const {gridTemplateRows,handles,collapsed,toggle,reset}=useTrackSize(project,lane.list,ko,fxRows);
 const marks=useMarkers({draft,at,total,ko,commit,jump,pause,busy,fps});
 const scaleKey='neko.ruler.'+project;
 const [scale,setScale]=useState(()=>readScale(scaleKey));
 function configure(p:Partial<Scale>){
   const next={...scale,...p};setScale(next);
   try{localStorage.setItem(scaleKey,JSON.stringify(next))}catch{}
 }
 const ticks=useMemo(()=>ruler(total,Math.max(1,width)*zoom/Math.max(1,total),fps,scale),[total,width,zoom,fps,scale]);
 // Shared playhead scrub (snaps to cuts and markers; Alt bypasses) and +/- zoom keys.
 const lanesRef=useRef<HTMLDivElement>(null);
 const scrubPoints=useMemo(()=>[...cutBoundaries(draft,total),...(draft.markers??[]).map(m=>m.at)],[draft,total]);
 const {scrub,bind}=usePlayheadScrub({total,fps,points:scrubPoints,seek:ms=>jump(ms),onStart:pause});
 const scrubbers=bind(()=>lanesRef.current?.getBoundingClientRect());
 const playhead=scrub?.ms??at;
 // Reorder main clips with any pointer (mouse, trackpad, pen, touch long-press); commits through move().
 const mainLane=useRef<HTMLDivElement>(null);
 const reorder=usePointerReorder({axis:'x',container:mainLane,scroller:()=>scroll.current,disabled:busy,onMove:move,onStart:pause});
 useTimelineKeys(()=>scroll.current?.closest('.manual'),true,{zoom:({dir})=>scaleZoom(zoomStep(zoom,dir))});
 function locate(el:HTMLElement,x:number){
   const r=el.getBoundingClientRect();
   jump(frameStep((x-r.left)*total/r.width,0,total,fps))
 }
 const pct=(n:number)=>100*n/Math.max(1,total)+'%';
 const waves=useMemo(()=>clips.map(c=>{
   const url=byPath.get(c.path)?.url;
   const map=url?maps[url]:null;
   if(!map)return map===null?'—':'…';
   return <VisibleWave map={map} sourceMs={c.startMs} span={c.durationMs*(c.rate??1)} muted={!!c.muted} gain={c.gain} ko={ko} beats/>;
 }),[maps,clips,ko,byPath]);
 return <section className="mx" onContextMenu={e=>lane.show(e)} tabIndex={0} aria-label={ko?'타임라인':'Timeline'} onKeyDown={e=>{
   if(e.defaultPrevented||e.nativeEvent.isComposing||(e.target as Element).closest('input,textarea,select,[contenteditable=true],dialog'))return;
   if(e.code==='KeyM'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.repeat){e.preventDefault();marks.add();return}
   // Arrows, Space, J/K/L and the rest come from the editor-wide keys in ManualEditor (timelineKeys.ts).
 }}>
 <div className="mx-tools"><Zoom zoom={zoom} set={scaleZoom} ko={ko}/>
 <SubtitleImport {...{ko,draft,commit,busy,selected,pause}}/>
 <SplitPreview {...{ko,draft,commit,busy,selected,pause}} energy={maps[assets.find(f=>f.path===clips[selected]?.path)?.url??'']?.energy}/>
 <button aria-label={ko?'이전 프레임':'Previous frame'} onClick={()=>jump(frameStep(at,-1,total,fps))}>−1f</button>
 <button aria-label={ko?'다음 프레임':'Next frame'} onClick={()=>jump(frameStep(at,1,total,fps))}>+1f</button>
 <button disabled={busy} onClick={e=>lane.show(e)}>{ko?'트랙':'Tracks'} ▾</button>
 <button type="button" aria-pressed={ripple} className={ripple?'ripple-on':''} disabled={busy} onClick={toggleRipple}
   title={ko?'메인 컷을 자르거나 삭제할 때 뒤쪽 마커와 잠기지 않은 레이어도 이동':'Move later markers and unlocked layers on main trim or deletion'}>{ko?'리플':'Ripple'} {ripple?'ON':'OFF'}</button>
 {marks.controls}{trim.toggle}{trim.feedback}
 {lane.popup}{lane.notice&&<span className="lane-notice" role="status">{lane.notice}</span>}
 {scale.mode==='beats'&&<>
 <label>BPM <input type="number" style={{width:63}} min={20} max={400} step={0.1} defaultValue={scale.bpm} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}} onBlur={e=>{
  const bpm=e.currentTarget.valueAsNumber;
  if(bpm>=20&&bpm<=400)configure({bpm});else e.currentTarget.value=String(scale.bpm);
 }}/></label>
 <select aria-label={ko?'마디당 박 수':'Beats per bar'} value={scale.meter} onChange={e=>configure({meter:+e.target.value})}>{[2,3,4,6,8].map(n=><option key={n} value={n}>{n}{ko?'박':' beats'}</option>)}</select>
 <button type="button" onClick={()=>configure({zero:Math.round(at)})}>{ko?'여기를 첫 박으로':'Set beat one'}</button>
 {scale.zero!==0&&<button type="button" onClick={()=>configure({zero:0})}>{ko?'첫 박 초기화':'Reset beat one'}</button>}
 </>}
 <label className="nle-fps"><span>{Math.round(at*fps/1000)}f</span>
  <select aria-label={ko?'타임라인 및 내보내기 FPS':'Timeline and export FPS'} value={fps} disabled={busy} onChange={e=>setFps(+e.target.value as OutputSettings['fps'])}>
    {frameRates.map(rate=><option key={rate} value={rate}>{rate} fps</option>)}
  </select></label></div>
 <div className="mx-label" style={{gridTemplateRows}}><button className="range-reset" type="button" disabled={busy} title={region?rangeText(region,fps):ko?'현재 클립으로 지정':'Set to current clip'} onClick={()=>{
  if(region)return setRegion();
  const startFrame=Math.round(starts[selected]*fps/1000);
  setRegion({startFrame,endFrame:Math.max(startFrame+1,Math.round((starts[selected]+clips[selected].durationMs)*fps/1000))});
 }}>{region?(ko?'전체로 초기화 ×':'Clear range ×'):(ko?'현재 클립':'Use clip')}</button><select aria-label={ko?'눈금 단위':'Ruler units'} style={{fontSize:11,padding:'0 2px',minWidth:0,width:'100%',height:'100%'}} value={scale.mode} onChange={e=>configure({mode:e.target.value as Scale['mode']})}>
 <option value="seconds">{ko?'초':'Seconds'}</option><option value="tc">{ko?'시간코드':'Timecode'}</option>
 <option value="frames">{ko?'프레임':'Frames'}</option><option value="beats">{ko?'마디·박자':'Bars/Beats'}</option></select>
 {lane.labels}
 {['v1',...fxRows,'audio'].map(id=>{
   const name=id==='v1'?(ko?'비디오 1':'Video 1'):id==='text'?(ko?'텍스트 1':'Text 1'):id==='image'?(ko?'그래픽':'Graphics'):id==='sound'?(ko?'효과음':'SFX'):(ko?'오디오 1':'Audio 1');
   return <TrackHeader key={id} id={id} name={name} ko={ko} folded={collapsed.has(id)} toggle={()=>toggle(id)} reset={()=>reset(id)}/>;
 })}</div>
 <div className="mx-scroll" ref={scroll}><div ref={lanesRef} className={'mx-lanes'+(scrub?' tl-scrubbing':'')} style={{width:zoom*100+'%',gridTemplateRows}} onContextMenu={e=>lane.show(e,undefined,undefined,lane.msAt(e.currentTarget,e.clientX))} onClick={e=>locate(e.currentTarget,e.clientX)}>
 <RenderRange {...{region,setRegion,ko,busy,pause,fps}} count={Math.max(1,Math.round(total*fps/1000))}/>
 <div className="mx-ruler tl-touch"  {...scrubbers}>
 {ticks.map(({ms,text})=><small key={ms} style={{left:pct(ms)}}>{text}</small>)}{marks.pins}</div>
 {lane.rows}
 <div className={'main-lane'+(reorder.drag?' reorder-dragging':'')} ref={mainLane}>{insertion!=null&&<i className="nle-insertion" style={{left:pct(starts[insertion]??mainEnd)}}/>}{clips.map((c,i)=><button key={c.id} {...reorder.bind(i)} aria-pressed={selected===i} title={c.name+' · '+(c.durationMs/1000).toFixed(2)+'s'} onDrop={e=>{const a=e.dataTransfer.getData('scene');if(a)move(+a,i)}} onClick={e=>{
   e.stopPropagation();
   const rect=e.currentTarget.getBoundingClientRect();
   const span=c.durationMs-(transitions[i]?.durationMs||0);
   const ratio=e.detail&&rect.width?(e.clientX-rect.left)/rect.width:0;
   const at=ratio>0&&ratio<1?frameStep(starts[i]+span*ratio,0,total,fps):starts[i];
   jump(Math.max(starts[i],Math.min(at,starts[i]+span-1)));
 }} style={{left:pct(starts[i]),width:pct(c.durationMs-(transitions[i]?.durationMs||0)),transform:reorder.drag?.from===i?'translateX('+reorder.drag.offset+'px)':undefined}}>{!collapsed.has('v1')&&posters[c.id]&&<img className="clip-poster" draggable={false} src={posters[c.id]} alt=""/>}<b className="clip-name">{i+1} {c.name}{transitions[i]?.durationMs?' ◇':''}</b>{clipWave(c.path,c.startMs,c.durationMs-(transitions[i]?.durationMs||0),!!c.muted,c.rate,c.gain)}</button>)}{trim.handles(1)}{reorder.drag&&<span className="reorder-indicator" data-axis="x" data-noop={reorder.drag.noop||undefined} style={{left:reorder.drag.indicator}}/>}</div>
 {fxRows.map(row=><div key={row} className={"lane-"+row}>{clips.flatMap((c,i)=>{
 const blocks=row==='text'?c.cues.map(q=>({start:q.startMs,end:q.endMs,label:q.text})):(c.fx||[]).filter(f=>(f.kind==='image'||f.kind==='badge')===(row==='image')).map(f=>({start:f.at,end:f.at+f.duration,label:f.label|| (f.kind==='image'?f.path?.split('/').pop():f.kind)}));
 return blocks.map((q,j)=><button key={c.id+j} title={q.label} onClick={e=>{e.stopPropagation();jump(starts[i]+q.start);if(row==='text')openCaptions?.()}} style={{left:pct(starts[i]+q.start),width:pct(Math.min(q.end,c.durationMs)-q.start)}}>{q.label}</button>)})}</div>)}
 <div title={ko?'원본 파형 · 금색은 강세 추정':'Source waveform · gold = estimated accents'}>{clips.map((c,i)=><span key={c.id} style={{left:pct(starts[i]),width:pct(c.durationMs)}}>{!collapsed.has('audio')&&waves[i]}</span>)}</div>
 <i style={{left:pct(playhead)}}/><span className="tl-grip" role="slider" tabIndex={0} data-snapped={!!scrub?.snapped} style={{left:pct(playhead)}}
   aria-label={ko?'재생 위치':'Playhead'} aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(playhead)}
   aria-valuetext={Math.round(playhead*fps/1000)+'f'} {...scrubbers}/>{trim.guide}</div></div>{handles}</section>
}
export function Layers({effects,c,update,time,ko,assets,previewCue,checks}:EffectProps & {previewCue?:(ms:number)=>void;checks?:{count:number;next:()=>{clip_id:string;cue_index:number}|undefined};c:Clip;update:(x:Partial<Clip>)=>void;time:number;ko:boolean;assets:Artifact[]}){
 const t=(a:string,b:string)=>ko?a:b;
 function styleAt(i:number,patch:Partial<Direction>){
   update({cues:c.cues.map((x,j)=>i===j?direct(patch.placement?{...x,point:undefined}:x,{...(x.direction??defaultDirection),...patch},'user'):x)});
 }
 const fx=c.fx||[],at=Math.max(0,Math.min(c.durationMs-100,Math.round(time)));
 const add=(kind:Fx['kind'],path?:string)=>update({fx:[...fx,{kind,path,at,duration:Math.min(c.durationMs-at,kind==='image'?1800:350),position:'center'}]});
 const [label,setLabel]=useState('');
 const images=assets.filter(f=>f.kind==='image'&&(f.path.startsWith('uploads/')||f.path.startsWith('local/')));
 const same=(q:Clip['cues'][number],next:Clip['cues'][number])=>correctedCue(q,next);
 // The next caption can be in another clip. Its card goes under the button once that clip is drawn and laid out;
 // from the top, as a card can be taller than the panel.
 const list=useRef<HTMLElement>(null),goal=useRef<{clip_id:string;cue_index:number}>(undefined),settled=useRef<number>(undefined);
 useEffect(()=>{
   const q=goal.current;
   if(!q||q.clip_id!==c.id)return;
   goal.current=undefined;
   requestAnimationFrame(()=>list.current?.querySelectorAll('.cue-card')[q.cue_index]?.scrollIntoView({block:'start'}));
 });
 // The button that clears a mark goes away with it. Focus moves on to the next caption, or to this one's words.
 useEffect(()=>{
   const i=settled.current;
   if(i===undefined)return;
   settled.current=undefined;
   const to=list.current?.querySelector('.cue-next')??list.current?.querySelectorAll('.cue-card')[i]?.querySelector('textarea');
   (to as HTMLElement|null|undefined)?.focus();
 });
 const [,redraw]=useState(0);
 return <section className="mx-props" ref={list}>
 {!!checks?.count&&<button type="button" className="cue-next" onClick={()=>{goal.current=checks.next()||undefined;redraw(n=>n+1)}}>{t('살펴볼 자막 '+checks.count+'개 · 다음 보기',checks.count+(checks.count===1?' unsure caption':' unsure captions')+' · Next')}</button>}
 {c.cues.map((q,i)=><div className="cue-card" key={i} data-current={time>=q.startMs&&time<q.endMs||undefined}>
 <header><strong>{t('자막 ','Caption ')}{i+1}</strong>
 <small>{((q.endMs-q.startMs)/1000).toFixed(3)} s</small>
 <button type="button" aria-label={t('자막 삭제 ','Delete caption ')+(i+1)} onClick={()=>update({cues:c.cues.filter(x=>x!==q)})}>×</button></header>
 {q.check&&<div className="cue-treatment"><small className="cue-doubt" title={[checkText(q.check,ko),q.check.note,q.check.heard&&t('들린 말','Heard')+': '+q.check.heard].filter(Boolean).join(' · ')}>
  <span data-state="recheck">{checkText(q.check,ko)}</span>{q.check.note&&' · '+q.check.note}{q.check.heard&&' · '+t('들린 말','Heard')+': '+q.check.heard}</small>
 <button type="button" onClick={()=>{settled.current=i;update({cues:c.cues.map(x=>{if(x!==q)return x;const {check,...rest}=x;return rest})})}}>{t('이대로 쓰기','Keep as is')}</button></div>}
 <div className="cue-treatment">
 <select aria-label={t('대사 연출','Line treatment')+' '+(i+1)} disabled={q.styleLocked} value={recipeOf(q)}
   onChange={e=>{const k=e.target.value;if(k)update({cues:c.cues.map(x=>x===q?styleCue(q,k):x)})}}>
   <option value="" disabled>{t('기본 · 사용자 지정','Default / Custom')}</option>
   {Object.entries(recipes).map(([key,r])=><option key={key} value={key}>{ko?r.ko:r.en}</option>)}
 </select>
 {previewCue&&<button type="button" onClick={()=>previewCue(Math.floor((q.startMs+q.endMs)/2))}>{t('장면 보기','Show frame')}</button>}
 </div>
 <RangeInput label={'CC '+(i+1)} limit={500} value={q.text} style={q.typography} put={(text,typography)=>update({cues:c.cues.map((x,j)=>i===j?same(q,{...q,text,typography}):x)})}/>
 <div className="cue-times">{(['startMs','endMs'] as const).map(k=><label key={k}>{k==='startMs'?t('시작 (초)','Start (s)'):t('종료 (초)','End (s)')}<input type="number" min={0} max={c.durationMs/1000} step=".001" value={q[k]/1000} onChange={e=>update({cues:c.cues.map((x,j)=>i===j?same(q,{...q,[k]:Math.round(+e.target.value*1000)}):x)})}/></label>)}</div>
 <div className="caption-direction">
 <select aria-label={t('자막 스타일','Caption style')} value={q.direction?.look??'dialogue'} onChange={e=>styleAt(i,{look:e.target.value as Direction['look']})}>
 <option value="dialogue">{t('대사','Dialogue')}</option><option value="emphasis">{t('강조','Emphasis')}</option><option value="aside">{t('보조','Aside')}</option></select>
 <select aria-label={t('자막 위치','Caption position')} value={q.point?'custom':q.direction?.placement??'lower'} onChange={e=>styleAt(i,{placement:e.target.value as Direction['placement']})}>
 {q.point&&<option disabled value="custom">{t('직접 배치','Custom position')}</option>}
 <option value="lower">{t('하단','Lower')}</option><option value="picture">{t('영상 안','In frame')}</option><option value="middle">{t('중앙','Center')}</option></select>
 </div>
 <label><input type="checkbox" checked={!!q.styleLocked} onChange={e=>update({cues:c.cues.map((x,j)=>i===j?{...x,styleLocked:e.target.checked}:x)})}/>{t('스타일 보호','Lock style')}</label>
 <EffectButtons effects={effects} ko={ko} kind="caption" locked={q.styleLocked} read={()=>captionStyle(q)}
  apply={e=>update({cues:c.cues.map(x=>x===q?pasteCaption(e,q):x)})}/>
 <TypePanel caption ko={ko} value={q.typography} put={typography=>update({cues:c.cues.map((x,j)=>i===j?{...x,typography}:x)})}
 size={q.point?.size??q.typography?.size??(q.direction?.look==='aside'?51:q.direction?.look==='emphasis'?69:62)}
 resize={size=>update({cues:c.cues.map((x,j)=>i===j?{...x,typography:{...q.typography,size},point:q.point?{...q.point,size}:undefined}:x)})}/>
 </div>)}
 <button disabled={c.cues.some(q=>q.startMs<=at&&q.endMs>at)} onClick={()=>update({cues:[...c.cues,{startMs:at,endMs:Math.min(c.durationMs,at+2200,...c.cues.filter(q=>q.startMs>at).map(q=>q.startMs)),text:t('새 자막','Caption')}].sort((a,b)=>a.startMs-b.startMs)})}>＋ {t('현재 위치에 자막','Caption here')}</button>
 <details className="cue-extras" open={fx.length>0||undefined}><summary>{t('이미지 · 효과음','Image · SFX')}{fx.length?' · '+fx.length:''}</summary>
 <select aria-label="Overlay" value="" onChange={e=>{if(e.target.value)add('image',e.target.value)}}><option value="">{images.length?t('＋ 이미지','＋ Image'):t('미디어에서 이미지 가져오기','Import image in Media')}</option>{images.map(f=><option key={f.path} value={f.path}>{f.name}</option>)}</select>
 <div><input aria-label="Badge text" placeholder={t('강조 문구','Badge text')} value={label} maxLength={12} onChange={e=>setLabel(e.target.value)}/><button disabled={!label.trim()} onClick={()=>{update({fx:[...fx,{kind:'badge',at,duration:Math.min(1600,c.durationMs-at),position:'bottom',label:label.trim()}]});setLabel('')}}>＋ {t('스티커','Badge')}</button></div>
 <div><button onClick={()=>add('pop')}>＋ Pop</button><button onClick={()=>add('bell')}>＋ Bell</button></div>
 {fx.map((f,i)=><section key={i}><small>{f.label||f.path?.split('/').pop()||f.kind}</small><div><input type="number" aria-label="FX start" min={0} step=".1" max={(c.durationMs-100)/1000} value={f.at/1000} onChange={e=>update({fx:fx.map(x=>x===f?{...x,at:Math.max(0,Math.min(c.durationMs-100,Math.round(+e.target.value*1000)))}:x)})}/>
 {(f.kind==='image'||f.kind==='badge')&&<select value={f.position} onChange={e=>update({fx:fx.map(x=>x===f?{...x,position:e.target.value as Fx['position']}:x)})}>{['top','center','bottom'].map(x=><option key={x}>{x}</option>)}</select>}
 {(f.kind==='image'||f.kind==='badge')&&<input aria-label="FX duration" type="number" value={f.duration/1000} min=".1" step=".1" onChange={e=>update({fx:fx.map(x=>x===f?{...x,duration:Math.max(100,Math.min(c.durationMs-f.at,Math.round(+e.target.value*1000)))}:x)})}/>}
 <button onClick={()=>update({fx:fx.filter(x=>x!==f)})}>×</button></div></section>)}
 </details>
 </section>
}
