import {useId, useMemo, useRef, useState} from 'react';
import {AlertCircle, ArrowDown, ArrowUp, Check, ImagePlus, Images, Plus, RotateCw, Trash2, X} from 'lucide-react';
import {useI18n} from '../LocaleContext';
import {fileName, MAX_SHOT_REFERENCES, REFERENCE_KINDS, type ReferenceKind} from './references';
import {directionText, type DirectionKey} from './messages';
import type {ShotReferences} from './useShotReferences';
import './direction.css';

export function ReferenceStatus({refs}:{refs:ShotReferences}){
  const ko=useI18n().locale==='ko';
  if(refs.busy)return <p role="status">{ko?'프로젝트 참조 동기화 중…':'Syncing project references…'}</p>;
  if(refs.noteEdit&&(refs.noteEdit.version!==refs.referenceVersion||refs.tray.assets.find(a=>a.path===refs.noteEdit?.path)?.note!==refs.noteEdit.original)){
    return <div role="alert" className="dir-migration">
      <p>{ko?'다른 변경이 있어 메모를 저장하지 않았습니다. 작성한 내용':'The project changed. Unsaved note'} · {refs.noteEdit.value}</p>
      <button type="button" className="dir-pill" onClick={refs.cancelNote}>{ko?'작성한 메모 버리기':'Discard unsaved note'}</button>
    </div>;
  }
  if(!refs.storageReady){
    const message=refs.error==='conflict' ? (ko?'다른 변경이 있어 최신 참조를 다시 읽었습니다. 변경 내용을 확인하세요.':'References changed elsewhere. Check the latest version before editing.')
      : refs.error==='invalid' ? (ko?'참조 이미지와 샷 연결을 확인하세요.':'Check the image files and shot bindings.')
      : refs.error==='project' ? (ko?'프로젝트를 찾을 수 없습니다.':'Project unavailable.')
      : (ko?'참조를 확인하지 못해 영향 범위와 생성 승인을 보류했습니다.':'References unavailable. Impact is unknown and generation approval is blocked.');
    return <p role="alert">{message} <button type="button" className="dir-pill" onClick={refs.recheckStorage}>{ko?'다시 확인':'Recheck'}</button></p>;
  }
  if(!refs.missing.length)return null;
  const bindings=refs.readShots(refs.missing);
  return <div role="alert" className="dir-migration">
    <p>{ko?'이 브라우저의 기존 연결과 다릅니다. 아래 프로젝트 연결을 확인한 뒤 생성하세요.':
      'These project bindings differ from the browser copy. Confirm them before generation.'}</p>
    {refs.missing.map(id=><p key={id}>{id} · {refs.legacy?.bindings[id]?.map(fileName).join(', ')} → {bindings.get(id)?.map(fileName).join(', ')||(ko?'이미지 없음 · 텍스트만 사용':'No images · text only')}</p>)}
    <button type="button" className="dir-pill" onClick={refs.accept}>{ko?'표시된 프로젝트 연결 사용':'Use the displayed project bindings'}</button>
  </div>;
}

