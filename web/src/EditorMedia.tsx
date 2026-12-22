import {isReviewCut} from '../timeline.mjs';
import {sourceName,type LinkState} from './rendererLinks';
import {offlineSources} from './mediaPlacement';
import {canPickFolder,pickProjectFolder,canRemember,pickLocalFiles} from './localLinks';
import {useEffect, useRef, useState, type ChangeEvent} from 'react';
import {ChevronDown, Download, CloudUpload, Film, HardDrive, Music, Plus, Sparkles} from 'lucide-react';
import {inFilter, isGenerated, mediaFilters, type MediaFilter} from './editorLayout';
import {isSound} from './tracks';
import type {Clip} from './manualModel';
import type {Artifact} from './types';

type T = (ko: string, en: string) => string;
const fileButton = {
  tabIndex:0, role:'button',
  onKeyDown:(e:React.KeyboardEvent<HTMLLabelElement>)=>{
    if(e.target===e.currentTarget&&(e.key==='Enter'||e.key===' ')){
      e.preventDefault();e.currentTarget.click();
    }
  }
};
export const MEDIA_ACCEPT = 'video/*,image/*,audio/*';

/** Files from a drop or a file input that the editor can link. */
export function droppedFiles(list: FileList | File[] | null | undefined) {
  return Array.from(list ?? []).filter(f => /^(video|image|audio)\//.test(f.type) || /\.(mp4|mov|m4v|webm|png|webp|gif|jpe?g|wav|mp3|aac|m4a|ogg|flac)$/i.test(f.name));
}

/** The big first step: link files from this PC (no upload). */
export function DropZone({t, onFiles, compact}: {t: T; onFiles: (f: File[]) => void; compact?: boolean}) {
  const [over, setOver] = useState(false);
  return <label {...fileButton} onClick={localPicker(onFiles)} className={'nle-drop' + (compact ? ' is-compact' : '')} data-over={over || undefined}
    onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
    onDragLeave={() => setOver(false)}
    onDrop={e => { const files = droppedFiles(e.dataTransfer.files); setOver(false); if (files.length) e.preventDefault(); }}>
    <input type="file" hidden multiple accept={MEDIA_ACCEPT} onChange={e => { const list = droppedFiles(e.target.files); e.target.value = ''; if (list.length) onFiles(list); }}/>
    <span className="nle-drop-icon" aria-hidden="true"><Plus size={compact ? 18 : 26}/></span>
    <b>{compact?t('파일 추가 또는 끌어놓기','Add or drop files'):t('파일을 놓거나 선택하세요', 'Drop or choose files')}</b>
    {!compact&&<small><HardDrive size={12} aria-hidden="true"/> {t('이 PC에서만 사용', 'Local files only')}</small>}
  </label>;
}

/** Import button: link from this PC (default) or, as a secondary choice, upload to the server. */
function localPicker(link:(files:File[])=>void){
  return (e:React.MouseEvent<HTMLLabelElement>)=>{
    if(!canRemember()||e.target instanceof HTMLInputElement)return;
    e.preventDefault();
    const input=e.currentTarget.querySelector('input');
    void pickLocalFiles().then(files=>{
      const valid=droppedFiles(files);
      if(valid.length)link(valid);
      else input?.click();
    }).catch(error=>{if(error?.name!=='AbortError')input?.click()});
  };
}
function ImportMenu({t, onLink, onUpload, onTimeline}: {t: T; onTimeline:(file:File)=>void; onLink: (f: File[]) => void; onUpload: (f: File[]) => void}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const pick = (fn: (f: File[]) => void) => (e: ChangeEvent<HTMLInputElement>) => { const list = droppedFiles(e.target.files); e.target.value = ''; setOpen(false); if (list.length) fn(list); };
  return <div className="nle-import" ref={box}>
    <label {...fileButton} onClick={localPicker(onLink)} className="nle-import-main" title={t('업로드 없이 이 PC의 파일을 연결해요', 'Link files from this PC without uploading')}>
      <Plus size={15} aria-hidden="true"/>{t('가져오기', 'Import')}
      <input type="file" hidden multiple accept={MEDIA_ACCEPT} onChange={pick(onLink)}/>
    </label>
    <button type="button" className="nle-import-more" aria-haspopup="menu" aria-expanded={open} aria-label={t('가져오기 방법', 'Import options')} onClick={() => setOpen(v => !v)}><ChevronDown size={14}/></button>
    {open && <div className="nle-menu" role="menu">
      <label {...fileButton} role="menuitem" onClick={localPicker(files=>{setOpen(false);onLink(files)})}><HardDrive size={15} aria-hidden="true"/>
        <span><b>{t('이 PC에서 연결', 'Link from this PC')}</b><small>{t('업로드 없음 · 권한이 유지되면 자동으로 다시 연결해요', 'No upload · reconnects while access is granted')}</small></span>
        <input type="file" hidden multiple accept={MEDIA_ACCEPT} onChange={pick(onLink)}/></label>
      <label {...fileButton} role="menuitem"><Film size={15} aria-hidden="true"/>
        <span><b>{t('편집본 열기','Open timeline')}</b><small>{t('Studio 타임라인 JSON · 이 브라우저에서 열기','Studio timeline JSON · open locally')}</small></span>
        <input type="file" hidden accept=".json" onChange={e=>{const f=e.target.files?.[0];setOpen(false);if(f)onTimeline(f)}}/></label>
      <label {...fileButton} role="menuitem"><CloudUpload size={15} aria-hidden="true"/>
        <span><b>{t('서버에 업로드', 'Upload to server')}</b><small>{t('파일을 Studio 서버에 올려요. 다른 기기와 서버 내보내기에서도 쓸 수 있어요.', 'Copies files to the Studio server so other devices and server export can use them.')}</small></span>
        <input type="file" hidden multiple accept={MEDIA_ACCEPT} onChange={pick(onUpload)}/></label>
    </div>}
  </div>;
}

export function SourcePreview({source,t,add,close}:{source:Artifact;t:T;add:(file:Artifact)=>void;close:()=>void}){
  return <section className="nle-preview">
    <div><strong>{t('원본 미리보기','Source preview')}</strong><button type="button" aria-label={t('미리보기 닫기','Close preview')} onClick={close}>×</button></div>
    {source.kind==='video'?<video controls playsInline crossOrigin={source.url.startsWith('http://127.0.0.1:')?'anonymous':undefined} src={source.url} preload="metadata"/>:
      source.kind==='image'?<img crossOrigin={source.url.startsWith('http://127.0.0.1:')?'anonymous':undefined} src={source.url} alt={source.name}/>:<audio controls crossOrigin={source.url.startsWith('http://127.0.0.1:')?'anonymous':undefined} src={source.url} preload="metadata"/>}
    <small title={source.name}>{source.name}</small>
    {!isSound(source.path)&&<button type="button" onClick={()=>add(source)}><Plus size={14}/>{t('타임라인에 추가','Add to timeline')}</button>}
  </section>;
}

export function EditorMedia({t, onTimeline, project, outputs, active: visible, assets, selected, select, add, linkLocal, relink, upload, issues, retry, replace, missing, clips, starts, jump, clock}: {
  t: T; onTimeline:(file:File)=>void; project: string; outputs: Artifact[]; active: boolean; assets: Artifact[]; selected?: {project: string; path: string}; select: (v?: {project: string; path: string}) => void;
  issues:Record<string,LinkState>; retry:()=>void; replace:(path:string,file:File)=>void;
  add: (f: Artifact) => void; linkLocal: (f: File[]) => void; relink: (f: File[]) => void; upload: (f: File[]) => void;
  missing: string[]; clips: Clip[]; starts: number[]; jump: (ms: number) => void; clock: (ms: number) => string;
}) {
  const [filter, setFilter] = useState<MediaFilter>('all');
  const [preview,showPreview]=useState('');
  const [historyProject,setHistoryProject]=useState('');
  const history=historyProject===project&&outputs.length>0;
  const output=outputs.find(f=>f.path===preview)??outputs[0];
  const originals=assets.filter(f=>!f.path.startsWith('exports/'));
  useEffect(()=>{setHistoryProject('');showPreview('')},[project]);
  const [folderNote,folderStatus]=useState('');
  useEffect(()=>folderStatus(''),[project]);
  async function chooseFolder(){
    try{
      const {name,files}=await pickProjectFolder();
      if(!files.length){folderStatus(t('지원하는 미디어가 없어요','No supported media'));return}
      folderStatus(name+' · '+files.length+t('개 선택',' files selected'));
      if(missing.length)relink(files);else linkLocal(files);
    }catch(e){if(!(e instanceof DOMException&&e.name==='AbortError'))folderStatus(t('더 작은 미디어 폴더를 선택해 주세요','Choose a smaller, readable media folder'))}
  }
  const offline=offlineSources(missing,clips);
  const chips = mediaFilters(originals);
  const active = chips.some(c => c.id === filter) ? filter : 'all';
  const source=visible&&selected?.project===project?originals.find(f=>f.path===selected.path):undefined;
  const shown = originals.filter(f => inFilter(f, active));
  const names: Record<MediaFilter, string> = {all: t('전체', 'All'), video: t('영상', 'Video'), image: t('사진', 'Photos'), audio: t('오디오', 'Audio'), ai: t('AI 생성', 'AI')};
  return <aside className="m-bin nle-media" aria-label={t('미디어', 'Media')}>
    <div className="nle-panel-head"><strong>{t('미디어', 'Media')}</strong><ImportMenu t={t} onTimeline={onTimeline} onLink={files=>{setHistoryProject('');linkLocal(files)}} onUpload={files=>{setHistoryProject('');upload(files)}}/></div>
    {!history&&canPickFolder()&&<div style={{padding:'4px 10px 8px'}}><button type="button" className="studio-btn" onClick={chooseFolder}>{t('원본 폴더 연결','Link source folder')}</button>
      <small style={{display:'block',marginTop:4}}>{folderNote||t('브라우저에서만 읽기 · 업로드 없음','Browser access only · no upload')}</small></div>}
    {outputs.length>0&&<div className="nle-library" role="group" aria-label={t('미디어 보관함','Media library')}>
      <button type="button" aria-pressed={!history} onClick={()=>setHistoryProject('')}>{t('원본','Sources')} <small>{originals.length}</small></button>
      <button type="button" aria-pressed={history} onClick={()=>setHistoryProject(project)}>{t('내보낸 영상','Exports')} <small>{outputs.length}</small></button>
    </div>}
    {history&&output?<section className="nle-versions" aria-label={t('내보낸 영상','Exports')}>
      {visible&&<video controls playsInline preload="metadata" key={output.url} src={output.url} aria-label={output.name}/>}
      <strong title={output.name}>{output.name}</strong>
      <div>
        {isReviewCut(output.path)&&<button type="button" onClick={()=>add(output)}><Plus size={14}/>{t('타임라인 끝에 추가','Append to timeline')}</button>}
        <a href={output.url} download={output.name} aria-label={t('다운로드','Download')+' '+output.name} title={t('다운로드','Download')}><Download size={15}/></a>
      </div>
      <ol>{outputs.map((f,i)=><li key={f.path}>
        <button type="button" aria-pressed={output.path===f.path} title={f.name} draggable={isReviewCut(f.path)}
          onDragStart={e=>{e.dataTransfer.setData('media',f.path);e.dataTransfer.effectAllowed='copy'}}
          onClick={()=>showPreview(f.path)}>
          <b>{f.name}</b>{i===0&&<em>{t('최신','Latest')}</em>}
          {Number.isFinite(Date.parse(f.updatedAt))&&<time dateTime={f.updatedAt}>{new Date(f.updatedAt).toLocaleString(t('ko-KR','en-US'),{dateStyle:'medium',timeStyle:'short'})}</time>}
        </button>
      </li>)}</ol>
    </section>:<>
    {missing.length > 0 && <div className="nle-relink" role="alert">
      <details open><summary>{t('원본 연결','Source links')} · {offline.length}</summary>
        {offline.map(({path,label,count})=><div className="nle-offline" key={path}>
          {isSound(path)?<Music size={13}/>:<Film size={13}/>}<span title={sourceName(project,path)||label}>{sourceName(project,path)||label}</span>
          <small>{count?count+t('컷',' clips'):isSound(path)?t('음악','Audio'):t('레이어','Layer')}</small>
          <strong data-reason={issues[path]}>{issues[path]==='changed'?t('파일 변경됨','File changed'):issues[path]==='missing'?t('파일을 찾을 수 없음','File not found'):issues[path]==='checking'?t('확인 중…','Checking…'):t('연결 확인 필요','Check connection')}</strong>
          {issues[path]!=='checking'&&<label {...fileButton} onClick={localPicker(files=>replace(path,files[0]))}>{t('파일 선택','Choose file')}<input type="file" hidden accept={MEDIA_ACCEPT} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)replace(path,f)}}/></label>}
        </div>)}
      </details>
      <button type="button" onClick={retry} disabled={missing.some(p=>issues[p]==='checking')}>{t('다시 확인','Check again')}</button>
      <label {...fileButton} onClick={localPicker(relink)}>{t('원본 다시 연결', 'Relink files')}<input type="file" hidden multiple accept={MEDIA_ACCEPT} onChange={e => { const list = droppedFiles(e.target.files); e.target.value = ''; if (list.length) relink(list); }}/></label>
    </div>}
    {!originals.length ? !missing.length&&<DropZone t={t} onFiles={linkLocal}/> : <>
      <div className="nle-chips" role="tablist" aria-label={t('미디어 종류', 'Media type')}>
        {chips.map(c => <button key={c.id} type="button" role="tab" aria-selected={active === c.id} onClick={() => setFilter(c.id)}>{names[c.id]} <small>{c.count}</small></button>)}
      </div>
      <div className="nle-grid">
        {shown.map(f => {
          const isSelected = selected?.project === project && selected.path === f.path;
          const append = t('타임라인 끝에 추가 · 사진은 5초', 'Add to the end · photos 5s') + ': ' + f.name;
          const sound = isSound(f.path);
          return <div className="m-source nle-tile" key={f.path} data-selected={isSelected || undefined}>
            <button type="button" draggable aria-pressed={isSelected} title={f.name + (sound ? '' : ' · ' + t('더블클릭하면 추가', 'double-click to add'))}
              onDragStart={e => {e.dataTransfer.setData('media',f.path);e.dataTransfer.effectAllowed='copy'}}
              onClick={() => select({project, path: f.path})}
              onDoubleClick={() => { if (!sound) add(f); }}>
              <span className="nle-thumb">
                {f.kind === 'image' ? <img crossOrigin={f.url.startsWith('http://127.0.0.1:')?'anonymous':undefined} src={f.url} alt="" draggable={false} loading="lazy"/>
                  : sound ? <Music size={22} aria-hidden="true"/>
                    : f.previewUrl ? <img src={f.previewUrl} alt="" draggable={false} loading="lazy"/>
                      : <video crossOrigin={f.url.startsWith('http://127.0.0.1:')?'anonymous':undefined} src={f.url + '#t=0.1'} muted playsInline preload="metadata" tabIndex={-1} aria-hidden="true"/>}
                {isGenerated(f) && <i className="nle-badge"><Sparkles size={10} aria-hidden="true"/>AI</i>}
                {f.path.startsWith('local/') && <i className="nle-badge is-local" title={t('이 PC의 파일', 'File on this PC')}><HardDrive size={10} aria-hidden="true"/></i>}
                {f.kind === 'video' && !isGenerated(f) && <Film className="nle-kind" size={12} aria-hidden="true"/>}
              </span>
              <span className="nle-name">{f.name}</span>
            </button>
            {!sound && <button type="button" className="m-append" aria-label={append} title={append} onClick={() => add(f)}><Plus size={14}/></button>}
          </div>;
        })}
      </div>
      {source&&clips.length>0&&<SourcePreview key={source.url} {...{source,t,add}} close={()=>select(undefined)}/>}
      <DropZone t={t} onFiles={linkLocal} compact/>
    </>}
    </>}
    {clips.length > 0 && <details className="bin-group nle-used">
      <summary>{t('이 편집에 쓴 구간', 'Ranges in this edit')} · {clips.length}</summary>
      {clips.map((clip, i) => {
        const file = assets.find(f => f.path === clip.path);
        return <button type="button" key={clip.id} draggable className="bin-range" onDragStart={e => { e.dataTransfer.setData('scene', String(i)); }} onClick={() => jump(starts[i])} title={clip.path}>
          {file?.previewUrl ? <img src={file.previewUrl} alt=""/> : <Film size={14}/>}
          <span>{i + 1}. {clip.name}<small>{clock(clip.startMs)} · {clip.durationMs / 1000}s</small></span>
        </button>;
      })}
    </details>}
  </aside>;
}
