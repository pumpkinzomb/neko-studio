import {initPreviewVolume} from '../previewVolume';
import {cutStorageKey,readSavedTransitions,transitionKey,clampTransition} from '../cut/cutModel';
import {useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent} from 'react';
import {AlertCircle, ArrowLeftToLine, ArrowRightToLine, Download, Film, Plus, Trash2, X} from 'lucide-react';
import {useI18n} from '../LocaleContext';
import {
  activeCues,
  buildSubtitles,
  countIssues,
  cueLines,
  draftCue,
  formatClock,
  formatTime,
  layoutShots,
  newCueId,
  orderCues,
  parseTime,
  readCues,
  subtitleBlobParts,
  subtitleFileName,
  subtitleMime,
  totalMs,
  validateCues,
  writeCues,
  type CaptionShot,
  type CaptionStorage,
  type Cue,
  type CueIssue,
  type ShotSpan,
  type SubtitleFormat,
} from './captionModel';
import {captionTranslator, issueKey, type CaptionTranslate} from './captionText';
import './captions.css';
import {CaptionLooks,LookWords,lookKey,readLook} from './CaptionLooks';

export type CaptionEditorProps = {
  projectId: string;
  productionId: string;
  shots: Array<{id: string; label: string; seconds: number}>;
  title: string;
};

const PERSIST_DELAY = 300;
const LENGTH_TOLERANCE_MS = 500;
/** The preview follows the list only when the panel that scrolls it is at least this tall. A portrait picture needs more. */
const PIN_MIN_PORT = {wide: 700, portrait: 860};
type Pin = {port: number; height: number; backdrop: string};

function browserStorage(): CaptionStorage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

type Pending = {projectId: string; productionId: string; cues: Cue[]};
type Notice = {text: string; tone: 'ok' | 'error'};

/**
 * Subtitles for a whole production, kept in this browser per project and
 * production. Cues belong to a shot, so they move when upstream shot lengths
 * change; problems are flagged on the cue and block export instead of being
 * dropped.
 */
