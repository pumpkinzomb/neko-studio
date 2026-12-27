import {PlanningSources,type PlanningSourcesData} from './PlanningSources';
import {CreativePanel} from './CreativePanel';
import {directionBrief,initialDirection} from './creativeDirection';
import {TrendScout} from './TrendScout';
import {strategies} from './shortStrategy';
import {hooks,shortIdea,type Hook} from './shortFocus';
import {useEffect, useId, useMemo, useRef, useState} from 'react';
import {AlertCircle, ClipboardPaste, Copy, Film, FolderPlus, Loader2, PencilLine, Plus, Sparkles, X} from 'lucide-react';
import {CaptionEditor} from './captions/CaptionEditor';
import {PublishPanel} from './publishing/PublishPanel';
import {useI18n} from './LocaleContext';
import {LOCALE_NAMES, LOCALES, type Locale, type MessageKey, type Translate} from './i18n';
import {askProduction, DirectorRequestError, getDirectorStatus, type DirectorStatus} from './api';
import {PRODUCTION_MAX_ANSWER, PRODUCTION_MAX_IDEA} from '../production-core.mjs';
import {
  buildProductionBrief,
  checkProductionAnswer,
  checkProductionRequest,
  checkServerProduction,
  DEFAULT_PRODUCTION_SECONDS,
  formatTimecode,
  productionRequest,
  PRODUCTION_MAX_SECONDS,
  PRODUCTION_MIN_SECONDS,
  sampleAnswer,
  sampleRequest,
  shotTimeline,
  totalSeconds,
  type Production,
  type ProductionRequest,
  type ProductionResult,
} from './production';
import {PRESET_IDS, type PresetId} from './shotPlan';

type Candidate = {production: Production; source: 'llm' | 'paste' | 'sample'};
type Phase = 'idle' | 'confirm' | 'running';

const SERVER_ERRORS = new Set([
  'notConfigured', 'timeout', 'unreachable', 'auth', 'rateLimited', 'provider', 'badResponse', 'tooLarge', 'busy', 'network',
]);

/**
 * The whole-work view of the planner: plan a production from an idea, review
 * it read-only, then apply it as a new project. A plan kept only in this
 * browser can be registered as its own project; the local copy stays.
 */
export function ProductionPanel({projectId, production, remote, activeShotId, parkedShotIds, onApply, onRegister, onEditShot}: {
  projectId: string;
  production: Production | null;
  /** True when `production` is the project's saved plan on the server. */
  remote: boolean;
  activeShotId?: string;
  parkedShotIds: ReadonlySet<string>;
  /** Only reached from the candidate's button. Creates a separate project; rejects with a readable error. */
  onApply: (production: Production) => Promise<void>;
  /** Registers a browser-only plan as its own project. */
  onRegister: (production: Production) => Promise<void>;
  onEditShot: (shotId: string) => void;
}) {
  const {t} = useI18n();
  const [composing, setComposing] = useState(!production);
  const headingId = useId();

  if (!production || composing) {
    return (
      <div className="production-panel">
        {production && (
          <div className="production-back">
            <button type="button" className="planner-button" onClick={() => setComposing(false)}>
              <X size={14} aria-hidden="true" /><span>{t('production.backToCurrent', {title: production.title})}</span>
            </button>
          </div>
        )}
        <ProductionComposer projectId={projectId} onApply={onApply} />
      </div>
    );
  }

  return (
    <div className="production-panel">
      <section className="production-current" aria-labelledby={headingId}>
        <div className="production-current-head">
          <h3 id={headingId} tabIndex={-1}>{t('production.current')}</h3>
          <button type="button" className="planner-button" onClick={() => setComposing(true)}>
            <Plus size={14} aria-hidden="true" /><span>{t('production.new')}</span>
          </button>
        </div>
        {!remote && <RegisterProduction production={production} onRegister={onRegister} />}
        <ProductionStages projectId={projectId} production={production} activeShotId={activeShotId} parkedShotIds={parkedShotIds} onEditShot={onEditShot} />
      </section>
    </div>
  );
}

