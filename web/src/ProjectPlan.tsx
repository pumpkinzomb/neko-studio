import {EditBackup} from './EditBackup';
import {EditMonitor,type RenderStage} from './EditMonitor';
import type {Artifact} from './types';
import {useMemo} from 'react';
import {ChevronDown, RotateCcw} from 'lucide-react';
import {ProductionStages} from './ProductionPanel';
import {useI18n} from './LocaleContext';
import {StoryboardControl, type BoardTab} from './StoryboardControl';
import {productionIdentity, readShotEdits, type Production} from './production';

export type PlanState = {
  sessionId: string;
  status: 'idle' | 'loading' | 'ready' | 'error';
  production: Production | null;
  error?: string;
};

function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * The selected project's saved production plan, shown as the project's main
 * view above its conversation. Shots open in the planner's shot editor.
 */
export function ProjectPlan({files,stage,refresh,state, title, plannerOpen, onRetry, onEditShot, onOpenNavigation, onOpenBoard, onBoardBuilt}: {
  files:Artifact[];stage?:RenderStage;refresh:()=>void;
  state: PlanState;
  title: string;
  /** Parked shot edits change while the planner is open; re-read them when it closes. */
  plannerOpen: boolean;
  onRetry: () => void;
  onEditShot: (shotId: string) => void;
  onOpenNavigation: () => void;
  /** Opens the Artifacts panel on the offline storyboard or shot graph. */
  onOpenBoard: (tab: BoardTab) => void;
  onBoardBuilt: () => void;
}) {
  const {t} = useI18n();
  const {production} = state;
  const parkedShotIds = useMemo(
    () => new Set(Object.keys(readShotEdits(browserStorage(), state.sessionId))),
    [state.sessionId, production, plannerOpen],
  );
  return (
    <section className="project-plan" aria-labelledby="project-plan-title">
      <header className="project-plan-head">
        {/* On narrow screens the title also opens the project list. */}
        <button type="button" className="project-plan-switch" onClick={onOpenNavigation} aria-label={t('projectPlan.switch', {name: title})}>
          <span>{t('nav.projects')}</span>
          <ChevronDown size={13} aria-hidden="true" />
        </button>
        <h1 id="project-plan-title" title={title}>{title}</h1>
      </header>
      {production&&state.sessionId&&<EditBackup key={state.sessionId+productionIdentity(production)} session={state.sessionId} work={productionIdentity(production)}/>}
      {production && (
        <StoryboardControl key={state.sessionId} sessionId={state.sessionId} production={production}
          onOpen={onOpenBoard} onBuilt={onBoardBuilt} />
      )}
      {production&&<EditMonitor key={state.sessionId} projectId={state.sessionId} files={files} production={production} stage={stage} refresh={refresh}/>}
      {state.status === 'error' && (
        <div className="inline-error project-plan-error" role="alert">
          <span>{t('projectPlan.loadFailed', {reason: state.error ?? ''})}</span>
          <button type="button" onClick={onRetry} aria-label={t('projectPlan.retry')} title={t('projectPlan.retry')}><RotateCcw size={15} /></button>
        </div>
      )}
      {production && (
        <ProductionStages key={productionIdentity(production)} projectId={state.sessionId} production={production}
          parkedShotIds={parkedShotIds} onEditShot={onEditShot} />
      )}
    </section>
  );
}
