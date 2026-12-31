import {getProductionProject} from './api';
import {ShotMotion} from './ShotMotion';
import {useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode} from 'react';
import {AlertCircle, ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, Clapperboard, Copy, Film, Plus, RotateCcw, Save, Trash2, X} from 'lucide-react';
import {useI18n} from './LocaleContext';
import {ShotDirector} from './ShotDirector';
import {ProductionPanel} from './ProductionPanel';
import {DirectionPicker} from './direction/DirectionPicker';
import {ReferenceTray} from './direction/ReferenceTray';
import {useShotReferences} from './direction/useShotReferences';
import {referenceBlock, withReferences} from './direction/references';
import {applyDirection} from './direction/cameraDirection';
import {directionText} from './direction/messages';
import {
  findShot,
  formatTimecode,
  openShot,
  readProduction,
  readShotEdits,
  replaceShot,
  shotTimeline,
  writeProduction,
  writeShotEdit,
  type Production,
} from './production';
import type {MessageKey, Translate} from './i18n';
import {
  appendBeat,
  buildPrompt,
  clearDraft,
  distributeBeats,
  hasErrors,
  MAX_BEATS,
  MAX_DURATION,
  MAX_FIELD_LENGTH,
  MIN_DURATION,
  moveBeat,
  openDraft,
  PRESET_IDS,
  PROMPT_TARGETS,
  presetPlan,
  readTarget,
  samePlan,
  validatePlan,
  writeDraft,
  writeTarget,
  type DraftStorage,
  type PlanIssue,
  type PresetId,
  type PromptTarget,
  type ShotBeat,
  type ShotPlan,
} from './shotPlan';

const PERSIST_DELAY = 400;

type Confirm =
  | {kind: 'close'}
  | {kind: 'preset'; preset: PresetId}
  | {kind: 'revert'}
  | {kind: 'director'; plan: ShotPlan};

export type PlannerTab = 'shot' | 'production';

function browserStorage(): DraftStorage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Mount only while open and key it by project: unmounting is how interrupted
 * edits get parked in the project's `unsaved` slot.
 */