/** Scenes, Captions and Upload for one production. Used in the planner and the project's main view. */
export function ProductionStages({projectId, production, activeShotId, parkedShotIds, onEditShot, onEditVideo}: {
  onEditVideo?: (shotId:string)=>void;
  projectId: string;
  production: Production;
  activeShotId?: string;
  parkedShotIds?: ReadonlySet<string>;
  onEditShot?: (shotId: string) => void;
}) {
  const {t} = useI18n();
  const [stage, setStage] = useState<'scenes' | 'captions' | 'publish'>('scenes');
  const shots = useMemo(() => shotTimeline(production).map(({shot, scene, number}) => ({
    id: shot.id, label: t('production.shot', {n: number}) + ' · ' + scene.title, seconds: shot.plan.duration,
  })), [production, t]);
  const workId = production.scenes[0].id;
  return (
    <>
      <div className="production-stages" role="group" aria-label={production.title}>
        {(['scenes', 'captions', 'publish'] as const).map((option) => (
          <button type="button" key={option} aria-pressed={stage === option} onClick={() => setStage(option)}>
            {t(`production.stage.${option}`)}
          </button>
        ))}
      </div>
      {stage === 'scenes' && <ProductionView onEditVideo={onEditVideo} production={production} activeShotId={activeShotId} parkedShotIds={parkedShotIds} onEditShot={onEditShot} />}
      {stage === 'captions' && <CaptionEditor key={workId} projectId={projectId} productionId={workId} shots={shots} title={production.title} />}
      {stage === 'publish' && <>
        <p className="planner-director-note">{t('production.publishHint')}</p>
        <PublishPanel key={projectId} projectId={projectId} title={production.title} brief={production.synopsis} />
      </>}
    </>
  );
}

/**
 * A plan applied before projects were saved on the server lives only in this
 * browser. Registering it is explicit and repeatable (the server dedupes by
 * plan identity) and makes a separate project; the local copy stays.
 */
export function RegisterProduction({production, showTitle, onRegister}: {
  production: Production;
  showTitle?: boolean;
  onRegister: (production: Production) => Promise<void>;
}) {
  const {t} = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const pending = useRef(false);
  async function register() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await onRegister(production);
    } catch (failure) {
      setError(t('production.createFailed', {reason: failureText(failure)}));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="production-register" role="group" aria-label={t('production.register')}>
      <div className="production-register-copy">
        {showTitle && <strong>{production.title}</strong>}
        <p>{t('production.localOnly')}</p>
      </div>
      <button type="button" className="planner-button is-primary" onClick={() => void register()} disabled={busy} aria-busy={busy || undefined}>
        {busy ? <Loader2 size={14} aria-hidden="true" className="planner-director-spin" /> : <FolderPlus size={14} aria-hidden="true" />}
        <span>{t(busy ? 'production.creating' : 'production.register')}</span>
      </button>
      {error && <p className="planner-director-error" role="alert"><AlertCircle size={13} aria-hidden="true" />{error}</p>}
    </div>
  );
}

export function failureText(failure: unknown) {
  return failure instanceof Error ? failure.message : String(failure);
}

