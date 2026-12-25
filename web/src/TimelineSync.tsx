import {compareEdits,stable} from './editCompare';
import {EditComparison} from './EditComparison';
import type {Artifact} from './types';
import {useEffect,useRef,useState,useMemo} from 'react';
import {canPull,warnOnUnload,watchTimeline} from './timelinePull';
import {draftKey,follow,readSynced,saveBody,writeOrigin,writeSynced,type Origin,type ServerCut,type Synced} from './draftSync';
import type {MutableRefObject} from 'react';
import type {Draft} from './manualModel';
import {checkTimeline} from '../timeline.mjs';

/** The same edit, however it was written down. */
function same(a:Draft,b:Draft){try{return stable(checkTimeline(a))===stable(checkTimeline(b))}catch{return false}}

export function TimelineSync({id,ko,draft,restore,origin,assets,jump,active,provisional=false,saveRequest=0,onState}:{assets:Artifact[];jump:(id:string,at:number)=>void;provisional?:boolean;active:boolean;id:string;ko:boolean;draft:Draft;restore:(d:Draft,opened?:boolean)=>boolean;origin:MutableRefObject<Origin>;saveRequest?:number;onState?:(state:string)=>void}){
 const [rev,setRev]=useState<number>();
 const [busy,setBusy]=useState(false),[msg,note]=useState('');
 const [conflict,block]=useState(false);
 const t=(k:string,e:string)=>ko?k:e;
 const live=useRef(draft);live.current=draft;
 const baseline=useRef('');
 const [other,remember]=useState<ServerCut>();
 const [show,compare]=useState(false);
 const prior=useRef<Synced>();
 function mark(revision:number,data:Draft){
   const value={revision,data};
   prior.current=value;baseline.current=JSON.stringify(data);
   writeSynced(id,value);
 }
 /** The draft is the server's cut from here on. Call after it was applied, so the step before keeps its own origin. */
 function join(next:ServerCut){origin.current=follow(origin.current,next).origin;writeOrigin(id,origin.current)}
 const changes=useMemo(()=>other?compareEdits(draft,other.data,prior.current?.data):[],[draft,other]);
 function resolve(next:Draft){
   if(!other||live.current!==draft)return;
   if(stable(next)!==stable(draft)&&!restore(next))return;
   // Kept or mixed edits stay with the version they were made in; only the server's own cut is the one open there.
   const elsewhere=origin.current.revision===undefined||other.opened_at!==undefined&&other.opened_at>origin.current.revision;
   if(stable(next)===stable(other.data)||!elsewhere)join(other);
   mark(other.revision,other.data);setRev(other.revision);remember(undefined);
   block(false);compare(false);setOpen(false);note('');
 }
 const apply=useRef(restore);apply.current=restore;
 const url='/api/studio-timeline?session='+encodeURIComponent(id);
 useEffect(()=>{
  if(!active||conflict||busy)return;
  const abort=new AbortController();
  let pending=false,drag=false,deferred=false,announced=0;
  const resume=()=>{if(deferred&&!abort.signal.aborted)void refresh()};
  const down=()=>{drag=true},up=()=>{drag=false;resume()};
  const paused=()=>document.hidden||drag||document.activeElement?.matches('input,textarea,select,[contenteditable=true]')||
    Array.from(document.querySelectorAll('video,audio')).some(v=>!(v as HTMLMediaElement).paused);
  async function refresh(){
    if(abort.signal.aborted)return;
    if(paused()||pending){deferred=true;return}
    pending=true;deferred=false;
    const get=async(meta=false)=>{
      const r=await fetch(url+(meta?'&versionOnly=1':''),{signal:abort.signal,cache:'no-store'});
      if(!r.ok)throw Error();
      const result=await r.json();
      if(!Number.isSafeInteger(result.revision)||result.revision<0)throw Error();
      return result;
    };
    try{
      const saved=readSynced(id),here=localStorage.getItem(draftKey(id));
      // The same draft was saved outside this editor, before opening or keeping a version.
      if(rev!==undefined&&saved&&saved.revision>rev&&here===JSON.stringify(live.current)&&same(saved.data,live.current)){
        mark(saved.revision,saved.data);join({...saved,opened_at:undefined});setRev(saved.revision);return;
      }
      if(rev!==undefined&&announced<=rev&&(await get(true)).revision<=rev)return;
      const next:ServerCut=await get();
      if(abort.signal.aborted)return;
      if(paused()){deferred=true;return}
      if(!next.revision){if(rev===undefined){join(next);setRev(0)}return}
      const data=checkTimeline(next.data),json=JSON.stringify(data),current=JSON.stringify(live.current);
      if(rev!==undefined&&next.revision<=rev)return;
      const opened=follow({...origin.current},next).opened;
      if(stable(data)!==stable(live.current)){
        if(!prior.current){
          try{
            const old=readSynced(id);
            if(old&&old.revision<=next.revision){
              const before=old.data;
              if(old.revision===next.revision&&stable(before)===stable(data)){
                mark(next.revision,data);setRev(next.revision);return;
              }
              if(old.revision<next.revision)prior.current={revision:old.revision,data:before};
            }
          }catch{/* Unknown ancestor: require an explicit choice. */}
        }
        const stored=localStorage.getItem(draftKey(id));
        const fresh=rev===undefined&&stored===null&&current===JSON.stringify({version:1,heading:'',clips:[],overlays:[]});
        const cleanOnOpen=rev===undefined&&stored===current&&prior.current&&
          prior.current.revision<next.revision&&stable(prior.current.data)===stable(live.current);
        if((!fresh&&!cleanOnOpen&&!canPull(rev,next.revision,prior.current&&same(prior.current.data,live.current)?current:baseline.current,current,stored))||!apply.current(data,opened)){
          setRev(next.revision);remember({revision:next.revision,data,opened_at:next.opened_at});
          block(true);return;
        }
        note(opened?t('다른 편집본을 열었어요.','Another cut is open now.'):t('새 편집을 반영했어요. 실행 취소할 수 있어요.','Edit synced. Undo available.'));
      }else note('');
      join(next);mark(next.revision,data);setRev(next.revision);
    }catch{if(!abort.signal.aborted)note(t('서버 연결 대기 · 초안 유지','Offline · draft retained'))}
    finally{pending=false;if(!paused())resume()}
  }
  const unsubscribe=watchTimeline(id,()=>rev??0,r=>{
    announced=Math.max(announced,r??0);
    void refresh();
  });
  document.addEventListener('pause',resume,true);
  document.addEventListener('focusout',resume,true);
  document.addEventListener('visibilitychange',resume);
  void refresh();
  window.addEventListener('pointerdown',down,true);
  window.addEventListener('pointerup',up,true);
  window.addEventListener('pointercancel',up,true);
  window.addEventListener('focus',refresh);
  return()=>{abort.abort();unsubscribe();window.removeEventListener('focus',refresh);
    document.removeEventListener('pause',resume,true);document.removeEventListener('focusout',resume,true);document.removeEventListener('visibilitychange',resume);
    window.removeEventListener('pointerdown',down,true);window.removeEventListener('pointerup',up,true);window.removeEventListener('pointercancel',up,true)};
 },[active,rev,conflict,busy,url,ko]);
 async function sync(save:boolean){
  if(busy||rev===undefined||save&&conflict)return;
  setBusy(true);note('');
  try{
   const r=await fetch(url,save?{method:'PUT',headers:{'Content-Type':'application/json'},
     body:saveBody(id,rev,origin.current,draft)}:{cache:'no-store'});
   if(r.status===409){setRev(undefined);remember(undefined);block(false);note(t('서버 변경 확인 중','Checking for changes'));return}
   if(!r.ok)throw Error();
   const result=await r.json();
   if(!save){
    if(live.current!==draft){note(t('편집 중이어서 불러오지 않았어요.','Edit in progress. Not loaded.'));return}
    if(!result.revision)return;
    if(!confirm(t('현재 편집본을 서버 버전으로 바꿀까요? 실행 취소로 되돌릴 수 있어요.','Replace this draft with the server version? You can undo.')))return;
    if(!restore(checkTimeline(result.data)))throw Error();
   }
   if(!Number.isSafeInteger(result.revision)||result.revision<=0)throw Error();
   // What was saved is what this draft was made from now, whichever version the server put it in.
   join(save?{...result,opened_at:undefined}:result);
   mark(result.revision,checkTimeline(result.data));setRev(result.revision);block(false);remember(undefined);
   note(save?(live.current===draft?t('저장됨','Saved'):t('이후 변경은 미저장','More edits pending')):t('불러옴','Loaded'));
  }catch{note(t('동기화 실패 · 브라우저 초안 유지','Sync failed · browser draft retained'))}finally{setBusy(false)}
 }
 // The editor can ask for the same "Save to server" once (e.g. after seeding from a cut). Waits until the revision is known.
 const asked=useRef(saveRequest);
 useEffect(()=>{
  if(saveRequest===asked.current||rev===undefined||busy||conflict)return;
  asked.current=saveRequest;void sync(true);
 },[saveRequest,rev,busy,conflict]);
 // Presentation only: a compact status for the editor's top bar. Conflict and "load latest" appear only when needed.
 const raw=JSON.stringify(draft);
 let normal=raw;
 try{normal=JSON.stringify(checkTimeline(draft))}catch{/* invalid drafts are refused on save */}
 const dirty=baseline.current?raw!==baseline.current&&normal!==baseline.current:draft.clips.length>0||!!draft.heading;
 useEffect(()=>{
   if(provisional||!(busy||dirty||conflict))return;
   window.addEventListener('beforeunload',warnOnUnload);
   return()=>window.removeEventListener('beforeunload',warnOnUnload);
 },[busy,dirty,conflict,provisional]);
 const state=rev===undefined?'connecting':conflict?'conflict':busy?'busy':dirty?'local':'synced';
 const label={connecting:t('연결 중 · 브라우저에 저장됨','Connecting · saved in browser'),conflict:t('서버와 편집본이 달라요','Edits differ from server'),
   busy:t('동기화 중…','Syncing…'),local:t('이 브라우저에 저장됨','Saved in this browser'),synced:t('저장됨 · 서버 동기화','Saved · synced')}[state];
 const [open,setOpen]=useState(false);
 const box=useRef<HTMLDivElement>(null);
 const report=useRef(onState);report.current=onState;
 // Tells the editor whether the server already has a timeline (rev>0) so it can hide first-run actions.
 useEffect(()=>{report.current?.(rev===undefined?'connecting':conflict?'conflict':rev>0?'server':'empty')},[rev,conflict]);
 useEffect(()=>{
  if(!open)return;
  const close=(e:Event)=>{if(!box.current?.contains(e.target as Node))setOpen(false)};
  const esc=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false)};
  document.addEventListener('pointerdown',close);document.addEventListener('keydown',esc);
  return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',esc)};
 },[open]);
 return <div className="nle-sync" data-state={state} ref={box}>
  <button type="button" className="nle-sync-status" aria-expanded={open} onClick={()=>setOpen(v=>!v)}
    title={t('편집은 이 브라우저에 바로 저장돼요. 서버에 저장하면 다른 기기와 AI PD가 같은 편집을 봐요.','Edits save in this browser right away. Save to server so other devices and the AI PD see them.')}>
   <i aria-hidden="true"/>{provisional&&state==='local'?t('원본 유지 · 저장 전','Unsaved preview'):label} ▾
  </button>
  {state==='local'&&<button type="button" className="nle-sync-action" disabled={busy} onClick={()=>void sync(true)}>{t('서버에 저장','Save to server')}</button>}
  {state==='conflict'&&other&&<button type="button" className="nle-sync-action" disabled={busy} onClick={()=>{setOpen(false);if(changes.length)compare(true);else resolve(draft)}}>{t('변경 비교','Compare edits')} · {changes.length}</button>}
  {show&&other&&changes.length>0&&<EditComparison local={draft} remote={other.data} changes={changes} ko={ko} assets={assets} jump={jump} close={()=>compare(false)} apply={resolve}/>}
  {open&&<div className="nle-sync-pop">
   <strong>{t('타임라인 동기화','Timeline sync')}{rev?' · v'+rev:''}</strong>
   <small>{t('컷·자막·레이어·파일 식별자와 이름만 저장합니다. 원본은 제외됩니다.','Save edits, file names and IDs, not media.')}</small>
   {conflict&&<small role="alert">{t('브라우저 편집본을 유지 중이에요. 서버 편집본과 달라 저장을 보류했어요.','Your browser edit is intact. Saving is paused because the server edit differs.')}</small>}
   <div>
    <button type="button" disabled={busy||rev===undefined||conflict} onClick={()=>void sync(true)}>{t('서버에 저장','Save to server')}</button>
    <button type="button" disabled={busy||(!rev&&!conflict)} onClick={()=>void sync(false)}>{t('최신본 불러오기','Load latest')}</button>
   </div>
  </div>}
  <small className="nle-sync-note" role="status">{conflict?'':msg}</small>
 </div>;
}
