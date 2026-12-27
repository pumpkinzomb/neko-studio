import {ProviderField, SearchModelRow, searchRoles, searchLabel, type StartConnection} from './SearchModelRow';
import type {SearchChoices} from './types';
import {connectedShots, shotProviders, shotCompany, type ShotProvider} from './shotConnections';
import {shotModel} from '../shot-models.mjs';
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {ChevronDown, Plus} from 'lucide-react';
import {getAgentConfig, saveConnections} from './api';
import {suggestedModels, canRun, cleanUrl, compatible, choiceProblem, connectionLabel, freeName, problemText, roleName, ROLES, sameChoice, serviceName, serviceOf, SERVICES, siblings, unusableReason, type Service} from './connections';
import {ModelPicker} from './ModelPicker';
import {useI18n} from './LocaleContext';
import type {AgentConfig, AIConnection, ModelKind, ModelSelections} from './types';
import './connections.css';

const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Settings › AI connections: keys registered once, and the model each role uses by default. */
export function ConnectionSettings({config, onConfig, note}: {config: AgentConfig; onConfig: (config: AgentConfig) => void; note?: ReactNode}) {
  const {locale} = useI18n();
  const ko = locale === 'ko';
  const connections = config.connections ?? [];
  const [editing, setEditing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [initial,setInitial]=useState<Service>('openai');
  const start:StartConnection=service=>{
    if(!editing){setInitial(service);setEditing('new');}
    requestAnimationFrame(()=>{const form=document.querySelector<HTMLElement>('#ai-connections .connection-form');form?.scrollIntoView({block:'center'});form?.querySelector<HTMLElement>('select,input')?.focus({preventScroll:true});});
  };
  const add = useRef<HTMLButtonElement>(null);

  /** Saves one change. When another window saved first, the newest list is shown and nothing is overwritten. */
  async function save(change: Parameters<typeof saveConnections>[0]) {
    setBusy(true);
    try {
      onConfig(await saveConnections({connectionRevision: config.connectionRevision, ...change}));
      return '';
    } catch (error) {
      if ((error as {code?: string}).code !== 'stale_config') return reason(error);
      try { onConfig(await getAgentConfig()); } catch (failure) { return reason(failure); }
      return ko ? '다른 창에서 설정이 바뀌어 최신 목록을 불러왔어요. 확인하고 다시 저장하세요.' : 'Settings changed in another window. The latest list is loaded. Check it and save again.';
    } finally { setBusy(false); }
  }
  const close = () => { setEditing(undefined); requestAnimationFrame(() => add.current?.focus({preventScroll: true})); };

  return <>
    <div className="settings-subheader">
      <h2>{ko ? 'AI 연결' : 'AI connections'}</h2>
      <button ref={add} id="connection-add" type="button" className="studio-primary" disabled={busy || editing === 'new'} onClick={() => {setInitial('openai');setEditing('new');}}>
        <Plus size={15} aria-hidden="true"/>{ko ? '연결 추가' : 'Add connection'}</button>
    </div>
    {note}
    <div className="settings-sections">
      <section className="config-section">
        <header>
          <h2>{ko ? '연결 목록' : 'Connections'}</h2>
          <p>{ko ? '서비스마다 키 하나면 돼요. 같은 서비스에 키를 더 추가하면 그때 이름으로 구분해요. 요금은 각 키의 제공사가 청구합니다.' : 'One key per service is enough. Names appear only when a service has more than one. Each key’s provider bills its own usage.'}</p>
        </header>
        <div className="connection-list">
          {editing === 'new' && <ConnectionForm initial={initial} motion={config.motion} connections={connections} busy={busy} ko={ko} save={save} close={close}/>}
          {!connections.length && !connectedShots(config).length && editing !== 'new' && <p className="connection-empty">{ko ? '등록한 연결이 없어요. 쓰는 서비스의 키를 추가하세요. 서비스마다 쓸 수 있는 용도가 달라요.' : 'No connections yet. Add a key for a service you use. Each service covers different uses.'}</p>}
          {connectedShots(config).map(({provider,company,model}) => <div className="connection" key={provider}>
            <div className="connection-row">
              <div><strong>{company}</strong><small>{model} · {ko?'샷 영상 생성':'Shot generation'}</small></div>
              <span className="is-configured">{ko?'키 저장됨':'Key saved'}</span>
              <button type="button" className="studio-secondary" aria-expanded={editing===provider} aria-label={(ko?'수정':'Edit')+' · '+company} disabled={busy}
                onClick={()=>setEditing(editing===provider?undefined:provider)}>{editing===provider?(ko?'닫기':'Close'):(ko?'수정':'Edit')}</button>
            </div>
            {editing===provider && <ShotKey provider={provider} entry={config.motion![provider]} busy={busy} ko={ko} save={save} close={close}/>}
          </div>)}
          {connections.map((c) => {
            const used = [...ROLES.filter(role=>config.defaults?.[role]?.connectionId===c.id).map(role=>roleName(role,ko)),
              ...searchRoles.filter(role=>config.searchDefaults?.[role]?.connectionId===c.id).map(role=>searchLabel(role,ko))];
            const several = siblings(c, connections).length > 1, label = connectionLabel(c, connections);
            return <div className="connection" key={c.id}>
              <div className="connection-row">
                <div>
                  <strong>{several ? c.name : label}</strong>
                  <small>{[...(several ? [serviceName(c)] : []), [...c.roles.map(role=>roleName(role,ko)),...searchRoles.filter(r=>c.searchModels?.[r]?.length).map(r=>searchLabel(r,ko))].join(', ')].join(' · ')}</small>
                </div>
                <span className={c.has_api_key ? 'is-configured' : ''}>{c.has_api_key ? (ko ? '키 저장됨' : 'Key saved') : (ko ? '키 없음' : 'No key')}</span>
                <button type="button" className="studio-secondary" aria-expanded={editing === c.id} aria-label={(ko ? '수정' : 'Edit') + ' · ' + label} disabled={busy}
                  onClick={() => setEditing(editing === c.id ? undefined : c.id)}>{editing === c.id ? (ko ? '닫기' : 'Close') : (ko ? '수정' : 'Edit')}</button>
              </div>
              {editing === c.id && <ConnectionForm connection={c} used={used} connections={connections} busy={busy} ko={ko} save={save} close={close}/>}
            </div>;
          })}
        </div>
      </section>
      <DefaultModels start={start} config={config} busy={busy} ko={ko} save={save}/>
    </div>
  </>;
}

type Save = (change: Parameters<typeof saveConnections>[0]) => Promise<string>;

function ShotKey({provider,entry,busy,ko,save,close,children}: {
  provider:ShotProvider; entry:NonNullable<AgentConfig['motion']>[ShotProvider]; busy:boolean;
  ko:boolean; save:Save; close:()=>void; children?:ReactNode;
}) {
  const [key,setKey]=useState('');
  const [endpoint,setEndpoint]=useState(entry.endpoint??'');
  const [error,setError]=useState('');
  const [remove,setRemove]=useState(false);
  const byte=provider==='seedance';
  const invalid=byte && !!endpoint.trim() && !/^ep-[a-zA-Z0-9-]{3,96}$/.test(endpoint.trim());
  const ready=remove || (!invalid && (!!key.trim() || (entry.configured && byte && endpoint.trim()!==(entry.endpoint??''))));
  async function submit(){
    if(busy||!ready)return;
    const change={configured:entry.configured,...(remove?{remove:true}:key.trim()?{key:key.trim()}:{}),...(byte?{endpoint:remove?'':endpoint.trim()}:{})};
    const failure=await save({sections:{},motion:{[provider]:change}});
    if(failure)setError(failure);else close();
  }
  return <form className="config-fields connection-form" aria-label={shotCompany[provider]} onSubmit={event=>{event.preventDefault();void submit()}}>
    {children}
    {remove ? <p className="config-field-wide">{shotCompany[provider]}{ko?' 연결을 삭제할까요? 진행 중인 샷 조회가 중단될 수 있어요.':' — remove this connection? Active shots may no longer be accessible.'}</p> : <>
      <label className={children?undefined:'config-field-wide'}><span>API {ko?'키':'key'}</span>
        <input type="password" autoComplete="new-password" disabled={busy} value={key} required={!entry.configured} onChange={e=>setKey(e.target.value)}
          placeholder={entry.configured?(ko?'비워 두면 현재 키 유지':'Leave blank to keep key'):(ko?'API 키 입력':'Enter API key')}/></label>
      {byte && <label className="config-field-wide"><span>BytePlus · Inference Endpoint ID ({ko?'선택':'optional'})</span>
        <input value={endpoint} placeholder="ep-…" disabled={busy} aria-invalid={invalid} onChange={e=>setEndpoint(e.target.value)}/>
        <small>{invalid?(ko?'ep-로 시작하는 ID를 입력하세요.':'Enter an ID starting with ep-'):(ko?'비워 두면 Seedance 2.5를 사용해요. 전용 엔드포인트는 4~15초를 지원해요.':'Leave blank for Seedance 2.5. Custom endpoints support 4–15 seconds.')}</small></label>}
      <small className="config-field-wide connection-address">{ko?'샷 기획에서 사용해요. 생성 전 요청을 확인하고 승인해야 과금돼요.':'Use in Shot planner. Review and approve before paid generation.'}</small>
    </>}
    {error && <p className="config-field-wide connection-error" role="alert">{error}</p>}
    <div className="config-field-wide connection-actions">
      {entry.configured && !remove && <button type="button" className="studio-secondary is-danger" disabled={busy} onClick={()=>setRemove(true)}>{ko?'연결 삭제':'Delete connection'}</button>}
      <button type="button" className="studio-secondary" disabled={busy} onClick={()=>remove?setRemove(false):close()}>{ko?'취소':'Cancel'}</button>
      <button type="submit" className={remove?'studio-secondary is-confirm':'studio-primary'} disabled={busy||!ready}>{remove?(ko?'삭제':'Delete'):(ko?'저장':'Save')}</button>
    </div>
  </form>;
}

function ConnectionForm({initial='openai', motion, connection, connections, used = [], busy, ko, save, close}: {
  initial?:Service; motion?: AgentConfig['motion']; connection?: AIConnection; connections: AIConnection[]; used?: string[]; busy: boolean; ko: boolean; save: Save; close: () => void;
}) {
  const [shot, setShot] = useState<ShotProvider>();
  const [service, setService] = useState<Service>(connection ? serviceOf(connection.base_url) : initial);
  const [alias, setAlias] = useState<string>();
  const [url, setUrl] = useState(connection?.base_url ?? '');
  const [key, setKey] = useState('');
  const [roles, setRoles] = useState<ModelKind[]>(connection?.roles ?? ['llm']);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  const custom = service === 'custom';
  const address = connection?.base_url ?? (custom ? cleanUrl(url) : SERVICES[service].url);
  // A role already saved stays; a new one is offered only where Studio can run it.
  const allowed = (role: ModelKind) => canRun(address, role) || !!connection?.roles.includes(role);
  const blocked = ROLES.filter((role) => !allowed(role));
  const compatibleOnly = !custom && SERVICES[service].compatible;
  const supports: ModelKind[] = custom ? roles.filter(allowed) : compatibleOnly && connection ? connection.roles : SERVICES[service].roles;
  const needsKey = !connection || !connection.has_api_key;
  // The first key of a service needs no name: it is saved under the service's own, and an alias saved earlier stays.
  const others = connections.filter((c) => c.id !== connection?.id);
  const several = !!siblings({base_url: address}, others).length;
  const suggested = freeName(serviceName({base_url: address}).slice(0, 60), others);
  const name = several && alias !== undefined ? alias.trim() || suggested : connection?.name ?? suggested;
  const twin = others.some((c) => c.name.trim().toLowerCase() === name.trim().toLowerCase());
  const lost = used.filter(label => ROLES.some(role=>roleName(role,ko)===label && !supports.includes(role)));
  const valid = !twin && /^https:\/\/[^\s/]/i.test(address) && !!supports.length && !lost.length && (!needsKey || !!key.trim());

  function pick(next: Service | ShotProvider) {
    setUrl('');
    // The typed key was meant for the other address.
    setKey('');
    setError('');
    setAlias(undefined);
    if(next==='magi'||next==='seedance'){setShot(next);return;}
    setShot(undefined);
    setService(next);
  }
  async function submit() {
    if (!valid || busy) return;
    setError('');
    const failed = await save({connectionEdit: {action: connection ? 'update' : 'add', ...(connection ? {id: connection.id} : {}),
      name: name.trim(), ...(connection ? {} : {base_url: address}), roles: supports, ...(key.trim() ? {api_key: key.trim()} : {})}});
    if (failed) setError(failed); else close();
  }
  async function remove() {
    if (!connection || busy) return;
    setError('');
    const failed = await save({connectionEdit: {action: 'remove', id: connection.id, ...(used.length ? {clearDefaults: true as const} : {})}});
    if (failed) setError(failed); else close();
  }
  const selector = !connection && <label><span>{ko ? '서비스' : 'Service'}</span>
      <span className="settings-select">
        <select value={shot ?? service} disabled={busy} autoFocus onChange={(event) => pick(event.target.value as Service | ShotProvider)}>
          {Object.entries(SERVICES).map(([id, {name: title}]) => <option key={id} value={id}>{title}</option>)}
          {motion && shotProviders.map(p => <option key={p} value={p} disabled={motion[p].configured}>{shotCompany[p]} · {shotModel(p,motion.seedance.endpoint).name} · {motion[p].configured ? (ko?'연결됨':'Connected') : (ko?'샷 영상':'Shot video')}</option>)}
          <option value="custom">{ko ? '기타 제공처 · 직접 연결 (호환 API)' : 'Other provider · Compatible API'}</option>
        </select>
        <ChevronDown size={14} aria-hidden="true"/>
      </span>
      {!shot&&!custom&&<small>{[...supports.map(r=>roleName(r,ko)),...(['openrouter','openai','google'].includes(service)?[searchLabel('embedding',ko)]:[]),...(service==='openrouter'?[searchLabel('reranker',ko)]:[])].join(' · ')}</small>}
    </label>;
  if(shot && motion) return <ShotKey key={shot} provider={shot} entry={motion[shot]} busy={busy} ko={ko} save={save} close={close}>{selector}</ShotKey>;
  if (connection && removing) return <div className="connection-form connection-remove" role="group" aria-label={ko ? '연결 삭제' : 'Delete connection'}>
    <p>{ko ? '이 연결과 저장된 키를 삭제할까요?' : 'Delete this connection and its saved key?'}{!!used.length && ' ' + (ko
      ? `기본 모델 ${used.join(', ')}도 해제됩니다. 다른 연결로 자동 대체하지 않으니 기본 모델을 다시 골라 주세요.`
      : `It is the default for ${used.join(', ')}, which will be cleared. No other connection takes over, so choose a new default afterwards.`)}</p>
    {error && <p className="connection-error" role="alert">{error}</p>}
    <div className="connection-actions">
      <button type="button" className="studio-secondary" autoFocus disabled={busy} onClick={() => { setError(''); setRemoving(false); }}>{ko ? '취소' : 'Cancel'}</button>
      <button type="button" className="studio-secondary is-confirm" disabled={busy} onClick={() => void remove()}>{busy ? (ko ? '삭제 중…' : 'Deleting…') : used.length ? (ko ? '기본값 해제하고 삭제' : 'Clear defaults and delete') : (ko ? '삭제' : 'Delete')}</button>
    </div>
  </div>;
  return <form className="config-fields connection-form" aria-label={connection ? connectionLabel(connection, connections) : (ko ? '연결 추가' : 'Add connection')} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
    {selector}
    {several && <label className={connection ? 'config-field-wide' : undefined}><span>{ko ? '구분할 이름' : 'Name to tell them apart'}{twin && <i className="is-missing">{ko ? '이미 쓰는 이름' : 'Already used'}</i>}</span>
      <input value={alias ?? name} maxLength={60} autoFocus={!!connection} disabled={busy} aria-invalid={twin} placeholder={suggested} onChange={(event) => setAlias(event.target.value)}/></label>}
    {compatibleOnly && <p className="config-field-wide connection-address">{ko ? 'OpenAI 호환 주소로 대화에만 연결해요. 모델 목록은 없어 ID를 직접 입력하고, 실제 실행은 아직 확인하지 않았어요.' : 'Connects through the OpenAI-compatible address, for chat only. There is no model list, so you type the ID, and running it is not verified yet.'}</p>}
    {connection && <p className="config-field-wide connection-address">{address}<br/>{ko ? '주소는 바꿀 수 없어요. 다른 주소는 새 연결로 추가하세요.' : 'The address is fixed. Add a new connection for another one.'}</p>}
    {custom && !connection && <label className="config-field-wide"><span>{ko ? '기본 URL' : 'Base URL'}</span>
        <input value={url} required disabled={busy} inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="https://" onChange={(event) => { setUrl(event.target.value); setKey(''); }}/></label>}
    {custom && <small className="config-field-wide connection-address">{ko
      ? '목록에 없는 서비스는 OpenAI 호환 대화 API의 기본 주소와 키를 입력하세요. 모델은 ID로 지정해요. 이미지와 영상은 Studio가 지원하는 생성 방식에서만 선택할 수 있어요.'
      : 'Enter the base URL and key of an OpenAI-compatible chat service, then choose a model by ID. Images and video require a supported generation protocol.'}</small>}
    {custom && <fieldset className="config-field-wide connection-roles"><legend>{ko ? '이 API가 지원하는 용도' : 'What this API supports'}</legend>
        {ROLES.map((role) => <label key={role}><input type="checkbox" checked={supports.includes(role)} disabled={busy || !allowed(role)}
          onChange={(event) => setRoles(ROLES.filter((r) => r === role ? event.target.checked : roles.includes(r)))}/>{roleName(role, ko)}</label>)}
{!!blocked.length && <small>{(ko ? '이 주소로는 선택할 수 없어요: ' : 'Not available at this address: ') + blocked.map((role) => roleName(role, ko)).join(', ')}. {ko
          ? '생성 규격이 확인된 Google Gemini, OpenRouter, Yunwu에서만 실행해요.' : 'Studio runs these only where the request format is verified: Google Gemini, OpenRouter and Yunwu.'}</small>}
      </fieldset>}
    <label className="config-field-wide">
      <span>{ko ? 'API 키' : 'API key'}{connection && !needsKey && <i className="is-configured">{ko ? '저장됨' : 'Saved'}</i>}</span>
      <input type="password" value={key} disabled={busy} required={needsKey} autoComplete="new-password" onChange={(event) => setKey(event.target.value)}
        placeholder={needsKey ? (ko ? 'API 키 입력' : 'Enter API key') : (ko ? '비워 두면 현재 키를 유지합니다' : 'Leave blank to keep current key')}/>
    </label>
    {!!lost.length && <p className="config-field-wide connection-error" role="alert">{(ko ? '기본 모델로 쓰는 용도가 빠져요. 기본 모델을 먼저 바꾸세요: ' : 'Still a default for a use this drops. Change the default first: ') + lost.join(', ')}</p>}
    {error && <p className="config-field-wide connection-error" role="alert">{error}</p>}
    <div className="config-field-wide connection-actions">
      {connection && <button type="button" className="studio-secondary is-danger" disabled={busy} onClick={() => { setError(''); setRemoving(true); }}>{ko ? '연결 삭제' : 'Delete'}</button>}
      <button type="button" className="studio-secondary" disabled={busy} onClick={close}>{ko ? '취소' : 'Cancel'}</button>
      <button type="submit" className="studio-primary" disabled={busy || !valid}>{busy ? (ko ? '저장 중…' : 'Saving…') : (ko ? '저장' : 'Save')}</button>
    </div>
  </form>;
}

function DefaultModels({start,config, busy, ko, save}: {start:StartConnection;config: AgentConfig; busy: boolean; ko: boolean; save: Save}) {
  const [draft, setDraft] = useState<ModelSelections>({});
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (Object.keys(draft).length) setSaved(false); }, [draft]);
  const [search,setSearch]=useState<SearchChoices>({});
  const [skip,setSkip]=useState(false);
  useEffect(()=>{setSkip(false);setSaved(false);},[config.connections?.length]);
  const suggestions:ModelSelections={};
  for(const role of ROLES){
    const available=compatible(config,role).filter(c=>c.has_api_key);
    const info=config.models[role];
    if(skip||config.defaults?.[role]||info.locked||info.keySource!=='missing'||available.length!==1)continue;
    const c=available[0],model=suggestedModels(config,role,c)[0];
    if(model)suggestions[role]={connectionId:c.id,model};
  }
  const pending={...suggestions,...draft};
  const searchChanged=searchRoles.filter(r=>r in search && JSON.stringify(search[r]??null)!==JSON.stringify(config.searchDefaults?.[r]??null));
  const changed = ROLES.filter((role) => pending[role] && !sameChoice(pending[role], config.defaults?.[role]));
  const problem = changed.map((role) => choiceProblem(config, role, pending[role]!)).find(Boolean);
  const invalidSearch=searchChanged.some(r=>search[r]&&!config.connections?.some(c=>c.id===search[r]?.connectionId&&c.searchModels?.[r]&&c.has_api_key));
  const dirty=changed.length+searchChanged.length>0;
  async function submit() {
    if (!dirty || problem || invalidSearch || busy) return;
    setError('');
    const failed = await save({defaults:Object.fromEntries(changed.map(role=>[role,pending[role]])),
      ...(searchChanged.length?{searchDefaults:Object.fromEntries(searchChanged.map(r=>[r,search[r]])),
        searchConsent:Object.fromEntries(searchChanged.map(r=>[r,!!search[r]]))}:{})});
    if (failed) return setError(failed);
    setDraft({});setSearch({});
    setSaved(true);
  }
  return <section className="config-section">
    <header>
      <h2>{ko ? '기본 모델' : 'Default models'}</h2>
      <p>{ko ? '따로 고르지 않은 요청에 씁니다. 생성 화면에서 바꾼 모델은 그 요청에만 적용돼요.' : 'Used when a request does not choose another. A model picked while generating applies to that request only.'}</p>
    </header>
    <form className="default-models" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      {!!Object.keys(suggestions).length&&<small className="default-note">{ko?'추천 모델을 골라 뒀어요. 저장하면 기본값으로 사용해요.':'Suggested models are ready. Save to use them as defaults.'}</small>}
      {(['llm','video','image'] as const).map((role) => {
        const list = compatible(config, role).filter(c=>c.has_api_key);
        const {locked, current, host, keySource} = config.models[role];
        const kept = config.defaults?.[role], link = config.connections?.find((c) => c.id === kept?.connectionId);
        const stuck = kept && link && !draft[role] && choiceProblem(config, role, kept) === 'unsupported';
        const why = stuck && <small>{(ko ? '저장된 값은 그대로 두었어요. 새로 고를 수는 없어요 · ' : 'The saved value is kept, but cannot be chosen again · ')
          + (canRun(link.base_url, role) ? problemText('unsupported', ko) : unusableReason(link, role, ko))}</small>;
        const older = !config.defaults?.[role] && keySource !== 'missing' ? [host, current].filter(Boolean).join(' / ') : '';
        return <div className="default-model" key={role}>
          <label htmlFor={'default-' + role}>{role==='llm'?(ko?'텍스트':'Text'):roleName(role, ko)}</label>
          {locked ? <p>{(ko ? '환경 변수로 지정됨 · ' : 'Set by the environment · ') + current}</p>
            : !list.length ? <div>
                <span className="settings-select search-model-select">
                  <select id={'default-'+role} disabled><option>{kept?.model||older||(ko?'모델 선택':'Choose a model')}</option></select>
                  <ChevronDown size={14}/>
                </span>
                <ProviderField role={role} start={start} config={config} list={list} label={roleName(role,ko)} ko={ko} disabled={busy} choose={()=>{}}/>
                {why}
              </div>
            : <div>
                <ModelPicker id={'default-' + role} role={role} mode="default" label={roleName(role, ko)} config={config} value={pending[role] ?? config.defaults?.[role]}
                  onChange={(value) => { setError(''); setDraft((all) => ({...all, [role]: value})); }} disabled={busy} ko={ko}/>
                <ProviderField role={role} start={start} config={config} list={list} label={roleName(role,ko)} ko={ko} disabled={busy}
                  id={(pending[role]??kept)?.connectionId}
                  choose={c=>{setError('');setDraft(all=>({...all,[role]:{connectionId:c.id,model:kept?.connectionId===c.id?kept.model:suggestedModels(config,role,c)[0]??''}}));}}/>
                {why}
                {older && !draft[role] && <small>{(ko ? '지금은 기존 설정 사용 중 · ' : 'Now using earlier settings · ') + older}</small>}
              </div>}
        </div>;
      })}
      <small className="search-disclosure">{ko?'자료 검색 · 선택 사항. 켜면 문서와 대화 일부, 검색어가 선택한 제공처로 전송되며 비용이 발생할 수 있어요.':'Optional search · Enabling sends document and conversation excerpts and queries to the provider. Usage may cost money.'}</small>
      {searchRoles.map(role=><SearchModelRow start={start} key={role+config.connectionRevision} role={role} config={config} busy={busy} ko={ko}
        value={role in search?search[role]:config.searchDefaults?.[role]} change={choice=>{setSaved(false);setSearch(old=>({...old,[role]:choice}));}}/>)}
      {!!config.connections?.length && <div className="connection-actions">
        {error ? <span className="connection-error" role="alert">{error}</span>
          : invalidSearch ? <small>{ko?'검색 제공처를 다시 선택하세요.':'Choose a search provider again.'}</small>
          : problem ? <small role="status">{problemText(problem, ko)}</small>
          : saved && <small className="is-configured" role="status">{ko ? '저장됨' : 'Saved'}</small>}
        {dirty && <button type="button" className="studio-secondary" disabled={busy} onClick={() => { setDraft({}); setSearch({}); setSkip(true); setError(''); }}>{ko ? '되돌리기' : 'Undo'}</button>}
        <button type="submit" className="studio-primary" disabled={busy || !dirty || !!problem || invalidSearch}>{busy && changed.length ? (ko ? '저장 중…' : 'Saving…') : (ko ? '기본 모델 저장' : 'Save defaults')}</button>
      </div>}
    </form>
  </section>;
}
