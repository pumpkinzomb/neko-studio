import {useState} from 'react';
import {ChevronDown} from 'lucide-react';
import {connectionLabel, serviceOf, useCatalog, SERVICES, type Service} from './connections';
import type {AgentConfig, AIConnection, ModelChoice, ModelKind, SearchRole} from './types';

export const searchRoles = ['embedding','reranker'] as const;
export const searchLabel = (role:SearchRole,ko:boolean) => role==='embedding' ? (ko?'임베딩':'Embedding') : (ko?'리랭커':'Reranker');

export type StartConnection = (service:Service)=>void;
export function ProviderField({role, start, config, list, id, label, disabled, ko, choose}: {
  role:SearchRole|ModelKind; start:StartConnection; config: AgentConfig; list: AIConnection[]; id?:string; label:string; disabled:boolean; ko:boolean; choose:(c:AIConnection)=>void;
}) {
  return <label className="model-provider-line"><span>{ko?'제공처':'Provider'}</span>
    <span className="settings-select"><select aria-label={label+(ko?' 제공처':' provider')} disabled={disabled}
      value={list.some(c=>c.id===id)?id:''} onChange={e=>{if(e.target.value.startsWith('add:')){start(e.target.value.slice(4) as Service);return;}const c=list.find(x=>x.id===e.target.value);if(c)choose(c);}}>
      {!list.some(c=>c.id===id)&&<option disabled value="">{list.length?(ko?'제공처 선택':'Select provider'):(ko?'연결 필요':'Connect a provider')}</option>}
      {list.map(c=><option key={c.id} value={c.id}>{connectionLabel(c,config.connections)}</option>)}
      <optgroup label={ko?'새 연결':'New connection'}>
        {Object.entries(SERVICES).filter(([key,s])=>role==='reranker'?key==='openrouter':role==='embedding'?['openai','google','openrouter'].includes(key):(s.roles as ModelKind[]).includes(role))
          .map(([key,s])=><option key={key} value={'add:'+key}>+ {s.name}</option>)}
        {role==='llm'&&<option value="add:custom">+ {ko?'직접 입력':'Custom'}</option>}
      </optgroup>
    </select><ChevronDown size={12}/></span>
  </label>;
}

export function SearchModelRow({start,role,config,ko,busy,value,change}:{
  start:StartConnection;role:SearchRole;config:AgentConfig;ko:boolean;busy:boolean;value?:ModelChoice|null;change:(choice:ModelChoice|null)=>void;
}){
  const list=(config.connections??[]).filter(c=>c.has_api_key&&c.searchModels?.[role]?.length);
  const [preview,setPreview]=useState<ModelChoice>();
  const [expanded,setExpanded]=useState(false);
  const label=searchLabel(role,ko);
  const locked=config.searchLocked?.[role];
  const existing=config.sections?.[role];
  const legacy=existing?.has_api_key;
  const chosen=value??preview;
  const c=list.find(x=>x.id===chosen?.connectionId)??(!chosen&&list.length>0?list[0]:undefined);
  const catalog=useCatalog(role,expanded&&!!c&&serviceOf(c.base_url)==='openrouter');
  const ids=[...new Set([...(c?.searchModels?.[role]??[]),...(c&&serviceOf(c.base_url)==='openrouter'?catalog.models:[])])];
  const model=chosen?.model??ids[0]??'';
  const update=(choice:ModelChoice)=>{setPreview(choice);if(value)change(choice);};
  return <div className="default-model">
    <label htmlFor={'default-'+role}>{label}<small>{role==='embedding'?(ko?'의미로 검색':'Semantic search'):(ko?'검색 결과 정렬':'Rank results')}</small></label>
    {locked?<p>{ko?'환경 변수로 지정됨':'Set by environment'}</p>:<div>
      <span className="settings-select search-model-select"><select id={'default-'+role} value={model} aria-label={label}
        onFocus={()=>setExpanded(true)} disabled={busy||!c} onChange={e=>c&&update({connectionId:c.id,model:e.target.value})}>
        {!model && <option value="">{legacy?existing.model:ko?'모델 선택':'Choose a model'}</option>}
        {model&&!ids.includes(model)&&<option>{model}</option>}
        {ids.map(id=><option key={id}>{id}</option>)}
      </select><ChevronDown size={14}/></span>
      <ProviderField start={start} role={role} config={config} list={list} id={c?.id} label={label} ko={ko} disabled={busy} choose={next=>update({connectionId:next.id,model:next.searchModels![role]![0]})}/>
      {legacy&&value&&<small>{ko?'해제하면 이전 설정으로 돌아갑니다.':'Uncheck to restore earlier settings.'}</small>}
      {legacy&&!value&&<small>{ko?'기존 설정 사용 중':'Using prior settings'} · {existing.model}</small>}
      {(c||value)&&<label className="search-consent"><input type="checkbox" checked={!!value} disabled={busy||(!value&&!model)}
        onChange={e=>change(e.target.checked&&c?{connectionId:c.id,model}:null)}/>{ko?'이 연결로 사용':'Use this connection'}</label>}
      {!value&&!legacy&&<small>{c?(ko?'추천 · 아직 사용 안 함':'Suggested · Off'):null}</small>}
    </div>}
  </div>;
}
