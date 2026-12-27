import {connectedShots, type ShotProvider} from './shotConnections';
import {useEffect, useRef, useState} from 'react';
import {Brain, Check, ChevronDown, Film, FolderPlus, Image, Proportions, SlidersHorizontal, X} from 'lucide-react';
import {getAgentConfig} from './api';
import {choiceProblem, compatible, connectionLabel, problemText, roleName, ROLES, sameChoice, type RequestModels} from './connections';
import {ModelPicker} from './ModelPicker';
import type {ModelKind, ModelSelections} from './types';
import {useI18n} from './LocaleContext';
import './connections.css';

const icons = {llm: Brain, image: Image, video: Film} as const;
/** Past this the button would cut the name, so it is written out in full under the message instead. */
const LONG = 42;

export function ComposerModels({onShot, models, roles, onSettings, busy, ratio, ratioLocked, onRatio, onNewProject}: {
  onShot?: (provider:ShotProvider)=>void; models: RequestModels; roles: ModelKind[]; onSettings: (role?: ModelKind) => void;
  busy: boolean; ratio: string; ratioLocked: boolean; onRatio: (value: string) => void; onNewProject: () => void;
}) {
  const {t} = useI18n();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  useOutside(root, open, () => setOpen(false));
  return <div className="composer-pickers">
    <RequestModelPicker onShot={onShot} models={models} roles={roles} busy={busy} onSettings={onSettings}/>
    <div className="composer-picker" ref={root} onKeyDown={(event) => {
      if (open && event.key === 'Escape') { event.preventDefault(); close(); }
    }}>
      <button type="button" ref={trigger} className="composer-model-trigger ratio-trigger" aria-expanded={open}
        aria-controls={open ? 'composer-ratio-options' : undefined} aria-label={t('ratio.current', {ratio})}
        title={t('ratio.title')} onClick={() => setOpen(!open)}>
        <Proportions size={15}/>{ratio}<ChevronDown size={12}/>
      </button>
      {open && <RatioOptions ratio={ratio} busy={busy} locked={ratioLocked}
        onChoose={(value) => { onRatio(value); close(); }} onNew={() => { setOpen(false); onNewProject(); }}/>}
    </div>
  </div>;
}

function useOutside(root: React.RefObject<HTMLElement>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close(); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
}

