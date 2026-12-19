import {useEffect, useRef, useState, type ChangeEvent, type ReactNode} from 'react';
import {ChevronDown, CloudUpload, Film, HardDrive, Music, Plus, Sparkles} from 'lucide-react';
import {inFilter, isGenerated, mediaFilters, type MediaFilter} from './editorLayout';
import {isSound} from './tracks';
import type {Clip} from './manualModel';
import type {Artifact} from './types';

type T = (ko: string, en: string) => string;
const fileButton = {
  tabIndex:0, role:'button',
  onKeyDown:(e:React.KeyboardEvent<HTMLLabelElement>)=>{
    if(e.target===e.currentTarget&&(e.key==='Enter'||e.key===' ')){
      e.preventDefault();e.currentTarget.querySelector('input')?.click();
    }
  }
};
export const MEDIA_ACCEPT = 'video/*,image/*,audio/*';

/** Files from a drop or a file input that the editor can link. */
export function droppedFiles(list: FileList | null | undefined) {
  return Array.from(list ?? []).filter(f => /^(video|image|audio)\//.test(f.type) || /\.(mp4|mov|m4v|webm|png|webp|gif|jpe?g|wav|mp3|aac|m4a|ogg|flac)$/i.test(f.name));
}

/** The big first step: link files from this PC (no upload). */
export function DropZone({t, onFiles, compact, children}: {t: T; onFiles: (f: File[]) => void; compact?: boolean; children?: ReactNode}) {
  const [over, setOver] = useState(false);
  return <label {...fileButton} className={'nle-drop' + (compact ? ' is-compact' : '')} data-over={over || undefined}
    onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
    onDragLeave={() => setOver(false)}
    onDrop={e => { const files = droppedFiles(e.dataTransfer.files); setOver(false); if (files.length) { e.preventDefault(); e.stopPropagation(); onFiles(files); } }}>
    <input type="file" hidden multiple accept={MEDIA_ACCEPT} onChange={e => { const list = droppedFiles(e.target.files); e.target.value = ''; if (list.length) onFiles(list); }}/>
    <span className="nle-drop-icon" aria-hidden="true"><Plus size={compact ? 18 : 26}/></span>
    <b>{t('영상·사진·음악을 끌어다 놓거나 선택하세요', 'Drop videos, photos and music here, or choose files')}</b>
    <small><HardDrive size={12} aria-hidden="true"/> {t('파일은 이 PC에 그대로 있어요. 업로드하지 않아요.', 'Files stay on this PC. Nothing is uploaded.')}</small>
    {children}
  </label>;
}

/** Import button: link from this PC (default) or, as a secondary choice, upload to the server. */
function ImportMenu({t, onLink, onUpload}: {t: T; onLink: (f: File[]) => void; onUpload: (f: File[]) => void}) {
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
    <label {...fileButton} className="nle-import-main" title={t('업로드 없이 이 PC의 파일을 연결해요', 'Link files from this PC without uploading')}>
      <Plus size={15} aria-hidden="true"/>{t('가져오기', 'Import')}
      <input type="file" hidden multiple accept={MEDIA_ACCEPT} onChange={pick(onLink)}/>
    </label>
    <button type="button" className="nle-import-more" aria-haspopup="menu" aria-expanded={open} aria-label={t('가져오기 방법', 'Import options')} onClick={() => setOpen(v => !v)}><ChevronDown size={14}/></button>
    {open && <div className="nle-menu" role="menu">
      <label {...fileButton} role="menuitem"><HardDrive size={15} aria-hidden="true"/>
        <span><b>{t('이 PC에서 연결', 'Link from this PC')}</b><small>{t('업로드 없음 · 다시 열 때 같은 파일을 다시 선택해요', 'No upload · reselect the same files when you reopen')}</small></span>
        <input type="file" hidden multiple accept={MEDIA_ACCEPT} onChange={pick(onLink)}/></label>
      <label {...fileButton} role="menuitem"><CloudUpload size={15} aria-hidden="true"/>
        <span><b>{t('서버에 업로드', 'Upload to server')}</b><small>{t('파일을 Studio 서버에 올려요. 다른 기기와 서버 내보내기에서도 쓸 수 있어요.', 'Copies files to the Studio server so other devices and server export can use them.')}</small></span>
        <input type="file" hidden multiple accept={MEDIA_ACCEPT} onChange={pick(onUpload)}/></label>
    </div>}
  </div>;
}

export function EditorMedia({t, project, outputs, active: visible, assets, selected, select, add, linkLocal, upload, missing, clips, starts, jump, clock}: {
  t: T; project: string; outputs: Artifact[]; active: boolean; assets: Artifact[]; selected?: {project: string; path: string}; select: (v?: {project: string; path: string}) => void;
  add: (f: Artifact) => void; linkLocal: (f: File[]) => void; upload: (f: File[]) => void;
  missing: string[]; clips: Clip[]; starts: number[]; jump: (ms: number) => void; clock: (ms: number) => string;
}) {
  const [filter, setFilter] = useState<MediaFilter>('all');
  const [preview,showPreview]=useState('');
  const output=outputs.find(f=>f.path===preview);
  const chips = mediaFilters(assets);
  const active = chips.some(c => c.id === filter) ? filter : 'all';
  const source=visible&&selected?.project===project?assets.find(f=>f.path===selected.path):undefined;
  const shown = assets.filter(f => inFilter(f, active));
  const names: Record<MediaFilter, string> = {all: t('전체', 'All'), video: t('영상', 'Video'), image: t('사진', 'Photos'), audio: t('오디오', 'Audio'), ai: t('AI 생성', 'AI')};
  return <aside className="m-bin nle-media" aria-label={t('미디어', 'Media')}>
    <div className="nle-panel-head"><strong>{t('미디어', 'Media')}</strong><ImportMenu t={t} onLink={linkLocal} onUpload={upload}/></div>
    {outputs.length>0&&<details className="nle-outputs" onToggle={e=>{if(!e.currentTarget.open)showPreview('')}}>
      <summary>{t('이전 출력물','Earlier exports')} · {outputs.length}</summary>
      {visible&&output&&<video controls playsInline preload="metadata" key={output.url} src={output.url}/>}
      {outputs.map(f=><div key={f.path}>
        <button type="button" aria-pressed={preview===f.path} onClick={()=>showPreview(preview===f.path?'':f.path)}>{f.name}</button>
        <a href={f.url} download={f.name} aria-label={t('다운로드','Download')+' '+f.name}>↓</a>
      </div>)}
    </details>}
    {missing.length > 0 && <div className="nle-relink" role="alert">
      <span>{t('다시 연결할 파일', 'Relink files')} · {missing.length} <small>{clips.filter(x => missing.includes(x.path)).map(x => x.name).join(', ')}</small></span>
      <label {...fileButton}>{t('파일 선택', 'Choose files')}<input type="file" hidden multiple accept={MEDIA_ACCEPT} onChange={e => { const list = droppedFiles(e.target.files); e.target.value = ''; if (list.length) linkLocal(list); }}/></label>
    </div>}
    {!assets.length ? <DropZone t={t} onFiles={linkLocal}/> : <>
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
              onDragStart={e => e.dataTransfer.setData('media', f.path)}
              onClick={() => select({project, path: f.path})}
              onDoubleClick={() => { if (!sound) add(f); }}>
              <span className="nle-thumb">
                {f.kind === 'image' ? <img src={f.url} alt="" draggable={false} loading="lazy"/>
                  : sound ? <Music size={22} aria-hidden="true"/>
                    : f.previewUrl ? <img src={f.previewUrl} alt="" draggable={false} loading="lazy"/>
                      : <video src={f.url + '#t=0.1'} muted playsInline preload="metadata" tabIndex={-1} aria-hidden="true"/>}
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
      {source&&<section className="nle-preview" key={source.url}>
        <div><strong>{t('원본 미리보기','Source preview')}</strong><button type="button" aria-label={t('미리보기 닫기','Close preview')} onClick={()=>select(undefined)}>×</button></div>
        {source.kind==='video'?<video controls playsInline src={source.url} preload="metadata"/>:
          source.kind==='image'?<img src={source.url} alt={source.name}/>:<audio controls src={source.url} preload="metadata"/>}
        <small>{source.name}</small>
        {!isSound(source.path)&&<button type="button" onClick={()=>add(source)}><Plus size={14}/>{t('타임라인에 추가','Add to timeline')}</button>}
      </section>}
      <small className="nle-hint">{t('＋ 또는 더블클릭으로 끝에 추가하고, 원하는 트랙으로 끌어 놓을 수도 있어요.', 'Use + or double-click to add at the end, or drag onto a track.')}</small>
      <DropZone t={t} onFiles={linkLocal} compact/>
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
