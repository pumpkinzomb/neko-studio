import {useContext as useAssetContext} from 'react';
import {rewireCuts} from '../edit-workflow.mjs';
import {printKey} from '../viewer-check.mjs';
import {editDigest} from './productionReview';
// Without it (no secure context) the export still works; it only cannot be linked to the saved cut.
const originOf=async(...edit:Parameters<typeof printKey>)=>({edit:await editDigest(printKey(...edit)).catch(()=>undefined)});
import {AssetUse,placeAsset,resolveAsset} from './assetUse';
import {generatedAsset} from '../asset-paths.mjs';
import {hasCutFrame,waitForCutFrame,mediaTick,enterNext} from './cutHandoff';
import {usePlaybackProxy} from './usePlaybackProxy';
import {useLayoutEffect as useStageLayout} from 'react';
import {ProductionReview} from './ProductionReviewPanel';
import {regionAt,rangeText,type Region} from './RenderRange';
import {LayerPanel} from './LayerPanel';
import {useEffects} from './EffectClipboard';
import {rippleEdit} from './rippleEdit';
import {readOrigin,readSynced,writeDraft,writeOrigin,type Origin} from './draftSync';
import {stable} from './editCompare';
import {useViewLog} from './viewLog';
import {EditHistory,historyShortcut} from './editHistory';
import {Undo2,Redo2} from 'lucide-react';
import {connectFile,localPaths} from './localMedia';
import {TimelineSync} from './TimelineSync';
import {applyTimeline,GRADES,MAX_GAIN,MAX_ZOOM,MAX_FADE_MS,type Grade,type TimelineEdit} from '../timeline.mjs';
import {cameraFrame,mediaLook,fadeCover,gradeName} from './clipLook';
import {comicTitle,storyCue,storyTitle,endingAt} from './storyStyle';
import {EditPD} from './EditPD';
import {reviewOutput} from './pdEdit';
import {GridSnap} from './GridSnap';
import {Magnet,MonitorPlay,ArrowDownToLine} from 'lucide-react';
import {RangeInput} from './TextSelection';
import {typeStyle,TypePanel,captionMotion} from './Typography';
import {sourceLength} from './sourceLength';
import {place} from './laneEdit';
import {independent,trackView,applyTrackView,timelineLength} from './independentTracks';
import {StagePan,StageItem,PlatformGuide} from './StageTools';
import {Layers as GuideIcon} from 'lucide-react';
import {ReviewClips,linkLabel} from './ReviewClips';
import {fromRenderer,projectSourceIds,registerProjectSources,sourceName,type LinkState} from './rendererLinks';
import {currentAccount} from './accountStorage';
import {rememberFile,reopenFile,rememberedVideoPaths,droppedHandles,filesWithHandles} from './localLinks';
import {insertionPoint} from './mediaPlacement';
import {ExportSettings,useOutput} from './ExportSettings';
import {createError,useRenderJobs} from './PcRender';
import {renderLookProblem} from '../render-look.mjs';
import {detachInsertAudio,detachAudio,tracks,activeItems,lockedChange,isSound,isStill} from './tracks';
import {InsertControls,InsertPreview} from './VideoInserts';
import {visibleInserts,sliceInserts} from './videoLayers';
import {captionStyle} from './captionDirection';
import {Layers,TrackStack} from './TrackStack';
import {openChecks} from '../caption-state.mjs';
import {Join,publish} from './LiveCut';
import {arrangement} from './manualModel';
import type {Transition} from './cut/cutModel';
import {useContext,useEffect,useMemo,useRef,useState,type CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {PdChatComposer,PdChatContext,PdChatStream} from './PdChat';
import {ExportDialog} from './ExportDialog';
import {EditorMedia,SourcePreview,droppedFiles} from './EditorMedia';
import {exportDestinations,fitSizes,readSizes,viewLabel,type Destination,type PanelSizes} from './editorLayout';
import {Download,MessageSquare,PanelLeft,PanelRight,Sparkles,X} from 'lucide-react';
import './editor.css';
import {graphCutPosition,type CutPoint} from './shotGraphTrace';
import {reviewPosition,planCutSeed,seedFromExport,seedFromShots} from './cutSeed';
import {cutShots} from './cut/cutModel';
import type {Production} from './production';
import {checkTimeline,isReviewCut} from '../timeline.mjs';
import {Scissors,Play,Pause,SkipBack,SkipForward,ArrowLeft,ArrowRight,Trash2} from 'lucide-react';
import {getArtifacts,uploadWorkspaceFile} from './api';
import type {Artifact} from './types';
import {useI18n} from './LocaleContext';
import {reviewSource,warnOnUnload,watchTimeline} from './timelinePull';
import {checkTimeline as checkedPreview} from '../timeline.mjs';
import {PreviewLevel,usePreviewLevel} from './PreviewLevel';
import {safeInsets} from './safeArea/safeModel';
import {cuePlayer} from './cueAudio';
import {AudioPeaks} from './AudioPeaks';
import {splitClip,makeJob,platforms,SERVER_CLIPS,type Clip,type Draft,type Target} from './manualModel';
import {ShortcutHelp} from './ShortcutHelp';
import {boundaryMs,stepMs,type ActionType} from './timelineKeys';
import {useShuttle,useTimeAnnouncer,useTimelineKeys} from './usePlayheadScrub';
import {canSplitAt,cutBoundaries,splitAtPlayhead,trimAtPlayhead} from './playheadEdit';
import './manual.css';
import {ProjectOverview,type OverviewActions} from './ProjectOverview';

export function ManualEditor({id,title,production,onClose,files,refresh,active,startAt,entry,onPosition,reviewOnly=false,sessionFiles,onOpenEditor,onEmptyReview,overview}:{overview?:OverviewActions;reviewOnly?:boolean;onEmptyReview?:()=>void;sessionFiles?:Map<string,File>;onOpenEditor?:()=>void;
 id:string;title?:string;production?:Production;onClose?:()=>void;files:Artifact[];refresh:()=>void;active:boolean;startAt:number;entry?:{shot?:string;path?:string;point?:CutPoint};
 onPosition:(position:{at:number;total:number})=>void;
}){
 const effects=useEffects();
 const energyByUrl=useRef<Record<string,import('./musicMap').MusicMap|null>>({});

 const ko=useI18n().locale==='ko';
 const t=(a:string,b:string)=>ko?a:b;
 const key='neko.manual.v1.'+id;
 const [draft,set]=useState<Draft>({version:1,heading:'',clips:[],overlays:[]});
 const [ready,load]=useState(false),[{index,time},setCursor]=useState({index:0,time:0}),[remote,pool]=useState(files);
 const [local,setLocal]=useState<Artifact[]>([]);
 const urls=useRef(new Map<string,Artifact>());
 const mounted=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;for(const a of urls.current.values())URL.revokeObjectURL(a.url);urls.current.clear()}},[]);
 const media=useMemo(()=>[...remote,...local],[remote,local]);
 const grant=useRef({key:'',handle:''});
 const [remembered,restore]=useState<string[]>([]);
 const beforeCut=!reviewOnly&&!!sessionFiles&&ready&&!draft.clips.length&&!production;
 useEffect(()=>{
   if(!beforeCut||!sessionFiles)return;
   let stopped=false;
   void rememberedVideoPaths(id).catch(()=>[]).then(paths=>{
     if(!stopped)restore([...new Set([...sessionFiles.keys(),...paths])].filter(p=>/\.(mp4|mov|m4v|webm)$/i.test(p)));
   });
   return()=>{stopped=true};
 },[beforeCut,sessionFiles,id]);
 const [registered,setRegistered]=useState<string[]>([]);
 useEffect(()=>{
   if(reviewOnly||!active||!ready||!currentAccount())return;
   let controller:AbortController|undefined;
   function read(event?:Event){
     if(event?.type==='studio-sources-change'&&(event as CustomEvent).detail?.id!==id)return;
     controller?.abort();
     controller=new AbortController();
     const {signal}=controller;
     void projectSourceIds(id,signal).then(ids=>{
       if(!signal.aborted)setRegistered(ids);
     }).catch(()=>{/* Transient failure: retain previously verified sources. */});
   }
   read();
   window.addEventListener('studio-sources-change',read);
   window.addEventListener('focus',read);
   return()=>{controller?.abort();window.removeEventListener('studio-sources-change',read);window.removeEventListener('focus',read)};
 },[reviewOnly,active,ready,id]);
 const linked=useMemo(()=>localPaths(draft),[draft]);
 const devicePaths=[...new Set([...linked,...registered])];
 const restorePaths=beforeCut?[...new Set([...devicePaths,...remembered])]:devicePaths;
 const grantKey=JSON.stringify([id,devicePaths.slice().sort(),restorePaths.slice().sort()]);
 const [issues,setIssues]=useState<Record<string,LinkState>>({});
 const [linkRetry,recheckLinks]=useState(0);
 useEffect(()=>{for(const f of local)sourceName(id,f.path,f.name)},[local,id]);
 const missingLocal=restorePaths.filter(path=>!urls.current.has(path));
 const unresolved=missingLocal.filter(path=>issues[path]&&issues[path]!=='checking');
 useEffect(()=>{
   if(!active||!ready||!missingLocal.length)return;
   let stopped=false;
   const controller=new AbortController();
   const report=(path:string,state:LinkState)=>{
     if(!stopped)setIssues(prev=>({...prev,[path]:state}));
   };
   setIssues(Object.fromEntries(missingLocal.map(path=>[path,'checking' as const])));
   async function reconnect(){
     for(const path of missingLocal){
       if(stopped)return;
       try{
         const file=sessionFiles?.get(path)??await reopenFile(id,path);
         if(!file||stopped)continue;
         const item=await connectFile(file);
         if(item.path!==path)report(path,'changed');
         if(stopped||item.path!==path||urls.current.has(path))URL.revokeObjectURL(item.url);
         else {urls.current.set(path,item);setLocal([...urls.current.values()])}
       }catch(e){if(e instanceof DOMException&&e.name==='NotFoundError')report(path,'missing')}
     }
     const missing=missingLocal.filter(path=>devicePaths.includes(path)&&!urls.current.has(path));
     await fromRenderer(id,missing,controller.signal,async(file,path)=>{
       const item=await connectFile(file,new Set([path]));
       if(!item)return;
       if(stopped||urls.current.has(path))URL.revokeObjectURL(item.url);
       else {sessionFiles?.set(path,file);urls.current.set(path,item);setLocal([...urls.current.values()])}
     },report,item=>{
       if(stopped||urls.current.has(item.path))return;
       urls.current.set(item.path,item);setLocal([...urls.current.values()]);
     }).catch(()=>{/* Keep manual relinking available. */});
     if(!stopped)setIssues(prev=>Object.fromEntries(Object.entries(prev).map(([k,v])=>[k,v==='checking'?'unknown':v])));
   }
   void reconnect();
   return()=>{stopped=true;controller.abort()};
 },[active,ready,grantKey,linkRetry]);
 // Keep leases alive only for a visible editor. On wake, re-acquire
 // expired leases without replacing files linked manually in the meantime.
 useEffect(()=>{
   const streams=local.filter(a=>a.url.startsWith('http://127.0.0.1:')&&devicePaths.includes(a.path));
   if(!active||!streams.length)return;
   const controller=new AbortController();
   const refresh=async()=>{
     if(document.hidden)return;
     for(const item of streams){
       let status=0;
       try{
         status=(await fetch(item.url,{method:'HEAD',signal:controller.signal,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'})).status;
       }catch{/* renderer may have restarted */}
       if(controller.signal.aborted)return;
       if((status===0||[404,409,410].includes(status))&&urls.current.get(item.path)===item){
         urls.current.delete(item.path);
         setLocal([...urls.current.values()]);recheckLinks(n=>n+1);
       }
     }
   };
   const timer=setInterval(refresh,10*60_000);
   document.addEventListener('visibilitychange',refresh);
   return()=>{controller.abort();clearInterval(timer);document.removeEventListener('visibilitychange',refresh)};
 },[active,local,grantKey]);
 async function replaceOriginal(path:string,file:File){
   if(progress||reading.current||!missingLocal.includes(path))return;
   const [item]=await linkLocal([file]);
   if(!item||item.path===path||!mounted.current||liveDraft.current!==draft||urls.current.has(path))return;
   if(isSound(path)!==isSound(item.path)||isStill(path)!==isStill(item.path)){
     fail(t('같은 종류의 파일을 선택하세요.','Choose the same media type.'));return;
   }
   const old=sourceName(id,path)||path.slice(6,14);
   if(!confirm(t(old+' → '+file.name+'\n이 원본을 쓰는 모든 구간을 교체할까요? 컷과 자막은 유지돼요. 길이와 싱크를 확인하세요.',old+' → '+file.name+'\nReplace all uses? Cuts and captions stay intact. Check duration and sync.')))return;
   change(JSON.parse(JSON.stringify(draft,(k,v)=>k==='path'&&v===path?item.path:v)));
 }
 async function linkLocal(files:File[],expected?:Set<string>){
   let skipped=0;
   const result:Artifact[]=[];
   status(t('기기에서 파일 확인 중','Checking files on device'));fail('');
   try{
     for(const file of files){
       let item:Artifact|undefined;
       try{item=expected?await connectFile(file,expected):await connectFile(file)}
       catch{skipped++;continue}
       if(!item){skipped++;continue}
       expected?.delete(item.path);
       if(!mounted.current||urls.current.has(item.path))URL.revokeObjectURL(item.url);
       else urls.current.set(item.path,item);
       if(!mounted.current)break;
       result.push(urls.current.get(item.path)!);
       sessionFiles?.set(item.path,file);
       try{await rememberFile(id,item.path,file)}catch{fail(t('이번에만 연결됐어요. 파일 권한을 저장하지 못했어요.','Linked for this session. File access could not be saved.'))}
     }
     if(result.length&&currentAccount()){
       try{await registerProjectSources(id,result.map(item=>item.path))}
       catch{if(mounted.current)fail(t('이 기기에서 열었지만 프로젝트에 연결 정보를 저장하지 못했어요.','Opened locally, but project registration failed.'))}
     }
     if(skipped&&mounted.current)fail(expected
       ?t(`원본과 일치하지 않거나 중복된 파일 ${skipped}개를 건너뛰었어요.`,`Skipped ${skipped} unmatched or duplicate files.`)
       :t(`파일 ${skipped}개를 읽지 못했어요.`,`Could not read ${skipped} files.`))
   }catch{fail(t('파일 형식 또는 보안 연결을 확인하세요.','Check the file format and secure context.'))}
   finally{if(mounted.current){setLocal([...urls.current.values()]);status('')}}
   return result;
 }
 const [targets,check]=useState<Target[]>(['shorts','reels','tiktok']);
 const [progress,status]=useState(''),[err,fail]=useState(''),[links,link]=useState<{label:string;url:string}[]>([]);
 const [snapGrid,gridOn]=useState(()=>localStorage.getItem('neko.stage.snap')!=='off');
 const [guide,guideOn]=useState(true);
 const waitingCut=useRef<null|(()=>void)>(null);
 const cancelCut=()=>{waitingCut.current?.();waitingCut.current=null};
 const pauseStage=()=>{cancelCut();run(false);video.current?.pause()};
 const [view,show]=useState<Target>('none');
 const [dimensions,setDimensions]=useState<{url:string;ratio:number;edge:number}>();
 const first=media.find(f=>f.path===draft.clips[0]?.path)?.url;
 useEffect(()=>{
   if(!first)return;
   let live=true;
   const el=document.createElement(media.find(f=>f.url===first)?.kind==='image'?'img':'video');
   const measure=()=>{
     const [w,h]=el instanceof HTMLImageElement?[el.naturalWidth,el.naturalHeight]:[el.videoWidth,el.videoHeight];
     if(live&&w>0&&h>0)setDimensions({url:first,ratio:w/h,edge:Math.min(w,h)});
   };
   if(el instanceof HTMLImageElement)el.onload=measure;
   else{el.preload='metadata';el.onloadedmetadata=measure}
   if(first.startsWith('http://127.0.0.1:'))el.crossOrigin='anonymous';
   el.src=first;
   return()=>{live=false;el.removeAttribute('src');if(el instanceof HTMLVideoElement)el.load()};
 },[first]);
 const currentSource=dimensions?.url===first?dimensions:undefined;
 const ratio=currentSource?.ratio??0;
 const [output,configure]=useOutput(id,currentSource?.edge);
 const aspect=view==='none'?ratio||16/9:9/16;
 // A timeline-only review mounts its monitor after the server draft arrives.
 const [el,monitor]=useState<HTMLDivElement|null>(null);
 useStageLayout(()=>{
   if(!el)return;
   const toolbar=el.querySelector<HTMLElement>('.stage-platform');
   const observer=new ResizeObserver(entries=>{
     const entry=entries.find(e=>e.target===el);
     const css=getComputedStyle(el);
     const width=entry?.contentRect.width??el.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight);
     const height=entry?.contentRect.height??el.clientHeight-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom);
     const available=height-(toolbar?toolbar.getBoundingClientRect().height+(parseFloat(css.rowGap)||0):0);
     if(width&&height)el.style.setProperty('--frame-width',Math.max(1,Math.min(width,available*aspect))+'px');
   });
   observer.observe(el);if(toolbar)observer.observe(toolbar);
   return()=>observer.disconnect();
 },[aspect,el]);
 const video=useRef<HTMLVideoElement>(null);
 const pick=(index:number)=>setCursor(old=>old.index===index?old:{...old,index});
 const seek=(time:number)=>setCursor(old=>old.time===time?old:{...old,time});
 const tickTime=(time:number)=>setCursor(old=>mediaTick(old,index,time));
 const [tab,switchTab]=useState('monitor');
 const [binSelection,selectSource]=useState<{project:string;path:string}>();
 const [playAll,run]=useState(false);
 const [cropping,setCropping]=useState<number>();
 const clips=draft.clips,c=clips[index],safe=view==='none'?{top:.05,bottom:.05,left:.04,right:.04}:safeInsets(view);
 const assets=useMemo(()=>media.filter(f=>generatedAsset(f.path)||isReviewCut(f.path)||/^(local\/[^/]+|uploads\/[^/]+|production\/vimax\/scene_\d+\/shots\/\d+\/(first_frame|last_frame|video))\.(png|webp|jpe?g|mp4|webm|mov|m4v|gif|wav|mp3|m4a|aac|ogg|flac)$/i.test(f.path)),[media]);
 const outputs=useMemo(()=>media.filter(f=>f.kind==='video'&&f.path.startsWith('exports/')).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),[media]);
 const rows=useMemo(()=>tracks(draft),[draft]);
 const [chosenLayer,selectLayer]=useState<number>();
 const activeRow=rows.find(row=>row.id===chosenLayer)??rows[0];
 const [audioMaps,setAudioMaps]=useState<Record<string,import('./musicMap').MusicMap|null>>({});
 const current=assets.find(f=>f.path===c?.path);
 const playback=usePlaybackProxy(current?.kind==='video'?current.url:undefined,active);
 const standby=useRef<HTMLVideoElement>(null);
 const upcoming=clips[index+1];
 const nextAsset=active&&upcoming?assets.find(f=>f.path===upcoming.path&&f.kind==='video'):undefined;
 const nextUrl=nextAsset&&nextAsset.path===current?.path?playback.url:nextAsset?.url;
 const control=usePreviewLevel(active);
 const [choice,offer]=useState<{local:Draft;server:Draft;revision:number;showServer:boolean}>();
 const [lateLayer,markLate]=useState<number>();
 useEffect(()=>markLate(undefined),[id,draft]);
 const [reviewStatus,reportReview]=useState('');
 const reviewRev=useRef(0);
 function acceptReview(incoming:Draft,revision:number,local:Draft|null){
   const both=reviewSource(local,incoming,revision,localStorage.getItem('neko.compare.base.'+id))==='both';
   offer(both&&local?{local,server:incoming,revision,showServer:true}:undefined);
   reviewRev.current=revision;
   reportReview(t('서버 최신본 따라보기','Following server')+' · r'+revision);
   return both;
 }
 useEffect(()=>{
   if(!reviewOnly||!choice)return;
   window.addEventListener('beforeunload',warnOnUnload);
   return()=>window.removeEventListener('beforeunload',warnOnUnload);
 },[reviewOnly,choice]);
 function switchReview(){
   if(!choice)return;
   const next=independent(choice.showServer?choice.local:choice.server);
   pauseStage();set(next);
   if(next.clips.length)jump(0,false,next.clips,timelineLength(next));
   else{pick(0);seek(0);pending.current=0}
   offer({...choice,showServer:!choice.showServer});
 }
 const loudness=Math.min(1,control.level*(c?.gain??100)/100);
 useEffect(()=>{let alive=true;
 (async()=>{const {artifacts}=await getArtifacts(id);
 const seed=artifacts.find(f=>f.path==='production/manual-edit.json');
 const saved=localStorage.getItem(key);
 let data=saved?JSON.parse(saved):seed?await fetch(seed.url).then(r=>r.json()):null;
 let choosing=false;
 if(reviewOnly){
   try{
     const response=await fetch('/api/studio-timeline?session='+encodeURIComponent(id),{cache:'no-store'});
     if(!response.ok)throw Error();
     const server=await response.json();
     if(!alive)return;
     if(!Number.isSafeInteger(server.revision)||server.revision<0)throw Error();
     const latest=localStorage.getItem(key);
     if(latest!==saved&&latest)data=JSON.parse(latest);
     if(server.revision>0){
       const incoming=checkedPreview(server.data);
       choosing=acceptReview(incoming,server.revision,latest?data:null);
       data=incoming;
     }
   }catch{
     if(!alive)return;
     reportReview(t('서버 확인 실패 · 로컬 편집본 유지','Server unavailable · local edit retained'));
   }
 }
 if(!alive)return;
 if(data&&(data.version!==1||!Array.isArray(data.clips)))throw Error('Invalid edit');
 if(reviewOnly&&!choosing&&!data?.clips.length)onEmptyReview?.();
 const oldView=localStorage.getItem(key+'.template');
 const mode=oldView&&Object.hasOwn(platforms,oldView)?oldView as Target:data?.clips?.length&&!data.clips.some((c:Clip)=>isReviewCut(c.path)||c.path.startsWith('local/'))?'shorts':'none';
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
 const [history]=useState(()=>new EditHistory<{draft:Draft;index:number;time:number;origin:Origin}>());
 /** The version this draft belongs to; every undo step keeps its own. */
 const origin=useRef<Origin>(null!);origin.current??=readOrigin(id);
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
     writeDraft(id,next,origin.current);
     if(remember)history.push({draft,index,time,origin:origin.current},gesture.current);
     review([]);proofUrl('');set(d);pick(Math.max(0,Math.min(i,d.clips.length-1)));
     run(false);fail('');link([]);return true;
   }catch(e){fail(String(e));return false}
 }
 function restoreEdit(direction:'undo'|'redo'){
   if(!active||!ready||progress||reading.current)return;
   history.restore(direction,{draft,index,time,origin:origin.current},entry=>{
     if(!change(entry.draft,entry.index,false))return false;
     origin.current=entry.origin;writeOrigin(id,entry.origin);
     const clip=entry.draft.clips[entry.index];
     const same=clip?.id===c?.id&&clip?.startMs===c?.startMs;
     pending.current=same?0:entry.time;
     seek(entry.time);
     if(same&&clip&&video.current)video.current.currentTime=(clip.startMs+entry.time*(clip.rate??1))/1000;
     return true;
   });
 }
 useEffect(()=>{
   if(reviewOnly||!active||!ready||progress)return;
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
 async function insertMedia(items:Artifact[],position:number){
   if(!ready||progress||reading.current||!items.length)return;
   const visuals=items.filter(f=>!isSound(f.path));
   if(!visuals.length){fail(t('음악은 오디오 트랙에 놓아 주세요.','Drop music on an audio track.'));return}
   pauseStage();reading.current=true;status(t('원본 길이 확인 중','Reading source duration'));
   try{
     let next=draft;
     for(const [offset,f] of visuals.entries()){
       const durationMs=await sourceLength(f);
       if(!mounted.current||!reading.current||liveDraft.current!==draft)return;
       next=applyTimeline(next,{type:'clipAdd',index:position+offset,clip:{name:f.name,id:crypto.randomUUID(),path:f.path,startMs:0,durationMs,fit:true,focusX:.5,pan:{x:.5,y:.5},cues:[]}});
     }
     if(ripple&&position<clips.length){
       const shifted=rippleEdit(draft,next,position);
       if(!shifted){fail(t('리플 이동 시 클립이 겹쳐요.','Ripple would overlap clips.'));return}
       next=shifted;
     }
     if(change(next,position)){
       jump(arrangement(next.clips).starts[position],false,next.clips,timelineLength(next));
       if(visuals.length!==items.length)fail(t('음악은 미디어에서 오디오 트랙으로 끌어 놓으세요.','Drag imported music from Media to an audio track.'));
     }
   }catch{fail(t('원본 길이와 영상 트랙 잠금을 확인하세요.','Check source duration and the main track lock.'))}
   finally{reading.current=false;status('')}
 }
 function dropLayer(e:React.DragEvent,lane:number,ms=absolute){
   if(progress||reading.current)return;
   const f=assets.find(a=>a.path===e.dataTransfer.getData('media'));
   if(f){void add(f,lane,ms);return}
   if(!e.dataTransfer.files.length)return;
   const handles=droppedHandles(e.dataTransfer);
   void filesWithHandles(handles).then(files=>linkLocal(droppedFiles(files))).then(items=>{
     if(!mounted.current||liveDraft.current!==draft)return;
     if(items.length===1)void add(items[0],lane,ms);
     else fail(t('미디어에서 한 번에 하나씩 레이어에 놓으세요.','Drop one media item per layer at a time.'));
   });
 }
 async function add(f:Artifact,lane?:number,ms=0){
   if(lane==null)return insertMedia([f],clips.length);
   if(!ready||progress||reading.current)return;
   reading.current=true;fail('');status(t('원본 길이 확인 중','Reading source duration'));
   try{
     const duration=await sourceLength(f);
     if(!reading.current||liveDraft.current!==draft)return;
     const result=place(trackView(draft),{path:f.path,duration},lane,Math.round(ms));
     if(typeof result==='string'){
       fail(result==='occupied'?t('다른 클립과 겹쳐요. 빈 트랙에 놓아 주세요.','Overlaps another clip. Use an empty track.'):t('트랙 유형과 잠금을 확인하세요.','Check track type and lock.'));return;
     }
     const next=applyTrackView(draft,result.draft);
     if(change(next)){selectLayer(lane);jump(result.ms,false,next.clips,timelineLength(next))}
   }catch{fail(t('원본 길이를 읽지 못해 추가하지 않았어요.','Cannot read duration. Nothing added.'))}
   finally{reading.current=false;status('')}
 }
 function move(a:number,b:number){if(!clips[a]||!clips[b])return;const x=clips.slice();x.splice(b,0,...x.splice(a,1));change({...draft,clips:x},b)}
 const layout=useMemo(()=>arrangement(clips),[clips]);
 const {total:mainEnd,starts,transitions}=layout;
 const layerView=useMemo(()=>trackView(draft),[draft]);
 const total=layerView.clips[0].durationMs;
 const [selection,setSelection]=useState<{project:string;fps:number;region:Region}>();
 const [whole,setWhole]=useState(false);
 const frameCount=Math.max(1,Math.round(total*output.fps/1000));
 const region=selection?.project===id&&clips.length?regionAt(selection.region.startFrame*output.fps/selection.fps,
   selection.region.endFrame*output.fps/selection.fps,frameCount):undefined;
 function setRegion(value?:Region){
   setSelection(value?{project:id,fps:output.fps,region:value}:undefined);
   setWhole(false);proofUrl('');link([]);
 }
 function jobFor(target:Target,previewResolution?:number){
   const job=makeJob(id,draft,target,output,ratio);
   if(region&&!whole)Object.assign(job.look,{renderRange:region});
   if(previewResolution!==undefined){
     job.preview=true;
     Object.assign(job.look,{previewResolution});
   }
   return job;
 }
 const before=starts[index]||0;
 const layer=layerView.clips[0],absolute=before+time;
 const tail=absolute>=mainEnd&&total>mainEnd;
 // The saved revision that is playing, if what plays is one.
 const playing=useMemo(()=>{
   if(!playAll||!active||!clips.length)return;
   if(reviewOnly)return choice?.showServer===false?undefined:reviewRev.current||undefined;
   const synced=readSynced(id);
   try{return synced&&stable(synced.data)===stable(checkTimeline(draft))?synced.revision:undefined}catch{return}
 },[playAll,active,reviewOnly,choice,id,draft]);
 useViewLog(id,playing,absolute);
 const followEnabled=reviewOnly&&active&&ready&&!playAll&&choice?.showServer!==false;
 const followAllowed=useRef(false);followAllowed.current=followEnabled;
 const updatePreview=useRef<(d:Draft,r:number)=>void>(()=>{});
 updatePreview.current=(d,r)=>{
   const saved=localStorage.getItem(key);
   acceptReview(d,r,saved?JSON.parse(saved):null);
   const next=independent(d);
   set(next);
   const limit=timelineLength(next);
   if(next.clips.length)jump(Math.min(absolute,Math.max(0,limit-1)),false,next.clips,limit);
   else{pick(0);seek(0)}
 };
 useEffect(()=>{
   if(!followEnabled)return;
   const ctrl=new AbortController();
   const url='/api/studio-timeline?session='+encodeURIComponent(id);
   let pending=false,again=false,announced=0;
   const paused=()=>ctrl.signal.aborted||document.hidden||!followAllowed.current||video.current?.paused===false;
   async function follow(){
     if(paused())return;
     if(pending){again=true;return}
     pending=true;
     try{
       const read=async(path:string)=>{
         const res=await fetch(path,{cache:'no-store',signal:ctrl.signal});
         if(!res.ok)throw Error();
         const value=await res.json();
         if(!Number.isSafeInteger(value.revision)||value.revision<0)throw Error();
         return value;
       };
       const meta=announced>reviewRev.current?{revision:announced}:await read(url+'&versionOnly=1');
       if(paused())return;
       if(meta.revision===reviewRev.current){
         if(meta.revision)reportReview(t('서버 최신본 따라보기','Following server')+' · r'+meta.revision);
         return;
       }
       if(meta.revision<reviewRev.current)throw Error();
       const full=await read(url);
       if(!paused()&&full.revision>reviewRev.current)updatePreview.current(checkedPreview(full.data),full.revision);
     }catch{if(!ctrl.signal.aborted)reportReview(t('연결 대기 · 현재 화면 유지','Offline · keeping current preview'))}
     finally{pending=false;if(again){again=false;void follow()}}
   }
   const unsubscribe=watchTimeline(id,()=>reviewRev.current,r=>{
     announced=Math.max(announced,r??0);
     void follow();
   });
   void follow();
   document.addEventListener('pause',resume,true);
   function resume(e:Event){if(e.target===video.current)void follow()}
   window.addEventListener('focus',follow);
   document.addEventListener('visibilitychange',follow);
   return()=>{ctrl.abort();unsubscribe();document.removeEventListener('pause',resume,true);window.removeEventListener('focus',follow);document.removeEventListener('visibilitychange',follow)};
 },[id,followEnabled,ko]);
 useEffect(()=>{if(video.current)video.current.volume=loudness},[loudness,c?.id,current?.url,tail]);
 function updateLayer(p:Partial<Clip>){change({...draft,overlays:p.inserts??[]})}
 const clock=(ms:number)=>Math.floor(ms/60000)+':'+(Math.floor(ms/1000)%60).toString().padStart(2,'0')+'.'+String(Math.floor(ms%1000)).padStart(3,'0');
 const pending=useRef(0);
 const wasActive=useRef(false);
 useEffect(()=>{if(reviewOnly&&ready&&active&&clips.length)onPosition({at:absolute/1000,total:total/1000})},[reviewOnly,ready,active,absolute,total]);
 function compareJump(clipId:string,offset:number){
   pauseStage();
   const i=clips.findIndex(v=>v.id===clipId);
   if(i>=0)jump(layout.starts[i]+offset);
 }
 // The idea sheet points at a scene. Where the draft here has the clip, its own order counts, not the saved one's.
 const pointed=useRef<(e:Event)=>void>(()=>{});
 pointed.current=e=>{
  const d=(e as CustomEvent).detail,i=clips.findIndex(v=>v.id===d.clip_id);
  if(d.id!==id||!active||!ready||!clips.length)return;
  if(d.path){
   const at=graphCutPosition(clips,d,layout.starts);
   if(at!==undefined){e.preventDefault();pauseStage();jump(at);}
   return;
  }
  e.preventDefault();pauseStage();
  const v=clips[i];
  jump(v?layout.starts[i]+Math.min(v.durationMs-1,Math.max(0,((d.source_ms??v.startMs)-v.startMs)/(v.rate??1))):d.at_ms);
 };
 useEffect(()=>{const go=(e:Event)=>pointed.current(e);window.addEventListener('studio-seek',go);return()=>window.removeEventListener('studio-seek',go)},[]);
 function entryPosition(next:Clip[], offsets:number[], duration:number){
   return entry?.point ? graphCutPosition(next,entry.point,offsets) : reviewPosition(next,offsets,entry?.shot,startAt*1000,duration);
 }
 function jump(ms:number|undefined,play=false,next=clips,limit=total){
   if(ms===undefined||!next.length)return;
   cancelCut();
   selectSource(undefined);setFocus('clip');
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
   if(active&&!wasActive.current&&total){
     jump(entryPosition(clips,starts,total));
     setFocus('clip');
   }
   if(!active&&wasActive.current){
     video.current?.pause();run(false);onPosition({at:(before+time)/1000,total:total/1000});
   }
   wasActive.current=active;
 },[ready,active]);
 function join(i:number,v:Transition){
   if(!clips[i+1]||progress)return;
   change({...draft,clips:clips.map((x,k)=>i===k?{...x,join:{...v,to:clips[i+1].id}}:x)});
 }

 useStageLayout(()=>cancelCut,[active,playAll,index,c?.id,c?.startMs,c?.durationMs,upcoming?.id,upcoming?.startMs,nextUrl,playback.url,tail]);
 function advance(){
   if(waitingCut.current)return;
   if(playAll&&index+1<clips.length){
     const commit=()=>{waitingCut.current=null;pending.current=0;setCursor(old=>enterNext(old,index))};
     const next=standby.current;
     if(video.current&&next&&upcoming&&nextUrl&&!hasCutFrame(next,upcoming.startMs/1000)){
       // Freeze the outgoing decoder, including its audio. Do not replace
       // it with a blank element while the next source is still seeking.
       video.current.pause();
       if(next.error){run(false);fail(t('다음 클립을 불러올 수 없어요.','Cannot load the next clip.'));return}
       waitingCut.current=waitForCutFrame(next,upcoming.startMs/1000,commit,()=>{
         waitingCut.current=null;run(false);
         fail(t('다음 클립을 준비하지 못했어요. 원본 연결을 확인해 주세요.','Next frame unavailable. Check the source connection.'));
       });
       return;
     }
     commit();
   }
   else if(playAll&&total>mainEnd)seek(mainEnd-before);
   else run(false)
 }
 // The second decoder stays paused and muted at the next in-point.
 // It becomes the first child on advance; never seek a primed frame twice.
 useStageLayout(()=>{
   const el=standby.current;
   if(!el||!upcoming||!nextUrl)return;
   el.pause();
   el.muted=true;
   const target=upcoming.startMs/1000;
   const prime=()=>{if(Math.abs(el.currentTime-target)>.001)el.currentTime=target};
   if(el.readyState>=1)prime();
   else el.addEventListener('loadedmetadata',prime,{once:true});
   return()=>el.removeEventListener('loadedmetadata',prime);
 },[index,upcoming?.startMs,nextUrl,current?.url,tail]);
 const previousSource=useRef('');
 useStageLayout(()=>{
   const sourceKey=JSON.stringify([index,c?.id,c?.startMs,c?.rate,current?.url]);
   const sameSource=previousSource.current===sourceKey;
   previousSource.current=sourceKey;
   // A local file may arrive after the viewer has already scrubbed into this clip.
   if(reviewOnly&&c?.path.startsWith('local/')&&!current)return;
   const offset=reviewOnly||sameSource?time:pending.current;pending.current=0;
   if(!reviewOnly)seek(offset);
   if(c&&video.current){
     video.current.preservesPitch=true;
     video.current.playbackRate=c.rate??1;
     const target=(c.startMs+offset*(c.rate??1))/1000;
     if(Math.abs(video.current.currentTime-target)>.001)video.current.currentTime=target;
   }
 },[c?.id,c?.startMs,c?.rate,current?.url,index,playback.url,tail]);
 // NLE keys (timelineKeys.ts). Undo/redo stay with the history hotkey above; zoom lives in TrackStack.
 const [shuttleRate,setShuttleRate]=useState(1);
 // A proxy change preserves the clip-relative playhead above.
 useEffect(()=>{if(video.current)video.current.playbackRate=(c?.rate??1)*shuttleRate},[shuttleRate,c?.id,c?.rate,current?.url,playback.url]);
 const [help,setHelp]=useState(false);
 const {message:spoken,announce}=useTimeAnnouncer(output.fps);
 const go=(ms:number)=>{jump(ms);announce(Math.max(0,Math.min(ms,total)))};
 const shuttle=useShuttle({getMs:()=>absolute,total,seek:ms=>jump(ms),playing:playAll,
   play:()=>{if(current)run(true)},pause:pauseStage,setRate:setShuttleRate});
 useTimelineKeys(()=>editor.current,!reviewOnly&&active&&ready&&!progress&&clips.length>0,{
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
 const hasCues=useMemo(()=>clips.some(clip=>clip.fx?.some(f=>f.kind==='bell'||f.kind==='pop')),[clips]);
 const cueContext=useRef<AudioContext|null>(null);
 useEffect(()=>()=>{void cueContext.current?.close();cueContext.current=null},[]);
 const cueMonitor=useRef({level:control.level,speed:shuttleRate});
 cueMonitor.current={level:control.level,speed:shuttleRate};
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
   let player:ReturnType<typeof cuePlayer>|undefined;
   if(hasCues&&typeof AudioContext!=='undefined')try{
     const ctx=cueContext.current??=new AudioContext();
     if(ctx.state==='suspended')void ctx.resume().catch(()=>{});
     if(c.fx?.length)player=cuePlayer(c.fx,ctx);
   }catch{/* Audio device unavailable. Keep the picture and source audio playing. */}
   if(v){
     v.play().catch(e=>{if(e.name!=='AbortError')run(false)});
     const animated=c.camera||draft.overlays?.some(x=>x.keyframes?.length)||c.cues.some(q=>q.typography?.intro==='pop'||q.typography?.intro==='rise'||q.typography?.exit)||(draft.fadeOutMs&&index===clips.length-1);
     const cut=c.durationMs-(transitions[index]?.durationMs||0);
     // timeupdate may arrive a quarter second late. Check the media clock
     // every paint but only rerender animated tracks and cue boundaries.
     let id=0,last=time;
     const edges=c.cues.flatMap(q=>[q.startMs,q.endMs]);
     const tick=()=>{
       if(v!==video.current)return;
       if(!v.paused&&!v.seeking){
         const ms=Math.max(0,(v.currentTime*1000-c.startMs)/(c.rate??1));
         if(ms>=cut){v.pause();tickTime(cut);advance();return}
         player?.tick(ms,cueMonitor.current.level,cueMonitor.current.speed);
         if(animated||edges.some(t=>last<t&&ms>=t))tickTime(ms);
         last=ms;
       }
       id=requestAnimationFrame(tick);
     };
     id=requestAnimationFrame(tick);
     return ()=>{cancelAnimationFrame(id);player?.stop()};
   }
   const origin=performance.now()-time;
   const timer=setInterval(()=>{const elapsed=performance.now()-origin;if(elapsed>=c.durationMs-(transitions[index]?.durationMs||0))advance();else{player?.tick(elapsed,cueMonitor.current.level,1);tickTime(elapsed)}},50);
   return()=>{clearInterval(timer);player?.stop()};
 },[active,playAll,hasCues,c?.fx,c?.camera,c?.id,c?.rate,current?.url,playback.url,tail,total,c?.startMs,c?.durationMs,c?.cues,transitions[index]?.durationMs]);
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
 const pc=useRenderJobs(id,!reviewOnly&&active&&ready);
 const onLocalhost=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
 async function renderOnPc(previewResolution?:number){review([]);proofUrl('');fail('');link([]);run(false);video.current?.pause();
 try{
   status(t('PC 작업 등록 중','Queuing for your PC'));
   for(const p of previewResolution?[view]:targets){
     if(p==='none'&&!ratio)throw Error(t('원본 화면비를 확인해 주세요.','Source aspect unavailable.'));
     // Device-linked files are found by the PC itself; server files must exist here.
     if(clips.some(x=>!x.path.startsWith('local/')&&!assets.some(a=>a.path===x.path)))throw Error(t('소스 파일 누락','Missing media'));
     const body=jobFor(p,previewResolution);
     const problem=renderLookProblem(JSON.parse(JSON.stringify(body)));
     if(problem)throw Error(t('PC 렌더러가 읽을 수 없는 편집 설정이에요','The PC renderer cannot read this edit setting')+' · '+problem);
     try{await pc.create(previewResolution?"preview":p,body,await originOf(draft,output))}catch(e){throw Error(createError(e,t))}
   }
 }catch(e){fail(e instanceof Error?e.message:String(e))}finally{status('')}}
 function exportRecipe(){
   try{
     if(view==='none'&&!ratio)throw Error(t('원본 화면비를 확인해 주세요.','Check the source aspect ratio.'));
     const job=jobFor(view);
     if(job.shots.some(s=>!s.path.startsWith('local/'))||job.look.layers.some(x=>'path' in x&&x.path&&!String(x.path).startsWith('local/')))
       throw Error(t('기기 파일만 연결된 편집본에서 사용할 수 있어요.','Use local sources only for this recipe.'));
     const a=document.createElement('a');
     a.href=URL.createObjectURL(new Blob([JSON.stringify({version:draft.peakNormalize?3:region&&!whole?2:1,job})],{type:'application/json'}));
     a.download=id+'.neko.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
     fail('');
   }catch(e){fail(String(e))}
 }
 async function render(previewResolution?:number){const preview=previewResolution!==undefined;review([]);proofUrl('');fail('');link([]);run(false);video.current?.pause();
 try{
 const local=linked.length>0;
 if(local&&(!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||missingLocal.length))
   throw Error(t('Mac의 로컬 Studio에서 원본을 연결하거나 지시서를 사용하세요.','Use local Studio on Mac with linked originals or save a recipe.'));
 for(const p of preview?[view]:targets){
 if(p==='none'&&!ratio)throw Error(t('원본 화면비를 확인해 주세요.','Source aspect unavailable.'));
 if(!local&&clips.length>SERVER_CLIPS)throw Error(t('서버 출력은 '+SERVER_CLIPS+'씬까지예요. 내 PC에서 출력하세요.','Server export takes up to '+SERVER_CLIPS+' scenes. Use Render on my PC.'));
 status(platforms[p]);const body=jobFor(p,previewResolution);
 if(clips.some(x=>!assets.some(a=>a.path===x.path)))throw Error(t('소스 파일 누락','Missing media'));
 if(local&&(body.shots.some(s=>!s.path.startsWith('local/'))||body.look.layers.some(x=>'path' in x&&x.path&&!String(x.path).startsWith('local/'))))
   throw Error(t('로컬 출력은 모든 소스를 기기 파일로 연결하세요.','Link all sources locally to render.'));
 const origin=await originOf(draft,output);
 const payload=local?{...body,origin,handle:grant.current.key===grantKey?grant.current.handle:undefined}:{...body,origin};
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
 // ——— Full-screen editor presentation (layout, panels, export dialog). Data paths are the ones above. ———
 const pdChat=useContext(PdChatContext);
 const chat=pdChat&&pdChat.projectId===id?pdChat:null,front=chat?.front;
 useEffect(()=>{if(front&&active)front.current=c?{clip_id:c.id,at_ms:Math.round(absolute)}:null},[front,active,c?.id,absolute]);
 useEffect(()=>()=>{if(front)front.current=null},[front]);
 const [aiOpen,setAiOpen]=useState(false);
 const [seed,setSeed]=useState<{text:string;n:number}>();
 const [exportOpen,setExportOpen]=useState(false);
 const [focus,setFocus]=useState<'project'|'clip'>('project');
 const [clipTab,setClipTab]=useState<ClipTab>('basic');
 const lastClip=useRef<string|undefined|null>(null);
 useEffect(()=>{
   if(!ready)return;
   const clipId=c?.id;
   if(!clipId)setFocus('project');
   else if(lastClip.current!==null&&clipId!==lastClip.current)setFocus('clip');
   lastClip.current=clipId;
 },[ready,c?.id]);
 const layoutKey='neko.editor.layout.v1';
 const [wanted,setWanted]=useState(()=>{try{return readSizes(localStorage.getItem(layoutKey))}catch{return {}}});
 const [panels,setPanels]=useState<{media?:boolean;inspector?:boolean}>(()=>{try{return JSON.parse(localStorage.getItem(layoutKey+'.hidden')??'{}')??{}}catch{return {}}});
 const [viewport,setViewport]=useState({width:window.innerWidth,height:window.innerHeight});
 useEffect(()=>{const r=()=>setViewport({width:window.innerWidth,height:window.innerHeight});window.addEventListener('resize',r);return()=>window.removeEventListener('resize',r)},[]);
 const sizes=fitSizes(wanted,viewport,{top:52,ai:aiOpen?380:0});
 function resize(k:keyof PanelSizes,v:number){setWanted(w=>{const n={...w,[k]:Math.round(v)};try{localStorage.setItem(layoutKey,JSON.stringify(n))}catch{}return n})}
 function togglePanel(k:'media'|'inspector'){setPanels(p=>{const n={...p,[k]:!p[k]};try{localStorage.setItem(layoutKey+'.hidden',JSON.stringify(n))}catch{}return n})}
 useEffect(()=>{
   if(reviewOnly||!active)return;
   const prior=document.activeElement;
   document.documentElement.classList.add('nle-open');
   editor.current?.querySelector<HTMLElement>('.nle-back')?.focus({preventScroll:true});
   return()=>{document.documentElement.classList.remove('nle-open');if(prior instanceof HTMLElement&&prior.isConnected)prior.focus({preventScroll:true})};
 },[active]);
 const destinations=exportDestinations({render:pc.state,linkedLocal:linked.length>0,onLocalhost,missingLocal:missingLocal.length,clips:clips.length,serverClips:SERVER_CLIPS});
 const [pickedDestination,pickDestination]=useState<Destination|null>(null);
 const destination=pickedDestination&&destinations.options.some(o=>o.id===pickedDestination&&o.available)?pickedDestination:destinations.recommended;
 // Preserve the selected export and shot boundaries when opening from review.
 const [sourceChoice,chooseSource]=useState<{entry:typeof entry;kind:'shots'|'blank'}>();
 const sourceMode=sourceChoice?.entry===entry?sourceChoice?.kind:undefined;
 const plans=useMemo(()=>{
   if(!production)return {review:null,originals:null};
   const shots=cutShots(production).map(s=>({id:s.id,name:s.sceneTitle+' #'+(s.shotIndex+1),durationMs:s.durationMs,boardDir:s.boardDir}));
   const originals=planCutSeed(shots,media);
   return {review:planCutSeed(shots,media,entry?.path),originals:originals?.kind==='shots'?originals:null};
 },[production,entry?.path,media.map(f=>f.path+f.updatedAt).join('|')]);
 const seedPlan=sourceMode==='shots'?plans.originals:plans.review;
 const [serverTimeline,setServerTimeline]=useState('connecting');
 const [retry,tryAgain]=useState(0);
 const manualSeed=useRef(false);
 const storedDraft=()=>localStorage.getItem(key);
 const [opening,setOpening]=useState(false);
 // Opening a review is non-destructive. Only an actual edit persists this draft.
 const provisional=useRef<Draft>();
 useEffect(()=>{
   if(sourceMode==='blank')return;
   if(!active||!ready||serverTimeline!=='empty'||!seedPlan||reading.current)return;
   const original=liveDraft.current;
   const stored=storedDraft();
   const requested=manualSeed.current;
   // Other legacy media still require the explicit copy action.
   if(!requested&&seedPlan.kind==='export'&&!isReviewCut(seedPlan.source.path))return;
   if(!requested&&(stored!==null||original!==provisional.current&&
      (original.clips.length||original.heading||original.overlays?.length||original.tracks?.length)))return;
   if(requested&&original.clips.length)return;
   setOpening(true);
   let cancelled=false;
   async function prepare(plan:NonNullable<typeof seedPlan>){
     let next:Draft;
     if(plan.kind==='shots'){
       const lengths:Record<string,number>={};
       for(const shot of plan.shots){
         if(cancelled)return;
         const f=media.find(x=>x.path===shot.path);
         if(f)lengths[shot.path]=await sourceLength(f).catch(()=>0);
       }
       next=seedFromShots(plan.shots,lengths);
       next.clips.forEach((c,i)=>{c.id=plan.shots[i].id});
     }else{
       const duration=await sourceLength(plan.source);
       let path=plan.source.path;
       if(!isReviewCut(path)){
         const res=await fetch(plan.source.url);
         if(!res.ok)throw Error('Missing export');
         const blob=await res.blob();
         if(cancelled||original!==liveDraft.current)return;
         const {file}=await uploadWorkspaceFile(id,new File([blob],plan.source.name,{type:blob.type}));
         path=file.path;
         const {artifacts}=await getArtifacts(id);
         if(cancelled)return;
         if(!artifacts.some(f=>f.path===path))throw Error('Missing copy');
       }
       next=seedFromExport(path,duration,plan.shots);
     }
     checkTimeline(next);
     if(cancelled||liveDraft.current!==original||storedDraft()!==stored||reading.current)return;
     const layout=arrangement(next.clips);
     if(requested){
       if(!change({...original,clips:next.clips},0))return;
       refresh();
     }else{
       provisional.current=next;set(next);
     }
     setFocus('clip');fail('');
     jump(entryPosition(next.clips,layout.starts,layout.total),false,next.clips,layout.total);
   }
   void prepare(seedPlan).catch(()=>{if(!cancelled)fail(t('컷을 열지 못했어요. 다시 시도하거나 미디어를 선택하세요.','Unable to open this cut. Retry or choose media.'))})
     .finally(()=>{if(!cancelled){manualSeed.current=false;setOpening(false)}});
   return()=>{cancelled=true;setOpening(false)};
 },[active,ready,serverTimeline,seedPlan,entry,retry,key,startAt,sourceMode]);
 const workflowOwner=useRef('');
 workflowOwner.current=active&&!reviewOnly&&ready&&!opening&&!['connecting','conflict'].includes(serverTimeline)?id:'';
 async function rewire(ids:string[],from:string,file:Artifact){
   if(!mounted.current||workflowOwner.current!==id||liveDraft.current!==draft||progress||reading.current)throw Error('busy');
   const valid=()=>mounted.current&&workflowOwner.current===id&&liveDraft.current===draft&&reading.current;
   reading.current=true;pauseStage();
   try{
     const {artifacts}=await getArtifacts(id);
     const fresh=resolveAsset({project:id,file,target:'clip',token:''},id,artifacts);
     if(!valid()||!fresh||!['image','video'].includes(fresh.kind))throw Error('stale');
     const duration=fresh.kind==='image'?null:await sourceLength(fresh);
     if(!valid())throw Error('stale');
     const next=rewireCuts(draft,ids,from,fresh.path,duration);
     if(!change(next,index))throw Error('locked');
     pool(artifacts);
     jump(starts[index],false,next.clips,timelineLength(next));
   }finally{reading.current=false}
 }
 useEffect(()=>{
   if(reviewOnly||!active||!ready||!clips.length)return;
   return publish({id,clips,index,pick:i=>jump(starts[i]),move:(a,b)=>{if(!progress&&!reading.current)move(a,b)},join,
     rangeForCut:workflowOwner.current===id&&!progress?(clipId:string)=>{
       const i=clips.findIndex(v=>v.id===clipId);
       if(i<0||reading.current||liveDraft.current!==draft||workflowOwner.current!==id)return;
       pauseStage();jump(starts[i]);
       setRegion(regionAt(Math.floor(starts[i]*output.fps/1000),Math.ceil((starts[i]+clips[i].durationMs)*output.fps/1000),frameCount));
       setExportOpen(true);
     }:undefined,
     rewire:workflowOwner.current===id&&!progress?rewire:undefined});
 },[active,reviewOnly,ready,id,draft,index,progress,opening,serverTimeline,output.fps,frameCount]);
 const bridge=useAssetContext(AssetUse);
 const pendingAsset=active&&!reviewOnly&&bridge.request?.project===id?bridge.request:undefined;
 const currentRequest=useRef(pendingAsset);
 currentRequest.current=pendingAsset;
 async function confirmAsset(){
   if(!pendingAsset||!ready||opening||reading.current||progress)return;
   const at=absolute;
   pauseStage();reading.current=true;status(t('소재 확인 중','Checking asset'));fail('');
   try{
     const {artifacts}=await getArtifacts(id);
     if(!mounted.current||currentRequest.current!==pendingAsset)return;
     const file=resolveAsset(pendingAsset,id,artifacts);
     if(!file){fail(t('소재가 변경됐어요. 다시 선택하세요.','Asset changed. Choose it again.'));return}
     const duration=await sourceLength(file);
     if(!mounted.current||currentRequest.current!==pendingAsset)return;
     if(liveDraft.current!==draft){fail(t('편집본이 바뀌었어요. 다시 추가하세요.','Edit changed. Retry the insert.'));return}
     const next=placeAsset(draft,file,pendingAsset.target,duration,at);
     if(!change(next))return;
     pool(artifacts);
     if(pendingAsset.target==='layer')selectLayer(next.nextTrack!-1);
     else setFocus('clip');
     jump(pendingAsset.target==='clip'?arrangement(next.clips).starts.at(-1)!:at,false,next.clips,timelineLength(next));
     bridge.done?.(pendingAsset.token);
   }catch{if(mounted.current)fail(t('소재 길이와 트랙 잠금을 확인하세요.','Check duration and track lock.'))}
   finally{reading.current=false;if(mounted.current)status('')}
 }
 async function openTimeline(file:File){
   if(progress||reading.current||!ready||opening)return;
   try{
     if(file.size>8*1024*1024)throw Error();
     const next=independent(checkTimeline(JSON.parse(await file.text())));
     if(!mounted.current||liveDraft.current!==draft||reading.current)return;
     if(provisional.current!==draft&&(draft.clips.length||draft.heading||draft.overlays?.length||draft.tracks?.length)&&
         !confirm(t('현재 편집본을 바꿀까요? 실행 취소로 되돌릴 수 있어요.','Replace the current edit? You can undo this.')))return;
     pauseStage();
     if(!change(next,0))return;
     provisional.current=undefined;setRegion();
     chooseSource({entry,kind:'blank'});
     jump(0,false,next.clips,timelineLength(next));
   }catch{fail(t('Studio 타임라인 JSON을 확인하세요. 최대 8MB까지 열 수 있어요.','Choose a valid Studio timeline JSON up to 8 MB.'))}
 }
 function blankTimeline(){
   if(provisional.current!==draft||serverTimeline!=='empty'||storedDraft()!==null)return;
   pauseStage();
   chooseSource({entry,kind:'blank'});
   provisional.current=undefined;
   set({version:1,heading:'',clips:[],overlays:[]});pick(0);seek(0);
 }
 // Captions somebody still has to check, in the order they play; after the last one it starts over.
 const flagged=useMemo(()=>openChecks(clips),[clips]);
 function nextCheck(){
   const q=flagged.find(q=>Math.floor((q.atMs+q.endMs)/2)>before+time)??flagged[0];
   // On a phone the card stays open; its own "Show frame" goes to the picture.
   if(q){jump(Math.floor((q.atMs+q.endMs)/2));switchTab('clip')}
   return q;
 }
 function openCaptions(){
   pauseStage();setFocus('clip');setClipTab('captions');switchTab('clip');
   if(panels.inspector)togglePanel('inspector');
 }
 function startExport(){if(destination==='pc'||destination==='pc-queue')void renderOnPc();else void render()}
 function chooseView(mode:Target){show(mode);check([mode]);guideOn(mode!=='none');try{localStorage.setItem(key+'.template',mode)}catch{}}
 async function uploadFiles(fs:File[]){status(t('서버에 업로드 중','Uploading to server'));try{for(const f of fs)await uploadWorkspaceFile(id,f)}catch(x){fail(String(x))}finally{status('');refresh();getArtifacts(id).then(a=>pool(a.artifacts)).catch(e=>fail(String(e)))}}
 function discuss(){
   if(!c)return;
   run(false);
   const text='['+(index+1)+' · '+c.name+' · '+clock(before+time)+'] '+(cue?.text||'');
   if(chat){setAiOpen(true);setSeed(s=>({text,n:(s?.n??0)+1}));return}
   window.dispatchEvent(new CustomEvent('neko-scene-message',{detail:{id,text}}));
   onClose?.();
 }
 const [dropAt,showDrop]=useState<number|'player'>();
 function dragVideo(e:React.DragEvent,player=false){
   if(progress||!(e.dataTransfer.types.includes('media')||e.dataTransfer.types.includes('Files')))return;
   const target=e.target as Element;
   if(!player&&target.closest('.mx-lanes')&&!target.closest('.main-lane')){showDrop(undefined);return}
   e.preventDefault();e.stopPropagation();
   const lane=target.closest('.main-lane')?.getBoundingClientRect();
   const slot=player?(clips.length?index+1:0):lane?insertionPoint(starts,mainEnd,(e.clientX-lane.left)*total/lane.width):clips.length;
   if(e.type==='dragover'){e.dataTransfer.dropEffect='copy';showDrop(player?'player':slot);return}
   showDrop(undefined);
   const item=assets.find(f=>f.path===e.dataTransfer.getData('media'));
   if(item)void insertMedia([item],slot);
   else if(e.dataTransfer.files.length){
     const handles=droppedHandles(e.dataTransfer);
     void filesWithHandles(handles).then(files=>linkLocal(droppedFiles(files))).then(items=>{
       if(mounted.current&&liveDraft.current===draft)void insertMedia(items,slot);
     });
   }
 }
 function leaveDrop(e:React.DragEvent){
   if(!(e.relatedTarget instanceof Node&&e.currentTarget.contains(e.relatedTarget)))showDrop(undefined);
 }
 function outputChange(value:typeof output){pauseStage();configure(value);proofUrl('');link([])}
 const viewSelect=<select value={view} onChange={e=>chooseView(e.target.value as Target)}>{(Object.keys(platforms) as Target[]).map(p=><option key={p} value={p}>{viewLabel(p,ko)}</option>)}</select>;
 const clipTabs:[ClipTab,string][]=[['basic',t('기본','Basic')],['look',t('화면','Visual')],['audio',t('오디오','Audio')],['captions',t('자막','Captions')],['overlays',t('레이어','Layers')]];
 const showClip=focus==='clip'&&!!c;
 const style={'--nle-media':sizes.media+'px','--nle-inspector':sizes.inspector+'px','--nle-timeline':sizes.timeline+'px'} as CSSProperties;
 const frame=c?.camera&&!c.fit?cameraFrame(c,time):undefined;
 const stageLook=c?mediaLook(frame?{...c,zoom:frame.zoom}:c):{};
 const stage=clips.length?( <div className={comic?"m-frame story-frame comic-frame":story?"m-frame story-frame":"m-frame"} style={{height:'calc(var(--frame-width,180px) / '+aspect+')',aspectRatio:String(aspect)}}>
 <GridSnap enabled={snapGrid}>
 {headline&&<StageItem key={closing?"ending":"opening"} typography={headStyle} label={t('제목','Title')} limit={70} pause={pauseStage} point={draft.headingPoint??(story?{x:.5,y:comic?.143:.162}:undefined)}
 style={{top:safe.top*100+'%',left:'50%',transform:'translateX(-50%)',color:comic?'#ffffff':story?'#76e3d1':'#ffdb70',fontSize:'calc(var(--frame-width)*.07)',...typeStyle(headStyle)}}
 save={headingPoint=>change({...draft,headingPoint})} text={headline}
 edit={(heading,headingStyle=draft.headingStyle)=>change({...draft,headingStyle,[closing?"endingTitle":"heading"]:heading.split('\n').slice(0,2).join('\n')})}/>}
 {!tail&&<StagePan fit={story?false:c?.fit??true} pause={pauseStage} point={frame?.pan??c?.pan??{x:c?.fit?.5:c?.focusX??.5,y:!story&&c?.fit&&view!=='none'?.41:.5}} save={pan=>update({pan})}>
 {current?.kind==='video'?[<video data-cover-source={reviewOnly?id:undefined} key={index%2} ref={video} crossOrigin={current.url.startsWith('http://127.0.0.1:')?'anonymous':undefined} src={playback.url} onError={playback.error} playsInline onLoadStart={e=>{e.currentTarget.volume=loudness}} onEnded={e=>{if(e.currentTarget===video.current)advance()}} onTimeUpdate={e=>{const v=e.currentTarget;if(v!==video.current||v.seeking)return;tickTime(Math.min(c.durationMs,Math.max(0,(v.currentTime*1000-c.startMs)/(c.rate??1))));if(!v.paused&&(v.currentTime*1000-c.startMs)/(c.rate??1)>=c.durationMs-(transitions[index]?.durationMs||0)){v.pause();advance()}}} muted={!!c.muted||c.gain===0} style={{objectFit:c.fit?'contain':'cover',objectPosition:c.fit?'50% 41%':c.focusX*100+'% 50%',...stageLook}}/>,
 nextUrl&&<video key={1-index%2} ref={standby} aria-hidden="true" tabIndex={-1} muted playsInline preload="auto"
   crossOrigin={nextUrl.startsWith('http://127.0.0.1:')?'anonymous':undefined} src={nextUrl}
   style={{position:'absolute',opacity:0,pointerEvents:'none',width:'100%',height:'100%',top:0,left:0}}/>]:current?<img data-cover-source={reviewOnly?id:undefined} crossOrigin={current.url.startsWith('http://127.0.0.1:')?'anonymous':undefined} src={current.url} style={{objectFit:c.fit?'contain':'cover',objectPosition:c.fit?'50% 41%':c.focusX*100+'% 50%',...stageLook}}/>:<small role="status" className="nle-missing" data-connecting={c?.path.startsWith('local/') && (issues[c.path] ?? 'checking') === 'checking' || undefined}>{c?.path.startsWith('local/')?linkLabel(issues[c.path],ko):t('이 클립의 파일을 다시 연결하세요','Relink this clip\'s file')}</small>}
 </StagePan>}
 {c&&activeItems(layer,rows).map(({v,i,t:track})=>{
   const src=assets.find(a=>a.path===v.path)?.url;
   return <InsertPreview total={total} onLate={markLate} key={':'+i+':'+v.path} item={v} src={src} time={absolute}
     level={control.level} cropping={cropping===i&&!playAll&&!track.locked&&showClip&&clipTab==='overlays'} track={track} playing={playAll&&active} pause={pauseStage}
     put={next=>updateLayer({inserts:layer.inserts?.map((item,j)=>i===j?next:item)})}/>;
 })}
 {c?.fx?.map((f,i)=>f.kind==='image'&&time>=f.at&&time<Math.min(c.durationMs,f.at+f.duration)?<img key={i} crossOrigin="anonymous" className="mx-sticker" src={assets.find(a=>a.path===f.path)?.url} style={{top:({top:'26%',center:'47%',bottom:'61%'})[f.position||'center']}}/>:null)}
 {c?.fx?.map((f,i)=>f.kind==='badge'&&time>=f.at&&time<f.at+f.duration?<span className="mx-badge" key={i} style={{top:({top:'26%',center:'47%',bottom:'61%'})[f.position||'bottom']}}>{f.label}</span>:null)}
 {cue&&<StageItem typography={cue.typography} key={c.id+':'+cue.startMs} label={t('대사','Dialogue')} pause={pauseStage} point={cue.point}
 style={{...captionStyle(cue,safe),...typeStyle(cue.typography),...captionMotion(cue.typography,time-cue.startMs,cue.endMs-cue.startMs,playAll),left:'50%',right:'auto',transform:'translateX(-50%)',...(story?{maxWidth:'82%'}:{})}} text={cue.text}
 save={point=>update({cues:c.cues.map(x=>x===rawCue?{...x,point}:x)})}
 edit={(text,typography=cue.typography)=>update({cues:c.cues.map(x=>x===rawCue?{...x,text,typography}:x)})}/>}
 {comic&&cue?.reaction&&<div className="comic-reaction">{cue.reaction}</div>}
 {story&&!tail&&c?.credit&&<div className="story-credit">{c.credit}</div>}
 </GridSnap>
 {!!draft.fadeOutMs&&<div className="m-fade" aria-hidden style={{opacity:fadeCover(draft,absolute,total)}}/>}
 {guide&&view!=='none'&&<PlatformGuide platform={view} ko={ko}/>}</div>):null;
 const transport=<>
 {lateLayer!==undefined&&<small role="status">{t('영상 레이어 준비 지연','Layer delayed')} · <button type="button" onClick={()=>{jump(Math.max(0,lateLayer-1000));markLate(undefined)}}>{clock(lateLayer)} {t('다시 확인','Recheck')}</button></small>}
 {c&&<div className="m-transport">
 <button type="button" aria-label={t('이전 클립','Previous clip')} title={t('이전 클립','Previous clip')} onClick={()=>jump(starts[Math.max(0,index-1)])}><SkipBack size={15}/></button>
 <button type="button" className="m-play" aria-label={playAll?t('일시정지','Pause'):t('재생','Play')} title={(playAll?t('일시정지','Pause'):t('재생','Play'))+' (Space)'} disabled={!current} onClick={()=>{if(!playAll&&absolute>=total-10)jump(0,true);else run(!playAll)}}>{playAll?<Pause size={16}/>:<Play size={16}/>}</button>
 <button type="button" aria-label={t('다음 클립','Next clip')} title={t('다음 클립','Next clip')} disabled={index===clips.length-1} onClick={()=>jump(starts[index+1])}><SkipForward size={15}/></button>
 <input aria-label={t('전체 재생 위치','Timeline position')} type="range" min={0} max={total} value={Math.min(total,before+time)} onChange={e=>jump(+e.target.value)}/>
 <span>{clock(before+time)} / {clock(total)}</span>
 <PreviewLevel control={control} ko={ko}/>
 <label className="playback-quality" title={t('재생 전용 · 최종 출력에는 원본 사용','Playback only · export uses originals')}>
  <select aria-label={t('재생 화질','Playback quality')} value={playback.size} onChange={e=>playback.choose(e.target.value)}>
   <option value={0}>{t('원본','Original')}</option>
   {[360,540,720].map(n=><option key={n} value={n}>{n}p</option>)}
  </select>
  {playback.status==='building'&&<small>{t('준비 중','Preparing')} {playback.pct??0}%</small>}
  {playback.status==='fallback'&&<small>{t('원본 재생','Using original')}</small>}
  {playback.status==='original'&&<small>{t('원본 유지','Already smaller')}</small>}
 </label>
 {shuttle.speed!==0&&<output className="m-shuttle">{shuttle.speed<0?'◀◀ ':'▶▶ '}{Math.abs(shuttle.speed)}×</output>}
 <span className="visually-hidden" aria-live="polite">{spoken}</span></div>}</>;
 const binPreview=active&&!clips.length&&binSelection?.project===id
   ?assets.find(f=>f.path===binSelection.path&&!f.path.startsWith('exports/')):undefined;
 if(reviewOnly){
 const rail=!!clips.length&&<ReviewClips project={id} clips={clips} starts={starts} index={index} assets={assets} ko={ko} clock={clock} issues={issues} jump={ms=>jump(ms)}/>;
 const preview=<section className="manual nle review-monitor" aria-label={t('현재 편집본 미리보기','Current edit preview')}>
  {choice?<div className="review-relink" role="status">
   <span>{choice.showServer?reviewStatus+' · '+t('내 초안 보존됨','Local draft kept'):t('내 초안 · 서버 따라보기 일시 정지','My draft · server follow paused')}</span>
   <button type="button" className="studio-btn" onClick={switchReview}>{choice.showServer?t('내 초안 보기','Show my draft'):t('서버 최신본 따라보기','Follow server')}</button>
  </div>:reviewStatus&&<small role="status">{reviewStatus}</small>}
  <div ref={monitor} className="m-monitor" style={stage ? {aspectRatio:String(aspect)} : undefined} {...{inert:''}}>{stage??<small>{err||(!ready?t('불러오는 중…','Loading…'):t('편집 화면에서 타임라인을 불러오세요','Load the timeline in Editor'))}</small>}</div>
  {transport}
  {!overview&&rail}
  {unresolved.length>0&&<div className="review-relink" role="status">
   <span>{linkLabel(issues[unresolved[0]],ko)} · {unresolved.length}</span>
   <button type="button" className="studio-btn" onClick={()=>recheckLinks(x=>x+1)}>{t('다시 확인','Retry')}</button>
   {onOpenEditor&&<button type="button" className="studio-btn" onClick={onOpenEditor}>{t('편집기에서 원본 연결','Relink in Editor')}</button>}
  </div>}
 </section>;
 return overview?<ProjectOverview actions={overview} files={files} draft={draft} starts={starts} total={total}
   clock={clock} jump={ms=>jump(ms)} pause={pauseStage} rail={rail} ready={ready}>{preview}</ProjectOverview>:preview;
 }
 return createPortal(<section ref={editor} hidden={!active} className="manual nle" style={style} data-ai={aiOpen||undefined} data-hide-media={panels.media||undefined} data-hide-inspector={panels.inspector||undefined}
  onPointerDownCapture={()=>{gesture.current=Symbol()}} aria-label={t('영상 편집','Video editor')}
  onDragEnd={()=>showDrop(undefined)} onDropCapture={()=>showDrop(undefined)}
  onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()}}
  onDrop={e=>{const list=droppedFiles(e.dataTransfer.files);if(list.length){e.preventDefault();if(!progress)void filesWithHandles(droppedHandles(e.dataTransfer)).then(files=>linkLocal(droppedFiles(files)))}}}>
 {pendingAsset&&<div className="asset-insert" role="group" aria-label={t('소재 추가','Insert asset')}>
   <span title={pendingAsset.file.name}>{pendingAsset.file.name}</span>
   <button className="studio-btn" disabled={!ready||!!progress||opening||serverTimeline==='connecting'||serverTimeline==='conflict'||(pendingAsset.target==='layer'&&!clips.length)}
    onClick={()=>void confirmAsset()}>{pendingAsset.target==='clip'?t('마지막에 클립 추가','Append clip'):!clips.length?t('기본 클립 필요','Add main clip first'):t('현재 위치에 새 레이어','New layer at playhead')}</button>
   <button className="studio-btn" onClick={()=>bridge.done?.(pendingAsset.token)}>{t('취소','Cancel')}</button>
 </div>}
 <header className="nle-top">
  <button type="button" className="nle-back" onClick={()=>{if(pendingAsset)bridge.done?.(pendingAsset.token);pauseStage();onClose?.()}} title={t('프로젝트로 돌아가기','Back to project')}><ArrowLeft size={16}/><span>{t('프로젝트로','Back to project')}</span></button>
  <div className="nle-title"><strong title={title}>{title||t('영상 편집','Video editor')}</strong>
   <TimelineSync assets={assets} jump={compareJump} key={id} provisional={provisional.current===draft} onState={setServerTimeline} active={active&&ready&&!progress&&!playAll} id={id} ko={ko} draft={draft} origin={origin} restore={(next,opened)=>{
     const incoming=independent(next);
     if(!change(incoming,Math.max(0,incoming.clips.findIndex(x=>x.id===c?.id))))return false;
     // The version before is kept as it was, so this one starts its own undo steps.
     if(opened)history.clear();
     if(!clips.length&&incoming.clips.length){
       const layout=arrangement(incoming.clips);
       jump(entryPosition(incoming.clips,layout.starts,layout.total),false,incoming.clips,layout.total);
       setFocus('clip');
     }
     return true;
   }}/>
  </div>
  <div className="nle-top-tools">
   {(['undo','redo'] as const).map(direction=>{
     const undo=direction==='undo',label=undo?t('실행 취소','Undo'):t('다시 실행','Redo');
     return <button key={direction} type="button" className="nle-icon" aria-label={label} title={label+(undo?' (⌘/Ctrl Z)':' (⌘/Ctrl Shift Z)')}
       disabled={!!progress||!(undo?history.canUndo():history.canRedo())} onClick={()=>restoreEdit(direction)}>
       {undo?<Undo2 size={16}/>:<Redo2 size={16}/>}
     </button>;
   })}
   <span className="nle-sep" aria-hidden="true"/>
   <button type="button" className="nle-icon nle-desktop" aria-pressed={!panels.media} aria-label={t('미디어 패널','Media panel')} title={t('미디어 패널 보이기/숨기기','Show or hide the media panel')} onClick={()=>togglePanel('media')}><PanelLeft size={16}/></button>
   <button type="button" className="nle-icon nle-desktop" aria-pressed={!panels.inspector} aria-label={t('속성 패널','Inspector panel')} title={t('속성 패널 보이기/숨기기','Show or hide the inspector')} onClick={()=>togglePanel('inspector')}><PanelRight size={16}/></button>
   <ShortcutHelp ko={ko} open={help} setOpen={setHelp} actions={helpActions}/>
   <button type="button" className="nle-ai-toggle" aria-pressed={aiOpen} onClick={()=>setAiOpen(v=>!v)} title={t('AI PD 편집 제안과 대화','AI PD edit proposals and chat')}><Sparkles size={15}/><span>AI PD</span></button>
   <button type="button" className="nle-primary" disabled={!clips.length&&!outputs.length} title={clips.length||outputs.length?undefined:t('타임라인에 클립을 놓으면 내보낼 수 있어요','Add a clip to the timeline to export')} onClick={()=>{pauseStage();setExportOpen(true)}}><Download size={15}/><span>{t('내보내기','Export')}</span></button>
  </div>
 </header>
 <nav className="nle-tabs" aria-label={t('편집 화면','Editor panes')}>{(['media','monitor','clip'] as const).map((x,i)=><button key={x} type="button" aria-pressed={tab===x} onClick={()=>{run(false);switchTab(x)}}>{[t('미디어','Media'),t('화면','Player'),t('속성','Inspector')][i]}</button>)}</nav>
 <fieldset className="nle-body" disabled={!ready||!!progress} data-pane={tab}>
 <EditorMedia onTimeline={openTimeline} outputs={outputs} active={active} t={t} project={id} assets={assets} selected={binSelection} select={v=>{pauseStage();selectSource(v);if(v&&!clips.length)switchTab('monitor')}} add={f=>void add(f)} linkLocal={f=>void linkLocal(f)} upload={f=>void uploadFiles(f)}
   issues={issues} retry={()=>recheckLinks(x=>x+1)} replace={(path,file)=>void replaceOriginal(path,file)} relink={files=>void linkLocal(files,new Set(missingLocal))} missing={missingLocal} clips={clips} starts={starts} jump={ms=>jump(ms)} clock={clock}/>
 <Splitter axis="x" value={sizes.media} set={v=>resize('media',v)} label={t('미디어 패널 너비','Media panel width')} className="nle-split-media"/>
 <div className="nle-player">
 <div className="nle-player-bar">
  {c&&provisional.current===draft&&serverTimeline==='empty'&&<select className="nle-origin" aria-label={t('편집 시작 소스','Starting media')} value={sourceMode??'review'}
    onChange={e=>{
      pauseStage();
      if(e.target.value==='blank')blankTimeline();
      else chooseSource(e.target.value==='shots'?{entry,kind:'shots'}:undefined);
    }}>
    <option value="review">{plans.review?.kind==='export'?t('선택한 완성본','Selected export'):t('샷 원본','Shot videos')}</option>
    {plans.originals&&plans.review?.kind==='export'&&<option value="shots">{t('샷 원본','Shot videos')}</option>}
    <option value="blank">{t('빈 타임라인','Blank timeline')}</option>
  </select>}
  {c&&<span className="nle-source"  title={current?.name??c.name}>{provisional.current!==draft&&((isReviewCut(c.path)?t('완성본','Export'):c.path.startsWith('local/')?t('이 PC','Local'):t('프로젝트','Project'))+' · ')}{current?.name??c.name}</span>}
  <label className="nle-view"><span>{t('화면 비율','View')}</span>{viewSelect}</label>
  <button type="button" aria-pressed={snapGrid} title={t('화면 스냅 · Option/Alt로 임시 해제','Canvas snap · hold Option/Alt to bypass')} onClick={()=>{gridOn(!snapGrid);try{localStorage.setItem('neko.stage.snap',snapGrid?'off':'on')}catch{}}}><Magnet size={14}/>{t('스냅','Snap')}</button>
  {view!=='none'&&<button type="button" aria-pressed={guide} title={t('플랫폼 UI 예상 위치 · 출력 제외','Approximate platform UI · not exported')} onClick={()=>guideOn(!guide)}><GuideIcon size={13}/>{t('가이드','Guide')}</button>}
 </div>
 <div className="m-monitor" ref={monitor} onDragOver={e=>dragVideo(e,true)} onDragLeave={leaveDrop} onDrop={e=>dragVideo(e,true)}>
 {dropAt==='player'&&<div className="nle-drop-feedback">{clips.length?t((index+1)+'번 컷 뒤에 삽입','Insert after clip '+(index+1)):t('영상 트랙에 추가','Add to main video')}</div>}
 {!clips.length&&binPreview?<SourcePreview key={binPreview.url} source={binPreview} t={t} add={f=>void add(f)} close={()=>{selectSource(undefined);switchTab('media')}}/>:
 !clips.length?<div className="nle-start">
  {seedPlan&&serverTimeline==='empty'&&<div className="nle-seed">
    {!opening?<button type="button" onClick={()=>{manualSeed.current=true;chooseSource(undefined);tryAgain(n=>n+1)}}>{seedPlan.kind==='export'&&!isReviewCut(seedPlan.source.path)?t('서버에 사본을 만들어 편집','Copy on server and edit'):t('이 컷에서 편집 시작','Start editing from this cut')}</button>:
     <strong>{t('선택한 컷 여는 중…','Opening selected cut…')}</strong>}
  </div>}
  {!(seedPlan&&serverTimeline==='empty')&&<div className="nle-preview-idle"><MonitorPlay size={26} strokeWidth={1.4} aria-hidden="true"/>{t('미리보기','Preview')}</div>}
 </div>:
 stage}
 </div>
 {transport}
 </div>
 <Splitter axis="x" invert value={sizes.inspector} set={v=>resize('inspector',v)} label={t('속성 패널 너비','Inspector width')} className="nle-split-inspector"/>
 <aside className="m-inspect nle-inspector" aria-label={t('속성','Inspector')}>
 <div className="nle-seg" role="tablist" aria-label={t('속성 대상','Inspector target')}>
  <button type="button" role="tab" aria-selected={!showClip} onClick={()=>setFocus('project')}>{t('프로젝트','Project')}</button>
  <button type="button" role="tab" aria-selected={showClip} disabled={!c} onClick={()=>setFocus('clip')} title={c?undefined:t('타임라인에서 클립을 고르세요','Select a clip on the timeline')}>{c?t('클립 ','Clip ')+(index+1):t('클립','Clip')}</button>
 </div>
 {!showClip?<>
  {!clips.length&&<ol className="nle-steps">
   <li><b>{t('미디어 가져오기','Import media')}</b><small>{t('왼쪽에 파일을 끌어 놓거나 가져오기를 누르세요.','Drop files on the left or press Import.')}</small></li>
   <li><b>{t('타임라인에 놓기','Place on the timeline')}</b><small>{t('＋, 더블클릭 또는 끌어 놓기로 추가해요.','Add with +, double-click or drag.')}</small></li>
   <li><b>{t('다듬고 내보내기','Refine and export')}</b><small>{t('클립을 고르면 이곳에서 자르기·보기·오디오·자막을 바꿔요.','Select a clip to change trim, look, audio and captions here.')}</small></li>
  </ol>}
  <section className="nle-group"><h4>{t('화면','Canvas')}</h4>
   <label>{t('화면 비율','View')}{viewSelect}</label>
   {view!=='none'&&<label>{t('화면 스타일','Layout')}<select value={draft.storyLayout??''} onChange={e=>change({...draft,storyLayout:(e.target.value||undefined) as Draft['storyLayout']})}>
    <option value="">{t('기본','Default')}</option><option value="mint">{t('서사형 · 민트와 명조','Story · Mint & serif')}</option><option value="comic">{t('예능형 · 대사와 반응','Variety · Dialogue & reactions')}</option>
   </select></label>}
   {story&&<>
    <small>{t('정사각형으로 채워요. 영상을 끌어 구도를 맞추고 가이드에서 자막 가림을 확인하세요.','Square crop. Drag to reframe and check captions with Guide.')}</small>
    <label>{t('엔딩 제목 · 마지막 4초 이내','Closing title · last 4s or less')}<textarea rows={2} maxLength={70} value={draft.endingTitle??''} onChange={e=>change({...draft,endingTitle:e.target.value.split('\n').slice(0,2).join('\n')})}/></label>
   </>}
  </section>
  <section className="nle-group"><h4>{t('출력 설정','Output settings')}</h4>
   <ExportSettings output={output} onChange={outputChange} ko={ko} busy={!!progress} portrait={view!=='none'||(ratio>0&&ratio<1)}/>
  </section>
  <section className="nle-group"><h4>{t('상단 제목','Title')}</h4>
   <label>{t('최대 두 줄','Up to 2 lines')}<RangeInput limit={70} label={t('제목','Title')} value={draft.heading} style={draft.headingStyle} put={(heading,headingStyle)=>change(applyTimeline(draft,{type:'title',text:heading,style:headingStyle}))}/></label>
   <TypePanel ko={ko} value={draft.headingStyle} put={headingStyle=>change({...draft,headingStyle})}
   size={draft.headingPoint?.size??draft.headingStyle?.size??70} resize={size=>change({...draft,headingStyle:{...draft.headingStyle,size},headingPoint:draft.headingPoint?{...draft.headingPoint,size}:undefined})}/>
  </section>
  {clips.length>0&&<section className="nle-group m-look"><h4>{t('마무리','Ending')}</h4>
   <label>{t('끝 페이드 · 초','End fade (s)')}<input type="number" min={0} max={MAX_FADE_MS/1000} step=".05" value={(draft.fadeOutMs??0)/1000} onChange={e=>{const ms=Math.round(+e.target.value*1000);edit({type:'fade',ms:ms<100?0:Math.min(ms,MAX_FADE_MS),audio:draft.fadeOutAudio})}}/></label>
   {!!draft.fadeOutMs&&<label className="m-check"><input type="checkbox" checked={!!draft.fadeOutAudio} onChange={e=>edit({type:'fade',ms:draft.fadeOutMs??0,audio:e.target.checked})}/>{t('소리도 함께','Fade audio too')}</label>}
  </section>}
 </>:c&&<>
  <div className="nle-clip-head"><b title={c.name}>{c.name}</b><small>{(c.durationMs/1000).toFixed(1)}s{current?.kind?' · '+({video:t('영상','Video'),image:t('사진','Photo'),audio:t('오디오','Audio'),document:''})[current.kind]:''}</small></div>
  <div className="nle-clip-tabs" role="tablist" aria-label={t('클립 속성','Clip properties')}>{clipTabs.map(([k,label])=><button key={k} type="button" role="tab" title={k==='look'?t('구도와 색감','Framing & color'):label} aria-selected={clipTab===k} onClick={()=>setClipTab(k)}>{label}</button>)}</div>
  {clipTab==='basic'&&<section className="nle-group">
   <label>{t('클립 이름','Clip name')}<input value={c.name} onChange={e=>update({name:e.target.value})}/></label>
   <div className="nle-pair">{(['startMs','durationMs'] as const).map(k=><label key={k}>{k==='startMs'?t('원본 시작 · 초','Source in (s)'):t('길이 · 초','Length (s)')}<input type="number" min={k==='startMs'?0:.1} step=".1" value={c[k]/1000} onChange={e=>update({[k]:Math.round(+e.target.value*1000),...(k==='durationMs'?{inserts:sliceInserts(c.inserts,0,Math.round(+e.target.value*1000)),cues:c.cues.filter(q=>q.startMs<Math.round(+e.target.value*1000)).map(q=>({...q,endMs:Math.min(q.endMs,Math.round(+e.target.value*1000))}))}:{})})}/></label>)}</div>
   {current?.kind==='video'&&<label>{t('속도 · 음정 유지','Speed · preserve pitch')}
   <select disabled={!!progress} value={c.rate??1} onChange={e=>{
     try{pauseStage();timelineCommit(applyTimeline(draft,{type:'speed',clipId:c.id,rate:+e.target.value}),before)}
     catch{fail(t('클립 길이와 연결된 레이어를 확인하세요.','Check clip length and linked layers.'))}
   }}>{[...new Set([.25,.5,.75,1,1.25,1.5,1.75,2,c.rate??1])].sort((a,b)=>a-b).map(n=><option key={n} value={n}>{n}×</option>)}</select></label>}
   <Join layout={layout} clips={clips} i={index} ko={ko} onChange={v=>join(index,v)}/>
   {story&&<label>{t('이 장면의 출처','Scene credit')}<input maxLength={52} value={c.credit??''} onChange={e=>update({credit:e.target.value})}/></label>}
   <small className="nle-hint">{t('플레이헤드에서 I/O로 자르고 S로 나눠요.','Trim with I/O and split with S at the playhead.')}</small>
  </section>}
  {clipTab==='look'&&<section className="nle-group m-look">
   <label className="m-check"><input type="checkbox" checked={c.fit} onChange={()=>update({fit:!c.fit,pan:undefined})}/>{t('원본 비율 유지 (여백 표시)','Fit the whole picture')}</label>
   <label title={c.fit?t('원본 비율 유지 중에는 확대하지 않아요.','Zoom applies when the image fills the frame.'):undefined}>{t('확대','Zoom')} · {(c.zoom??1).toFixed(2)}×
    <input type="range" disabled={c.fit} min={1} max={MAX_ZOOM} step=".005" value={c.zoom??1} onChange={e=>edit({type:'zoom',clipId:c.id,zoom:+e.target.value})}/></label>
   {!c.fit&&<label>{t('가로 위치','Horizontal position')}<input aria-label="Focus X" type="range" min={0} max={1} step=".01" value={c.focusX} onChange={e=>change(applyTimeline(draft,{type:'focus',clipId:c.id,x:+e.target.value}))}/></label>}
   <label>{t('색감','Grade')}<select value={c.grade??''} onChange={e=>edit({type:'grade',clipId:c.id,grade:(e.target.value||null) as Grade|null})}>
    {[undefined,...GRADES].map(g=><option key={g??''} value={g??''}>{gradeName(g,ko)}</option>)}</select></label>
   <small className="nle-hint">{t('화면에서 영상을 끌면 구도(팬)를 맞출 수 있어요.','Drag the picture in the player to pan.')}</small>
  </section>}
  {clipTab==='audio'&&<section className="nle-group m-look">
   {current?.kind==='video'?<>
    <label className="m-check"><input type="checkbox" checked={!!c.muted} onChange={e=>edit({type:'audio',clipId:c.id,muted:e.target.checked})}/>{t('클립 소리 끄기','Mute clip audio')}</label>
    <label>{t('클립 볼륨','Clip volume')} · {c.gain??100}%<input type="range" disabled={c.muted} min={0} max={MAX_GAIN} step={5} value={c.gain??100} onChange={e=>edit({type:'audio',clipId:c.id,gain:+e.target.value})}/></label>
   </>:<small>{t('사진 클립에는 소리가 없어요. 음악은 미디어에서 타임라인의 오디오 트랙으로 끌어 놓으세요.','Photo clips have no sound. Drag music from Media onto an audio track.')}</small>}
  </section>}
  {clipTab==='captions'&&<>
   {comic&&rawCue&&<section className="nle-group">
    <label>{t('현재 대사 연출','Current line')}<select disabled={rawCue.styleLocked} value={rawCue.comicRole??rawCue.direction?.look??'dialogue'} onChange={e=>update({cues:c.cues.map(q=>q===rawCue?{...q,comicRole:e.target.value as 'dialogue'|'emphasis'|'aside'}:q)})}>
     <option value="dialogue">{t('대사 · 검정 상자','Dialogue · black box')}</option><option value="emphasis">{t('한방 · 빨강','Punchline · red')}</option><option value="aside">{t('여운 · 흰 명조','Afterthought · white serif')}</option>
    </select></label>
    <label>{t('짧은 반응 · 화면 왼쪽 위','Reaction · top left')}<input maxLength={18} value={rawCue.reaction??''} onChange={e=>update({cues:c.cues.map(q=>q===rawCue?{...q,reaction:e.target.value}:q)})}/></label>
   </section>}
   <Layers effects={effects} checks={{count:flagged.length,next:nextCheck}} previewCue={ms=>jump(before+ms)} {...{c,update,time,ko,assets}}/>
  </>}
  {clipTab==='overlays'&&<>
   <LayerPanel openBase={type=>{pauseStage();setClipTab(type==='visual'?'basic':type==='text'?'captions':'audio')}}
     detach={c.muted||isStill(c.path)||(c.gain??100)>100||!!transitions[index]?.durationMs||!!transitions[index-1]?.durationMs?undefined:()=>{
       pauseStage();const next=detachAudio(draft,index,before,ko);
       if(next!==draft&&change(next))selectLayer(next.nextTrack!-1);
     }} view={layerView} ko={ko} busy={!!progress} selected={activeRow?.id} choose={selectLayer} dropMedia={dropLayer}
     commit={next=>{pauseStage();change(applyTrackView(draft,next))}}/>
   <InsertControls cropping={cropping} setCropping={setCropping} detach={v=>{
     const next=detachInsertAudio(draft,v,ko);
     if(next!==draft){pauseStage();if(change(next))selectLayer(next.nextTrack!-1)}
   }} maps={audioMaps} effects={effects} jump={jump} pause={pauseStage} importSource={add} rows={activeRow?[activeRow]:[]} c={layer} update={updateLayer} time={absolute} {...{ko,assets}}/></>}
 </>}
 {!!clips.length&&(!showClip||clipTab==='audio'||clipTab==='overlays')&&
  <AudioPeaks ko={ko} enabled={!!draft.peakNormalize} change={peakNormalize=>change({...draft,peakNormalize})}/>}
 </aside></fieldset>
 <Splitter axis="y" invert value={sizes.timeline} set={v=>resize('timeline',v)} label={t('타임라인 높이','Timeline height')} className="nle-split-timeline"/>
 <div className="m-track nle-timeline" onDragOver={e=>dragVideo(e)} onDragLeave={leaveDrop} onDrop={e=>dragVideo(e)}>
 <div className="nle-tl-bar">
  {c&&!progress&&<>
   <button type="button" disabled={!canSplitAt(draft,index,time)} title={t('분할 (S · ⌘/Ctrl B)','Split (S · ⌘/Ctrl B)')} onClick={()=>{const next=splitAtPlayhead(draft,index,time);if(next)change(next,index+1)}}><Scissors size={14}/>{t('분할','Split')}</button>
   <button type="button" disabled={time<100} title={t('재생 위치를 시작점으로 (I)','Trim start to playhead (I)')} onClick={()=>markAt('in')}>{t('시작점','Trim start')}</button>
   <button type="button" disabled={time<100||time>=c.durationMs} title={t('재생 위치를 끝점으로 (O)','Trim end to playhead (O)')} onClick={()=>markAt('out')}>{t('끝점','Trim end')}</button>
   <button type="button" disabled={index===0} aria-label={t('앞으로 이동','Move earlier')} title={t('앞으로 이동','Move earlier')} onClick={()=>move(index,index-1)}><ArrowLeft size={14}/></button>
   <button type="button" disabled={index===clips.length-1} aria-label={t('뒤로 이동','Move later')} title={t('뒤로 이동','Move later')} onClick={()=>move(index,index+1)}><ArrowRight size={14}/></button>
   <button type="button" aria-label={t('클립 삭제','Delete clip')} title={t('클립 삭제 (Delete)','Delete clip (Delete)')} onClick={()=>timelineCommit({...draft,clips:clips.filter(x=>x!==c)},before,index)}><Trash2 size={14}/></button>
  </>}
  {region&&<output className="range-duration">{rangeText(region,output.fps)}</output>}
  {c&&<button type="button" className="nle-caption-quick" onClick={openCaptions}>{t('자막','Captions')} · {c.cues.length}</button>}
  <b>{c&&isReviewCut(c.path)?t('완성본 구간','Export segments'):t('클립','Clips')} {clips.length} · {(total/1000).toFixed(1)}s</b>
  {c&&<button type="button" className="nle-discuss" onClick={discuss} title={t('지금 장면을 AI PD 대화에 붙여요','Quote this scene in the AI PD chat')}><MessageSquare size={14}/><span>{t('이 장면으로 대화','Discuss scene')}</span></button>}
 </div>
 {clips.length>0&&active?<TrackStack region={region} setRegion={setRegion} onMaps={setAudioMaps} dropLayer={dropLayer} insertion={typeof dropAt==='number'?dropAt:undefined} setFps={fps=>outputChange({...output,fps})} openCaptions={openCaptions} energyByUrl={energyByUrl} ripple={ripple} toggleRipple={()=>toggleRipple(v=>!v)} importSource={add} project={id} fps={output.fps} pause={()=>{run(false);video.current?.pause()}} draft={draft} busy={!!progress} commit={timelineCommit} clips={clips} assets={assets} at={before+time} selected={index} jump={jump} move={(a,b)=>{if(!progress)move(a,b)}} ko={ko}/>:
 <section className="nle-tl-empty" data-over={typeof dropAt==='number'||undefined} aria-label={t('빈 타임라인','Empty timeline')}>
  <div className="nle-tl-lane"><span>{t('비디오 1','Video 1')}</span><i><ArrowDownToLine size={17} aria-hidden="true"/>{typeof dropAt==='number'?t('여기에 놓기','Drop here'):t('영상이나 사진을 여기에 놓으세요','Drag video or photos here')}</i></div>
 </section>}
 </div>
 {aiOpen&&<aside className="nle-ai" aria-label="AI PD">
  <div className="nle-panel-head"><strong><Sparkles size={15}/> AI PD</strong><button type="button" className="nle-icon" aria-label={t('AI PD 닫기','Close AI PD')} onClick={()=>setAiOpen(false)}><X size={16}/></button></div>
  <div className="nle-ai-scroll">
   {aiOpen&&<ProductionReview key={id} onDraft={chat?text=>setSeed(s=>({text,n:(s?.n??0)+1})):undefined} {...{id,title,production,ko}} exported={links.length} edit={JSON.stringify({draft,output,view,region:whole?null:region})}/>}
   <EditPD assets={assets} jump={compareJump} projectId={id} sample={effects.value?.kind==='caption'?effects.value:undefined}
   energy={path=>energyByUrl.current[assets.find(f=>f.path===path)?.url??'']?.energy} draft={draft} target={view} ko={ko} apply={next=>{if(!change(next,0))return false;jump(0,false,next.clips,timelineLength(next));return true}}/>
   {chat?<div className="message-stream nle-chat"><PdChatStream chat={chat}/></div>:
    <small className="nle-hint">{t('대화는 프로젝트 화면 아래 입력창에서 이어가요. “이 장면으로 대화”를 누르면 장면 정보가 입력창에 붙어요.','Chat continues in the project page composer. “Discuss scene” quotes the scene there.')}</small>}
  </div>
  {chat&&<div className="nle-chat-composer"><PdChatComposer chat={chat} seed={seed}/></div>}
 </aside>}
 {(err||progress)&&!exportOpen&&<div className="nle-toast" role={err?'alert':'status'}>{err||progress}{err&&<button type="button" className="nle-icon" aria-label={t('닫기','Dismiss')} onClick={()=>fail('')}><X size={14}/></button>}</div>}
 <ExportDialog peakNormalize={!!draft.peakNormalize} setPeakNormalize={peakNormalize=>change({...draft,peakNormalize})} rangeLabel={region?rangeText(region,output.fps):undefined} whole={whole} setWhole={v=>{setWhole(v);proofUrl('');link([])}} open={exportOpen&&active} onClose={()=>setExportOpen(false)} ko={ko} t={t} view={view} targets={targets} setTargets={check}
  output={output} configure={outputChange} portrait={view!=='none'||(ratio>0&&ratio<1)}
  options={destinations.options} destination={destination} choose={pickDestination} device={pc.state.devices.find(d=>d.online)?.name} serverClips={SERVER_CLIPS}
  busy={progress} canExport={!!c&&clips.length>0} start={startExport} preview={size=>destination==='pc'?void renderOnPc(size):void render(size)}
  canPreview={!!c&&(destination==='pc'||(!missingLocal.length&&(destination==='server'||destination==='local')))}
  recipe={linked.length>0&&!missingLocal.length?exportRecipe:undefined}
  links={links} checks={checks} outputs={outputs} id={id} pc={pc} clips={clips} play={playPc}
  proof={proof} proofCors={proofCors} proofError={proofError} closeProof={()=>proofUrl('')} err={err}/>
 </section>,document.body);
}

type ClipTab='basic'|'look'|'audio'|'captions'|'overlays';
/** Drag or arrow-key handle between editor panels. Keys stay here so the timeline does not step. */
function Splitter({axis,value,set,label,invert,className}:{axis:'x'|'y';value:number;set:(v:number)=>void;label:string;invert?:boolean;className?:string}){
 const start=useRef<{p:number;v:number}|null>(null);
 const at=(e:{clientX:number;clientY:number})=>axis==='x'?e.clientX:e.clientY;
 return <div role="separator" tabIndex={0} aria-orientation={axis==='x'?'vertical':'horizontal'} aria-label={label} aria-valuenow={value}
  className={'nle-split is-'+axis+(className?' '+className:'')}
  onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);start.current={p:at(e),v:value}}}
  onPointerMove={e=>{const s=start.current;if(!s)return;const d=at(e)-s.p;set(s.v+(invert?-d:d))}}
  onPointerUp={()=>{start.current=null}} onPointerCancel={()=>{start.current=null}}
  onKeyDown={e=>{
    const step=e.shiftKey?64:16;
    const more=axis==='x'?e.key==='ArrowRight':e.key==='ArrowDown',less=axis==='x'?e.key==='ArrowLeft':e.key==='ArrowUp';
    if(!more&&!less)return;
    e.preventDefault();e.stopPropagation();
    set(value+((more!==!!invert)?step:-step));
  }}/>;
}
