import {useEffects} from './EffectClipboard';
import {rippleEdit} from './rippleEdit';
import {EditHistory,historyShortcut} from './editHistory';
import {Undo2,Redo2} from 'lucide-react';
import {connectFile,localPaths} from './localMedia';
import {TimelineSync} from './TimelineSync';
import {applyTimeline,GRADES,MAX_GAIN,MAX_ZOOM,MAX_FADE_MS,type Grade,type TimelineEdit} from '../timeline.mjs';
import {mediaLook,fadeCover,gradeName} from './clipLook';
import {comicTitle,storyCue,storyTitle,endingAt} from './storyStyle';
import {EditPD} from './EditPD';
import {reviewOutput} from './pdEdit';
import {GridSnap} from './GridSnap';
import {Magnet} from 'lucide-react';
import {RangeInput} from './TextSelection';
import {typeStyle,TypePanel,captionMotion} from './Typography';
import {sourceLength} from './sourceLength';
import {place} from './laneEdit';
import {independent,trackView,applyTrackView,timelineLength} from './independentTracks';
import {StagePan,StageItem,PlatformGuide} from './StageTools';
import {Layers as GuideIcon} from 'lucide-react';
import {ExportSettings,useOutput} from './ExportSettings';
import {PcRenderStatus,createError,useRenderJobs} from './PcRender';
import {renderLookProblem} from '../render-look.mjs';
import {exportChoice} from './renderDevice';
import {tracks,activeItems,lockedChange,isSound} from './tracks';
import {InsertControls,InsertPreview} from './VideoInserts';
import {visibleInserts,sliceInserts} from './videoLayers';
import {captionStyle} from './captionDirection';
import {Layers,TrackStack} from './TrackStack';
import {Join,publish} from './LiveCut';
import {arrangement} from './manualModel';
import type {Transition} from './cut/cutModel';
import {useEffect,useRef,useState} from 'react';
import {Film,Plus,Scissors,Play,Pause,SkipBack,SkipForward,ArrowLeft,ArrowRight,Trash2} from 'lucide-react';
import {getArtifacts,uploadWorkspaceFile} from './api';
import type {Artifact} from './types';
import {useI18n} from './LocaleContext';
import {initPreviewVolume} from './previewVolume';
import {safeInsets} from './safeArea/safeModel';
import {splitClip,makeJob,platforms,SERVER_CLIPS,type Clip,type Draft,type Target} from './manualModel';
import {ShortcutHelp} from './ShortcutHelp';
import {boundaryMs,stepMs,type ActionType} from './timelineKeys';
import {useShuttle,useTimeAnnouncer,useTimelineKeys} from './usePlayheadScrub';
import {canSplitAt,cutBoundaries,splitAtPlayhead,trimAtPlayhead} from './playheadEdit';
import './manual.css';