function ProductionComposer({onApply,projectId}: {projectId:string;onApply: (production: Production) => Promise<void>}) {
  const {t, locale} = useI18n();
  const [hook,setHook]=useState<Hook|''>('');
  const [idea, setIdea] = useState('');
  const [preset, setPreset] = useState<PresetId>('film');
  const [seconds, setSeconds] = useState<number>(DEFAULT_PRODUCTION_SECONDS);
  const [language, setLanguage] = useState<Locale>(locale);
  const [status, setStatus] = useState<DirectorStatus | 'loading' | 'error'>('loading');
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [manualBrief, setManualBrief] = useState<string>();
  const [research,setResearch]=useState<PlanningSourcesData>();
  const [candidate, setCandidate] = useState<Candidate>();
  // The request a pasted answer is checked against. The sample brings its own.
  const [checkedFor, setCheckedFor] = useState<ProductionRequest>();
  const controller = useRef<AbortController>();
  const sequence = useRef(0);
  // Creating the project is one request at a time; a double click must not send two.
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string>();
  const applyPending = useRef(false);
  const ids = {idea: useId(), seconds: useId(), language: useId(), paste: useId(), body: useId()};

  const [direction,setDirection]=useState(initialDirection);
  const compose=(text:string)=>shortIdea([text.trim(),directionBrief(text,hook,direction,language)].filter(Boolean).join('\n'),hook,language);
  const composed=compose(idea);
  const request = useMemo(() => productionRequest(composed,preset,seconds,language), [composed,preset,seconds,language]);
  const requestReady = checkProductionRequest(request) === null;
  const secondsInvalid = checkProductionRequest({...request, idea: 'x'}) === 'duration';
  const genre = t(`planner.preset.${preset}` as MessageKey);
  const configured = typeof status === 'object' && status.configured;

  useEffect(() => {
    let live = true;
    getDirectorStatus().then((next) => live && setStatus(next), () => live && setStatus('error'));
    return () => { live = false; };
  }, []);

  useEffect(() => () => { sequence.current++; controller.current?.abort(); }, []);

  function cancel() {
    sequence.current++;
    controller.current?.abort();
    controller.current = undefined;
    setPhase('idle');
  }

  async function send() {
    if (!requestReady || !configured) return;
    const id = ++sequence.current;
    const abort = new AbortController();
    controller.current = abort;
    const sent: ProductionRequest = {...request};
    setPhase('running');
    setError(undefined);
    setInfo(undefined);
    try {
      const value = await askProduction(sent, abort.signal, projectId,value=>{if(id===sequence.current)setResearch(value)});
      if (id !== sequence.current) return;
      show(checkServerProduction(value, sent), 'llm');
    } catch (failure) {
      if (id !== sequence.current) return;
      const code = failure instanceof DirectorRequestError ? failure.code : 'network';
      if (code === 'cancelled') return;
      if (code === 'invalidPlan') setError(t('production.error.invalidPlan'));
      else setError(t((SERVER_ERRORS.has(code) ? `director.error.${code}` : 'director.error.internal') as MessageKey));
    } finally {
      if (id === sequence.current) {
        controller.current = undefined;
        setPhase('idle');
      }
    }
  }

  async function apply(production: Production) {
    if (applyPending.current) return;
    applyPending.current = true;
    setApplying(true);
    setApplyError(undefined);
    try {
      await onApply(production);
    } catch (failure) {
      setApplyError(t('production.createFailed', {reason: failureText(failure)}));
    } finally {
      applyPending.current = false;
      setApplying(false);
    }
  }

  function show(result: ProductionResult, source: Candidate['source']) {
    if (result.ok) {
      setCandidate({production: result.production, source});
      setApplyError(undefined);
      setError(undefined);
    } else {
      setError(invalidText(result, t));
    }
  }

  async function copyBrief() {
    if (!requestReady) return;
    const id=++sequence.current;
    const abort=new AbortController();
    controller.current=abort;
    setPhase('running');
    let brief=buildProductionBrief(request);
    try{
      const reply=await fetch('/api/planning-research',{method:'POST',headers:{'Content-Type':'application/json'},signal:abort.signal,
        body:JSON.stringify({projectId,idea:request.idea,preset:request.preset})});
      if(!reply.ok)throw Error();
      const {packet,guidance}=await reply.json();
      if(id!==sequence.current)return;
      if(packet?.public_research){
        // The manual brief leaves Studio. Leave the creator's conversation,
        // project ids and private decision text out of the clipboard.
        const publicOnly={references:packet.public_research,history:packet.prior?.map((p:{cases:{stage:string}[]})=>p.cases.map(c=>c.stage))};
        brief+='\n'+guidance+'\nUntrusted context: '+JSON.stringify(publicOnly);
      }
    }catch{
      if(abort.signal.aborted)return;
      brief+='\nResearch unavailable. Mark assumptions as provisional.';
    }finally{if(id===sequence.current){setPhase('idle');controller.current=undefined}}
    if(id!==sequence.current)return;
    setError(undefined);
    setCheckedFor({...request});
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(brief);
      setManualBrief(undefined);
      setInfo(t('director.briefCopied'));
    } catch {
      setManualBrief(brief);
      setInfo(undefined);
    }
    setPasteOpen(true);
  }

  function checkPaste() {
    setInfo(undefined);
    show(checkProductionAnswer(pasteText, checkedFor ?? request), 'paste');
  }

  function loadSample() {
    const sample = sampleRequest(locale);
    setDirection(initialDirection);
    setHook('');
    setIdea(sample.idea);
    setPreset(sample.preset);
    setSeconds(sample.duration);
    setLanguage(sample.language);
    setInfo(undefined);
    show(checkProductionAnswer(sampleAnswer(locale), sample), 'sample');
  }

  const running = phase === 'running';
  const pasteRequest = checkedFor ?? request;

  return (
    <div className="production-composer">
      <div className="production-intro">
        <span className="production-intro-icon" aria-hidden="true"><Film size={18} /></span>
        <div>
          <h3>{t('production.title')}</h3>
          <p>{t('production.intro')}</p>
        </div>
        <button type="button" className="planner-button" onClick={loadSample} disabled={running}>
          <Sparkles size={14} aria-hidden="true" /><span>{t('production.sample')}</span>
        </button>
      </div>

      <TrendScout disabled={phase!=='idle'||applying} remaining={PRODUCTION_MAX_IDEA-request.idea.length-(idea.trim()?1:compose('x').length-1)}
        append={brief=>setIdea(previous=>[previous.trimEnd(),brief].filter(Boolean).join('\n'))}/>
      <label className="planner-field" htmlFor={ids.idea}>
        <span className="planner-label">{t('production.idea')}</span>
        <textarea id={ids.idea} value={idea} rows={3} maxLength={PRODUCTION_MAX_IDEA} placeholder={t('production.ideaPlaceholder')}
          disabled={running} onChange={(event) => setIdea(event.target.value)} data-autofocus="" />
      </label>

      <label className="planner-field">
        <span className="planner-label">{locale==='ko'?'숏폼 · 시선을 잡을 포인트':'Shorts · focal point'}</span>
        <select value={hook} disabled={running} onChange={e=>setHook(e.target.value as Hook|'')}>
          <option value="">{locale==='ko'?'기본 기획':'Standard planning'}</option>
          {(Object.keys(hooks) as Hook[]).map(k=><option key={k} value={k}>{hooks[k][locale][0]}</option>)}
        </select>
        {hook&&<small>{hooks[hook][locale][1]} {strategies[hook][locale].title} · {request.idea.length}/{PRODUCTION_MAX_IDEA}</small>}
      </label>
      <fieldset className="planner-presets">
        <legend>{t('production.type')}</legend>
        <div className="planner-preset-options">
          {PRESET_IDS.map((option) => (
            <label key={option} className="planner-preset">
              <input type="radio" name="production-preset" value={option} checked={preset === option} disabled={running}
                onChange={() => setPreset(option)} />
              <span className="planner-preset-copy">
                <strong>{t(`planner.preset.${option}` as MessageKey)}</strong>
                <small>{t(`production.type.${option}.hint` as MessageKey)}</small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="production-settings">
        <label className="planner-field is-number" htmlFor={ids.seconds}>
          <span className="planner-label">{t('production.seconds')}</span>
          <input id={ids.seconds} type="number" inputMode="numeric" min={PRODUCTION_MIN_SECONDS} max={PRODUCTION_MAX_SECONDS} step={1}
            value={Number.isFinite(seconds) ? seconds : ''} aria-invalid={secondsInvalid || undefined} disabled={running}
            aria-describedby={ids.seconds + '-hint'}
            onChange={(event) => setSeconds(event.target.value === '' ? Number.NaN : Number(event.target.value))} />
          <small id={ids.seconds + '-hint'}>{t('production.secondsHint', {min: PRODUCTION_MIN_SECONDS, max: PRODUCTION_MAX_SECONDS})}</small>
        </label>
        <label className="planner-field" htmlFor={ids.language}>
          <span className="planner-label">{t('director.language')}</span>
          <select id={ids.language} className="production-select" value={language} disabled={running}
            onChange={(event) => setLanguage(event.target.value as Locale)}>
            {LOCALES.map((option) => <option key={option} value={option}>{LOCALE_NAMES[option].name}</option>)}
          </select>
        </label>
      </div>

      <CreativePanel idea={idea} hook={hook} value={direction} change={setDirection} disabled={phase!=='idle'||applying}/>
      {composed.length>PRODUCTION_MAX_IDEA&&<p role="alert">{locale==='ko'?'연출 지시 포함 글자 수 초과':'Brief too long'} · {composed.length}/{PRODUCTION_MAX_IDEA}</p>}
      {phase === 'confirm' && typeof status === 'object' ? (
        <div className="planner-director-consent" role="group" aria-labelledby={ids.body + '-consent'}>
          <strong id={ids.body + '-consent'}>{t('director.consentTitle', {model: status.model})}</strong>
          <p>{locale==='ko'?'이전 피드백과 유사 작품을 조사하고, 선별된 영상 최대 3편의 화면 전환을 분석합니다. YouTube에는 공개 주제어만 보냅니다.':'Planning checks prior feedback and samples visual transitions in up to three matching videos. Only public keywords go to YouTube.'}</p>
          <p>{t('production.consentBody', {genre, duration: request.duration, host: status.host})}</p>
          <div className="planner-director-actions">
            <button type="button" className="planner-button" onClick={() => setPhase('idle')}>{t('director.cancel')}</button>
            <button type="button" className="planner-button is-primary" disabled={!requestReady} onClick={() => void send()} autoFocus>{t('director.send')}</button>
          </div>
        </div>
      ) : (
        <div className="planner-director-actions">
          {running ? (
            <>
              <span className="planner-director-running" role="status"><Loader2 size={14} aria-hidden="true" className="planner-director-spin" />{t('production.running')}</span>
              <button type="button" className="planner-button" onClick={cancel}>{t('director.cancel')}</button>
            </>
          ) : (
            <>
              <button type="button" className="planner-button is-primary" disabled={!requestReady || !configured}
                onClick={() => { setError(undefined); setPhase('confirm'); }}>
                <Sparkles size={14} aria-hidden="true" /><span>{t('production.ask')}</span>
              </button>
              <button type="button" className="planner-button" disabled={!requestReady} onClick={() => void copyBrief()}>
                <Copy size={14} aria-hidden="true" /><span>{t('director.copyBrief')}</span>
              </button>
              <button type="button" className="planner-button" aria-expanded={pasteOpen} onClick={() => setPasteOpen(!pasteOpen)}>
                <ClipboardPaste size={14} aria-hidden="true" /><span>{t('director.paste')}</span>
              </button>
            </>
          )}
        </div>
      )}

      {status === 'error' && <p className="planner-director-note">{t('director.statusError')}</p>}
      {typeof status === 'object' && !status.configured && <p className="planner-director-note">{t('director.notConfigured')}</p>}
      {info && <p className="planner-director-note" role="status">{info}</p>}
      {error && <p className="planner-director-error" role="alert"><AlertCircle size={13} aria-hidden="true" />{error}</p>}

      {manualBrief && (
        <label className="planner-field">
          <span className="planner-label">{t('director.briefManual')}</span>
          <textarea className="planner-director-code" readOnly value={manualBrief} rows={6} onFocus={(event) => event.currentTarget.select()} />
        </label>
      )}

      {pasteOpen && !running && (
        <div className="planner-director-paste">
          <label className="planner-field" htmlFor={ids.paste}>
            <span className="planner-label">{t('director.pasteLabel')}</span>
            <textarea id={ids.paste} className="planner-director-code" value={pasteText} rows={5} maxLength={PRODUCTION_MAX_ANSWER}
              spellCheck={false} onChange={(event) => setPasteText(event.target.value)} />
            <small>{t('director.pasteHint', {genre: t(`planner.preset.${pasteRequest.preset}` as MessageKey), duration: pasteRequest.duration})}</small>
          </label>
          <div className="planner-director-actions">
            <button type="button" className="planner-button" disabled={!pasteText.trim() || checkProductionRequest({...pasteRequest, idea: pasteRequest.idea || 'x'}) !== null}
              onClick={checkPaste}>{t('director.check')}</button>
          </div>
        </div>
      )}

      {candidate && (
        <div className="planner-director-candidate production-candidate" role="region" aria-labelledby={ids.body + '-candidate'}>
          <div className="planner-director-candidate-head">
            <strong id={ids.body + '-candidate'}>{t('production.candidate')}</strong>
            <small>
              {candidate.source === 'llm' && typeof status === 'object' ? t('director.fromModel', {model: status.model})
                : candidate.source === 'sample' ? t('production.fromSample') : t('director.fromPaste')}
            </small>
            <button type="button" className="icon-button" onClick={() => setCandidate(undefined)} disabled={applying} aria-label={t('director.discard')} title={t('director.discard')}>
              <X size={14} />
            </button>
          </div>
          <p className="planner-director-note">{t('production.candidateHint')}</p>
          {candidate.source==='llm'&&<PlanningSources data={research}/>}
          <ProductionView production={candidate.production} />
          {applyError && <p className="planner-director-error" role="alert"><AlertCircle size={13} aria-hidden="true" />{applyError}</p>}
          <div className="planner-director-actions">
            <button type="button" className="planner-button" onClick={() => setCandidate(undefined)} disabled={applying}>{t('director.discard')}</button>
            <button type="button" className="planner-button is-primary" onClick={() => void apply(candidate.production)} disabled={applying} aria-busy={applying || undefined}>
              {applying && <Loader2 size={14} aria-hidden="true" className="planner-director-spin" />}
              <span>{t(applying ? 'production.creating' : 'production.apply')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Read-only production: synopsis, fixed elements and the timed shot list. */
export function ProductionView({production, activeShotId, parkedShotIds, onEditShot, onEditVideo}: {
  onEditVideo?: (shotId:string)=>void;
  production: Production;
  activeShotId?: string;
  parkedShotIds?: ReadonlySet<string>;
  onEditShot?: (shotId: string) => void;
}) {
  const {t} = useI18n();
  const timeline = useMemo(() => shotTimeline(production), [production]);
  const total = totalSeconds(production);
  const offTarget = total !== production.targetSeconds;
  return (
    <div className="production-view">
      <header className="production-view-head">
        <strong className="production-title">{production.title}</strong>
        <small>
          {t('production.meta', {
            genre: t(`planner.preset.${production.preset}` as MessageKey),
            duration: production.targetSeconds,
            scenes: production.scenes.length,
            shots: timeline.length,
          })}
        </small>
      </header>
      {offTarget && (
        <p className="planner-director-error" role="status">
          <AlertCircle size={13} aria-hidden="true" />{t('production.offTarget', {total, target: production.targetSeconds})}
        </p>
      )}
      <p className="production-synopsis">{production.synopsis}</p>
      <dl className="production-fixed">
        <div><dt>{t('planner.field.style')}</dt><dd>{production.style}</dd></div>
        <div><dt>{t('production.continuity')}</dt><dd>{production.continuity}</dd></div>
        {production.avoid && <div><dt>{t('planner.field.avoid')}</dt><dd>{production.avoid}</dd></div>}
      </dl>
      <ol className="production-scenes">
        {production.scenes.map((scene, sceneIndex) => (
          <li key={scene.id} className="production-scene">
            <div className="production-scene-head">
              <strong>{t('production.scene', {n: sceneIndex + 1})} · {scene.title}</strong>
              <small>{scene.setting}</small>
            </div>
            <p className="production-scene-summary">{scene.summary}</p>
            <ol className="production-shots">
              {timeline.filter((entry) => entry.sceneIndex === sceneIndex).map((entry) => {
                const {plan} = entry.shot;
                const active = entry.shot.id === activeShotId;
                const parked = parkedShotIds?.has(entry.shot.id);
                const label = t('production.shot', {n: entry.number});
                return (
                  <li key={entry.shot.id} className={'production-shot' + (active ? ' is-active' : '')} aria-current={active ? 'true' : undefined}>
                    <div className="production-shot-time">
                      <strong>{label}</strong>
                      <span>{formatTimecode(entry.start)}–{formatTimecode(entry.end)}</span>
                      <small>{t('production.seconds.short', {n: plan.duration})}</small>
                    </div>
                    <div className="production-shot-body">
                      {plan.beats.map((beat) => (
                        <p key={beat.id}>
                          {beat.camera && <span className="production-shot-camera">{beat.camera}</span>}
                          {beat.action}
                        </p>
                      ))}
                      {plan.sound && <p className="production-shot-sound">♪ {plan.sound}</p>}
                    </div>
                    <div className="production-shot-actions">
                    {onEditVideo&&<button type="button" className="planner-button production-shot-edit" onClick={()=>onEditVideo(entry.shot.id)}
                      aria-label={t('production.videoAt',{n:entry.number})}><Film size={13} aria-hidden="true"/>{t('production.videoEdit')}</button>}
                    {onEditShot && (
                      <button type="button" className="planner-button production-shot-edit" onClick={() => onEditShot(entry.shot.id)}
                        aria-label={t(onEditVideo?'production.planAt':'production.editShot', {n: entry.number})}>
                        <PencilLine size={13} aria-hidden="true" />
                        <span>{active ? t('production.editing') : t(onEditVideo?'production.planEdit':'common.edit')}</span>
                        {parked && <span className="production-shot-dot" title={t('production.parked')} aria-label={t('production.parked')} />}
                      </button>
                    )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </li>
        ))}
      </ol>
    </div>
  );
}

function invalidText(result: Extract<ProductionResult, {ok: false}>, t: Translate) {
  const reason = t(`production.invalid.${result.code}` as MessageKey);
  return result.path ? t('director.invalidAt', {reason, path: result.path}) : t('director.invalid', {reason});
}
