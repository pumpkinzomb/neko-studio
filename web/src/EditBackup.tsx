import {useEffect,useState} from 'react';
import {ArchiveRestore} from 'lucide-react';
import {useI18n} from './LocaleContext';
import {captionStorageKey} from './captions/captionModel';
import {lookKey} from './captions/CaptionLooks';
import {cutStorageKey} from './cut/cutModel';
import {safeAreaStorageKey} from './safeArea/safeModel';

type Snapshot={revision:number;data:{work?:string;fields?:Record<string,string|null>}};
export function EditBackup({session,work}:{session:string;work:string}){
  const ko=useI18n().locale==='ko';
  const [saved,setSaved]=useState<Snapshot>();
  const [busy,setBusy]=useState(false);
  const [msg,setMsg]=useState('');
  const source='neko-studio.sources.v1.'+encodeURIComponent(session)+'.'+work;
  const keys={captions:captionStorageKey(session,work),transitions:cutStorageKey(session,work),look:lookKey(session,work),links:source,music:source+'.music',offset:source+'.start',review:source+'.review',layout:safeAreaStorageKey(session)};
  const read=()=>Object.fromEntries(Object.entries(keys).map(([k,key])=>[k,localStorage.getItem(key)]));
  const write=(fields:Record<string,string|null>)=>{
    for(const [k,key] of Object.entries(keys)){
      if(fields[k]===null)localStorage.removeItem(key);
      else if(typeof fields[k]==='string')localStorage.setItem(key,fields[k]);
      else throw Error();
    }
  };
  async function sync(save=false){
    setBusy(true);setMsg('');
    try{
      if(save)window.dispatchEvent(new Event('studio:flush'));
      const res=await fetch('/api/studio-edits?session='+encodeURIComponent(session),save?{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({session,revision:saved?.revision,data:{work,fields:read()}})}:{cache:'no-store'});
      if(res.status===409){setSaved(undefined);setMsg(ko?'새 버전이 있어요. 다시 확인해 주세요.':'Version changed. Refresh first.');return}
      if(!res.ok)throw Error();
      setSaved(await res.json());
      if(save)setMsg(ko?'저장됨':'Saved');
    }catch{setMsg(ko?'저장소 오류':'Storage error')}
    finally{setBusy(false)}
  }
  useEffect(()=>{void sync()},[session,work]);
  function restore(){
    if(saved?.data.work!==work||!saved.data.fields||!confirm(ko?'브라우저의 편집 설정과 자막을 저장본으로 바꾸고 새로고침할까요? 미저장 변경은 사라질 수 있어요.':'Replace local edit settings and captions and reload? Unsaved edits may be lost.'))return;
    window.dispatchEvent(new Event('studio:flush'));
    const before=read();
    try{write(saved.data.fields);location.reload()}catch{setMsg(ko?'복원 실패':'Restore failed');write(before)}
  }
  const stale=!!saved?.revision&&saved.data.work!==work;
  return <div className="studio-card-row edit-backup">
    <span className="studio-card-icon" aria-hidden="true"><ArchiveRestore size={16}/></span>
    <div className="studio-card-copy">
      <strong>{ko?'편집 설정 백업':'Edit settings backup'}{saved?.revision?<span className="studio-badge">v{saved.revision}</span>:null}</strong>
      <span>{ko?'자막·전환·소스 연결·음악·안전영역 설정만 서버에 저장해요. 영상 파일은 포함하지 않아요.':'Saves captions, transitions, source links, music and safe-area settings to the server. No media files.'}</span>
      {stale&&<span>{ko?'다른 기획 버전의 백업이라 복원할 수 없어요.':'This backup belongs to another plan version and cannot be restored.'}</span>}
    </div>
    <div className="studio-card-actions">
      <button className="studio-btn" disabled={busy} type="button" onClick={()=>void sync(!!saved)}>{saved?(ko?'새 버전 저장':'Save version'):(ko?'다시 확인':'Refresh')}</button>
      <button className="studio-btn" disabled={busy||!saved?.revision||saved.data.work!==work} type="button" onClick={restore}>{ko?'최신 저장본 복원':'Restore latest'}</button>
    </div>
    {msg&&<p className="studio-card-note" role="status">{msg}</p>}
  </div>;
}