export function CaptionEditor({projectId, productionId, shots, title}: CaptionEditorProps) {
  const {locale} = useI18n();
  const t = useMemo(() => captionTranslator(locale), [locale]);
  const appearance=lookKey(projectId,productionId);
  const [look,setLook]=useState(()=>readLook(appearance));
  const headingId = useId();
  const storage = useMemo(browserStorage, []);
  const storageKey = `${projectId}\u0000${productionId}`;
  const [cues, setCues] = useState<Cue[]>(() => readCues(storage, projectId, productionId));
  const [selectedId, setSelectedId] = useState<string>();
  const [focusId, setFocusId] = useState<string>();
  const [removed, setRemoved] = useState<{cue: Cue; index: number}>();
  const [notice, setNotice] = useState<Notice>();
  const [saveFailed, setSaveFailed] = useState(!storage);

  // --- persistence -------------------------------------------------------
  const pending = useRef<Pending | null>(null);
  const loadedKey = useRef(storageKey);
  const flush = useCallback(() => {
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    setSaveFailed(!writeCues(storage, next.projectId, next.productionId, next.cues));
  }, [storage]);

  const update = useCallback(
    (change: (previous: Cue[]) => Cue[]) => {
      setCues((previous) => {
        const next = change(previous);
        if (next !== previous) pending.current = {projectId, productionId, cues: next};
        return next;
      });
    },
    [projectId, productionId],
  );

  useEffect(() => {
    if (!pending.current) return;
    const timer = window.setTimeout(flush, PERSIST_DELAY);
    return () => window.clearTimeout(timer);
  }, [cues, flush]);

  useEffect(() => {
    if (loadedKey.current === storageKey) return;
    flush();
    loadedKey.current = storageKey;
    setCues(readCues(storage, projectId, productionId));
    setSelectedId(undefined);
    setRemoved(undefined);
    setNotice(undefined);
  }, [storageKey, storage, projectId, productionId, flush]);

  useEffect(() => {
    window.addEventListener('studio:flush', flush);
      window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('studio:flush', flush);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);

  // --- derived timing ----------------------------------------------------
  const shotList = useMemo<CaptionShot[]>(() => {
    const saved=readSavedTransitions(storage,cutStorageKey(projectId,productionId));
    return shots.map(({id,label,seconds},idx)=>{
      const next=shots[idx+1];
      const overlapMs=next ? clampTransition(saved[transitionKey(id,next.id)],seconds*1000,next.seconds*1000).durationMs : 0;
      return {id,label,seconds,overlapMs};
    });
  }, [shots,storage,projectId,productionId]);
  const spans = useMemo(() => layoutShots(shotList), [shotList]);
  const orderedSpans = useMemo(() => [...spans.values()].sort((a, b) => a.index - b.index), [spans]);
  const issues = useMemo(() => validateCues(cues, shotList), [cues, shotList]);
  const counts = useMemo(() => countIssues(issues), [issues]);
  const ordered = useMemo(() => orderCues(cues, shotList), [cues, shotList]);
  const numbers = useMemo(() => new Map(ordered.map((cue, index) => [cue.id, index + 1])), [ordered]);
  const productionMs = useMemo(() => totalMs(shotList), [shotList]);
  const orphans = ordered.filter((cue) => !cue.shot);

  // --- video preview -----------------------------------------------------
  const [aspect, setAspect] = useState<number>();
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [video, setVideo] = useState<{url: string; name: string}>();
  const [videoError, setVideoError] = useState(false);
  const [videoMs, setVideoMs] = useState<number>();
  const [playheadMs, setPlayheadMs] = useState(0);

  useEffect(() => {
    if (!video) return;
    return () => URL.revokeObjectURL(video.url);
  }, [video]);

  const openVideo = (file: File | undefined) => {
    if (!file) return;
    setVideo({url: URL.createObjectURL(file), name: file.name});
    setVideoError(false);
    setAspect(undefined);
    setVideoMs(undefined);
    setPlayheadMs(0);
  };

  const closeVideo = () => {
    setVideo(undefined);
    setVideoError(false);
    setAspect(undefined);
    setVideoMs(undefined);
  };

  // timeupdate fires a few times a second; follow frames while playing so the
  // overlay changes on time.
  const frame = useRef<number>();
  const followPlayback = () => {
    const element = videoRef.current;
    if (!element) return;
    setPlayheadMs(Math.round(element.currentTime * 1000));
    if (!element.paused && !element.ended) frame.current = window.requestAnimationFrame(followPlayback);
  };
  const stopFollowing = () => {
    if (frame.current !== undefined) window.cancelAnimationFrame(frame.current);
    frame.current = undefined;
    const element = videoRef.current;
    if (element) setPlayheadMs(Math.round(element.currentTime * 1000));
  };
  useEffect(() => () => {
    if (frame.current !== undefined) window.cancelAnimationFrame(frame.current);
  }, []);

  // The preview stays in view while a long list scrolls, but only inside a panel tall enough to still show
  // cues under it. Layout only: the panel that scrolls, its height and the colour behind the editor are read here.
  const rootRef = useRef<HTMLElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const portRef = useRef<HTMLElement | null>(null);
  const [pin, setPin] = useState<Pin>();
  const hasVideo = !!video, portrait = !!aspect && aspect < 1;
  useEffect(() => {
    const root = rootRef.current, bar = pinRef.current;
    if (!hasVideo || !root || !bar || typeof ResizeObserver === 'undefined') {
      setPin(undefined);
      return;
    }
    let scroller = root.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const port = scroller;
    portRef.current = port;
    if (!port) {
      setPin(undefined);
      return;
    }
    const measure = () => {
      let backdrop = '';
      for (let element: HTMLElement | null = root; element && !backdrop; element = element.parentElement) {
        const color = getComputedStyle(element).backgroundColor;
        if (color && color !== 'transparent' && !/,\s*0\)$/.test(color)) backdrop = color;
      }
      const next = port.clientHeight >= PIN_MIN_PORT[portrait ? 'portrait' : 'wide'] ? {port: port.clientHeight, height: Math.ceil(bar.getBoundingClientRect().height), backdrop} : undefined;
      setPin((previous) => (previous?.port === next?.port && previous?.height === next?.height && previous?.backdrop === next?.backdrop ? previous : next));
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(port);
    sizes.observe(bar);
    const theme = new MutationObserver(measure);
    theme.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']});
    measure();
    return () => {
      sizes.disconnect();
      theme.disconnect();
    };
  }, [hasVideo, portrait]);
  // A field reached by keyboard must not end up under the pinned preview. Browsers scroll a focused field
  // into the panel but do not reliably leave room for what is pinned over it, so the rest is done here.
  const keepClear = (event: FocusEvent<HTMLElement>) => {
    const bar = pinRef.current, port = portRef.current, target = event.target;
    if (!pin || !bar || !port || !(bar.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING) || bar.contains(target)) return;
    window.requestAnimationFrame(() => {
      const hidden = bar.getBoundingClientRect().bottom + 8 - target.getBoundingClientRect().top;
      if (hidden > 0) port.scrollTop -= hidden;
    });
  };
  const pinStyle = pin ? ({'--cap-port': `${pin.port}px`, '--cap-pin-h': `${pin.height}px`, ...(pin.backdrop ? {'--cap-backdrop': pin.backdrop} : {})} as CSSProperties) : undefined;

  const showing = useMemo(() => (video ? activeCues(cues, shotList, playheadMs) : []), [video, cues, shotList, playheadMs]);
  const showingIds = useMemo(() => new Set(showing.map((cue) => cue.id)), [showing]);

  const jumpTo = (cue: Cue) => {
    setSelectedId(cue.id);
    const span = spans.get(cue.shotId);
    const element = videoRef.current;
    if (!span || !element) return;
    const at = span.offsetMs + cue.startMs;
    // One millisecond in so float rounding cannot land just before the cue.
    element.currentTime = (at + 1) / 1000;
    setPlayheadMs(at + 1);
  };

  // --- editing -----------------------------------------------------------
  const patch = (id: string, change: Partial<Cue>) => {
    update((previous) => previous.map((cue) => (cue.id === id ? {...cue, ...change} : cue)));
  };

  const addCue = (span: ShotSpan) => {
    const cue = draftCue(span, cues, newCueId(), video ? playheadMs : undefined);
    update((previous) => [...previous, cue]);
    setSelectedId(cue.id);
    setFocusId(cue.id);
  };

  const removeCue = (cue: Cue) => {
    const index = cues.findIndex((value) => value.id === cue.id);
    update((previous) => previous.filter((value) => value.id !== cue.id));
    setRemoved({cue, index});
    if (selectedId === cue.id) setSelectedId(undefined);
  };

  const undoRemove = () => {
    if (!removed) return;
    const {cue, index} = removed;
    update((previous) => {
      if (previous.some((value) => value.id === cue.id)) return previous;
      const next = [...previous];
      next.splice(Math.min(index, next.length), 0, cue);
      return next;
    });
    setRemoved(undefined);
    setSelectedId(cue.id);
  };

  const playheadInShot = (span: ShotSpan | undefined) => {
    if (!video || !span) return undefined;
    const relative = playheadMs - span.offsetMs;
    return relative >= 0 && relative <= span.durationMs ? relative : undefined;
  };

  const exportAs = (format: SubtitleFormat) => {
    const result = buildSubtitles(format, cues, shotList);
    if (!result.ok) {
      setNotice({text: t('exportBlocked', {count: result.blocked}), tone: 'error'});
      return;
    }
    if (!result.count) {
      setNotice({text: t('exportEmpty'), tone: 'error'});
      return;
    }
    const file = subtitleFileName(title, format);
    const url = URL.createObjectURL(new Blob(subtitleBlobParts(format, result.text), {type: subtitleMime(format)}));
    const link = document.createElement('a');
    link.href = url;
    link.download = file;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice({text: t('exported', {count: result.count, file}), tone: 'ok'});
  };

  const cueRefs = useRef(new Map<string, HTMLTextAreaElement>());
  useEffect(() => {
    if (!focusId) return;
    const element = cueRefs.current.get(focusId);
    element?.focus();
    element?.scrollIntoView?.({block: 'nearest'});
    setFocusId(undefined);
  }, [focusId]);

  const lengthMismatch = videoMs !== undefined && productionMs > 0 && Math.abs(videoMs - productionMs) > LENGTH_TOLERANCE_MS;

  const renderCue = (cue: Cue, span: ShotSpan | undefined) => {
    const number = numbers.get(cue.id) ?? 0;
    const relative = playheadInShot(span);
    return (
      <CueRow
        key={cue.id}
        cue={cue}
        number={number}
        span={span}
        shots={orderedSpans}
        issues={issues.get(cue.id) ?? []}
        selected={selectedId === cue.id}
        showing={showingIds.has(cue.id)}
        playheadMs={relative}
        t={t}
        textRef={(element) => {
          if (element) cueRefs.current.set(cue.id, element);
          else cueRefs.current.delete(cue.id);
        }}
        onSelect={() => setSelectedId(cue.id)}
        onJump={() => jumpTo(cue)}
        onPatch={(change) => patch(cue.id, change)}
        onRemove={() => removeCue(cue)}
      />
    );
  };

  return (
    <section className="cap-editor" aria-labelledby={headingId} ref={rootRef} data-pin={pin ? '' : undefined} style={pinStyle} onFocus={keepClear}>
      <header className="cap-header">
        <div className="cap-title">
          <h3 id={headingId}>{t('heading')}</h3>
          <p>
            {cues.length ? t('summary', {count: cues.length, duration: formatClock(productionMs)}) : t('summaryEmpty')}
            {counts.errors > 0 && <span className="cap-count is-error">{t('needsFix', {count: counts.errors})}</span>}
            {counts.warnings > 0 && <span className="cap-count is-warning">{t('warnings', {count: counts.warnings})}</span>}
          </p>
        </div>
        <div className="cap-export" role="group">
          <button type="button" onClick={() => exportAs('srt')} aria-label={t('exportLabel', {format: 'SRT'})}>
            <Download size={14} aria-hidden /> {t('exportSrt')}
          </button>
          <button type="button" onClick={() => exportAs('vtt')} aria-label={t('exportLabel', {format: 'WebVTT'})}>
            <Download size={14} aria-hidden /> {t('exportVtt')}
          </button>
        </div>
      </header>

      {notice && (
        <p className={`cap-notice is-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
          <span>{notice.text}</span>
          <button type="button" className="cap-icon" onClick={() => setNotice(undefined)} aria-label={t('dismiss')}>
            <X size={14} aria-hidden />
          </button>
        </p>
      )}

      <CaptionLooks key={appearance} storageKey={appearance} sample={cues[0]?.text} onChange={setLook}/>
      <div className="cap-preview" ref={pinRef}>
        <input
          ref={fileRef}
          type="file"
          accept="video/*"
          hidden
          onChange={(event) => {
            openVideo(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        {video ? (
          <>
            <div className={portrait ? "cap-stage cap-portrait" : "cap-stage"} style={aspect ? ({'--cap-aspect': aspect} as CSSProperties) : undefined}>
              <video onLoadStart={initPreviewVolume}
                ref={videoRef}
                src={video.url}
                controls
                playsInline
                preload="metadata"
                aria-label={t('videoLabel', {name: video.name})}
                onLoadedMetadata={(event) => {
                  const {videoWidth,videoHeight} = event.currentTarget;
                  setAspect(videoWidth && videoHeight ? videoWidth / videoHeight : undefined);
                  const seconds = event.currentTarget.duration;
                  setVideoMs(Number.isFinite(seconds) ? Math.round(seconds * 1000) : undefined);
                }}
                onPlay={followPlayback}
                onPause={stopFollowing}
                onEnded={stopFollowing}
                onSeeked={(event) => {
                  setPlayheadMs(Math.round(event.currentTarget.currentTime * 1000));
                  if (!event.currentTarget.paused && frame.current === undefined) followPlayback();
                }}
                onTimeUpdate={(event) => {
                  if (frame.current === undefined) setPlayheadMs(Math.round(event.currentTarget.currentTime * 1000));
                }}
                onError={() => setVideoError(true)}
              />
              {showing.length > 0 && (
                <div className="cap-overlay" aria-live="off">
                  {showing.map((cue) => (
                    <span key={cue.id} className={'look-'+look.style+' intro-'+look.effect}><LookWords look={look} text={cueLines(cue.text).join('\n')}/></span>
                  ))}
                </div>
              )}
            </div>
            <div className="cap-video-bar">
              <Film size={14} aria-hidden />
              <span className="cap-file" title={video.name}>{video.name}</span>
              <span className="cap-time">{formatClock(playheadMs)}</span>
              <button type="button" className="cap-link" onClick={() => fileRef.current?.click()}>{t('replaceVideo')}</button>
              <button type="button" className="cap-icon" onClick={closeVideo} aria-label={t('removeVideo')} title={t('removeVideo')}>
                <X size={14} aria-hidden />
              </button>
            </div>
            {videoError && <p className="cap-hint is-error">{t('videoError')}</p>}
            {lengthMismatch && (
              <p className="cap-hint is-warning">{t('videoLengthMismatch', {video: formatClock(videoMs ?? 0), shots: formatClock(productionMs)})}</p>
            )}
          </>
        ) : (
          <button type="button" className="cap-choose" onClick={() => fileRef.current?.click()}>
            <Film size={16} aria-hidden />
            <span>
              <strong>{t('chooseVideo')}</strong>
              <small>{t('chooseVideoHint')}</small>
            </span>
          </button>
        )}
      </div>

      {removed && (
        <p className="cap-notice is-ok" role="status">
          <span>{t('removed')}</span>
          <button type="button" className="cap-link" onClick={undoRemove}>{t('undo')}</button>
        </p>
      )}

      {orderedSpans.length === 0 && orphans.length === 0 && <p className="cap-empty">{t('noShots')}</p>}

      <ol className="cap-shots">
        {orderedSpans.map((span) => {
          const inShot = ordered.filter((cue) => cue.shotId === span.id);
          return (
            <li key={span.id} className="cap-shot">
              <div className="cap-shot-head">
                <span className="cap-shot-name">
                  <span className="cap-shot-label" title={span.label}>{span.label}</span>
                  <span className="cap-shot-range">
                    {t('shotRange', {start: formatClock(span.offsetMs), end: formatClock(span.offsetMs + span.durationMs)})}
                  </span>
                </span>
                <button type="button" className="cap-add" onClick={() => addCue(span)} aria-label={t('addCueTo', {shot: span.label})}>
                  <Plus size={14} aria-hidden /> {t('addCue')}
                </button>
              </div>
              {inShot.length ? <div className="cap-cues">{inShot.map((cue) => renderCue(cue, span))}</div> : <p className="cap-shot-empty">{t('shotEmpty')}</p>}
            </li>
          );
        })}
        {orphans.length > 0 && (
          <li className="cap-shot is-orphan">
            <div className="cap-shot-head">
              <span className="cap-shot-name"><span className="cap-shot-label">{t('orphanHeading')}</span></span>
            </div>
            <p className="cap-hint">{t('orphanHint')}</p>
            <div className="cap-cues">{orphans.map((cue) => renderCue(cue, undefined))}</div>
          </li>
        )}
      </ol>

      <p className="cap-footnote">{saveFailed ? t('storageUnavailable') : t('savedLocally')}</p>
    </section>
  );
}

type CueRowProps = {
  cue: Cue;
  number: number;
  span: ShotSpan | undefined;
  shots: ShotSpan[];
  issues: CueIssue[];
  selected: boolean;
  showing: boolean;
  playheadMs: number | undefined;
  t: CaptionTranslate;
  textRef: (element: HTMLTextAreaElement | null) => void;
  onSelect: () => void;
  onJump: () => void;
  onPatch: (change: Partial<Cue>) => void;
  onRemove: () => void;
};

function CueRow({cue, number, span, shots, issues, selected, showing, playheadMs, t, textRef, onSelect, onJump, onPatch, onRemove}: CueRowProps) {
  const hasError = issues.some((value) => value.severity === 'error');
  const issueId = useId();
  const absolute = (span?.offsetMs ?? 0) + cue.startMs;
  const lineCount = Math.min(Math.max(cue.text.split('\n').length, 1), 4);
  const className = ['cap-cue', selected && 'is-selected', showing && 'is-showing', hasError ? 'is-error' : issues.length ? 'is-warning' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className={className} onFocusCapture={onSelect}>
      <div className="cap-cue-head">
        <button type="button" className="cap-jump" onClick={onJump} title={t('jump', {time: formatClock(absolute)})} aria-label={`${t('cueLabel', {number})}, ${t('jump', {time: formatClock(absolute)})}`}>
          <span className="cap-num">#{number}</span>
          {span && <span className="cap-abs">{formatClock(absolute)}</span>}
        </button>
        <TimeField valueMs={cue.startMs} label={t('startLabel', {number})} placeholder={t('start')} invalidText={t('timeInvalid')} onCommit={(startMs) => onPatch({startMs})} />
        <span className="cap-dash" aria-hidden>–</span>
        <TimeField valueMs={cue.endMs} label={t('endLabel', {number})} placeholder={t('end')} invalidText={t('timeInvalid')} onCommit={(endMs) => onPatch({endMs})} />
        {cue.endMs > cue.startMs && (
          <span className="cap-dur" title={t('cueLength', {seconds: formatTime(cue.endMs - cue.startMs)})}>{t('seconds', {seconds: formatTime(cue.endMs - cue.startMs)})}</span>
        )}
        <span className="cap-actions">
          {playheadMs !== undefined && (
            <>
              <button type="button" className="cap-icon" onClick={() => onPatch({startMs: playheadMs})} aria-label={t('setStart')} title={t('setStart')}>
                <ArrowLeftToLine size={14} aria-hidden />
              </button>
              <button type="button" className="cap-icon" onClick={() => onPatch({endMs: playheadMs})} aria-label={t('setEnd')} title={t('setEnd')}>
                <ArrowRightToLine size={14} aria-hidden />
              </button>
            </>
          )}
          <button type="button" className="cap-icon is-danger" onClick={onRemove} aria-label={t('remove', {number})} title={t('remove', {number})}>
            <Trash2 size={14} aria-hidden />
          </button>
        </span>
      </div>
      <textarea
        ref={textRef}
        className="cap-text"
        value={cue.text}
        rows={lineCount}
        placeholder={t('textPlaceholder')}
        aria-label={t('textLabel', {number})}
        aria-invalid={hasError || undefined}
        aria-describedby={issues.length ? issueId : undefined}
        spellCheck
        onChange={(event) => onPatch({text: event.target.value})}
      />
      {!span && (
        <label className="cap-move">
          <span>{t('moveTo')}</span>
          <select
            value=""
            onChange={(event) => {
              if (event.target.value) onPatch({shotId: event.target.value});
            }}
          >
            <option value="">{t('moveToPlaceholder')}</option>
            {shots.map((shot) => (
              <option key={shot.id} value={shot.id}>{shot.label}</option>
            ))}
          </select>
        </label>
      )}
      {issues.length > 0 && (
        <ul className="cap-issues" id={issueId}>
          {issues.map((value) => (
            <li key={value.code} className={`is-${value.severity}`}>
              <AlertCircle size={12} aria-hidden />
              {t(issueKey(value.code), value.params)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TimeField({valueMs, label, placeholder, invalidText, onCommit}: {
  valueMs: number;
  label: string;
  placeholder: string;
  invalidText: string;
  onCommit: (ms: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const invalid = draft !== undefined && parseTime(draft) === null;
  const commit = () => {
    if (draft === undefined) return;
    const parsed = parseTime(draft);
    if (parsed === null) return;
    if (parsed !== valueMs) onCommit(parsed);
    setDraft(undefined);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape' && draft !== undefined) {
      event.preventDefault();
      setDraft(undefined);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const step = (event.shiftKey ? 1000 : 100) * (event.key === 'ArrowUp' ? 1 : -1);
      const base = draft !== undefined ? parseTime(draft) ?? valueMs : valueMs;
      setDraft(undefined);
      onCommit(Math.max(0, base + step));
    }
  };
  return (
    <input
      className="cap-time-input"
      type="text"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      value={draft ?? formatTime(valueMs)}
      placeholder={placeholder}
      aria-label={label}
      aria-invalid={invalid || undefined}
      title={invalid ? invalidText : label}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  );
}
