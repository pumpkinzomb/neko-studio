import {PlatformGuide} from '../PlatformGuide';
import {useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode} from 'react';
import {useI18n} from '../LocaleContext';
import {
  adjustedInsets,
  containRect,
  DEFAULT_SAFE_PREFS,
  EXTRA_MARGIN_STEP,
  isPortrait,
  isSafePlatform,
  MAX_EXTRA_MARGIN,
  parseSafePrefs,
  safeAreaStorageKey,
  safeRect,
  SAFE_PLATFORMS,
  serializeSafePrefs,
  type Rect,
  type SafeAreaPrefs,
  type SafePlatform,
} from './safeModel';
import {describeInsets, platformName, safeText} from './safeAreaText';
import './safeArea.css';

type Frame = {rect: Rect; media: {width: number; height: number}};

function readPrefs(projectId: string): SafeAreaPrefs {
  try {
    return parseSafePrefs(window.localStorage.getItem(safeAreaStorageKey(projectId)));
  } catch {
    return {...DEFAULT_SAFE_PREFS};
  }
}

/** Where the single wrapped <video> paints its frame, relative to the wrapper. */
function measure(wrap: HTMLElement): Frame | null {
  const video = wrap.querySelector('video');
  if (!video) return null;
  const outer = wrap.getBoundingClientRect();
  const box = video.getBoundingClientRect();
  const left = box.left - outer.left + video.clientLeft;
  const top = box.top - outer.top + video.clientTop;
  const fit = containRect(video.clientWidth, video.clientHeight, video.videoWidth, video.videoHeight);
  if (!fit) return null;
  return {
    rect: {x: left + fit.x, y: top + fit.y, width: fit.width, height: fit.height},
    media: {width: video.videoWidth, height: video.videoHeight},
  };
}

const same = (a: Frame | null, b: Frame | null) =>
  a === b ||
  (!!a &&
    !!b &&
    Math.abs(a.rect.x - b.rect.x) < 0.5 &&
    Math.abs(a.rect.y - b.rect.y) < 0.5 &&
    Math.abs(a.rect.width - b.rect.width) < 0.5 &&
    Math.abs(a.rect.height - b.rect.height) < 0.5 &&
    a.media.width === b.media.width &&
    a.media.height === b.media.height);

const box = (r: Rect): CSSProperties => ({left: r.x, top: r.y, width: r.width, height: r.height});

export function SafeArea({
  children,
  projectId,
  onPlatform,
}: {
  children: ReactNode;
  projectId: string;
  onPlatform?: (key: SafePlatform, extra:number) => void;
}) {
  const {locale} = useI18n();
  const text = safeText(locale);
  const ids = useId();
  const [prefs, setPrefs] = useState<SafeAreaPrefs>(() => readPrefs(projectId));
  const [loadedFor, setLoadedFor] = useState(projectId);
  const [frame, setFrame] = useState<Frame | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const report = useRef(onPlatform);
  report.current = onPlatform;

  // A project switch reloads that project's own choice.
  if (loadedFor !== projectId) {
    setLoadedFor(projectId);
    setPrefs(readPrefs(projectId));
  }

  useEffect(() => {
    report.current?.(prefs.platform,prefs.extra);
  }, [prefs.platform,prefs.extra,projectId]);

  const update = (next: SafeAreaPrefs) => {
    setPrefs(next);
    try {
      window.localStorage.setItem(safeAreaStorageKey(projectId), serializeSafePrefs(next));
    } catch {
      // The overlay still works for this session without persistence.
    }
  };

  const remeasure = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const next = measure(wrap);
    setFrame((prev) => (same(prev, next) ? prev : next));
  }, []);

  const active = prefs.platform !== 'off';

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!active || !wrap) return;
    remeasure();
    // Media events do not bubble, so listen in the capture phase. `resize`
    // fires when intrinsic dimensions change (e.g. a new cut is loaded).
    const events = ['loadedmetadata', 'resize', 'emptied'] as const;
    for (const name of events) wrap.addEventListener(name, remeasure, true);
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(remeasure);
    let observed: HTMLVideoElement | null = null;
    const watch = () => {
      const video = wrap.querySelector('video');
      if (resize && video !== observed) {
        if (observed) resize.unobserve(observed);
        if (video) resize.observe(video);
        observed = video;
      }
      remeasure();
    };
    resize?.observe(wrap);
    watch();
    // The video is keyed by URL upstream, so a new cut is a new element.
    const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver(watch);
    mutations?.observe(wrap, {childList: true, subtree: true});
    window.addEventListener('resize', remeasure);
    return () => {
      for (const name of events) wrap.removeEventListener(name, remeasure, true);
      resize?.disconnect();
      mutations?.disconnect();
      window.removeEventListener('resize', remeasure);
    };
  }, [active, remeasure]);

  const insets = adjustedInsets(prefs.platform, prefs.extra);
  const name = platformName(text, prefs.platform);
  const wide = !!frame && !isPortrait(frame.media.width, frame.media.height);
  const inner = frame ? safeRect({x: 0, y: 0, width: frame.rect.width, height: frame.rect.height}, insets) : null;

  return (
    <div className="safe-area">
      <div className="safe-area-bar" role="group" aria-label={text.label}>
        <label htmlFor={ids + 'platform'}>{text.platform}</label>
        <select
          id={ids + 'platform'}
          value={prefs.platform}
          onChange={(e) => {
            if (isSafePlatform(e.target.value)) update({...prefs, platform: e.target.value});
          }}
        >
          {SAFE_PLATFORMS.map((key) => (
            <option key={key} value={key}>
              {platformName(text, key)}
            </option>
          ))}
        </select>
        {active && (
          <>
            <label htmlFor={ids + 'margin'}>{text.margin}</label>
            <input
              id={ids + 'margin'}
              type="range"
              min={0}
              max={MAX_EXTRA_MARGIN}
              step={EXTRA_MARGIN_STEP}
              value={prefs.extra}
              aria-valuetext={'+' + Math.round(prefs.extra * 100) + '%'}
              onChange={(e) => update({...prefs, extra: Number(e.target.value)})}
            />
            <output htmlFor={ids + 'margin'}>+{Math.round(prefs.extra * 100)}%</output>
          </>
        )}
        <span className="safe-area-sr" role="status">
          {describeInsets(text, prefs.platform, insets)}
          {active && wide ? ' ' + text.landscape : ''}
        </span>
      </div>
      <div className="safe-area-stage" ref={wrapRef}>
        {children}
        {active && frame && inner && (
          <div className="safe-area-frame" data-platform={prefs.platform} style={box(frame.rect)} aria-hidden="true">
            <div className="safe-area-safe" style={box(inner)}>
              <span className="safe-area-tag">{text.approx.replace('{name}', name)}</span>
            </div>
            {!wide && prefs.platform!=='off' && <PlatformGuide platform={prefs.platform} ko={locale==='ko'}/>}
          </div>
        )}
      </div>
    </div>
  );
}