/** Project reference tray plus the ordered references of the open shot. */
export function ReferenceTray({refs, inShot, usedIn, registrationOnly = false}: {refs: ShotReferences; inShot: boolean; registrationOnly?: boolean; usedIn?:Map<string,number[]>}) {
  const {locale} = useI18n();
  const t = useMemo(() => directionText(locale), [locale]);
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  // Starts open when there is something to do in it; afterwards the person decides.
  const [trayOpen, setTrayOpen] = useState(() => refs.tray.assets.length === 0 || refs.binding.length === 0);

  if (!refs.scoped) {
    return (
      <section className="planner-section dir-refs is-off" aria-labelledby={id}>
        <h3 id={id}><Images size={14} aria-hidden="true" />{t('refs.title')}</h3>
        <p className="dir-muted">{t('refs.noProject')}</p>
      </section>
    );
  }

  if(!refs.hasData)return registrationOnly?null:<ReferenceStatus refs={refs}/>;
  const {tray, binding, resolved, files} = refs;
  const images = files.images;
  const untrackedUploads = images ? [...images.keys()].filter((path) => !tray.assets.some((asset) => asset.path === path)).sort() : [];
  const missingFiles=files.status==='ready'?tray.assets.filter(asset=>!images?.has(asset.path)):[];
  const full = binding.length >= MAX_SHOT_REFERENCES;
  // Same numbering as the prompt block: only confirmed references get a number.
  let counter = 0;
  const numbers = resolved.map((reference) => reference.status === 'ok' && reference.asset ? ++counter : 0);
  const problem = refs.problem;

  return (
    <section className="planner-section dir-refs" aria-labelledby={id}>
      {!registrationOnly&&<ReferenceStatus refs={refs}/>}
      <fieldset disabled={!refs.storageReady||refs.uploading||(refs.busy&&!refs.noteEdit)} style={{margin:0,padding:0,border:0,minWidth:0}}>
      <div className="dir-refs-head">
        <h3 id={id}><Images size={14} aria-hidden="true" />{t('refs.title')}</h3>
        <span className="dir-badge" title={refs.localTray?undefined:t('refs.localHint')}>{refs.localTray?(locale==='ko'?'이 브라우저 전용':'Browser-local'):t('refs.local')}</span>
        <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" multiple hidden
          onChange={(event) => { const list = event.target.files; if (list?.length) void refs.upload(Array.from(list)); event.target.value = ''; }} />
        <button type="button" className="planner-button dir-upload" disabled={refs.uploading} aria-busy={refs.uploading || undefined}
          onClick={() => fileInput.current?.click()}>
          <ImagePlus size={14} aria-hidden="true" /><span>{t(refs.uploading ? 'refs.uploading' : 'refs.upload')}</span>
        </button>
      </div>

      {problem && (
        <p className="dir-problem" role="alert">
          <AlertCircle size={13} aria-hidden="true" />
          <span>{problem.key === 'uploadFailed' ? t('refs.uploadFailed', {reason: problem.reason ?? ''})
            : problem.key === 'notImage' ? t('refs.notImage', {name: problem.name ?? ''}) : t('refs.storageFailed')}</span>
          <button type="button" className="dir-icon" onClick={refs.clearProblem} aria-label={t('refs.dismiss')} title={t('refs.dismiss')}><X size={12} /></button>
        </p>
      )}

      {!registrationOnly && <div className="dir-shot">
        {!inShot&&<small>{locale==='ko'?'독립 초안 연결은 이 브라우저에 저장됩니다.':'Standalone draft bindings stay in this browser.'}</small>}
        <div className="dir-sub">
          <strong>{t(inShot ? 'refs.shot' : 'refs.draft')}</strong>
          {counter > 0 && <small>{t('refs.inPrompt')}</small>}
        </div>
        {resolved.length === 0 ? <p className="dir-muted">{t('refs.shotEmpty')}</p> : (
          <ol className="dir-shot-list">
            {resolved.map((reference, index) => (
              <li key={reference.path} className={'dir-shot-item is-' + reference.status}>
                <span className="dir-num" aria-hidden={!numbers[index] || undefined}>{numbers[index] || '–'}</span>
                <Thumb src={reference.thumbnail} name={reference.name} />
                <span className="dir-shot-copy">
                  <strong>{reference.asset ? t(`refs.kind.${reference.asset.kind}` as DirectionKey) : reference.name}</strong>
                  <small>{reference.status !== 'ok' ? t(`refs.status.${reference.status}` as DirectionKey) : reference.asset?.note || reference.name}</small>
                  {!!usedIn?.get(reference.path)?.length&&<small title={usedIn.get(reference.path)?.join(', ')}>
                    {locale==='ko'?'사용 샷: ':'Shots: '}{usedIn.get(reference.path)?.join(', ')}
                  </small>}
                  {tray.assets.some(a=>!binding.includes(a.path)&&images?.has(a.path))&&
                    <select className="dir-swap" aria-label={(locale==='ko'?'이 샷에서 교체':'Replace in this shot')+' · '+reference.name}
                      value="" onChange={e=>refs.replace(reference.path,e.target.value)}>
                      <option value="" disabled>{locale==='ko'?'이 샷에서 교체':'Replace in this shot'}</option>
                      {tray.assets.filter(a=>!binding.includes(a.path)&&images?.has(a.path)).map(a=>
                        <option value={a.path} key={a.path}>{t(('refs.kind.'+a.kind) as DirectionKey)} · {a.note||fileName(a.path)} — {a.path}</option>)}
                    </select>}
                </span>
                <span className="dir-tools">
                  <button type="button" className="dir-icon" disabled={index === 0} onClick={() => refs.move(reference.path, -1)}
                    aria-label={t('refs.up') + ' · ' + reference.name} title={t('refs.up')}><ArrowUp size={13} /></button>
                  <button type="button" className="dir-icon" disabled={index === resolved.length - 1} onClick={() => refs.move(reference.path, 1)}
                    aria-label={t('refs.down') + ' · ' + reference.name} title={t('refs.down')}><ArrowDown size={13} /></button>
                  <button type="button" className="dir-icon" onClick={() => refs.detach(reference.path)}
                    aria-label={t('refs.detach') + ' · ' + reference.name} title={t('refs.detach')}><X size={13} /></button>
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>}

      {!refs.localTray&&missingFiles.length>0&&<details className="dir-migration">
        <summary>{locale==='ko'?'누락 파일 정리':'Review missing files'} · {missingFiles.length}</summary>
        <p>{locale==='ko'?'파일을 복구하거나 누락 항목을 함께 정리하세요. 기존 샷 연결은 미등록으로 표시됩니다.':
          'Restore the files or remove these tray entries together. Existing shot bindings will show as untracked.'}</p>
        {missingFiles.map(asset=><p key={asset.path}>{asset.path}</p>)}
        <button type="button" className="dir-pill" disabled={refs.busy} onClick={()=>refs.removeMissing(missingFiles.map(asset=>asset.path))}>
          {locale==='ko'?'표시된 누락 항목만 참조함에서 제거':'Remove listed missing entries from tray'}</button>
      </details>}
      <details className="dir-tray" open={trayOpen} onToggle={(event) => setTrayOpen(event.currentTarget.open)}>
        <summary>{t('refs.tray')} <small>{tray.assets.length}</small></summary>
        {tray.assets.length === 0 && <p className="dir-muted">{t('refs.trayEmpty')}</p>}
        <ul className="dir-tray-grid">
          {tray.assets.map((asset) => {
            const attached = binding.includes(asset.path);
            const missing = files.status === 'ready' && !images?.has(asset.path);
            return (
              <li key={asset.path} className={'dir-card' + (missing ? ' is-missing' : '')}>
                <Thumb src={images?.get(asset.path)} name={fileName(asset.path)} />
                <div className="dir-card-body">
                  <div className="dir-card-top">
                    <select aria-label={t('refs.kind') + ' · ' + fileName(asset.path)} value={asset.kind}
                      onChange={(event) => refs.updateAsset(asset.path, {kind: event.target.value as ReferenceKind})}>
                      {REFERENCE_KINDS.map((kind) => <option key={kind} value={kind}>{t(`refs.kind.${kind}` as DirectionKey)}</option>)}
                    </select>
                    {!registrationOnly && <button type="button" className="dir-icon" onClick={() => refs.removeFromTray(asset.path)}
                      aria-label={t('refs.removeTray') + ' · ' + fileName(asset.path)} title={t('refs.removeTray')}><Trash2 size={13} /></button>}
                  </div>
                  <input className="dir-note" value={refs.noteEdit?.path===asset.path?refs.noteEdit.value:asset.note} readOnly={!!refs.noteEdit&&refs.noteEdit.path!==asset.path} maxLength={280} placeholder={t('refs.notePlaceholder')}
                    aria-label={t('refs.note') + ' · ' + fileName(asset.path)} onChange={event=>refs.editNote(asset,event.target.value)} onBlur={()=>{if(refs.noteEdit?.path===asset.path)void refs.saveNote();}} />
                  {refs.noteEdit?.path===asset.path&&<button type="button" disabled={refs.busy} className="dir-pill"
                    onMouseDown={event=>event.preventDefault()} onClick={()=>void refs.saveNote()}>{locale==='ko'?'메모 저장':'Save note'}</button>}
                  <div className="dir-card-foot">
                    <small title={asset.path}>{missing ? t('refs.status.missing') : fileName(asset.path)}</small>
                    {registrationOnly ? null : attached ? (
                      <button type="button" className="dir-pill is-on" onClick={() => refs.detach(asset.path)} title={t('refs.detach')}>
                        <Check size={12} aria-hidden="true" />{t('refs.attached')}
                      </button>
                    ) : (
                      <button type="button" className="dir-pill" disabled={full || missing} onClick={() => refs.attach(asset.path)}
                        title={full ? t('refs.attachFull', {max: MAX_SHOT_REFERENCES}) : undefined}>
                        <Plus size={12} aria-hidden="true" />{t('refs.attach')}
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        {untrackedUploads.length > 0 && (
          <div className="dir-uploads">
            <small>{t('refs.fromUploads')}</small>
            <div className="dir-upload-strip">
              {untrackedUploads.map((path) => (
                <button key={path} type="button" className="dir-upload-choice" onClick={() => refs.addToTray(path)} title={fileName(path)}
                  aria-label={t('refs.tray') + ' + ' + fileName(path)}>
                  <Thumb src={images?.get(path)} name={fileName(path)} />
                  <Plus size={12} aria-hidden="true" className="dir-upload-plus" />
                </button>
              ))}
            </div>
          </div>
        )}
      </details>

      </fieldset>
      {files.status === 'loading' && <p className="dir-muted" role="status">{t('refs.loading')}</p>}
      {files.status === 'error' && (
        <p className="dir-problem">
          <AlertCircle size={13} aria-hidden="true" /><span>{t('refs.loadFailed')}</span>
          <button type="button" className="dir-pill" onClick={() => void refs.refresh()}><RotateCw size={12} aria-hidden="true" />{t('refs.retry')}</button>
        </p>
      )}
    </section>
  );
}

function Thumb({src, name}: {src?: string; name: string}) {
  return (
    <span className="dir-thumb">
      {src ? <img src={src} alt={name} loading="lazy" decoding="async" draggable={false} /> : <Images size={14} aria-hidden="true" />}
    </span>
  );
}