export function ShotPlanner({projectId, projectName, initialTab = 'shot', initialTarget, initialShotId, initialGeneration, serverProduction, onSaveProduction, onCreateProject, onClose}: {
  projectId: string;
  projectName?: string;
  initialTab?: PlannerTab;
  initialTarget?: PromptTarget;
  /** A shot of the production to open in the editor. */
  initialShotId?: string;
  initialGeneration?: boolean;
  /** The project's saved plan on the server; null or undefined when it has none (yet). */
  serverProduction?: Production | null;
  /** Persists shot edits of the server plan. Rejects with a readable error. */
  onSaveProduction: (production: Production) => Promise<void>;
  /** Registers a production as a separate project and closes the planner on success. */
  onCreateProject: (production: Production) => Promise<void>;
  onClose: () => void;
}) {
  const {t, locale} = useI18n();
  const storage = useMemo(browserStorage, []);
  // The server plan wins; a plan kept only in this browser stays usable until it is registered.
  const remote = !!serverProduction;
  const [production, setProduction] = useState<Production | null>(() => serverProduction ?? readProduction(storage, projectId));
  const [initial] = useState(() => {
    const shot = initialShotId && production ? openShot(storage, projectId, production, initialShotId) : null;
    return shot ? {...shot, editing: initialShotId} : {...openDraft(storage, projectId, locale), editing: undefined};
  });
  const [tab, setTab] = useState<PlannerTab>(initialTab);
  // Production stays mounted after its first visit so an unapplied candidate, idea and scroll survive tab switches.
  const [productionVisited, setProductionVisited] = useState(initialTab === 'production');
  // The production shot in the editor, or undefined for the standalone draft.
  const [editing, setEditing] = useState<string | undefined>(initial.editing);
  const [saving, setSaving] = useState(false);
  const savePending = useRef(false);
  const [plan, setPlan] = useState<ShotPlan>(initial.plan);
  const [baseline, setBaseline] = useState<ShotPlan>(initial.baseline);
  const [hasSaved, setHasSaved] = useState(initial.hasSaved);
  const [restored, setRestored] = useState(initial.restored);
  const [target, setTarget] = useState<PromptTarget>(() => initialTarget ?? readTarget(storage));
  const [confirm, setConfirm] = useState<Confirm>();
  const [notice, setNotice] = useState<{text: string; tone: 'ok' | 'error'}>();
  // The editor content before the last AI plan was applied, for one-step undo.
  const [beforeDirector, setBeforeDirector] = useState<ShotPlan>();
  const dirty = !samePlan(plan, baseline);
  const issues = useMemo(() => validatePlan(plan), [plan]);
  const blocked = hasErrors(issues);
  const basePrompt = useMemo(() => buildPrompt(target, plan, locale), [target, plan, locale]);
  const productionIds=serverProduction?.scenes.flatMap(scene=>scene.shots.map(shot=>shot.id))??[];
  const references = useShotReferences(projectId,editing,productionIds);
  const prompt = useMemo(() => withReferences(basePrompt, referenceBlock(references.resolved, locale)), [basePrompt, references.resolved, locale]);

  const dialogRef = useRef<HTMLElement>(null);
  const previewRef = useRef<HTMLTextAreaElement>(null);
  const latest = useRef<{plan: ShotPlan; dirty: boolean; editing?: string}>({plan, dirty, editing});
  latest.current = {plan, dirty, editing};
  const editingEntry = editing ? findShot(production, editing) : undefined;
  const missingShot = (!!initialShotId && !initial.editing) || (!!editing && !editingEntry);
  async function verifyGenerationTarget() {
    if (missingShot || !references.isCurrent()) return false;
    if (!editing || !remote) return true;
    const expected = findShot(serverProduction,editing)?.shot.plan;
    const latest = findShot(await getProductionProject(projectId),editing)?.shot.plan;
    return !!expected && !!latest && samePlan(expected,latest);
  }
  const timeline = useMemo(() => production ? shotTimeline(production) : [], [production]);
  // Read on each relevant change; parking happens outside React state.
  const parkedShotIds = useMemo(() => new Set(Object.keys(readShotEdits(storage, projectId))), [storage, projectId, tab, editing, production]);
  const settled = useRef(false);
  const titleId = useId();
  const subtitleId = useId();
  const productionRef = useRef<HTMLDivElement>(null);
  const productionScroll = useRef(0);

  // display:none drops scroll position and leaves media playing; restore and pause around tab switches.
  useLayoutEffect(() => {
    const panel = productionRef.current;
    if (!panel) return;
    if (tab === 'production') panel.scrollTop = productionScroll.current;
    else panel.querySelectorAll('video, audio').forEach((media) => (media as HTMLMediaElement).pause());
  }, [tab]);

  // A plan that arrives from the server after opening (or after our own save) is the saved state.
  useEffect(() => {
    if (serverProduction) setProduction(serverProduction);
  }, [serverProduction]);

  // Park unsaved edits shortly after typing stops, on page hide and on unmount.
  useEffect(() => {
    const timer = window.setTimeout(() => park(), PERSIST_DELAY);
    return () => window.clearTimeout(timer);
  }, [plan, baseline]);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.querySelector<HTMLElement>(missingShot ? '[data-missing-shot]' : initialGeneration && initial.editing ? '.motion-box' : '[data-autofocus]')?.focus();
    const onPageHide = () => park();
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      park();
      if (!latest.current.dirty) return;
      event.preventDefault();
      event.returnValue = t('planner.leaveWarning');
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
      park();
      opener?.focus();
    };
    // Mount-only: the listeners read the latest state through refs.
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(undefined), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function park() {
    if (settled.current) return;
    const {plan: current, dirty: changed, editing: shotId} = latest.current;
    if (shotId) writeShotEdit(storage, projectId, shotId, changed ? current : null);
    else if (changed) writeDraft(storage, projectId, 'unsaved', current);
    else clearDraft(storage, projectId, 'unsaved');
  }

  function clearParked() {
    if (editing) writeShotEdit(storage, projectId, editing, null);
    else clearDraft(storage, projectId, 'unsaved');
  }

  /** Shows another edit target. Edits in the current one stay parked. */
  function load(shotId: string | undefined, source: Production | null) {
    const opened = shotId && source ? openShot(storage, projectId, source, shotId) : openDraft(storage, projectId, locale);
    if (!opened) return;
    const target = shotId && source ? shotId : undefined;
    latest.current = {plan: opened.plan, dirty: !samePlan(opened.plan, opened.baseline), editing: target};
    setEditing(target);
    setPlan(opened.plan);
    setBaseline(opened.baseline);
    setHasSaved(opened.hasSaved);
    setRestored(opened.restored);
    setBeforeDirector(undefined);
  }

  function editShot(shotId: string | undefined) {
    park();
    load(shotId, production);
    setTab('shot');
  }

  function chooseTab(next: PlannerTab) {
    park();
    if (next === 'production') setProductionVisited(true);
    setTab(next);
  }

  function update(change: Partial<ShotPlan> | ((current: ShotPlan) => ShotPlan)) {
    setPlan((current) => typeof change === 'function' ? change(current) : {...current, ...change});
  }

  function updateBeat(id: string, change: Partial<ShotBeat>) {
    update((current) => ({...current, beats: current.beats.map((beat) => beat.id === id ? {...beat, ...change} : beat)}));
  }

  /** Writes a picked camera line into the beat's camera text; never drops what a person wrote. */
  function applyCamera(id: string, beatNumber: number, line: string) {
    setNotice({text: directionText(locale)('picker.applied', {n: beatNumber}), tone: 'ok'});
    update((current) => ({
      ...current,
      beats: current.beats.map((beat) => beat.id === id ? {...beat, camera: applyDirection(beat.camera, line, MAX_FIELD_LENGTH).camera} : beat),
    }));
  }

  /** Saves the open shot or the standalone draft. A server plan saves one request at a time. */
  async function save(): Promise<boolean> {
    if (savePending.current) return false;
    const shotId = editing;
    const sent = plan;
    if (shotId) {
      const next = production && replaceShot(production, shotId, sent);
      if (!next) {
        setNotice({text: t('planner.saveFailed'), tone: 'error'});
        return false;
      }
      if (remote) {
        savePending.current = true;
        setSaving(true);
        try {
          await onSaveProduction(next);
        } catch (failure) {
          setNotice({text: t('production.saveFailed', {reason: failure instanceof Error ? failure.message : String(failure)}), tone: 'error'});
          return false;
        } finally {
          savePending.current = false;
          setSaving(false);
        }
      } else if (!writeProduction(storage, projectId, next)) {
        setNotice({text: t('planner.saveFailed'), tone: 'error'});
        return false;
      }
      setProduction(next);
      // Typing may have continued, or another shot opened, while the request ran. Keep newer edits parked.
      const parked = readShotEdits(storage, projectId)[shotId];
      if (!parked || samePlan(parked, sent)) writeShotEdit(storage, projectId, shotId, null);
      if (latest.current.editing !== shotId) {
        setNotice({text: t('production.shotSaved'), tone: 'ok'});
        return true;
      }
    } else {
      if (!writeDraft(storage, projectId, 'saved', sent)) {
        setNotice({text: t('planner.saveFailed'), tone: 'error'});
        return false;
      }
      clearDraft(storage, projectId, 'unsaved');
    }
    latest.current = {...latest.current, dirty: !samePlan(latest.current.plan, sent)};
    setBaseline(sent);
    setHasSaved(true);
    setRestored(false);
    setBeforeDirector(undefined);
    setNotice({text: t(shotId ? 'production.shotSaved' : 'planner.saved'), tone: 'ok'});
    return true;
  }

  function revert() {
    setPlan(baseline);
    setRestored(false);
    setBeforeDirector(undefined);
    clearParked();
  }

  function closeNow(discard: boolean) {
    if (discard) {
      settled.current = true;
      clearParked();
    }
    onClose();
  }

  function requestClose() {
    if (dirty) setConfirm({kind: 'close'});
    else closeNow(false);
  }

  function choosePreset(preset: PresetId) {
    if (dirty) setConfirm({kind: 'preset', preset});
    else setPlan(presetPlan(preset, locale));
  }

  /** Only reached from the candidate's Apply button. Never saves. */
  function applyDirector(next: ShotPlan) {
    if (dirty) setConfirm({kind: 'director', plan: next});
    else commitDirector(next);
  }

  function commitDirector(next: ShotPlan) {
    setBeforeDirector(plan);
    setPlan(next);
    setRestored(false);
    setNotice({text: t('director.applied'), tone: 'ok'});
  }

  function undoDirector() {
    if (!beforeDirector) return;
    setPlan(beforeDirector);
    setBeforeDirector(undefined);
  }

  function chooseTarget(next: PromptTarget) {
    setTarget(next);
    writeTarget(storage, next);
  }

  async function copy() {
    if (blocked) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(prompt);
      setNotice({text: t('planner.copied'), tone: 'ok'});
    } catch {
      const area = previewRef.current;
      area?.focus();
      area?.select();
      let copied = false;
      try { copied = document.execCommand('copy'); } catch { copied = false; }
      setNotice(copied ? {text: t('planner.copied'), tone: 'ok'} : {text: t('planner.copyFailed'), tone: 'error'});
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (confirm) setConfirm(undefined);
      else requestClose();
      return;
    }
    if (event.key === 'Tab') trapFocus(event, dialogRef.current);
  }

  const presetName = (preset: PresetId) => t(`planner.preset.${preset}` as MessageKey);
  const beatIssues = (index: number) => issues.filter((issue) => issue.beat === index && issue.severity === 'error');
  const fieldError = (field: PlanIssue['field']) => issues.some((issue) => issue.field === field && issue.beat === undefined && issue.severity === 'error');
  const durationError = issues.some((issue) => issue.code === 'durationInvalid');
  const statusText = dirty ? t('planner.unsaved') : hasSaved ? t('planner.upToDate') : t('planner.notSavedYet');
  const usedIn=useMemo(()=>{
    const usage=new Map<string,number[]>();
    const bindings=references.readShots(timeline.map(row=>row.shot.id));
    timeline.forEach(({shot},i)=>{
      for(const p of bindings.get(shot.id)??[])usage.set(p,[...(usage.get(p)??[]),i+1]);
    });
    return usage;
  },[timeline,storage,projectId,references.binding,references.tray]);
  const scopeText = editingEntry && production
    ? t('production.shotScope', {n: editingEntry.number, title: production.title})
    : projectId ? t('planner.projectScope', {name: projectName || projectId}) : t('planner.scratchScope');
  const neighbor = (offset: -1 | 1) => editingEntry ? timeline[editingEntry.number - 1 + offset]?.shot.id : undefined;
  const previousShot = neighbor(-1);
  const nextShot = neighbor(1);

  if (missingShot) return <div className="planner-backdrop" role="presentation">
    <section ref={dialogRef} className="shot-planner" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <div className="planner-banner" role="alert">
        <h2 id={titleId}>{locale==='ko'?'요청한 샷을 찾을 수 없습니다.':'The requested shot is unavailable.'}</h2>
        <button data-missing-shot type="button" className="planner-button" onClick={onClose}>{t('planner.close')}</button>
      </div>
    </section>
  </div>;

  return (
    <div className="planner-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target !== event.currentTarget) return;
      // An open question is answered first: outside it means "keep editing", like its own backdrop.
      if (confirm) setConfirm(undefined);
      else requestClose();
    }}>
      <section ref={dialogRef} className="shot-planner" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={subtitleId} onKeyDown={onKeyDown}>
        <header className="planner-header">
          <span className="planner-header-icon" aria-hidden="true"><Clapperboard size={18} /></span>
          <div className="planner-heading">
            <h2 id={titleId}>{t('planner.title')}</h2>
            <p id={subtitleId}>{t('planner.subtitle')}</p>
            <p className="planner-scope">
              {scopeText}
              {' · '}<span className={'planner-status' + (dirty ? ' is-dirty' : '')}>{statusText}</span>
            </p>
          </div>
          <div className="planner-header-actions">
            {dirty && (
              <button type="button" className="planner-button" onClick={() => setConfirm({kind: 'revert'})}>
                <RotateCcw size={14} aria-hidden="true" /><span>{t('planner.revert')}</span>
              </button>
            )}
            <button type="button" className="planner-button is-primary" onClick={() => void save()} disabled={(!dirty && hasSaved) || saving} aria-busy={saving || undefined}>
              <Save size={14} aria-hidden="true" /><span>{t(editing ? 'production.saveShot' : 'planner.save')}</span>
            </button>
            <button type="button" className="icon-button" onClick={requestClose} aria-label={t('planner.close')} title={t('planner.close')}>
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="planner-tabs" role="tablist" aria-label={t('production.tabs')}>
          {(['shot', 'production'] as const).map((option) => (
            <button key={option} type="button" role="tab" id={titleId + '-tab-' + option} aria-selected={tab === option}
              aria-controls={titleId + '-panel-' + option} className={'planner-tab' + (tab === option ? ' is-active' : '')}
              onClick={() => chooseTab(option)}>
              {option === 'shot' ? <Clapperboard size={14} aria-hidden="true" /> : <Film size={14} aria-hidden="true" />}
              <span>{t(option === 'shot' ? 'production.tab.shot' : 'production.tab.production')}</span>
              {option === 'production' && production && <small>{production.title}</small>}
            </button>
          ))}
        </div>

        {tab === 'shot' && restored && (
          <div className="planner-banner" role="status">
            <AlertCircle size={15} aria-hidden="true" />
            <span>{t('planner.restored')}</span>
            <button type="button" onClick={revert}>{t('planner.discardRestored')}</button>
          </div>
        )}

        {tab === 'shot' && beforeDirector && (
          <div className="planner-banner" role="status">
            <AlertCircle size={15} aria-hidden="true" />
            <span>{t('director.appliedBanner')}</span>
            <button type="button" onClick={undoDirector}>{t('director.undo')}</button>
          </div>
        )}

        {productionVisited && (
          <div ref={productionRef} className="planner-body is-production" role="tabpanel" id={titleId + '-panel-production'}
            aria-labelledby={titleId + '-tab-production'} hidden={tab !== 'production'}
            style={tab === 'production' ? undefined : {display: 'none'}} {...(tab === 'production' ? {} : {inert: ''})}
            onScroll={(event) => { if (tab === 'production') productionScroll.current = event.currentTarget.scrollTop; }}>
            <ProductionPanel projectId={projectId} production={production} remote={remote} activeShotId={editing} parkedShotIds={parkedShotIds}
              onApply={onCreateProject} onRegister={onCreateProject} onEditShot={editShot} />
          </div>
        )}
        {tab === 'shot' && (
        <div className="planner-body" role="tabpanel" id={titleId + '-panel-shot'} aria-labelledby={titleId + '-tab-shot'}>
          <form className="planner-editor" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            {editingEntry && production && (
              <div className="planner-shot-context">
                <div className="planner-shot-context-copy">
                  <strong>{production.title}</strong>
                  <span>
                    {t('production.scene', {n: editingEntry.sceneIndex + 1})} · {editingEntry.scene.title}
                    {' · '}{t('production.shot', {n: editingEntry.number})} · {formatTimecode(editingEntry.start)}–{formatTimecode(editingEntry.end)}
                  </span>
                </div>
                <div className="planner-shot-context-tools">
                  <button type="button" className="icon-button" disabled={!previousShot} onClick={() => editShot(previousShot)}
                    aria-label={t('production.previousShot')} title={t('production.previousShot')}><ChevronLeft size={15} /></button>
                  <button type="button" className="icon-button" disabled={!nextShot} onClick={() => editShot(nextShot)}
                    aria-label={t('production.nextShot')} title={t('production.nextShot')}><ChevronRight size={15} /></button>
                  <button type="button" className="planner-button" onClick={() => editShot(undefined)}>{t('production.backToDraft')}</button>
                </div>
              </div>
            )}
            {!editing && (
            <fieldset className="planner-presets">
              <legend>{t('planner.preset')}</legend>
              <div className="planner-preset-options">
                {PRESET_IDS.map((preset) => (
                  <label key={preset} className="planner-preset">
                    <input type="radio" name="planner-preset" value={preset} checked={plan.preset === preset}
                      onChange={() => choosePreset(preset)} data-autofocus={plan.preset === preset ? '' : undefined} />
                    <span className="planner-preset-copy">
                      <strong>{presetName(preset)}</strong>
                      <small>{t(`planner.preset.${preset}.hint` as MessageKey)}</small>
                    </span>
                    <span className="planner-preset-check" aria-hidden="true"><Check size={11} strokeWidth={3} /></span>
                  </label>
                ))}
              </div>
            </fieldset>
            )}

            <ShotDirector projectId={projectId} plan={plan} target={target} onApply={applyDirector} />

            <PlannerSection title={t('planner.section.shot')}>
              <TextField label={t('planner.field.scene')} value={plan.scene} rows={2} invalid={fieldError('scene')} required
                onChange={(scene) => update({scene})} />
              <div className="planner-row is-meta">
                <NumberField label={t('planner.field.duration')} value={plan.duration} min={MIN_DURATION} max={MAX_DURATION} step={1}
                  invalid={durationError} hint={t('planner.field.durationHint', {min: MIN_DURATION, max: MAX_DURATION})}
                  onChange={(duration) => update({duration})} />
                <TextField label={t('planner.field.style')} value={plan.style} rows={2} onChange={(style) => update({style})} />
              </div>
            </PlannerSection>

            <PlannerSection title={t('planner.section.continuity')}>
              <TextField label={t('planner.field.subject')} hint={t('planner.field.subjectHint')} value={plan.subject} rows={2}
                onChange={(subject) => update({subject})} />
              <TextField label={t('planner.field.background')} value={plan.background} rows={2} onChange={(background) => update({background})} />
            </PlannerSection>

            <ReferenceTray refs={references} inShot={!!editing} usedIn={usedIn} />

            <PlannerSection title={t('planner.section.timeline')} actions={
              <button type="button" className="planner-button" onClick={() => update(distributeBeats)}
                disabled={plan.beats.length < 2 || durationError}>{t('planner.beat.distribute')}</button>
            }>
              <ol className="planner-beats">
                {plan.beats.map((beat, index) => {
                  const n = index + 1;
                  const errors = beatIssues(index);
                  const errorId = `beat-${beat.id}-errors`;
                  const rangeError = errors.some((issue) => issue.code === 'beatRange' || issue.code === 'beatOverlap');
                  return (
                    <li key={beat.id} className={'planner-beat' + (errors.length ? ' has-error' : '')}>
                      <div className="planner-beat-head">
                        <strong>{t('planner.beat', {n})}</strong>
                        <div className="planner-beat-times">
                          <NumberField compact label={t('planner.beat.start')} value={beat.start} min={0} step={0.5} invalid={rangeError}
                            describedBy={errors.length ? errorId : undefined} onChange={(start) => updateBeat(beat.id, {start})} />
                          <span aria-hidden="true">–</span>
                          <NumberField compact label={t('planner.beat.end')} value={beat.end} min={0} step={0.5} invalid={rangeError}
                            describedBy={errors.length ? errorId : undefined} onChange={(end) => updateBeat(beat.id, {end})} />
                        </div>
                        <div className="planner-beat-tools">
                          <button type="button" className="icon-button" onClick={() => update((p) => moveBeat(p, index, -1))} disabled={index === 0}
                            aria-label={t('planner.beat.up', {n})} title={t('planner.beat.up', {n})}><ArrowUp size={14} /></button>
                          <button type="button" className="icon-button" onClick={() => update((p) => moveBeat(p, index, 1))} disabled={index === plan.beats.length - 1}
                            aria-label={t('planner.beat.down', {n})} title={t('planner.beat.down', {n})}><ArrowDown size={14} /></button>
                          <button type="button" className="icon-button" onClick={() => update((p) => ({...p, beats: p.beats.filter((item) => item.id !== beat.id)}))}
                            aria-label={t('planner.beat.remove', {n})} title={t('planner.beat.remove', {n})}><Trash2 size={14} /></button>
                        </div>
                      </div>
                      <div className="planner-row">
                        <TextField label={t('planner.beat.camera')} value={beat.camera} rows={2} onChange={(camera) => updateBeat(beat.id, {camera})} />
                        <TextField label={t('planner.beat.action')} value={beat.action} rows={2} onChange={(action) => updateBeat(beat.id, {action})} />
                      </div>
                      <DirectionPicker beatNumber={n} camera={beat.camera} maxLength={MAX_FIELD_LENGTH} onApply={(line) => applyCamera(beat.id, n, line)} />
                      {errors.length > 0 && (
                        <ul id={errorId} className="planner-beat-errors">
                          {errors.map((issue) => <li key={issue.code + (issue.field ?? '')}>{issueText(issue, t)}</li>)}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ol>
              <button type="button" className="planner-add" onClick={() => update((p) => appendBeat(p))} disabled={plan.beats.length >= MAX_BEATS}>
                <Plus size={15} aria-hidden="true" /><span>{t('planner.beat.add')}</span>
                {plan.beats.length >= MAX_BEATS && <small>{t('planner.beat.max', {max: MAX_BEATS})}</small>}
              </button>
            </PlannerSection>

            <PlannerSection title={t('planner.section.sound')}>
              <TextField label={t('planner.field.sound')} value={plan.sound} rows={2} onChange={(sound) => update({sound})} />
              <TextField label={t('planner.field.avoid')} hint={t('planner.field.avoidHint')} value={plan.avoid} rows={2}
                onChange={(avoid) => update({avoid})} />
            </PlannerSection>
            <p className="planner-footnote">{t('planner.localOnly')}</p>
          </form>

          <aside className="planner-preview" aria-label={t('planner.preview')}>
            <div className="planner-preview-head">
              <h3>{t('planner.preview')}</h3>
              <div className="planner-targets" role="radiogroup" aria-label={t('planner.target')}>
                {PROMPT_TARGETS.map((option) => (
                  <label key={option}>
                    <input type="radio" name="planner-target" value={option} checked={target === option} onChange={() => chooseTarget(option)} />
                    <span>{t(`planner.target.${option}` as MessageKey)}</span>
                  </label>
                ))}
              </div>
            </div>
            <p className="planner-target-hint">{t(`planner.target.${target}.hint` as MessageKey)}</p>

            {issues.length > 0 && (
              <div className="planner-issues" aria-labelledby={titleId + '-issues'}>
                <strong id={titleId + '-issues'}>{t('planner.issues')}</strong>
                <ul>
                  {dedupeIssues(issues).map((issue) => (
                    <li key={issue.code + ':' + (issue.beat ?? '') + ':' + (issue.field ?? '')} className={'is-' + issue.severity}>
                      <AlertCircle size={13} aria-hidden="true" />
                      <span>{issueText(issue, t)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <textarea ref={previewRef} className="planner-prompt" readOnly value={prompt} aria-label={t('planner.preview') + ' — ' + t(`planner.target.${target}` as MessageKey)}
              spellCheck={false} lang={locale} />
            <div className="planner-copy-row">
              <small>{t('planner.characters', {n: prompt.length})}</small>
              <button type="button" className="planner-button is-primary" onClick={() => void copy()} disabled={blocked}
                aria-describedby={blocked ? titleId + '-blocked' : undefined}>
                <Copy size={14} aria-hidden="true" /><span>{t('planner.copy')}</span>
              </button>
            </div>
            <ShotMotion key={JSON.stringify([projectId,editing])} entryFocus={initialGeneration && !!editing && editing===initialShotId} session={projectId} shot={editing} provider={target} prompt={basePrompt}
              duration={plan.duration} blocked={blocked} ko={locale==='ko'} references={references.resolved}
              referenceVersion={references.referenceVersion} referencesReady={references.storageReady && !references.busy && !references.noteEdit && !references.uploading && !references.missing.length && (!editing||productionIds.includes(editing)) && (!references.binding.length || references.files.status==='ready')}
              inputVersion={references.revision} inputsCurrent={references.isCurrent} verifyTarget={verifyGenerationTarget}
              onRecheckReferences={()=>{references.recheckStorage();void references.refresh();}}/>
            {blocked && <p id={titleId + '-blocked'} className="planner-blocked">{t('planner.copyBlocked')}</p>}
          </aside>
        </div>
        )}

        <div className={'planner-toast' + (notice ? ' is-visible is-' + notice.tone : '')} role="status" aria-live="polite">
          {notice && <>{notice.tone === 'ok' ? <Check size={14} aria-hidden="true" /> : <AlertCircle size={14} aria-hidden="true" />}<span>{notice.text}</span></>}
        </div>

        {confirm && (
          <PlannerConfirm
            title={confirm.kind === 'close' ? t('planner.confirm.closeTitle')
              : confirm.kind === 'director' ? t('director.confirmTitle')
              : confirm.kind === 'revert' && editing ? t('production.confirmRevertShot')
              : confirm.kind === 'preset' ? t('planner.confirm.presetTitle', {name: presetName(confirm.preset)})
              : t(hasSaved ? 'planner.confirm.revertTitle' : 'planner.confirm.revertTitleBlank')}
            body={confirm.kind === 'close' ? t('planner.confirm.closeBody') : confirm.kind === 'director' ? t('director.confirmBody')
              : confirm.kind === 'preset' ? t('planner.confirm.presetBody') : t('planner.confirm.revertBody')}
            onCancel={() => setConfirm(undefined)}
            cancelLabel={t('planner.confirm.keep')}
            busy={saving}
            actions={confirm.kind === 'close' ? [
              {label: t('planner.confirm.discardClose'), tone: 'danger', run: () => closeNow(true)},
              {label: t('planner.confirm.saveClose'), tone: 'primary', run: () => { void save().then((ok) => { if (ok) closeNow(false); else setConfirm(undefined); }); }},
            ] : confirm.kind === 'director' ? [
              {label: t('director.apply'), tone: 'primary', run: () => { commitDirector(confirm.plan); setConfirm(undefined); }},
            ] : confirm.kind === 'preset' ? [
              {label: t('planner.confirm.replace'), tone: 'danger', run: () => { setPlan(presetPlan(confirm.preset, locale)); setRestored(false); setBeforeDirector(undefined); setConfirm(undefined); }},
            ] : [
              {label: t('planner.confirm.revert'), tone: 'danger', run: () => { revert(); setConfirm(undefined); }},
            ]}
          />
        )}
      </section>
    </div>
  );
}

function issueText(issue: PlanIssue, t: Translate) {
  return t(`planner.issue.${issue.code}` as MessageKey, {
    n: (issue.beat ?? 0) + 1,
    min: MIN_DURATION,
    max: issue.code === 'tooManyBeats' ? MAX_BEATS : issue.code === 'fieldTooLong' ? MAX_FIELD_LENGTH : MAX_DURATION,
  });
}

/** Field-length errors repeat per field; one line in the summary is enough. */
function dedupeIssues(issues: PlanIssue[]) {
  const seen = new Set<string>();
  return issues.filter((issue) => {
    const key = issue.code === 'fieldTooLong' ? issue.code : issue.code + ':' + (issue.beat ?? '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function trapFocus(event: KeyboardEvent<HTMLElement>, root: HTMLElement | null) {
  if (!root) return;
  const scope = root.querySelector<HTMLElement>('.planner-confirm') ?? root;
  const focusable = Array.from(scope.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
  )).filter((element) => !element.closest('[inert], [hidden]') && (element.offsetParent !== null || element === document.activeElement));
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !scope.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !scope.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

function PlannerSection({title, actions, children}: {title: string; actions?: ReactNode; children: ReactNode}) {
  const id = useId();
  return (
    <section className="planner-section" aria-labelledby={id}>
      <div className="planner-section-head">
        <h3 id={id}>{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

function TextField({label, hint, value, rows, invalid, required, onChange}: {
  label: string;
  hint?: string;
  value: string;
  rows: number;
  invalid?: boolean;
  required?: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <label className="planner-field" htmlFor={id}>
      <span className="planner-label">{label}{required && <span aria-hidden="true"> *</span>}</span>
      <textarea id={id} value={value} rows={rows} maxLength={MAX_FIELD_LENGTH} aria-invalid={invalid || undefined} required={required}
        aria-describedby={hint ? id + '-hint' : undefined} onChange={(event) => onChange(event.target.value)} />
      {hint && <small id={id + '-hint'}>{hint}</small>}
    </label>
  );
}

function NumberField({label, hint, value, min, max, step, invalid, compact, describedBy, onChange}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max?: number;
  step: number;
  invalid?: boolean;
  compact?: boolean;
  describedBy?: string;
  onChange: (value: number) => void;
}) {
  const id = useId();
  const described = [hint ? id + '-hint' : '', describedBy ?? ''].filter(Boolean).join(' ') || undefined;
  return (
    <label className={'planner-field is-number' + (compact ? ' is-compact' : '')} htmlFor={id}>
      <span className="planner-label">{label}</span>
      <input id={id} type="number" inputMode="decimal" value={Number.isFinite(value) ? value : ''} min={min} max={max} step={step}
        aria-invalid={invalid || undefined} aria-describedby={described}
        onChange={(event) => onChange(event.target.value === '' ? Number.NaN : Number(event.target.value))} />
      {hint && <small id={id + '-hint'}>{hint}</small>}
    </label>
  );
}

function PlannerConfirm({title, body, actions, cancelLabel, busy, onCancel}: {
  title: string;
  body: string;
  cancelLabel: string;
  /** A save started from here is still running: its buttons wait for the answer. */
  busy?: boolean;
  actions: Array<{label: string; tone: 'primary' | 'danger'; run: () => void}>;
  onCancel: () => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, []);
  return (
    <div className="planner-confirm-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onCancel()}>
      <div className="planner-confirm" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId}>
        <h3 id={titleId}>{title}</h3>
        <p id={bodyId}>{body}</p>
        <div className="dialog-actions">
          <button type="button" ref={cancelRef} onClick={onCancel}>{cancelLabel}</button>
          {actions.map((action) => (
            <button type="button" key={action.label} className={action.tone} onClick={action.run} disabled={busy}>{action.label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}