export function ManualEditor({id,files,refresh,active,startAt,onPosition}:{
 id:string;files:Artifact[];refresh:()=>void;active:boolean;startAt:number;
 onPosition:(position:{at:number;total:number})=>void;
}){
 const effects=useEffects();
 const energyByUrl=useRef<Record<string,import('./musicMap').MusicMap|null>>({});
 const [output,configure]=useOutput(id);
 const ko=useI18n().locale==='ko';
 const t=(a:string,b:string)=>ko?a:b;
 const key='neko.manual.v1.'+id;
 const [draft,set]=useState<Draft>({version:1,heading:'',clips:[],overlays:[]});
 const [ready,load]=useState(false),[index,pick]=useState(0),[remote,pool]=useState(files);
 const [local,setLocal]=useState<Artifact[]>([]);
 const urls=useRef(new Map<string,Artifact>());
 const mounted=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;for(const a of urls.current.values())URL.revokeObjectURL(a.url);urls.current.clear()}},[]);
 const media=[...remote,...local];
 const grant=useRef({key:'',handle:''});
 const linked=localPaths(draft);
 const grantKey=JSON.stringify([id,...linked.slice().sort()]);
 const missingLocal=linked.filter(path=>!urls.current.has(path));
 async function linkLocal(files:File[]){
   status(t('기기에서 파일 확인 중','Checking files on device'));fail('');
   try{
     for(const file of files){
       const item=await connectFile(file);
       if(!mounted.current||urls.current.has(item.path))URL.revokeObjectURL(item.url);
       else urls.current.set(item.path,item);
     }
   }catch{fail(t('파일 형식 또는 보안 연결을 확인하세요.','Check the file format and secure context.'))}
   finally{if(mounted.current){setLocal([...urls.current.values()]);status('')}}
 }
 const [targets,check]=useState<Target[]>(['shorts','reels','tiktok']);
 const [progress,status]=useState(''),[err,fail]=useState(''),[links,link]=useState<{label:string;url:string}[]>([]);
 const [snapGrid,gridOn]=useState(()=>localStorage.getItem('neko.stage.snap')!=='off');
 const [guide,guideOn]=useState(true);
 const pauseStage=()=>{run(false);video.current?.pause()};
 const [view,show]=useState<Target>('none');
 const [ratio,setRatio]=useState(0);
 const first=media.find(f=>f.path===draft.clips[0]?.path)?.url;
 useEffect(()=>{
   if(!first)return;
   let live=true;setRatio(0);
   const el=document.createElement(media.find(f=>f.url===first)?.kind==='image'?'img':'video');
   const measure=()=>{const r=el instanceof HTMLImageElement?el.naturalWidth/el.naturalHeight:el.videoWidth/el.videoHeight;if(live&&Number.isFinite(r)&&r>0)setRatio(r)};
   if(el instanceof HTMLImageElement)el.onload=measure;
   else{el.preload='metadata';el.onloadedmetadata=measure}
   el.src=first;
   return()=>{live=false;el.removeAttribute('src');if(el instanceof HTMLVideoElement)el.load()};
 },[first]);
 const aspect=view==='none'?ratio||16/9:9/16;
 const monitor=useRef<HTMLDivElement>(null);
 useEffect(()=>{
   const el=monitor.current;
   if(!el)return;
   const toolbar=el.querySelector<HTMLElement>('.stage-platform');
   const observer=new ResizeObserver(entries=>{
     const entry=entries.find(e=>e.target===el);
     const css=getComputedStyle(el);
     const width=entry?.contentRect.width??el.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight);
     const height=entry?.contentRect.height??el.clientHeight-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom);
     const available=height-(toolbar?.getBoundingClientRect().height??0)-(parseFloat(css.rowGap)||0);
     if(width&&height)el.style.setProperty('--frame-width',Math.max(1,Math.min(width,available*aspect))+'px');
   });
   observer.observe(el);if(toolbar)observer.observe(toolbar);
   return()=>observer.disconnect();
 },[aspect]);
 const video=useRef<HTMLVideoElement>(null),[time,seek]=useState(0);
 const [tab,switchTab]=useState('monitor');
 const [binSelection,selectSource]=useState<{project:string;path:string}>();
 const [playAll,run]=useState(false);
 const clips=draft.clips,c=clips[index],safe=view==='none'?{top:.05,bottom:.05,left:.04,right:.04}:safeInsets(view);
 const assets=media.filter(f=>/^(local\/[^/]+|uploads\/[^/]+|production\/vimax\/scene_\d+\/shots\/\d+\/(first_frame|last_frame|video))\.(png|webp|jpe?g|mp4|webm|mov|m4v|gif|wav|mp3|m4a|aac|ogg|flac)$/i.test(f.path));
 const generated=(f:Artifact)=>/^uploads\/neko-(magi|seedance)-/.test(f.path)||f.path.startsWith('production/');
 const outputs=media.filter(f=>f.kind==='video'&&f.path.startsWith('exports/')).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
 const rows=tracks(draft);
 const current=assets.find(f=>f.path===c?.path);
 useEffect(()=>{let alive=true;
 (async()=>{const {artifacts}=await getArtifacts(id);
 const seed=artifacts.find(f=>f.path==='production/manual-edit.json');
 const saved=localStorage.getItem(key);
 const data=saved?JSON.parse(saved):seed?await fetch(seed.url).then(r=>r.json()):null;
 if(!alive)return;
 if(data&&(data.version!==1||!Array.isArray(data.clips)))throw Error('Invalid edit');
 const oldView=localStorage.getItem(key+'.template');
 const mode=oldView&&Object.hasOwn(platforms,oldView)?oldView as Target:data?.clips?.length?'shorts':'none';
 show(mode);check([mode]);pool(artifacts);if(data)set(independent(data));load(true);
 })().catch(e=>fail(String(e)));return()=>{alive=false}},[id,key]);
 const [ripple,toggleRipple]=useState(false);
 function timelineCommit(next:Draft,ms?:number,removed?:number){
   if(progress)return;
   const i=removed??(next.clips.length===clips.length?clips.findIndex((c,j)=>c.id===next.clips[j].id&&c.durationMs!==next.clips[j].durationMs):-1);
   const result=ripple&&i>=0?rippleEdit(draft,next,i):next;
   if(!result){fail(t('리플 이동 시 클립이 겹쳐 편집하지 않았어요.','Ripple would overlap clips. No changes made.'));return}
   if(change(result)&&ms!=null)jump(ms,false,result.clips,timelineLength(result));
 }
 const [history]=useState(()=>new EditHistory<{draft:Draft;index:number;time:number}>());
 const gesture=useRef<symbol>();
 const editor=useRef<HTMLElement>(null);
 useEffect(()=>{
   const end=()=>{gesture.current=undefined};
   window.addEventListener('pointerup',end);
   window.addEventListener('pointercancel',end);
   window.addEventListener('blur',end);
   return ()=>{window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);window.removeEventListener('blur',end)};
 },[]);
 function change(d:Draft,i=index,remember=true){
   if(remember&&lockedChange(trackView(draft),trackView(d))){
     fail(t('잠긴 트랙을 먼저 해제하세요.','Unlock the affected track first.'));return false;
   }
   try{
     const next=JSON.stringify(d);
     if(remember&&next===JSON.stringify(draft))return true;
     localStorage.setItem(key,next);
     if(remember)history.push({draft,index,time},gesture.current);
     review([]);proofUrl('');set(d);pick(Math.max(0,Math.min(i,d.clips.length-1)));
     run(false);fail('');link([]);return true;
   }catch(e){fail(String(e));return false}
 }
 function restoreEdit(direction:'undo'|'redo'){
   if(!active||!ready||progress||reading.current)return;
   history.restore(direction,{draft,index,time},entry=>{
     if(!change(entry.draft,entry.index,false))return false;
     const clip=entry.draft.clips[entry.index];
     const same=clip?.id===c?.id&&clip?.startMs===c?.startMs;
     pending.current=same?0:entry.time;
     seek(entry.time);
     if(same&&clip&&video.current)video.current.currentTime=(clip.startMs+entry.time*(clip.rate??1))/1000;
     return true;
   });
 }
 useEffect(()=>{
   if(!active||!ready||progress)return;
   function hotkey(e:KeyboardEvent){
     const direction=historyShortcut(e);
     if(!direction||gesture.current||!(e.target instanceof Element))return;
     if(e.target.closest('textarea,select,[contenteditable]:not([contenteditable="false"]),input:not([type=range]):not([type=checkbox]),[role=textbox]'))return;
     if(e.target!==document.body&&!editor.current?.contains(e.target))return;
     if(document.querySelector('dialog[open],[role=dialog]:not([hidden])'))return;
     e.preventDefault();restoreEdit(direction);
   }
   window.addEventListener('keydown',hotkey);
   return ()=>window.removeEventListener('keydown',hotkey);
 });
 function update(p:Partial<Clip>){change({...draft,clips:clips.map((x,i)=>i===index?{...x,...p}:x)})}
 // Same operations as MCP timeline_edit (timeline.mjs), so both sides behave identically.
 function edit(op:TimelineEdit){try{change(applyTimeline(draft,op))}catch{fail(t('값을 확인해 주세요.','Check the value.'))}}
 const liveDraft=useRef(draft);liveDraft.current=draft;
 const reading=useRef(false);
 useEffect(()=>()=>{reading.current=false},[id]);
 async function add(f:Artifact,lane?:number,ms=0){
   if(!ready||progress||reading.current)return;
   reading.current=true;fail('');status(t('원본 길이 확인 중','Reading source duration'));
   try{
     const duration=await sourceLength(f);
     if(!reading.current||liveDraft.current!==draft)return;
     if(lane!=null){
       const result=place(trackView(draft),{path:f.path,duration},lane,Math.round(ms));
       if(typeof result==='string'){
         fail(result==='occupied'?t('다른 클립과 겹쳐요. 빈 트랙에 놓아 주세요.','Overlaps another clip. Use an empty track.'):t('트랙 유형과 잠금을 확인하세요.','Check track type and lock.'));return;
       }
       const next=applyTrackView(draft,result.draft);
       change(next);jump(result.ms,false,next.clips,timelineLength(next));return;
     }
     if(isSound(f.path))return;
     change({...draft,clips:[...clips,{name:f.name,id:crypto.randomUUID(),path:f.path,startMs:0,durationMs:duration,fit:true,focusX:.5,pan:{x:.5,y:.5},cues:[]}]},clips.length);
     switchTab('monitor');
   }catch{fail(t('원본 길이를 읽지 못해 추가하지 않았어요.','Cannot read duration. Nothing added.'))}
   finally{reading.current=false;status('')}
 }
 function move(a:number,b:number){if(!clips[a]||!clips[b])return;const x=clips.slice();x.splice(b,0,...x.splice(a,1));change({...draft,clips:x},b)}
 const {total:mainEnd,starts,transitions}=arrangement(clips);
 const total=timelineLength(draft);
 const before=starts[index]||0;
 const layer=trackView(draft).clips[0],absolute=before+time;
 const tail=absolute>=mainEnd&&total>mainEnd;
 function updateLayer(p:Partial<Clip>){change({...draft,overlays:p.inserts??[]})}
 const clock=(ms:number)=>Math.floor(ms/60000)+':'+(Math.floor(ms/1000)%60).toString().padStart(2,'0')+'.'+String(Math.floor(ms%1000)).padStart(3,'0');
 const pending=useRef(0);
 const wasActive=useRef(false);
 function jump(ms:number,play=false,next=clips,limit=total){
   if(!next.length)return;
   const {starts}=arrangement(next);
   let i=0,left=Math.max(0,Math.min(ms,limit));
   while(i<next.length-1&&left>=starts[i+1])i++;
   left-=starts[i];
   const same=next[i].id===c?.id&&next[i].startMs===c?.startMs;
   pending.current=same?0:left;seek(left);pick(i);run(play);switchTab('monitor');
   if(same&&video.current)video.current.currentTime=(next[i].startMs+left*(next[i].rate??1))/1000;
 }
 useEffect(()=>{
   if(!ready)return;
   if(active&&!wasActive.current&&total&&startAt*1000<total)jump(startAt*1000);
   if(!active&&wasActive.current){
     video.current?.pause();run(false);onPosition({at:(before+time)/1000,total:total/1000});
   }
   wasActive.current=active;
 },[ready,active]);
 function join(i:number,v:Transition){
   if(!clips[i+1]||progress)return;
   change({...draft,clips:clips.map((x,k)=>i===k?{...x,join:{...v,to:clips[i+1].id}}:x)});
 }
 useEffect(()=>{
   if(!active||!ready||!clips.length)return;
   // Publish the same actions to both the node canvas and the order list.
   return publish({id,clips,index,pick:i=>jump(starts[i]),move:(a,b)=>{if(!progress)move(a,b)},join});
 },[active,ready,id,draft,index,progress]);
 function advance(){
   if(playAll&&index+1<clips.length){pending.current=0;seek(0);pick(index+1)}
   else if(playAll&&total>mainEnd)seek(mainEnd-before);
   else run(false)
 }
 useEffect(()=>{
   const offset=pending.current;pending.current=0;seek(offset);
   if(c&&video.current){
     video.current.preservesPitch=true;
     video.current.playbackRate=c.rate??1;
     video.current.currentTime=(c.startMs+offset*(c.rate??1))/1000;
   }
 },[c?.id,c?.startMs,c?.rate,current?.url]);
 // NLE keys (timelineKeys.ts). Undo/redo stay with the history hotkey above; zoom lives in TrackStack.
 const [shuttleRate,setShuttleRate]=useState(1);
 useEffect(()=>{if(video.current)video.current.playbackRate=(c?.rate??1)*shuttleRate},[shuttleRate,c?.id,c?.rate,current?.url]);
 const [help,setHelp]=useState(false);
 const {message:spoken,announce}=useTimeAnnouncer(output.fps);
 const go=(ms:number)=>{jump(ms);announce(Math.max(0,Math.min(ms,total)))};
 const shuttle=useShuttle({getMs:()=>absolute,total,seek:ms=>jump(ms),playing:playAll,
   play:()=>{if(current)run(true)},pause:pauseStage,setRate:setShuttleRate});
 useTimelineKeys(()=>editor.current,active&&ready&&!progress&&clips.length>0,{
   playPause:()=>{if(!current)return false;shuttle.stop();if(!playAll&&absolute>=total-10)jump(0,true);else run(!playAll)},
   step:({unit,dir})=>go(stepMs(absolute,unit,dir,output.fps,total)),
   boundary:({dir})=>go(boundaryMs(absolute,cutBoundaries(draft,total),dir,output.fps)),
   start:()=>go(0),end:()=>go(total),
   shuttle:({key})=>{if(!current)return false;shuttle.press(key)},
   markIn:()=>markAt('in'),markOut:()=>markAt('out'),
   split:()=>{
     const next=c&&!tail?splitAtPlayhead(draft,index,time):undefined;
     if(!next){fail(t('여기서는 분할할 수 없어요. 클립 끝과 전환에서 떨어진 곳을 고르세요.','Cannot split here. Move away from clip edges and transitions.'));return}
     pauseStage();change(next,index+1);
   },
   delete:(_,e)=>{
     if(!c||e.target instanceof Element&&e.target.closest('.insert-lane'))return false;
     pauseStage();timelineCommit({...draft,clips:clips.filter(x=>x!==c)},before,index);
   },
   // Same commit as dragging or the Earlier/Later buttons; at either end it is a no-op but still consumed.
   moveClip:({dir})=>{if(c&&clips[index+dir])move(index,index+dir)},
   help:()=>setHelp(v=>!v),
 });
 function markAt(edge:'in'|'out'){
   const r=c?trimAtPlayhead(draft,index,edge,absolute,output.fps):undefined;
   if(!r){fail(t('이 위치로는 자를 수 없어요. 원본 범위와 최소 길이를 확인하세요.','Cannot trim to this point. Check the source range and minimum length.'));return}
   pauseStage();timelineCommit(r.draft,r.ms);
 }
 const helpActions:ActionType[]=['playPause','step','boundary','start','shuttle','markIn','split','delete','moveClip','undo','zoom','help'];
 useEffect(()=>{
   const v=video.current;
   if(!active||!playAll||!c||!current){v?.pause();return}
   if(tail){
     v?.pause();
     const origin=performance.now()-absolute;
     const timer=setInterval(()=>{const now=performance.now()-origin;seek(Math.min(total,now)-before);if(now>=total)run(false)},40);
     return()=>clearInterval(timer);
   }
   if(v){
     v.play().catch(e=>{if(e.name!=='AbortError')run(false)});
     if(!draft.overlays?.some(x=>x.keyframes?.length))return;
     let id=0;
     const tick=()=>{if(!v.paused)seek(Math.max(0,Math.min(c.durationMs,(v.currentTime*1000-c.startMs)/(c.rate??1))));id=requestAnimationFrame(tick)};
     id=requestAnimationFrame(tick);
     return ()=>cancelAnimationFrame(id);
   }
   const origin=performance.now()-time;
   const timer=setInterval(()=>{const elapsed=performance.now()-origin;if(elapsed>=c.durationMs-(transitions[index]?.durationMs||0))advance();else seek(elapsed)},50);
   return()=>clearInterval(timer);
 },[active,playAll,c?.id,c?.rate,current?.url,tail,total]);
 useEffect(()=>{if(active)pool(files)},[active,files]);
 const [checks,review]=useState<string[]>([]);
 const [proof,proofUrl]=useState('');
 // A PC render played from the render PC's 127.0.0.1 link: if the player cannot load it, the row offers Open file.
 // Loaded with crossorigin so the renderer sees Studio's Origin (it refuses requests without it).
 const proofFail=useRef<{src:string;fail:()=>void}|null>(null);
 const playPc=(src:string,fail?:()=>void)=>{proofFail.current=fail?{src,fail}:null;proofUrl(src)};
 const proofCors=proofFail.current?.src===proof?'anonymous':undefined;
 const proofError=()=>{const f=proofFail.current;if(f&&f.src===proof){proofFail.current=null;proofUrl('');f.fail()}};
 // Render on my PC: the account server queues the job, the user's render PC renders it (web/render-jobs.mjs).
 const pc=useRenderJobs(id,active&&ready);
 const onLocalhost=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
 const choice=exportChoice(pc.state,linked.length>0,onLocalhost);
 async function renderOnPc(){review([]);proofUrl('');fail('');link([]);run(false);video.current?.pause();
 try{
   status(t('PC 작업 등록 중','Queuing for your PC'));
   for(const p of targets){
     if(p==='none'&&!ratio)throw Error(t('원본 화면비를 확인해 주세요.','Source aspect unavailable.'));
     // Device-linked files are found by the PC itself; server files must exist here.
     if(clips.some(x=>!x.path.startsWith('local/')&&!assets.some(a=>a.path===x.path)))throw Error(t('소스 파일 누락','Missing media'));
     const body=makeJob(id,draft,p,output,ratio);body.preview=false;
     const problem=renderLookProblem(JSON.parse(JSON.stringify(body)));
     if(problem)throw Error(t('PC 렌더러가 읽을 수 없는 편집 설정이에요','The PC renderer cannot read this edit setting')+' · '+problem);
     try{await pc.create(p,body)}catch(e){throw Error(createError(e,t))}
   }
 }catch(e){fail(e instanceof Error?e.message:String(e))}finally{status('')}}
 function exportRecipe(){
   try{
     if(view==='none'&&!ratio)throw Error(t('원본 화면비를 확인해 주세요.','Check the source aspect ratio.'));
     const job=makeJob(id,draft,view,output,ratio);
     if(job.shots.some(s=>!s.path.startsWith('local/'))||job.look.layers.some(x=>'path' in x&&x.path&&!String(x.path).startsWith('local/')))
       throw Error(t('기기 파일만 연결된 편집본에서 사용할 수 있어요.','Use local sources only for this recipe.'));
     const a=document.createElement('a');
     a.href=URL.createObjectURL(new Blob([JSON.stringify({version:1,job})],{type:'application/json'}));
     a.download=id+'.neko.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
     fail('');
   }catch(e){fail(String(e))}
 }
 async function render(preview=false){review([]);proofUrl('');fail('');link([]);run(false);video.current?.pause();
 try{
 const local=linked.length>0;
 if(local&&(!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||missingLocal.length))
   throw Error(t('Mac의 로컬 Studio에서 원본을 연결하거나 지시서를 사용하세요.','Use local Studio on Mac with linked originals or save a recipe.'));
 for(const p of preview?[view]:targets){
 if(p==='none'&&!ratio)throw Error(t('원본 화면비를 확인해 주세요.','Source aspect unavailable.'));
 if(!local&&clips.length>SERVER_CLIPS)throw Error(t('서버 출력은 '+SERVER_CLIPS+'씬까지예요. 내 PC에서 출력하세요.','Server export takes up to '+SERVER_CLIPS+' scenes. Use Render on my PC.'));
 status(platforms[p]);const body=makeJob(id,draft,p,output,ratio);body.preview=preview;
 if(clips.some(x=>!assets.some(a=>a.path===x.path)))throw Error(t('소스 파일 누락','Missing media'));
 if(local&&(body.shots.some(s=>!s.path.startsWith('local/'))||body.look.layers.some(x=>'path' in x&&x.path&&!String(x.path).startsWith('local/'))))
   throw Error(t('로컬 출력은 모든 소스를 기기 파일로 연결하세요.','Link all sources locally to render.'));
 const payload=local?{...body,handle:grant.current.key===grantKey?grant.current.handle:undefined}:body;
 const response=await fetch(local?'/api/local-render':'/api/cut',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
 const data=await response.json().catch(()=>null);
 if(local){
   if(!response.ok||!data?.handle||!data?.url){
     grant.current={key:'',handle:''};
     throw Error(response.status===409?t('작업 중입니다. 잠시 후 다시 시도하세요.','Studio busy. Retry shortly.'):
       response.status===422?t('선택 취소 또는 출력 실패 · 모든 원본을 다시 선택하세요.','Cancelled or failed. Reselect all originals.'):
       t('로컬 엔진을 확인하세요. Mac 개인용 Studio 업데이트 또는 지시서 저장이 필요합니다.','Check the personal Mac engine or save a recipe.'));
   }
   grant.current={key:grantKey,handle:data.handle};
 }else if(!response.ok||!data?.url)throw Error(data?.error||response.statusText);
 if(preview){proofUrl(data.url);return} link(old=>[...old,{label:p,url:data.url}]);refresh();
 status(t('출력 검수 중','Reviewing export'));
 const result=await reviewOutput(id,data.name,ko).catch(()=>t('검수 미완료 · 결과 화면에서 재시도','Review incomplete · retry in Edit review'));
 review(list=>[...list,platforms[p]+' · '+result]);
 }}catch(e){fail(String(e))}finally{status('')}}
 const rawCue=c?.cues.find(q=>q.startMs<=time&&time<q.endMs);
 const story=draft.storyLayout&&view!=='none';
 const comic=story&&draft.storyLayout==='comic';
 const closing=story&&draft.endingTitle?.trim()&&absolute>=endingAt(total);
 const headline=closing?draft.endingTitle:draft.heading;
 const headStyle=story?{...(comic?comicTitle:storyTitle),...draft.headingStyle}:draft.headingStyle;
 const cue=story&&rawCue?storyCue(rawCue,!!comic):rawCue;
 return <section ref={editor} className="manual" onPointerDownCapture={()=>{gesture.current=Symbol()}} aria-label={t('영상 편집','Video editor')}>
 <nav>{['media','monitor','clip'].map((x,i)=><button key={x} aria-pressed={tab===x} onClick={()=>{run(false);switchTab(x)}}>{[t('미디어','Media'),t('화면','Player'),t('속성','Inspector')][i]}</button>)}</nav>
 <fieldset disabled={!ready||!!progress} data-pane={tab}>
 <aside className="m-bin"><strong>{t('프로젝트 미디어','Media bin')}</strong>
 <label className="m-add">＋ {t('내 기기에서 연결','Link local files')}<input type="file" hidden multiple accept="video/*,image/*,audio/*" onChange={e=>{const list=Array.from(e.target.files||[]);e.target.value='';if(list.length)void linkLocal(list)}}/></label>
 <small>{t('업로드 없이 편집 · 다시 열면 같은 파일을 선택하세요.','No upload. Reselect the same files when reopening.')}</small>
 {linked.length>0&&<small>{pc.state.supported?t('내 PC에서 출력하면 렌더 PC가 연결한 폴더에서 같은 파일을 찾아요. 원본은 업로드되지 않습니다.','Render on my PC finds the same files in the render PC\'s linked folders. No media upload.'):t('Mac 개인용 · 첫 출력 시 파일 창에서 원본을 모두 다시 선택하세요. 원본은 업로드되지 않습니다.','Personal Mac: reselect all originals on first render. No media upload.')}</small>}
 {missingLocal.length>0&&<small role="alert">{t('다시 연결할 파일','Relink files')} · {missingLocal.length} {clips.filter(x=>missingLocal.includes(x.path)).map(x=>x.name).join(', ')}</small>}
 <TimelineSync key={id} active={active&&ready&&!progress&&!playAll} id={id} ko={ko} draft={draft} restore={next=>{change(independent(next),Math.max(0,next.clips.findIndex(x=>x.id===c?.id)));return localStorage.getItem(key)===JSON.stringify(independent(next))}}/>
 <label className="m-add">↑ {t('서버에 업로드','Upload to server')}<input type="file" hidden multiple accept="video/*,image/*,audio/*" onChange={async e=>{const fs=Array.from(e.target.files||[]);e.target.value='';status('Import');try{for(const f of fs)await uploadWorkspaceFile(id,f)}catch(x){fail(String(x))}finally{status('');refresh();getArtifacts(id).then(a=>pool(a.artifacts)).catch(e=>fail(String(e)))}}}/></label>
 {[
   {title:t('원본 영상','Sources'),items:assets.filter(f=>f.kind==='video'&&!generated(f))},
   {title:t('이미지','Images'),items:assets.filter(f=>f.kind==='image')},
   {title:t('음악 · 음성','Audio'),items:assets.filter(f=>isSound(f.path))},
   {title:t('AI 생성','AI generated'),items:assets.filter(generated)}
 ].map(group=><details key={group.title} className="bin-group" open={group.items.length>0}>
   <summary>{group.title} · {group.items.length}</summary>
    {group.items.map(f=>{
   const selected=binSelection?.project===id&&binSelection.path===f.path;
   const append=t('원본 추가 · 이미지는 5초','Append full source · images 5s')+': '+f.name;
   return <div className="m-source" key={f.path}>
     <button type="button" draggable aria-pressed={selected} title={f.path}
       onDragStart={e=>e.dataTransfer.setData('media',f.path)}
       onClick={()=>selectSource(selected?undefined:{project:id,path:f.path})}>
       {f.kind==='image'?<img src={f.url} alt="" draggable={false}/>:<Film size={19}/>}<span>{f.path.startsWith('local/')?t('기기 · ','Local · '):''}{f.name}</span>
     </button>
     {!isSound(f.path)&&<button type="button" className="m-append" aria-label={append} title={append}
       onClick={()=>add(f)}><Plus size={16}/></button>}
   </div>;
 })}
 </details>)}
 <details className="bin-group"><summary>{t('사용한 구간','Used ranges')} · {clips.length}</summary>
 {clips.map((clip,i)=>{
   const file=assets.find(f=>f.path===clip.path);
   return <button type="button" key={clip.id} draggable className="bin-range" onDragStart={e=>{e.dataTransfer.setData('scene',String(i))}} onClick={()=>jump(starts[i])} title={clip.path}>
    {file?.previewUrl?<img src={file.previewUrl} alt=""/>:<Film size={14}/>}
    <span>{i+1}. {clip.name}<small>{clock(clip.startMs)} · {clip.durationMs/1000}s</small></span>
   </button>
 })}
 </details>
 <details className="bin-group"><summary>{t('출력물','Exports')} · {outputs.length}</summary>
 {outputs.map(f=><details key={f.path}><summary title={f.name}>{f.name}</summary>
   <video preload="none" controls playsInline onLoadStart={initPreviewVolume} src={f.url}/>
   <a download href={f.url}>{t('다운로드','Download')}</a>
 </details>)}
 </details>
 <small>{t('파일 클릭은 원본 선택만 해요. ＋로 원본을 끝에 추가하거나 원하는 트랙에 끌어 놓으세요.','Click to select a source. Use + to append the full source, or drag onto a track.')}</small></aside>
 <div className="m-monitor" ref={monitor}><div className="stage-platform"><select value={view} onChange={e=>{const mode=e.target.value as Target;show(mode);check([mode]);guideOn(mode!=='none');try{localStorage.setItem(key+'.template',mode)}catch{}}}>{Object.entries(platforms).map(([p,n])=><option key={p} value={p}>{p==='none'?t('없음 · 원본 비율','None · Original'):n}</option>)}</select>
 <button type="button" aria-pressed={snapGrid} aria-label={t('화면 스냅','Canvas snap')} title={t('화면 스냅 · Option/Alt로 임시 해제','Canvas snap · hold Option/Alt to bypass')} onClick={()=>{gridOn(!snapGrid);try{localStorage.setItem('neko.stage.snap',snapGrid?'off':'on')}catch{}}}><Magnet size={14}/></button>
 {view!=='none'&&<button aria-pressed={guide} title={t('플랫폼 UI 예상 위치 · 출력 제외','Approximate platform UI · not exported')} onClick={()=>guideOn(!guide)}><GuideIcon size={13}/>{t('가이드','Guide')}</button>}</div>
 <div className={comic?"m-frame story-frame comic-frame":story?"m-frame story-frame":"m-frame"} style={{height:'calc(var(--frame-width,180px) / '+aspect+')',aspectRatio:String(aspect)}}>
 <GridSnap enabled={snapGrid}>
 {headline&&<StageItem key={closing?"ending":"opening"} typography={headStyle} label={t('제목','Title')} limit={70} pause={pauseStage} point={draft.headingPoint??(story?{x:.5,y:comic?.143:.162}:undefined)}
 style={{top:safe.top*100+'%',left:'50%',transform:'translateX(-50%)',color:comic?'#ffffff':story?'#76e3d1':'#ffdb70',fontSize:'calc(var(--frame-width)*.07)',...typeStyle(headStyle)}}
 save={headingPoint=>change({...draft,headingPoint})} text={headline}
 edit={(heading,headingStyle=draft.headingStyle)=>change({...draft,headingStyle,[closing?"endingTitle":"heading"]:heading.split('\n').slice(0,2).join('\n')})}/>}
 {!tail&&<StagePan fit={story?false:c?.fit??true} pause={pauseStage} point={c?.pan??{x:c?.fit?.5:c?.focusX??.5,y:!story&&c?.fit&&view!=='none'?.41:.5}} save={pan=>update({pan})}>
 {current?.kind==='video'?<video key={c.id} ref={video} src={current.url} playsInline onLoadStart={initPreviewVolume} onEnded={advance} onTimeUpdate={e=>{const v=e.currentTarget;seek(Math.min(c.durationMs,Math.max(0,(v.currentTime*1000-c.startMs)/(c.rate??1))));if(!v.paused&&(v.currentTime*1000-c.startMs)/(c.rate??1)>=c.durationMs-(transitions[index]?.durationMs||0)){v.pause();advance()}}} muted={!!c.muted||c.gain===0} style={{objectFit:c.fit?'contain':'cover',objectPosition:c.fit?'50% 41%':c.focusX*100+'% 50%',...mediaLook(c)}}/>:current?<img src={current.url} style={{objectFit:c.fit?'contain':'cover',objectPosition:c.fit?'50% 41%':c.focusX*100+'% 50%',...mediaLook(c)}}/>:<small>{t('미디어에서 씬 추가','Add media')}</small>}
 </StagePan>}
 {c&&activeItems(layer,rows).map(({v,i,t:track})=>{
   const src=assets.find(a=>a.path===v.path)?.url;
   return absolute>=v.at&&absolute<v.at+v.duration?<InsertPreview key={':'+i+':'+v.path} item={v} src={src} time={absolute}
     track={track} playing={playAll&&active} pause={pauseStage}
     put={next=>updateLayer({inserts:layer.inserts?.map((item,j)=>i===j?next:item)})}/>:null;
 })}
 {c?.fx?.map((f,i)=>f.kind==='image'&&time>=f.at&&time<Math.min(c.durationMs,f.at+f.duration)?<img key={i} className="mx-sticker" src={assets.find(a=>a.path===f.path)?.url} style={{top:({top:'26%',center:'47%',bottom:'61%'})[f.position||'center']}}/>:null)}
 {c?.fx?.map((f,i)=>f.kind==='badge'&&time>=f.at&&time<f.at+f.duration?<span className="mx-badge" key={i} style={{top:({top:'26%',center:'47%',bottom:'61%'})[f.position||'bottom']}}>{f.label}</span>:null)}
 {cue&&<StageItem typography={cue.typography} key={c.id+':'+cue.startMs} label={t('대사','Dialogue')} pause={pauseStage} point={cue.point}
 style={{...captionStyle(cue,safe),...typeStyle(cue.typography),...captionMotion(cue.typography,time-cue.startMs,cue.endMs-cue.startMs,playAll),left:'50%',right:'auto',transform:'translateX(-50%)'}} text={cue.text}
 save={point=>update({cues:c.cues.map(x=>x===rawCue?{...x,point}:x)})}
 edit={(text,typography=cue.typography)=>update({cues:c.cues.map(x=>x===rawCue?{...x,text,typography}:x)})}/>}
 {comic&&cue?.reaction&&<div className="comic-reaction">{cue.reaction}</div>}
 {story&&!tail&&c?.credit&&<div className="story-credit">{c.credit}</div>}
 </GridSnap>
 {!!draft.fadeOutMs&&<div className="m-fade" aria-hidden style={{opacity:fadeCover(draft,absolute,total)}}/>}
 {guide&&view!=='none'&&<PlatformGuide platform={view} ko={ko}/>}</div>
 </div>
 <aside className="m-inspect">
 {view!=='none'&&<div className="type-panel">
  <label>{t('화면 스타일','Layout')}<select value={draft.storyLayout??''} onChange={e=>change({...draft,storyLayout:(e.target.value||undefined) as Draft['storyLayout']})}>
   <option value="">{t('기본','Default')}</option><option value="mint">{t('서사형 · 민트와 명조','Story · Mint & serif')}</option><option value="comic">{t('예능형 · 대사와 반응','Variety · Dialogue & reactions')}</option>
  </select></label>
  {comic&&rawCue&&<>
   <label>{t('현재 대사 연출','Current line')}<select disabled={rawCue.styleLocked} value={rawCue.comicRole??rawCue.direction?.look??'dialogue'} onChange={e=>update({cues:c.cues.map(q=>q===rawCue?{...q,comicRole:e.target.value as 'dialogue'|'emphasis'|'aside'}:q)})}>
    <option value="dialogue">{t('대사 · 검정 상자','Dialogue · black box')}</option><option value="emphasis">{t('한방 · 빨강','Punchline · red')}</option><option value="aside">{t('여운 · 흰 명조','Afterthought · white serif')}</option>
   </select></label>
   <label>{t('짧은 반응 · 화면 왼쪽 위','Reaction · top left')}<input maxLength={18} value={rawCue.reaction??''} onChange={e=>update({cues:c.cues.map(q=>q===rawCue?{...q,reaction:e.target.value}:q)})}/></label>
  </>}
  {story&&<>
   <small>{t('정사각형으로 채워요. 영상을 끌어 구도를 맞추고 가이드에서 자막 가림을 확인하세요.','Square crop. Drag to reframe and check captions with Guide.')}</small>
   <label>{t('엔딩 제목 · 마지막 4초 이내','Closing title · last 4s or less')}<textarea rows={2} maxLength={70} value={draft.endingTitle??''} onChange={e=>change({...draft,endingTitle:e.target.value.split('\n').slice(0,2).join('\n')})}/></label>
   {c&&<label>{t('이 장면의 출처','Scene credit')}<input maxLength={52} value={c.credit??''} onChange={e=>update({credit:e.target.value})}/></label>}
  </>}
 </div>}
 <EditPD projectId={id} sample={effects.value?.kind==='caption'?effects.value:undefined}
 energy={path=>energyByUrl.current[assets.find(f=>f.path===path)?.url??'']?.energy} draft={draft} target={view} ko={ko} apply={next=>{if(!change(next,0))return false;jump(0,false,next.clips,timelineLength(next));return true}}/>
 {checks.map(line=><small key={line} role="status">{line}</small>)}
 <label>{t('상단 제목 · 두 줄','Title · 2 lines')}<RangeInput limit={70} label={t('제목','Title')} value={draft.heading} style={draft.headingStyle} put={(heading,headingStyle)=>change(applyTimeline(draft,{type:'title',text:heading,style:headingStyle}))}/></label>
 <TypePanel ko={ko} value={draft.headingStyle} put={headingStyle=>change({...draft,headingStyle})}
 size={draft.headingPoint?.size??draft.headingStyle?.size??70} resize={size=>change({...draft,headingStyle:{...draft.headingStyle,size},headingPoint:draft.headingPoint?{...draft.headingPoint,size}:undefined})}/>
 {c&&<><label>{t('씬 이름','Scene')}<input value={c.name} onChange={e=>update({name:e.target.value})}/></label>
 <div>{(['startMs','durationMs'] as const).map(k=><label key={k}>{k==='startMs'?t('시작 초','In (s)'):t('길이 초','Length (s)')}<input type="number" min={k==='startMs'?0:.1} step=".1" value={c[k]/1000} onChange={e=>update({[k]:Math.round(+e.target.value*1000),...(k==='durationMs'?{inserts:sliceInserts(c.inserts,0,Math.round(+e.target.value*1000)),cues:c.cues.filter(q=>q.startMs<Math.round(+e.target.value*1000)).map(q=>({...q,endMs:Math.min(q.endMs,Math.round(+e.target.value*1000))}))}:{})})}/></label>)}</div>
 <label><input type="checkbox" checked={c.fit} onChange={()=>update({fit:!c.fit,pan:undefined})}/>{t('원본 비율 유지','Fit full image')}</label>
 {current?.kind==='video'&&<label>{t('속도 · 음정 유지','Speed · preserve pitch')}
 <select disabled={!!progress} value={c.rate??1} onChange={e=>{
   try{pauseStage();timelineCommit(applyTimeline(draft,{type:'speed',clipId:c.id,rate:+e.target.value}),before)}
   catch{fail(t('클립 길이와 연결된 레이어를 확인하세요.','Check clip length and linked layers.'))}
 }}>{[...new Set([.25,.5,.75,1,1.25,1.5,1.75,2,c.rate??1])].sort((a,b)=>a-b).map(n=><option key={n} value={n}>{n}×</option>)}</select></label>}
 {!c.fit&&<input aria-label="Focus X" type="range" min={0} max={1} step=".01" value={c.focusX} onChange={e=>change(applyTimeline(draft,{type:'focus',clipId:c.id,x:+e.target.value}))}/>}
 <div className="m-look">
  <label title={c.fit?t('원본 비율 유지 중에는 확대하지 않아요.','Zoom applies when the image fills the frame.'):undefined}>{t('확대','Zoom')} · {(c.zoom??1).toFixed(2)}×
   <input type="range" disabled={c.fit} min={1} max={MAX_ZOOM} step=".005" value={c.zoom??1} onChange={e=>edit({type:'zoom',clipId:c.id,zoom:+e.target.value})}/></label>
  <label>{t('색감','Grade')}<select value={c.grade??''} onChange={e=>edit({type:'grade',clipId:c.id,grade:(e.target.value||null) as Grade|null})}>
   {[undefined,...GRADES].map(g=><option key={g??''} value={g??''}>{gradeName(g,ko)}</option>)}</select></label>
  {current?.kind==='video'&&<>
   <label className="m-check"><input type="checkbox" checked={!!c.muted} onChange={e=>edit({type:'audio',clipId:c.id,muted:e.target.checked})}/>{t('클립 소리 끄기','Mute clip audio')}</label>
   <label>{t('클립 볼륨','Clip volume')} · {c.gain??100}%<input type="range" disabled={c.muted} min={0} max={MAX_GAIN} step={5} value={c.gain??100} onChange={e=>edit({type:'audio',clipId:c.id,gain:+e.target.value})}/></label>
  </>}
  <label>{t('끝 페이드 · 초','End fade (s)')}<input type="number" min={0} max={MAX_FADE_MS/1000} step=".05" value={(draft.fadeOutMs??0)/1000} onChange={e=>{const ms=Math.round(+e.target.value*1000);edit({type:'fade',ms:ms<100?0:Math.min(ms,MAX_FADE_MS),audio:draft.fadeOutAudio})}}/></label>
  {!!draft.fadeOutMs&&<label className="m-check"><input type="checkbox" checked={!!draft.fadeOutAudio} onChange={e=>edit({type:'fade',ms:draft.fadeOutMs??0,audio:e.target.checked})}/>{t('소리도 함께','Fade audio too')}</label>}
 </div>
 <Join clips={clips} i={index} ko={ko} onChange={v=>join(index,v)}/>
 <InsertControls effects={effects} jump={jump} pause={pauseStage} importSource={add} rows={rows} c={layer} update={updateLayer} time={absolute} {...{ko,assets}}/>
 <Layers effects={effects} {...{c,update,time,ko,assets}}/></>}
 </aside></fieldset>
 {c&&<div className="m-transport">
 <button aria-label={t('이전 씬','Previous scene')} onClick={()=>jump(starts[Math.max(0,index-1)])}><SkipBack size={15}/></button>
 <button className="m-play" aria-label={playAll?t('일시정지','Pause'):t('재생','Play')} disabled={!current} onClick={()=>{if(!playAll&&absolute>=total-10)jump(0,true);else run(!playAll)}}>{playAll?<Pause size={16}/>:<Play size={16}/>}</button>
 <button aria-label={t('다음 씬','Next scene')} disabled={index===clips.length-1} onClick={()=>jump(starts[index+1])}><SkipForward size={15}/></button>
 <input aria-label={t('전체 재생 위치','Timeline position')} type="range" min={0} max={total} value={Math.min(total,before+time)} onChange={e=>jump(+e.target.value)}/>
 <span>{clock(before+time)} / {clock(total)}</span>
 {shuttle.speed!==0&&<output className="m-shuttle">{shuttle.speed<0?'◀◀ ':'▶▶ '}{Math.abs(shuttle.speed)}×</output>}
 <ShortcutHelp ko={ko} open={help} setOpen={setHelp} actions={helpActions}/>
 <span className="visually-hidden" aria-live="polite">{spoken}</span></div>}
 <div className="m-track"  onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(progress||e.target instanceof Element&&e.target.closest('.mx-lanes')&&!e.target.closest('.main-lane'))return;const a=assets.find(f=>f.path===e.dataTransfer.getData('media'));if(a)add(a)}}>
 <div>{c&&<button type="button" onClick={()=>{run(false);window.dispatchEvent(new CustomEvent('neko-scene-message',{detail:{id,text:'['+(index+1)+' · '+c.name+' · '+clock(before+time)+'] '+(cue?.text||'')}}))}}>{t('이 씬으로 대화','Discuss scene')}</button>}<b>{t('씬','Scenes')} · {clips.length} / {(total/1000).toFixed(1)}s</b>
 {(['undo','redo'] as const).map(direction=>{
   const undo=direction==='undo',label=undo?t('실행 취소','Undo'):t('다시 실행','Redo');
   return <button key={direction} type="button" aria-label={label} title={label+(undo?' (⌘/Ctrl Z)':' (⌘/Ctrl Shift Z)')}
     disabled={!!progress||!(undo?history.canUndo():history.canRedo())} onClick={()=>restoreEdit(direction)}>
     {undo?<Undo2 size={16}/>:<Redo2 size={16}/>}
   </button>;
 })}
 {c&&!progress&&<><button aria-label="Earlier"  onClick={()=>move(index,index-1)}><ArrowLeft size={15}/></button><button disabled={!canSplitAt(draft,index,time)} title={t('분할 (S · ⌘/Ctrl B)','Split (S · ⌘/Ctrl B)')} onClick={()=>{const next=splitAtPlayhead(draft,index,time);if(next)change(next,index+1)}}><Scissors size={15}/>{t('분할','Split')}</button><button aria-label="Later" onClick={()=>move(index,index+1)}><ArrowRight size={15}/></button><button aria-label="Remove scene" onClick={()=>timelineCommit({...draft,clips:clips.filter(x=>x!==c)},before,index)}><Trash2 size={15}/></button></>}</div>
 {clips.length>0&&active&&<TrackStack energyByUrl={energyByUrl} ripple={ripple} toggleRipple={()=>toggleRipple(v=>!v)} importSource={add} project={id} fps={output.fps} pause={()=>{run(false);video.current?.pause()}} draft={draft} busy={!!progress} commit={timelineCommit} clips={clips} assets={assets} at={before+time} selected={index} jump={jump} move={(a,b)=>{if(!progress)move(a,b)}} ko={ko}/>}</div>
 {proof&&active&&<div className="mx-proof"><video key={proof} controls playsInline crossOrigin={proofCors} src={proof} onLoadStart={initPreviewVolume} onError={proofError}/><button onClick={()=>proofUrl('')}>×</button></div>}
 <ExportSettings output={output} onChange={v=>{configure(v);proofUrl('');link([])}} ko={ko} portrait busy={!!progress}/>
 <footer>{linked.length>0&&<button type="button" disabled={!!progress||!c||!!missingLocal.length} title={t('현재 화면 비율 · 로컬 엔진에서 실행','Current layout · run in the local engine')} onClick={exportRecipe}>{t('로컬 렌더 지시서 저장','Save local render recipe')}</button>}<button disabled={!!progress||!c||!!missingLocal.length} onClick={()=>render(true)}>{t('전환·효과 미리보기','Preview mix')}</button>{(Object.keys(platforms) as Target[]).filter(p=>view==='none'?p==='none':p!=='none').map(p=><label key={p}><input type="checkbox" disabled={!!progress} checked={targets.includes(p)} onChange={()=>check(targets.includes(p)?targets.filter(x=>x!==p):[...targets,p])}/>{p==='none'?t('원본 비율','Original'):platforms[p]}</label>)}
 {pc.state.supported&&<button type="button" className={choice==='pc'?undefined:'m-secondary'} disabled={!targets.length||!clips.length||!!progress} title={t('계정 서버가 작업을 보내고 내 PC가 출력해요','The server sends the job and your PC renders it')} onClick={()=>void renderOnPc()}>{t('내 PC에서 출력','Render on my PC')}</button>}
 <button className={choice==='pc'?'m-secondary':undefined} disabled={!targets.length||!clips.length||!!progress||!!missingLocal.length} onClick={()=>render()}>{progress||(linked.length?t('로컬 출력','Render locally'):t('선택 출력','Export selected'))}</button>
 {links.map(x=><a key={x.label} download={id+'-'+x.label+'.mp4'} href={x.url}>↓ {x.label}</a>)}
 <PcRenderStatus pc={pc} t={t} clips={clips} ko={ko} play={playPc}/>
 {err&&<small role="alert">{err}</small>}</footer></section>
}