function RatioOptions({ratio, busy, locked, onChoose, onNew}: {
  ratio: string; busy: boolean; locked: boolean; onChoose: (value: string) => void; onNew: () => void;
}) {
  const {t} = useI18n();
  const [choices, setChoices] = useState<string[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    getAgentConfig().then(({aspectRatios}) => {
      if (!aspectRatios?.length) throw new Error('Missing formats');
      if (live) setChoices(aspectRatios);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [attempt]);
  return <section className="model-options ratio-options" id="composer-ratio-options" aria-label={t('ratio.options')}>
    <strong>{t('ratio.label')}</strong>
    {failed ? <><span role="alert">{t('ratio.loadError')}</span>
      <button type="button" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>{t('common.retry')}</button></>
      : !choices ? <span role="status">{t('ratio.loading')}</span>
      : [...new Set([ratio, ...choices])].map((value) =>
        <button key={value} type="button" aria-pressed={ratio === value}
          disabled={busy || locked || !choices.includes(value)} onClick={() => onChoose(value)}>
          {value}{ratio === value && <Check size={14}/>}
        </button>)}
    {locked ? <><p>{t('ratio.locked')}</p>
      {!busy && <button type="button" onClick={onNew}><FolderPlus size={14}/>{t('nav.newProject')}</button>}</>
      : busy ? <p>{t('ratio.busy')}</p>
      : choices?.length === 1 && <p>{t('ratio.only', {ratio: choices[0]})}</p>}
  </section>;
}

/** Which connection and model the next message uses. Choosing here changes that message only. */
export function RequestModelPicker({onShot, models, roles, busy, onSettings}: {
  onShot?: (provider:ShotProvider)=>void; models: RequestModels; roles: ModelKind[]; busy: boolean; onSettings?: (role?: ModelKind) => void;
}) {
  const {t, locale} = useI18n();
  const ko = locale === 'ko';
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  // Settings may have changed while this composer was away.
  useEffect(() => { void models.reload(); }, [models.reload]);
  useEffect(() => { if (busy) setOpen(false); }, [busy]);
  useOutside(root, open, () => setOpen(false));
  const {config} = models;
  const first = config && (models.selections(roles)?.[roles[0]] ?? config.defaults?.[roles[0]]);
  const connection = first && config.connections?.find((c) => c.id === first.connectionId);
  const summary = connection ? connectionLabel(connection, config.connections) + ' / ' + first.model : config?.models[roles[0]].keySource==='missing'
    ? compatible(config,'llm').some(c=>c.has_api_key) ? (ko?'모델 선택 필요':'Choose a model') : (ko?'AI 연결 필요':'Connect AI')
    : config?.models[roles[0]].current;
  return <div className="composer-picker" ref={root} onKeyDown={(event) => {
    if (open && event.key === 'Escape') { event.preventDefault(); close(); }
  }}>
    <button type="button" ref={trigger} className="composer-model-trigger request-model-trigger" aria-expanded={open}
      aria-controls={open ? 'composer-model-options' : undefined} disabled={busy} aria-label={t('models.trigger') + (summary ? ' · ' + summary : '')}
      title={busy ? t('models.busy') : summary ?? t('models.choose')} onClick={() => { if (!open) void models.reload(); setOpen(!open); }}>
      <SlidersHorizontal size={15}/><span>{t('models.trigger')}</span>{summary && summary.length <= LONG && <span className="request-model-now">{connection && <b>{connectionLabel(connection, config?.connections)}</b>}{first?.model ?? summary}</span>}<ChevronDown size={12}/>
    </button>
    {open && !busy && <RequestModelOptions onShot={onShot} key={roles.join()} models={models} roles={roles} ko={ko} close={close}
      onSettings={onSettings && ((role) => { setOpen(false); onSettings(role); })}/>}
  </div>;
}

function RequestModelOptions({onShot, models, roles, ko, close, onSettings}: {
  onShot?: (provider:ShotProvider)=>void; models: RequestModels; roles: ModelKind[]; ko: boolean; close: () => void; onSettings?: (role?: ModelKind) => void;
}) {
  const {t} = useI18n();
  const {config, failed} = models;
  const [draft, setDraft] = useState<ModelSelections>(models.chosen);
  if (!config) return <section className="model-options" id="composer-model-options" aria-label={t('models.options')}>
    {failed ? <><span role="alert">{ko ? '모델 설정을 불러오지 못했어요.' : 'Could not load model settings.'}</span>
      <button type="button" className="studio-secondary" onClick={() => void models.reload()}>{t('common.retry')}</button></>
      : <span role="status">{t('models.loading')}</span>}
  </section>;
  const changed = roles.filter((role) => !sameChoice(draft[role] ?? config.defaults?.[role], models.chosen[role] ?? config.defaults?.[role]));
  const problem = roles.map((role) => draft[role] && choiceProblem(config, role, draft[role]!)).find(Boolean);
  const temporary = roles.some((role) => draft[role] && !sameChoice(draft[role], config.defaults?.[role]));
  return <form id="composer-model-options" className="model-options" aria-label={t('models.options')} onSubmit={(event) => {
    event.preventDefault();
    if (problem) return;
    models.setChosen(Object.fromEntries(ROLES.flatMap((role) => draft[role] && !sameChoice(draft[role], config.defaults?.[role]) ? [[role, draft[role]]] : [])));
    close();
  }}>
    <div className="request-model-head">
      <strong>{ko ? '이번 요청 모델' : 'Models for this request'}</strong>
      {onSettings && <button type="button" onClick={() => onSettings(roles[0])}>{ko ? '연결 설정' : 'Connections'}</button>}
    </div>
    <div className="request-model-fields">
      {roles.map((role) => {
        const Icon = icons[role], label = roleName(role, ko);
        const list = compatible(config, role);
        const {locked, current, host, keySource} = config.models[role];
        return <div key={role} className="request-model">
          <label htmlFor={'model-' + role}><Icon size={15}/>{label}</label>
          {locked ? <p>{t('models.lockedBy', {env: 'VIMAX_' + role.toUpperCase() + '_MODEL'})} · {current}</p>
            : list.length ? <ModelPicker id={'model-' + role} role={role} mode="request" label={label} config={config}
                value={draft[role] ?? config.defaults?.[role]} onChange={(value) => setDraft((all) => ({...all, [role]: value}))} ko={ko}
                emptyLabel={keySource === 'missing' ? undefined : (ko ? '기존 설정 · ' : 'Earlier settings · ') + current}/>
            : <p>{keySource === 'missing' ? (ko ? '쓸 수 있는 연결이 없어요.' : 'No connection for this.') : [host, current].filter(Boolean).join(' / ')}
                {keySource === 'missing' && onSettings && <button type="button" onClick={() => onSettings(role)}>{ko ? '연결 추가' : 'Add connection'}</button>}</p>}
          {role==='video' && onShot && connectedShots(config).map(({provider,company,model})=>
            <button key={provider} type="button" className="studio-secondary shot-model-link" onClick={()=>{close();onShot(provider)}}>
              <span>{model} · {company}</span><span>{ko?'샷 기획 열기':'Open shot planner'} ↗</span>
            </button>)}
        </div>;
      })}
    </div>
    <small role={problem ? 'alert' : undefined}>{problem ? problemText(problem, ko)
      : ko ? '고른 연결의 제공사가 요금을 청구해요. 보내고 나면 기본값으로 돌아갑니다.' : 'The chosen connection’s provider bills you. Defaults return after sending.'}</small>
    <div className="request-model-actions">
      {temporary && <button type="button" className="studio-secondary" onClick={() => { setDraft({}); models.clear(); close(); }}>{ko ? '기본값으로' : 'Use defaults'}</button>}
      <button type="submit" className="studio-primary" disabled={!changed.length || !!problem}>{ko ? '이번 요청에 적용' : 'Use for this request'}</button>
    </div>
  </form>;
}

/** What differs from the defaults, in full, right where the message is sent. */
export function RequestModelNotes({models, roles, busy}: {models: RequestModels; roles: ModelKind[]; busy: boolean}) {
  const {locale} = useI18n();
  const ko = locale === 'ko';
  const selections = models.selections(roles);
  if (!models.config) return null;
  if (!selections) {
    // Where the picker has no room for its text, the default is written out here.
    const usual = models.config.defaults?.[roles[0]];
    const connection = models.config.connections?.find((c) => c.id === usual?.connectionId);
    return connection ? <small className={'request-model-default' + ((connectionLabel(connection, models.config.connections) + ' / ' + usual!.model).length > LONG ? ' is-long' : '')}>{ko ? '기본값 · ' : 'Default · '}{connectionLabel(connection, models.config.connections)} / {usual!.model}</small> : null;
  }
  return <div className="composer-attachments request-models" aria-live="polite">
    <span>{ko ? '이번 요청만' : 'This request only'}</span>
    {roles.flatMap((role) => {
      const choice = selections[role];
      if (!choice) return [];
      const connection = models.config!.connections?.find((c) => c.id === choice.connectionId);
      const problem = choiceProblem(models.config!, role, choice);
      const Icon = icons[role], label = roleName(role, ko);
      return [<span key={role} className={'composer-attachment request-model-note' + (problem ? ' is-blocked' : '')} role={problem ? 'alert' : undefined}>
        <Icon size={13} aria-label={label}/>
        <span>{problem ? problemText(problem, ko) : <>{connectionLabel(connection!, models.config!.connections)} / {choice.model}</>}</span>
        <button type="button" disabled={busy} aria-label={label + ' · ' + (ko ? '기본값으로' : 'Use default')} title={ko ? '기본값으로' : 'Use default'}
          onClick={() => models.setChosen(({[role]: _, ...rest}) => rest)}><X size={12}/></button>
      </span>];
    })}
  </div>;
}
