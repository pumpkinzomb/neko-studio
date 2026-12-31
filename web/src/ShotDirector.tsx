import {useEffect, useId, useMemo, useRef, useState} from 'react';
import {AlertCircle, ChevronDown, ClipboardPaste, Copy, Loader2, Sparkles, X} from 'lucide-react';
import {useI18n} from './LocaleContext';
import {LOCALE_NAMES, LOCALES, type Locale, type MessageKey, type Translate} from './i18n';
import {askDirector, DirectorRequestError, getDirectorStatus, type DirectorStatus} from './api';
import {
  buildDirectorBrief,
  checkAnswer,
  checkDirectorRequest,
  checkServerPlan,
  directorRequest,
  type CandidateResult,
  type DirectorRequest,
} from './director';
import {buildPrompt, samePlan, type PromptTarget, type ShotPlan} from './shotPlan';
import {DIRECTOR_MAX_ANSWER, DIRECTOR_MAX_IDEA} from '../director-core.mjs';

type Candidate = {plan: ShotPlan; source: 'llm' | 'paste'};
type Phase = 'idle' | 'confirm' | 'running';

const SERVER_ERRORS = new Set([
  'notConfigured', 'timeout', 'unreachable', 'auth', 'rateLimited', 'provider', 'badResponse', 'tooLarge', 'busy', 'network',
]);

/**
 * Plans a shot from a one-line idea. The result is a read-only candidate; the
 * editor only changes through `onApply`, which the user triggers explicitly.
 */
