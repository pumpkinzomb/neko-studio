import {previewTimes,useExportFrames} from './exportFrames';
import {Zoom,useZoom} from '../TimelineZoom';
import {useEffect, useMemo, useRef, useState, type RefObject} from 'react';
import {ShortcutHelp} from '../ShortcutHelp';
import {boundaryMs, stepMs, zoomStep, type ActionType} from '../timelineKeys';
import {useExportFps} from './exportFps';
import {usePlayheadScrub, useShuttle, useTimeAnnouncer, useTimelineKeys} from '../usePlayheadScrub';
import {ArrowRight, Clapperboard, Film, Image as ImageIcon, Pencil, Play, X} from 'lucide-react';
import {CutOutput} from '../CutOutput';
import {useI18n} from '../LocaleContext';
import type {Production} from '../production';
import {shotThumbnail, type ShotMedia} from '../shotGraphMedia';
import type {Artifact} from '../types';
import {mediaUrl} from '../useArtifactDocuments';
import {
  clampTransition,
  cutLayout,
  cutProductionId,
  cutShots,
  cutStorageKey,
  DEFAULT_TRANSITION_MS,
  formatCutTime,
  MIN_TRANSITION_MS,
  readSavedTransitions,
  resolveTransitions,
  rulerTicks,
  setTransition,
  TRANSITION_TYPES,
  transitionCap,
  writeSavedTransitions,
  type SavedTransitions,
  type Transition,
  type TransitionType,
} from './cutModel';
import './cutTimeline.css';

const TEXT = {
  en: {
    title: 'Cut', strip: 'Cut timeline', shots: '{n} shots', shot: 'Shot {n}', original: 'Original {time}',
    trimmed: '−{time} in transitions', hint: 'Select a join between two shots to set its transition.',
    join: 'Transition from shot {a} to shot {b}: {type}', editor: 'Shot {a} → Shot {b}', duration: 'Duration',
    max: 'Up to {ms} ms, half the shorter shot', tooShort: 'These shots are too short for a transition.',
    close: 'Close transition editor', noMedia: 'No preview', edit: 'Edit shot',
    type: {cut: 'Cut', dissolve: 'Dissolve', black: 'Through black', wipeleft: 'Wipe left', slideright: 'Slide right'},
  },
  ko: {
    title: '컷 편집', strip: '컷 타임라인', shots: '샷 {n}개', shot: '샷 {n}', original: '원래 {time}',
    trimmed: '트랜지션 −{time}', hint: '샷 사이 이음점을 눌러 트랜지션을 정하세요.',
    join: '샷 {a}에서 샷 {b}로 넘어가는 트랜지션: {type}', editor: '샷 {a} → 샷 {b}', duration: '길이',
    max: '최대 {ms}ms (짧은 샷의 절반)', tooShort: '샷이 너무 짧아 트랜지션을 넣을 수 없습니다.',
    close: '트랜지션 편집 닫기', noMedia: '미리보기 없음', edit: '샷 편집',
    type: {cut: '컷', dissolve: '디졸브', black: '블랙 페이드', wipeleft: '왼쪽 와이프', slideright: '오른쪽 슬라이드'},
  },
};

function fill(template: string, params: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(params[key] ?? ''));
}

function localStore() {
  try { return window.localStorage; } catch { return undefined; }
}

