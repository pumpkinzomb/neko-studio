import {useCallback, useEffect, useRef, useState} from 'react';
import {Clapperboard, GalleryHorizontalEnd, GitFork, RefreshCw, RotateCcw, WifiOff} from 'lucide-react';
import {buildProductionStoryboard, getProductionStoryboard} from './api';
import {useI18n} from './LocaleContext';
import type {Production} from './production';
import {boardView, type BoardPhase, type BoardState} from './studioBoard';
import {useKeepFocus} from './publishing/AccountPicker';

export type BoardTab = 'storyboard' | 'graph';

/** A reason up to this length sits under the headline; a longer one is opened on request. */
const LONG_REASON = 90;

function shown(current: BoardPhase): BoardState | undefined {
  if (current.phase === 'ready') return current.board;
  return current.phase === 'loading' ? undefined : current.previous;
}

function reason(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The project's offline ViMax storyboard: its state, an explicit build, and
 * shortcuts to the Artifacts boards. Only reads until the user clicks build.
 */
export function StoryboardControl({sessionId, production, onOpen, onBuilt}: {
  sessionId: string;
  /** A new plan object (after a save or reload) re-checks whether the board is stale. */
  production: Production;
  onOpen: (tab: BoardTab) => void;
  onBuilt: () => void;
}) {
  const {t, locale} = useI18n();
  const [current, setCurrent] = useState<BoardPhase>({phase: 'loading'});
  const request = useRef(0);
  const building = useRef(false);
  // A plan saved during a build is checked again once the build answers.
  const recheck = useRef(false);

  const check = useCallback(async () => {
    if (building.current) {
      recheck.current = true;
      return;
    }
    const id = ++request.current;
    setCurrent((c) => shown(c) ? c : {phase: 'loading'});
    try {
      const board = await getProductionStoryboard(sessionId);
      if (id === request.current) setCurrent({phase: 'ready', board});
    } catch (error) {
      if (id === request.current) setCurrent((c) => ({phase: 'error', failed: 'status', error: reason(error), previous: shown(c)}));
    }
  }, [sessionId]);

  useEffect(() => {
    void check();
  }, [check, production]);
  // Answers that arrive after the project closes are dropped.
  useEffect(() => () => { ++request.current; }, []);

  async function build() {
    if (building.current) return;
    building.current = true;
    recheck.current = false;
    const id = ++request.current;
    setCurrent((c) => ({phase: 'building', previous: shown(c)}));
    try {
      const board = await buildProductionStoryboard(sessionId);
      if (id === request.current) setCurrent({phase: 'ready', board});
      onBuilt();
    } catch (error) {
      if (id === request.current) setCurrent((c) => ({phase: 'error', failed: 'build', error: reason(error), previous: shown(c)}));
    } finally {
      building.current = false;
      if (recheck.current && id === request.current) void check();
    }
  }

  // The run button leaves while a build is running; keyboard focus stays on the card instead of the page top.
  const card = useRef<HTMLElement>(null);
  useKeepFocus(card, current.phase);
  const view = boardView(current);
  const run = () => {
    const kind = view.action?.kind;
    if (kind === 'build' || (kind === 'retry' && current.phase === 'error' && current.failed === 'build')) void build();
    else void check();
  };
  // A failure reads as a short sentence. A short reason follows as is; a long one (a path, a stack)
  // opens from a native disclosure, so keyboard and touch reach all of it.
  const message = t(view.message, view.params);
  const detail = current.phase === 'error' ? current.error.trim() : '';
  const cut = detail ? message.lastIndexOf(detail) : -1;
  const headline = cut > 0 ? message.slice(0, cut).replace(/[\s:：]+$/, '') : message;
  const long = cut > 0 && (detail.length > LONG_REASON || detail.includes('\n'));
  const ActionIcon = view.action?.kind === 'build' ? (current.phase === 'ready' && current.board.state === 'stale' ? RefreshCw : Clapperboard) : RotateCcw;
  return (
    <section ref={card} tabIndex={-1} className={'board-flow tone-' + view.tone + (cut > 0 ? ' has-detail' : '')} aria-label={t('board.title')} aria-busy={view.busy}>
      <div className="board-flow-main">
        <span className="board-flow-icon" aria-hidden="true"><Clapperboard size={16} /></span>
        <div className="board-flow-copy">
          <strong>{t('board.title')}</strong>
          <span role={view.tone === 'danger' ? 'alert' : 'status'} aria-label={t('board.status')} title={long ? headline : message}>
            {view.busy && <span className="thinking-mark" aria-hidden="true"><i /><i /><i /></span>}
            {headline}
            {cut > 0 && !long && <span className="board-flow-detail">{detail}</span>}
          </span>
          {long && (
            <details className="board-flow-more">
              <summary>{locale === 'ko' ? '오류 상세' : 'Error details'}</summary>
              <p tabIndex={0}>{detail}</p>
            </details>
          )}
        </div>
        <div className="board-flow-actions">
          {view.canOpen && (['storyboard', 'graph'] as const).map((tab) => {
            const label = t(tab === 'storyboard' ? 'board.openStoryboard' : 'board.openGraph');
            return (
              <button type="button" key={tab} className="board-flow-open" onClick={() => onOpen(tab)}
                title={t('board.openHint', {tab: label})} aria-label={t('board.openHint', {tab: label})}>
                {tab === 'storyboard' ? <GalleryHorizontalEnd size={14} /> : <GitFork size={14} />}
                <span>{label}</span>
              </button>
            );
          })}
          {view.action && (
            <button type="button" className="board-flow-run" disabled={view.busy} onClick={run}>
              <ActionIcon size={14} />
              <span>{t(view.action.label)}</span>
            </button>
          )}
        </div>
      </div>
      <p className="board-flow-note"><WifiOff size={12} aria-hidden="true" />{t('board.offline')}</p>
    </section>
  );
}