export function ShotDirector({plan, target, onApply, projectId}: {projectId:string;
  /** The editor's current plan: only its genre and length are read. */
  plan: ShotPlan;
  target: PromptTarget;
  onApply: (plan: ShotPlan) => void;
}) {
  const {t, locale} = useI18n();
  const {preset, duration} = plan;
  const [open, setOpen] = useState(false);
  const [idea, setIdea] = useState('');
  const [language, setLanguage] = useState<Locale>(locale);
  const [status, setStatus] = useState<DirectorStatus | 'loading' | 'error'>('loading');
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string>();
  // A rejected pasted answer is reported beside the box it came from.
  const [errorAt, setErrorAt] = useState<'ask' | 'paste'>('ask');
  const [info, setInfo] = useState<string>();
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [manualBrief, setManualBrief] = useState<string>();
  const [candidate, setCandidate] = useState<Candidate>();
  const controller = useRef<AbortController>();
  const sequence = useRef(0);
  const bodyId = useId();
  const ideaId = useId();
  const languageId = useId();
  const pasteId = useId();

  const request = useMemo(() => directorRequest(idea, preset, duration, language), [idea, preset, duration, language]);
  const requestReady = checkDirectorRequest(request) === null;
  const genre = t(`planner.preset.${preset}` as MessageKey);
  const configured = typeof status === 'object' && status.configured;
  const preview = useMemo(() => candidate ? buildPrompt(target, candidate.plan, locale) : '', [candidate, target, locale]);

  useEffect(() => {
    if (!open || status !== 'loading') return;
    let live = true;
    getDirectorStatus().then((next) => live && setStatus(next), () => live && setStatus('error'));
    return () => { live = false; };
  }, [open, status]);

  // A late answer after closing the planner must not land anywhere.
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
    const sent: DirectorRequest = {...request};
    setErrorAt('ask');
    setPhase('running');
    setError(undefined);
    setInfo(undefined);
    try {
      const plan = await askDirector(sent, abort.signal, projectId);
      if (id !== sequence.current) return;
      show(checkServerPlan(plan, sent), 'llm');
    } catch (failure) {
      if (id !== sequence.current) return;
      const code = failure instanceof DirectorRequestError ? failure.code : 'network';
      if (code === 'cancelled') return;
      if (code === 'invalidPlan') setError(t('director.error.invalidPlan'));
      else setError(t((SERVER_ERRORS.has(code) ? `director.error.${code}` : 'director.error.internal') as MessageKey));
    } finally {
      if (id === sequence.current) {
        controller.current = undefined;
        setPhase('idle');
      }
    }
  }

  function show(result: CandidateResult, source: Candidate['source']) {
    if (result.ok) {
      setCandidate({plan: result.plan, source});
      setError(undefined);
    } else {
      setError(invalidText(result, t));
    }
  }

  async function copyBrief() {
    if (!requestReady) return;
    setErrorAt('ask');
    const brief = buildDirectorBrief(request);
    setError(undefined);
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
    setErrorAt('paste');
    show(checkAnswer(pasteText, request), 'paste');
  }

  function apply() {
    if (candidate && !applied) onApply(candidate.plan);
  }

  const running = phase === 'running';
  const pasteVisible = pasteOpen && !running;
  const errorLine = error && <p className="planner-director-error" role="alert"><AlertCircle size={13} aria-hidden="true" />{error}</p>;
  // Kept after applying (or a cancelled confirmation) so nothing is lost.
  const applied = candidate ? samePlan(candidate.plan, plan) : false;

  return (
    <section className={'planner-director' + (open ? ' is-open' : '')} aria-labelledby={bodyId + '-title'}>
      <button type="button" className="planner-director-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
        <Sparkles size={15} aria-hidden="true" />
        <span id={bodyId + '-title'}>{t('director.title')}</span>
        <small>{t('director.summary')}</small>
        <ChevronDown size={15} aria-hidden="true" className="planner-director-chevron" />
      </button>
      {open && (
        <div id={bodyId} className="planner-director-body">
          <label className="planner-field" htmlFor={ideaId}>
            <span className="planner-label">{t('director.idea')}</span>
            <textarea id={ideaId} value={idea} rows={2} maxLength={DIRECTOR_MAX_IDEA} placeholder={t('director.ideaPlaceholder')}
              disabled={running} onChange={(event) => setIdea(event.target.value)} />
          </label>
          <div className="planner-director-settings">
            <span>{t('director.settings', {genre, duration: request.duration})}</span>
            <label htmlFor={languageId}>
              <span>{t('director.language')}</span>
              <select id={languageId} value={language} disabled={running} onChange={(event) => setLanguage(event.target.value as Locale)}>
                {LOCALES.map((option) => <option key={option} value={option}>{LOCALE_NAMES[option].name}</option>)}
              </select>
            </label>
          </div>

          {phase === 'confirm' && typeof status === 'object' ? (
            <div className="planner-director-consent" role="group" aria-labelledby={bodyId + '-consent'}>
              <strong id={bodyId + '-consent'}>{t('director.consentTitle', {model: status.model})}</strong>
              <p>{t('director.consentBody', {genre, duration: request.duration, host: status.host})}</p>
              <div className="planner-director-actions">
                <button type="button" className="planner-button" onClick={() => setPhase('idle')}>{t('director.cancel')}</button>
                <button type="button" className="planner-button is-primary" onClick={() => void send()} autoFocus>{t('director.send')}</button>
              </div>
            </div>
          ) : (
            <div className="planner-director-actions">
              {running ? (
                <>
                  <span className="planner-director-running" role="status"><Loader2 size={14} aria-hidden="true" className="planner-director-spin" />{t('director.running')}</span>
                  <button type="button" className="planner-button" onClick={cancel}>{t('director.cancel')}</button>
                </>
              ) : (
                <>
                  {/* One primary at a time: with a candidate waiting, applying it is the next step. */}
                  <button type="button" className={'planner-button' + (candidate && !applied ? '' : ' is-primary')} disabled={!requestReady || !configured}
                    onClick={() => { setError(undefined); setPhase('confirm'); }}>
                    <Sparkles size={14} aria-hidden="true" /><span>{t('director.ask')}</span>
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
          {!(errorAt === 'paste' && pasteVisible) && errorLine}

          {manualBrief && (
            <label className="planner-field">
              <span className="planner-label">{t('director.briefManual')}</span>
              <textarea className="planner-director-code" readOnly value={manualBrief} rows={6} onFocus={(event) => event.currentTarget.select()} />
            </label>
          )}

          {pasteVisible && (
            <div className="planner-director-paste">
              <label className="planner-field" htmlFor={pasteId}>
                <span className="planner-label">{t('director.pasteLabel')}</span>
                <textarea id={pasteId} className="planner-director-code" value={pasteText} rows={4} maxLength={DIRECTOR_MAX_ANSWER}
                  spellCheck={false} onChange={(event) => setPasteText(event.target.value)} />
                <small>{t('director.pasteHint', {genre, duration: request.duration})}</small>
              </label>
              <div className="planner-director-actions">
                <button type="button" className="planner-button" disabled={!pasteText.trim()} onClick={checkPaste}>{t('director.check')}</button>
              </div>
              {errorAt === 'paste' && errorLine}
            </div>
          )}

          {candidate && (
            <div className={'planner-director-candidate' + (applied ? ' is-applied' : '')} role="region" aria-labelledby={bodyId + '-candidate'}>
              <div className="planner-director-candidate-head">
                <strong id={bodyId + '-candidate'}>{t('director.candidate')}</strong>
                <small>
                  {t('director.candidateMeta', {genre: t(`planner.preset.${candidate.plan.preset}` as MessageKey), duration: candidate.plan.duration, n: candidate.plan.beats.length})}
                  {' · '}{candidate.source === 'llm' && typeof status === 'object' ? t('director.fromModel', {model: status.model}) : t('director.fromPaste')}
                </small>
                <button type="button" className="icon-button" onClick={() => setCandidate(undefined)} aria-label={t('director.discard')} title={t('director.discard')}>
                  <X size={14} />
                </button>
              </div>
              <p className="planner-director-note">{t('director.candidateHint')}</p>
              <textarea className="planner-prompt planner-director-preview" readOnly value={preview} spellCheck={false} lang={locale}
                aria-label={t('director.candidate') + ' — ' + t(`planner.target.${target}` as MessageKey)} />
              <div className="planner-director-actions">
                <button type="button" className="planner-button" onClick={() => setCandidate(undefined)}>{t('director.discard')}</button>
                <button type="button" className="planner-button is-primary" onClick={apply} disabled={applied}>
                  {applied ? t('director.isApplied') : t('director.apply')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function invalidText(result: Extract<CandidateResult, {ok: false}>, t: Translate) {
  const reason = t(`director.invalid.${result.code}` as MessageKey);
  return result.path ? t('director.invalidAt', {reason, path: result.path}) : t('director.invalid', {reason});
}
