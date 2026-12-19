import {useEffect,useRef,useState} from 'react';
import {canPull} from './timelinePull';
import type {Draft} from './manualModel';
import {checkTimeline} from '../timeline.mjs';

export function TimelineSync({id,ko,draft,restore,active}:{active:boolean;id:string;ko:boolean;draft:Draft;restore:(d:Draft)=>boolean}){
 const [rev,setRev]=useState<number>();
 const [busy,setBusy]=useState(false),[msg,note]=useState('');
 const [conflict,block]=useState(false);
 const t=(k:string,e:string)=>ko?k:e;
 const live=useRef(draft);live.current=draft;
 const baseline=useRef('');
 const apply=useRef(restore);apply.current=restore;
 const url='/api/studio-timeline?session='+encodeURIComponent(id);
 useEffect(()=>{
  if(!active||conflict||busy)return;
  const abort=new AbortController();
  let pending=false,drag=false;
  const down=()=>{drag=true},up=()=>{drag=false};
  const paused=()=>document.hidden||drag||document.activeElement?.matches('input,textarea,select,[contenteditable=true]')||
    Array.from(document.querySelectorAll('video,audio')).some(v=>!(v as HTMLMediaElement).paused);
  async function refresh(){
    if(paused()||pending)return;
    pending=true;
    const get=async(meta=false)=>{
      const r=await fetch(url+(meta?'&versionOnly=1':''),{signal:abort.signal,cache:'no-store'});
      if(!r.ok)throw Error();
      const result=await r.json();
      if(!Number.isSafeInteger(result.revision)||result.revision<0)throw Error();
      return result;
    };
    try{
      if(rev!==undefined&&(await get(true)).revision<=rev)return;
      const next=await get();
      if(abort.signal.aborted||paused())return;
      if(!next.revision){if(rev===undefined)setRev(0);return}
      const data=checkTimeline(next.data),json=JSON.stringify(data),current=JSON.stringify(live.current);
      if(rev!==undefined&&next.revision<=rev)return;
      if(current!==json){
        if(!canPull(rev,next.revision,baseline.current,current,localStorage.getItem('neko.manual.v1.'+id))||!apply.current(data)){
          if(rev===undefined)setRev(next.revision);
          block(true);return;
        }
        note(t('새 편집을 반영했어요. 실행 취소할 수 있어요.','Edit synced. Undo available.'));
      }else note('');
      baseline.current=json;setRev(next.revision);
    }catch{if(!abort.signal.aborted)note(t('서버 연결 대기 · 초안 유지','Offline · draft retained'))}
    finally{pending=false}
  }
  void refresh();
  const timer=setInterval(refresh,2000);
  window.addEventListener('pointerdown',down,true);
  window.addEventListener('pointerup',up,true);
  window.addEventListener('pointercancel',up,true);
  window.addEventListener('focus',refresh);
  return()=>{abort.abort();clearInterval(timer);window.removeEventListener('focus',refresh);
    window.removeEventListener('pointerdown',down,true);window.removeEventListener('pointerup',up,true);window.removeEventListener('pointercancel',up,true)};
 },[active,rev,conflict,busy,url,ko]);
 async function sync(save:boolean){
  if(busy||rev===undefined||save&&conflict)return;
  setBusy(true);note('');
  try{
   const r=await fetch(url,save?{method:'PUT',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({session:id,revision:rev,data:checkTimeline(draft)})}:{cache:'no-store'});
   if(r.status===409){block(true);return}
   if(!r.ok)throw Error();
   const result=await r.json();
   if(!save){
    if(live.current!==draft){note(t('편집 중이어서 불러오지 않았어요.','Edit in progress. Not loaded.'));return}
    if(!result.revision)return;
    if(!confirm(t('현재 편집본을 서버 버전으로 바꿀까요? 실행 취소로 되돌릴 수 있어요.','Replace this draft with the server version? You can undo.')))return;
    if(!restore(checkTimeline(result.data)))throw Error();
   }
   if(!Number.isSafeInteger(result.revision)||result.revision<=0)throw Error();
   baseline.current=JSON.stringify(checkTimeline(result.data));setRev(result.revision);block(false);
   note(save?(live.current===draft?t('저장됨','Saved'):t('이후 변경은 미저장','More edits pending')):t('불러옴','Loaded'));
  }catch{note(t('동기화 실패 · 브라우저 초안 유지','Sync failed · browser draft retained'))}finally{setBusy(false)}
 }
 return <details className="bin-group"><summary>{t('타임라인 동기화','Timeline sync')} {rev!==undefined?'v'+rev:''} {conflict&&t('· 새 버전','· Updated')}</summary>
  <small>{t('컷·자막·레이어·파일 식별자와 이름만 저장합니다. 원본은 제외됩니다.','Save edits, file names and IDs, not media.')}</small>
  <button type="button" disabled={busy||rev===undefined||conflict} onClick={()=>void sync(true)}>{t('서버에 저장','Save to server')}</button>
  <button type="button" disabled={busy||(!rev&&!conflict)} onClick={()=>void sync(false)}>{t('최신본 불러오기','Load latest')}</button>
  <small role="status">{conflict?t('다른 버전이 있어요. 덮어쓰지 않았습니다.','Version changed. Not overwritten.'):msg}</small>
 </details>;
}