function tickLabel(ms: number, step: number) {
  if (step < 1000) return formatCutTime(ms);
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function CutTimeline({exportUrl,at=0,seek,video,fps:fpsOverride,sources,production, projectId, files, media, nodeForShot, selectedShotId, onSelectShot, onEditShot}: {
  exportUrl?:string;at?:number;seek?:(ms:number)=>void;
  /** The review player, when its export matches this cut: Space and J/K/L drive it. */
  video?:RefObject<HTMLVideoElement>;
  /** Overrides the export's detected frame rate (see exportFps.ts). */
  fps?:number;
  sources?:Map<string,{file?:Artifact;clip:import('../manualModel').Clip}>;
  production: Production; projectId: string; files: Artifact[];
  /** shotMediaIndex(files), keyed by shot directory. */
  media: Map<string, ShotMedia>;
  /** Production shot id → graph node id (shot directory). */
  nodeForShot: Map<string, string>;
  selectedShotId?: string;
  onSelectShot: (shotId: string) => void;
  /** Open the selected shot in the timeline even if the graph also has a node for it. */
  onEditShot?: (shotId: string) => void;
}) {
  const {locale} = useI18n();
  const detected = useExportFps({video, exportUrl, files, projectId});
  const fps = fpsOverride ?? detected.fps;
  const text = locale === 'ko' ? TEXT.ko : TEXT.en;
  const shots = useMemo(() => cutShots(production), [production]);
  const storageKey = cutStorageKey(projectId, cutProductionId(production));
  const [saved, setSaved] = useState<SavedTransitions>(() => readSavedTransitions(localStore(), storageKey));
  const [loadedKey, setLoadedKey] = useState(storageKey);
  if (loadedKey !== storageKey) { // another project or production: reload during render, no stale frame
    setLoadedKey(storageKey);
    setSaved(readSavedTransitions(localStore(), storageKey));
  }
  const transitions = useMemo(() => resolveTransitions(shots, saved), [shots, saved]);
  const layout = useMemo(() => cutLayout(shots, transitions), [shots, transitions]);
  const missing=layout.clips.some(({shot})=>!sources?.get(shot.id)?.file&&!shotThumbnail(media.get(nodeForShot.get(shot.id)??shot.boardDir)??media.get(shot.boardDir)));
  const selectedExport=files.find(f=>f.url===exportUrl);
  const {images:frames,pending}=useExportFrames(missing&&layout.rawMs===layout.totalMs?exportUrl:undefined,previewTimes(layout.clips),selectedExport?selectedExport.updatedAt+':'+selectedExport.size:'');
  const [editing, setEditing] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const clipRefs = useRef(new Map<string, HTMLButtonElement>());
  const {zoom,set,width}=useZoom(scroller,at,layout.totalMs);
  const trackWidth=Math.max(1,width*zoom);
  const pxPerMs=trackWidth/Math.max(1,layout.totalMs);
  const x=(ms:number)=>ms*pxPerMs;
  const ruler = useMemo(() => rulerTicks(layout.totalMs, pxPerMs), [layout.totalMs, pxPerMs]);

  const scenes = useMemo(() => {
    const bands: {id: string; title: string; index: number; start: number; end: number}[] = [];
    for (const clip of layout.clips) {
      const last = bands[bands.length - 1];
      if (last && last.id === clip.shot.sceneId) last.end = clip.endMs;
      else bands.push({id: clip.shot.sceneId, title: clip.shot.sceneTitle, index: clip.shot.sceneIndex, start: clip.startMs, end: clip.endMs});
    }
    return bands;
  }, [layout]);

  const selectedIndex = shots.findIndex((s) => s.id === selectedShotId);

  // Bring the selected shot into view without moving the page.
  useEffect(() => {
    const el = scroller.current, clip = layout.clips[selectedIndex];
    if (!el || !clip || zoom===1 || seek) return;
    const left = x(clip.startMs), right = x(clip.endMs);
    if (left >= el.scrollLeft + 8 && right <= el.scrollLeft + el.clientWidth - 8) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({left: Math.max(0, (left + right) / 2 - el.clientWidth / 2), behavior: reduce ? 'auto' : 'smooth'});
  }, [selectedIndex, pxPerMs, layout, zoom]);

  // A join that no longer exists (shots removed) closes its editor.
  useEffect(() => { if (editing !== null && editing >= transitions.length) setEditing(null); }, [editing, transitions.length]);

  function update(index: number, value: Transition) {
    const a = shots[index], b = shots[index + 1];
    if (!a || !b) return;
    const next = setTransition(saved, a.id, b.id, clampTransition(value, a.durationMs, b.durationMs));
    setSaved(next);
    writeSavedTransitions(localStore(), storageKey, next);
  }

  function selectAt(index: number) {
    const shot = shots[Math.max(0, Math.min(shots.length - 1, index))];
    if (!shot) return;
    onSelectShot(shot.id);
    clipRefs.current.get(shot.id)?.focus({preventScroll: true});
  }

  // Keyboard and scrubbing (shared with the manual editor, see timelineKeys.ts).
  const section = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [help, setHelp] = useState(false);
  const [playing, setPlaying] = useState(false);
  const boundaries = useMemo(() => [...new Set([0, layout.totalMs, ...layout.clips.flatMap((c) => [c.startMs, c.endMs])])], [layout]);
  const player = () => (seek ? video?.current ?? undefined : undefined);
  // currentTime is updated synchronously on seek, so held keys never read a stale `at`.
  const now = () => { const v = player(); return v ? v.currentTime * 1000 : at; };
  const {message, announce} = useTimeAnnouncer(fps);
  function go(ms: number) { if (!seek) return; seek(ms); announce(ms); }
  useEffect(() => {
    const v = player();
    setPlaying(!!v && !v.paused);
    if (!v) return;
    const sync = () => setPlaying(!v.paused);
    v.addEventListener('play', sync); v.addEventListener('pause', sync); v.addEventListener('ended', sync);
    return () => { v.removeEventListener('play', sync); v.removeEventListener('pause', sync); v.removeEventListener('ended', sync); };
  }, [video, exportUrl, !seek]);
  const shuttle = useShuttle({
    getMs: now, total: layout.totalMs, playing, seek: (ms) => seek?.(ms),
    play: () => { player()?.play().catch(() => {}); }, pause: () => player()?.pause(),
    setRate: (rate) => { const v = player(); if (v) v.playbackRate = rate; },
  });
  const {scrub, bind} = usePlayheadScrub({total: layout.totalMs, fps, points: boundaries, seek: (ms) => seek?.(ms), disabled: !seek, onStart: shuttle.stop});
  const box = () => track.current?.getBoundingClientRect();
  const scrubbers = seek ? bind(box) : undefined;
  const shown = scrub?.ms ?? at;
  const onOption = () => document.activeElement?.getAttribute('role') === 'option' && !!strip.current?.contains(document.activeElement);
  useTimelineKeys(() => section.current, shots.length > 0, {
    playPause: () => {
      const v = player(); if (!v) return false;
      shuttle.stop(); v.playbackRate = 1;
      if (v.paused) { if (v.ended) v.currentTime = 0; v.play().catch(() => {}); } else v.pause();
    },
    step: ({unit, dir}) => {
      if (seek) return go(stepMs(now(), unit, dir, fps, layout.totalMs));
      if (!onOption()) return false; // Without a matching export, arrows keep moving the listbox selection.
      const from = selectedIndex < 0 ? 0 : selectedIndex;
      selectAt(dir > 0 ? from + (selectedIndex < 0 ? 0 : 1) : from - 1);
    },
    boundary: ({dir}) => {
      if (seek) return go(boundaryMs(now(), boundaries, dir, fps));
      selectAt((selectedIndex < 0 ? 0 : selectedIndex) + dir);
    },
    start: () => { if (seek) go(0); else selectAt(0); },
    end: () => { if (seek) go(layout.totalMs); else selectAt(shots.length - 1); },
    shuttle: ({key}) => { if (!player()) return false; shuttle.press(key); },
    zoom: ({dir}) => set(zoomStep(zoom, dir)),
    help: () => setHelp(!help),
  });
  // Keep keyboard focus on the shot under the playhead when it moves by key.
  useEffect(() => {
    if (!onOption() || selectedIndex < 0) return;
    const shot = shots[selectedIndex];
    if (shot && document.activeElement !== clipRefs.current.get(shot.id)) clipRefs.current.get(shot.id)?.focus({preventScroll: true});
  }, [selectedIndex]);
  const helpActions: ActionType[] = seek
    ? [...(video ? ['playPause', 'shuttle'] as const : []), 'step', 'boundary', 'start', 'zoom', 'help']
    : ['boundary', 'start', 'zoom', 'help'];

  const savedMs = layout.rawMs - layout.totalMs;
  const selectedShot = shots[selectedIndex];
  const editShot = selectedShot && onEditShot ? selectedShot : undefined;
  const active = editing !== null ? transitions[editing] : undefined;
  const activeCap = editing !== null && shots[editing + 1] ? transitionCap(shots[editing].durationMs, shots[editing + 1].durationMs) : 0;

  return <section ref={section} className="cut-timeline" aria-label={text.strip}>
    <header className="cut-head">
      <div className="cut-title">
        <Clapperboard size={15} aria-hidden="true"/>
        <strong>{text.title}</strong>
        <span className="cut-total" aria-live="polite"><b>{formatCutTime(layout.totalMs)}</b>
          <span>{fill(text.shots, {n: shots.length})}</span>
          {savedMs > 0 && <span title={fill(text.original, {time: formatCutTime(layout.rawMs)})}>{fill(text.trimmed, {time: formatCutTime(savedMs)})}</span>}
        </span>
      </div>
      <div className="cut-actions">
        <Zoom ko={locale==="ko"} zoom={zoom} set={set}/>
        <ShortcutHelp ko={locale === 'ko'} open={help} setOpen={setHelp} actions={helpActions}/>
        {editShot && <button type="button" className="cut-edit" onClick={() => onEditShot?.(editShot.id)}><Pencil size={13} aria-hidden="true"/>{locale==='ko'?editShot.number+'번 샷 편집':'Edit shot '+editShot.number}</button>}
        <CutOutput sources={sources} production={production} projectId={projectId} files={files} transitions={transitions} selectedIndex={Math.max(0, selectedIndex)}/>
      </div>
    </header>

    <div className="cut-scroll" ref={scroller}>
      <div className={'cut-track' + (scrub ? ' tl-scrubbing' : '')} ref={track} style={{width: trackWidth}}>
        {seek&&<i className="cut-playhead" style={{left:Math.min(trackWidth-2,x(shown))}}/>}
        {seek&&<span className="tl-grip" role="slider" tabIndex={0} data-snapped={!!scrub?.snapped}
          aria-label={locale === 'ko' ? '재생 위치' : 'Playhead'} aria-valuemin={0} aria-valuemax={Math.round(layout.totalMs)}
          aria-valuenow={Math.round(shown)} aria-valuetext={formatCutTime(shown)}
          title={(locale === 'ko' ? '재생 위치 · ' : 'Playhead · ') + fps + ' fps'} data-fps={fps} data-fps-source={detected.source}
          style={{left: Math.min(trackWidth - 2, x(shown)) + 1}} {...scrubbers}/>}
        <div className={'cut-ruler' + (seek ? ' tl-touch' : '')} aria-hidden="true" {...scrubbers}>
          {ruler.ticks.map((ms) => <span key={ms} style={{left: x(ms)}}>{tickLabel(ms, ruler.step)}</span>)}
        </div>
        <div className={'cut-scenes' + (seek ? ' tl-touch' : '')} aria-hidden="true" {...scrubbers}>
          {scenes.map((band) => <span key={band.id + band.start} className={band.index % 2 ? 'is-alt' : ''}
            style={{left: x(band.start), width: Math.max(0, (band.end - band.start) * pxPerMs)}} title={band.title}>
            <b>{band.index + 1}</b>{band.title}</span>)}
        </div>
        <div className="cut-clips" ref={strip} data-timeline-surface role="listbox" aria-label={text.strip} aria-orientation="horizontal">
          {layout.clips.map(({shot, startMs, endMs}, i) => {
            const m = media.get(nodeForShot.get(shot.id) ?? shot.boardDir) ?? media.get(shot.boardDir);
            const thumb = shotThumbnail(m);
            const source=sources?.get(shot.id);
            const preview=!thumb&&!source?.file&&!m?.clip?frames[i]:undefined;
            const selected = i === selectedIndex;
            const label = fill(text.shot, {n: shot.number}) + ' · ' + shot.sceneTitle + ' · ' + formatCutTime(shot.durationMs)+(preview?(locale==='ko'?' · 완성본 미리보기':' · Export preview'):'');
            return <button key={shot.id} type="button" role="option" aria-selected={selected} aria-label={label} title={label}
              tabIndex={selected || (selectedIndex < 0 && i === 0) ? 0 : -1}
              ref={(el) => { if (el) clipRefs.current.set(shot.id, el); else clipRefs.current.delete(shot.id); }}
              className={'cut-clip' + (selected ? ' is-selected' : '') + (shot.sceneIndex % 2 ? ' is-alt' : '')}
              style={{left: x(startMs), width: Math.max(2, (endMs - startMs) * pxPerMs), zIndex: i + 1}}
              onClick={(e) => {
                onSelectShot(shot.id);
                // A pointer click also moves the playhead to the clicked point, like an NLE.
                const r = track.current?.getBoundingClientRect();
                if (seek && e.detail && r && pxPerMs>0) {
                  const clicked=(e.clientX-r.left)/pxPerMs;
                  if(clicked>=startMs && clicked<endMs) go(clicked);
                }
              }}>
              {thumb ? <img src={mediaUrl(thumb, true)} alt="" loading="lazy" decoding="async" draggable={false}/>
                : source?.file ? source.file.kind==='video'?<video muted playsInline preload="metadata" src={source.file.url+'#t='+(source.clip.startMs+40)/1000}/>:<img alt="" src={source.file.url}/>
                : m?.clip ? <video muted playsInline preload="metadata" src={m.clip.url+'#t=0.04'}/>
                : preview ? <><img src={preview} alt="" draggable={false}/><span className="cut-export-marker" aria-hidden="true"><Film size={12}/></span></>
                : <span className="cut-clip-empty"   aria-hidden="true">{m?.clip ? <Film size={14}/> : <ImageIcon size={14}/>}<small>{pending?(locale==='ko'?'불러오는 중…':'Loading…'):text.noMedia}</small></span>}
              <span className="cut-clip-meta" aria-hidden="true">
                <b>{String(shot.number).padStart(2, '0')}</b>{m?.clip && <Play size={10}/>}<span>{(shot.durationMs / 1000).toFixed(1)}s</span>
              </span>
            </button>;
          })}
          {transitions.map((transition, i) => {
            const a = layout.clips[i], b = layout.clips[i + 1];
            const mid = (b.startMs + a.endMs) / 2;
            const open = editing === i;
            return <div key={a.shot.id + '>' + b.shot.id} className="cut-join-wrap">
              {transition.durationMs > 0 && <span className={'cut-overlap is-' + transition.type} aria-hidden="true"
                style={{left: x(b.startMs), width: transition.durationMs * pxPerMs}}/>}
              <button type="button" className={'cut-join is-' + transition.type + (open ? ' is-open' : '')} style={{left: x(mid)}}
                aria-expanded={open} aria-haspopup="dialog"
                aria-label={fill(text.join, {a: a.shot.number, b: b.shot.number, type: text.type[transition.type]})}
                title={text.type[transition.type] + (transition.durationMs ? ` · ${transition.durationMs} ms` : '')}
                onClick={() => {if(!open)selectAt(i); setEditing(open ? null : i)}}>
                <TransitionGlyph type={transition.type}/>
              </button>
            </div>;
          })}
        </div>
      </div>
    </div>

    {editing !== null && active && shots[editing + 1]
      ? <TransitionEditor key={editing} text={text} from={shots[editing].number} to={shots[editing + 1].number}
        value={active} cap={activeCap} onChange={(value) => update(editing, value)} onClose={() => setEditing(null)}/>
      : shots.length > 1 && <p className="cut-hint">{text.hint}</p>}
    <span className="visually-hidden" aria-live="polite">{message}</span>
  </section>;
}

function TransitionGlyph({type}: {type: TransitionType}) {
  // Small CSS-drawn marks keep the five types distinguishable at 22px.
  return <span className={'cut-glyph is-' + type} aria-hidden="true"/>;
}

function TransitionEditor({text, from, to, value, cap, onChange, onClose}: {
  text: typeof TEXT.en; from: number; to: number; value: Transition; cap: number;
  onChange: (value: Transition) => void; onClose: () => void;
}) {
  const [draft, setDraft] = useState(String(value.durationMs));
  useEffect(() => setDraft(String(value.durationMs)), [value.durationMs]);
  const fits = cap >= MIN_TRANSITION_MS;
  const isCut = value.type === 'cut';
  const commit = () => {
    const ms = Number(draft);
    if (!isCut && Number.isFinite(ms)) onChange({type: value.type, durationMs: ms});
    else setDraft(String(value.durationMs));
  };
  return <div className="cut-editor" role="dialog" aria-label={fill(text.editor, {a: from, b: to})}
    onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
    <header>
      <strong>{fill(text.shot, {n: from})}<ArrowRight size={12} aria-hidden="true"/>{fill(text.shot, {n: to})}</strong>
      <button type="button" className="icon-button" aria-label={text.close} title={text.close} onClick={onClose}><X size={14}/></button>
    </header>
    <div className="cut-types" role="radiogroup" aria-label={fill(text.editor, {a: from, b: to})}>
      {TRANSITION_TYPES.map((type) => <button key={type} type="button" role="radio" aria-checked={value.type === type}
        disabled={type !== 'cut' && !fits}
        onClick={() => onChange({type, durationMs: type === 'cut' ? 0 : value.durationMs || DEFAULT_TRANSITION_MS})}>
        <TransitionGlyph type={type}/>{text.type[type]}
      </button>)}
    </div>
    {fits ? <div className="cut-duration">
      <label>
        <span>{text.duration}</span>
        <input type="range" min={MIN_TRANSITION_MS} max={cap} step={10} disabled={isCut}
          value={isCut ? MIN_TRANSITION_MS : value.durationMs}
          onChange={(event) => onChange({type: value.type, durationMs: Number(event.target.value)})}/>
      </label>
      <label className="cut-ms">
        <input type="number" inputMode="numeric" min={MIN_TRANSITION_MS} max={cap} step={10} disabled={isCut}
          aria-label={text.duration} value={isCut ? 0 : draft}
          onChange={(event) => setDraft(event.target.value)} onBlur={commit}
          onKeyDown={(event) => { if (event.key === 'Enter') commit(); }}/>ms
      </label>
      <small>{fill(text.max, {ms: cap})}</small>
    </div> : <p className="cut-hint">{text.tooShort}</p>}
  </div>;
}
