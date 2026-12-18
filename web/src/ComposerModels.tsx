import {useEffect, useRef, useState} from 'react';
import {Brain, Check, ChevronDown, Film, FolderPlus, Image, Proportions, SlidersHorizontal} from 'lucide-react';
import {getAgentConfig, saveAgentConfig} from './api';
import type {AgentConfig, ModelKind} from './types';
import {useI18n} from './LocaleContext';

const fields = [
  {key: 'llm', label: 'models.llm', Icon: Brain},
  {key: 'image', label: 'models.image', Icon: Image},
  {key: 'video', label: 'models.video', Icon: Film},
] as const;

export function ComposerModels({onSettings,busy, ratio, ratioLocked, onRatio, onNewProject, experimental}: {
  onSettings:()=>void; experimental?: boolean;
  busy: boolean; ratio: string; ratioLocked: boolean; onRatio: (value: string) => void; onNewProject: () => void;
}) {
  const {t} = useI18n();
  const [open, setOpen] = useState<'models' | 'ratio' | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const ratioTrigger = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(null); (open === 'ratio' ? ratioTrigger : trigger).current?.focus(); };
  useEffect(() => { if (busy) setOpen((current) => current === 'models' ? null : current); }, [busy]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(null);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  return <div className="composer-pickers" ref={root} onKeyDown={(event) => {
    if (open && event.key === 'Escape') { event.preventDefault(); close(); }
  }}>
    <button type="button" ref={trigger} className="composer-model-trigger" aria-expanded={open === 'models'}
      aria-controls={open === 'models' ? 'composer-model-options' : undefined} disabled={busy}
      title={t(busy ? 'models.busy' : 'models.choose')}
      onClick={() => setOpen(open === 'models' ? null : 'models')}>
      <SlidersHorizontal size={15} /><span>{t('models.trigger')}</span><ChevronDown size={12} />
    </button>
    {open === 'models' && !busy && <ModelOptions onSettings={()=>{setOpen(null);onSettings()}} experimental={experimental} onSaved={(c) => {
      if (!ratioLocked && !c.aspectRatios.includes(ratio)) onRatio(c.aspectRatios[0]);
      close();
    }} />}
    <button type="button" ref={ratioTrigger} className="composer-model-trigger ratio-trigger" aria-expanded={open === 'ratio'}
      aria-controls={open === 'ratio' ? 'composer-ratio-options' : undefined} aria-label={t('ratio.current', {ratio})}
      title={t('ratio.title')} onClick={() => setOpen(open === 'ratio' ? null : 'ratio')}>
      <Proportions size={15}/>{ratio}<ChevronDown size={12}/>
    </button>
    {open === 'ratio' && <RatioOptions ratio={ratio} busy={busy} locked={ratioLocked}
      onChoose={(value) => { onRatio(value); close(); }} onNew={() => { setOpen(null); onNewProject(); }}/>}
  </div>;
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

function ModelOptions({onSettings,onSaved, experimental}: {onSettings:()=>void; onSaved: (config: AgentConfig) => void; experimental?: boolean}) {
  const {t} = useI18n();
  const ko=useI18n().locale==='ko';
  const [catalog,setCatalog]=useState<Partial<Record<ModelKind,string[]>>>({});
  const [loading,setLoading]=useState(false);
  const [query,setQuery]=useState('');
  async function load(){
    setLoading(true);setError('');
    try{
      const response=await fetch('/api/openrouter-catalog',{method:'POST'});
      if(!response.ok)throw Error();
      const list=await response.json();
      if(!fields.every(({key})=>Array.isArray(list[key])))throw Error();
      setCatalog(list);
      if(fields.some(({key})=>models?.[key].openRouter&&!list[key].length))setError(ko?'일부 목록을 가져오지 못했어요.':'Some lists are unavailable.');
    }catch{setError(ko?'목록 조회 실패 · 기본 목록을 사용하세요.':'Catalog unavailable. Presets still work.')}
    finally{setLoading(false)}
  }
  const [models, setModels] = useState<AgentConfig['models']>();
  const [draft, setDraft] = useState<Partial<Record<ModelKind, string>>>({});
  const [custom, setCustom] = useState<Partial<Record<ModelKind, boolean>>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    getAgentConfig().then((c) => { if (live) setModels(c.models); })
      .catch((e) => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, []);
  const changes = fields.filter(({key}) => draft[key] !== undefined && draft[key]?.trim() !== models?.[key].current);
  async function save() {
    if (!changes.length || saving) return;
    setSaving(true);
    try {
      onSaved(await saveAgentConfig({sections: Object.fromEntries(changes.map(({key}) => [key, {model: draft[key]!.trim()}]))}));
    } catch (e) { setError(String(e)); setSaving(false); }
  }
  return <form id="composer-model-options" className="model-options" aria-label={t('models.options')}
    onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <div className="model-links">
      <button type="button" disabled={saving} onClick={onSettings}>{ko?'연결 서비스 · API 키':'Providers & API keys'} ↗</button>
      {models&&fields.some(({key})=>models[key].openRouter)&&<button type="button" disabled={loading||saving} onClick={()=>void load()}>{loading?'…':ko?'OpenRouter 목록 불러오기':'Load OpenRouter catalog'}</button>}
    </div>
    {catalog.llm&&<><input className="catalog-search" type="search" placeholder={ko?'모델 검색':'Search models'} aria-label={ko?'모델 검색':'Search models'} value={query} onChange={e=>setQuery(e.target.value)}/>
      <small>{ko?'공개 목록 · 모델별 입력 형식과 지원 비율을 확인하세요.':'Public catalog · check model inputs and aspect ratios.'}</small></>}
    {models ? fields.filter(f => !experimental || f.key !== 'video').map(({key, label, Icon}) => <div key={key} className="model-field">
      <label htmlFor={'model-' + key}><Icon size={15} />{t(label)}</label>
      <select id={'model-' + key} disabled={saving || models[key].locked}
        title={models[key].locked ? t('models.lockedBy', {env: 'VIMAX_' + key.toUpperCase() + '_MODEL'}) : undefined}
        value={custom[key] ? '' : draft[key] ?? models[key].current}
        onChange={(e) => {
          setCustom({...custom, [key]: !e.target.value});
          setDraft({...draft, [key]: e.target.value});
        }}>
        {[...new Set([draft[key]||models[key].current,...models[key].choices,...(models[key].openRouter?catalog[key]||[]:[])])]
          .filter(name=>name===(draft[key]||models[key].current)||!models[key].openRouter||name.toLowerCase().includes(query.trim().toLowerCase())).map((name) => <option key={name}>{name}</option>)}
        <option value="">{t('models.custom')}</option>
      </select>
      {custom[key] && <input autoFocus aria-label={t('models.customLabel', {label: t(label)})} value={draft[key] ?? ''} disabled={saving}
        placeholder={t('models.idPlaceholder')} maxLength={2048} onChange={(e) => setDraft({...draft, [key]: e.target.value})} />}
    </div>) : !error && <span role="status">{t('models.loading')}</span>}
    {error && <span role="alert">{error}</span>}
    {models && <button type="submit" className="model-apply" disabled={saving || !changes.length || changes.some(({key}) => !draft[key]?.trim())}>
      {t(saving ? 'common.saving' : 'common.apply')}
    </button>}
  </form>;
}
