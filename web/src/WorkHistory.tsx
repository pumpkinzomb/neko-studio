import {PlanningSources,type PlanningSourcesData} from './PlanningSources';
import {StudioSelect} from './StudioSelect';
import {useEffect,useState} from 'react';
import {ArrowRight,ChevronRight,GitFork,List,RefreshCw} from 'lucide-react';
import {useI18n} from './LocaleContext';
import {request} from './api';
import './workHistory.css';

type Project={id:string;name:string;type:string;revision:number;updated:string;from?:string};
type Entry={research?:PlanningSourcesData;review?:{choice:string;counter:string;alternative:string;test:string};id:string;at:string;stage:string;text:string;actor?:string;revision?:number;clips?:number;why?:string;next?:string;tool?:string;kind?:string;baseRevision?:number;before?:number;restoredFrom?:number;request?:string;disposition?:string;requestId?:number;reportedRequest?:string;proposal?:string;
  followups?:string[];revertedBy?:string;operation?:string;base?:number;delta?:number;outcome?:string;messageId?:number;cuts?:string[];rejected?:string[]};
type Detail={events:Entry[];steps:string[];type:string;revision:number};
export type Seed={videoType:string;workflowFrom:string};
// Translate old built-in IDs only when they occur in the creator's own work.
const legacyLabels=new Map([['film-mv',['영화 MV','Film MV']],['game',['게임 하이라이트','Game highlights']],['short',['숏폼','Shorts']],['film',['단편영화','Short film']],['anime',['애니메이션','Animation']],['ad',['광고','Ad']]]);
const formatName=(f:string,k:number)=>legacyLabels.get(f)?.[k]??f;
const typeList=(items?:Project[])=>[...new Set(items?.map(p=>p.type).filter(Boolean))];
const stages:Record<string,string[]>={revised:['수정됨','Revised'],reverted:['롤백됨','Rolled back'],decision:['판단','Decision'],workflow:['제작 기준','Format'],request:['요청','Request'],note:['기록','Note'],plan:['제안','Proposal'],rollback:['롤백','Rollback'],withdrawn:['철회','Withdrawn'],rejected:['기각','Rejected'],source:['소스','Sources'],design:['연출','Direction'],benchmark:['레퍼런스','Reference'],timeline:['편집','Edit'],alternative:['대안 컷','Alternate'],review:['검토 기록','Review']};
const url='/api/work-history';
const detailUrl=(id:string)=>url+'?project='+encodeURIComponent(id);
// One stream shared by the catalog, the open project and the creation dialog.
// State stays mounted during reconciliation so a reader keeps their place.
type Signal='sync'|'offline';
const listeners=new Set<(signal:Signal)=>void>();
let stream:EventSource|undefined;
let reconnect:number|undefined;
function connect(){
  if(stream||!listeners.size)return;
  const source=stream=new EventSource(url+'/events');
  source.onmessage=()=>listeners.forEach(fn=>fn('sync'));
  source.onerror=()=>{
    listeners.forEach(fn=>fn('offline'));
    // HTML fallbacks and bad MIME types permanently close EventSource.
    // Network interruptions in CONNECTING state already retry natively.
    if(source===stream&&source.readyState===EventSource.CLOSED){
      stream=undefined;
      reconnect=window.setTimeout(connect,4000);
    }
  };
}
function listen(callback:(signal:Signal)=>void){
  listeners.add(callback);
  connect();
  if(stream?.readyState===EventSource.OPEN)callback('sync');
  return ()=>{
    listeners.delete(callback);
    if(!listeners.size){window.clearTimeout(reconnect);stream?.close();stream=undefined}
  };
}
function useLive<T,>(path:string,version:number){
  const ko=useI18n().locale==='ko';
  const [data,set]=useState<T>(),[error,fail]=useState(''),[online,connected]=useState(false);
  useEffect(()=>{
    const c=new AbortController();
    let running=false,queued=false,retry:number|undefined;
    async function read(){
      if(running){queued=true;return}
      running=true;
      window.clearTimeout(retry);
      try{
        const next=await request<T>(path,{signal:c.signal});
        if(!c.signal.aborted){set(next);fail('')}
      }catch(e){
        if(!c.signal.aborted){
          fail(e instanceof SyntaxError
            ? (ko?'작업 기록 서버에서 올바른 응답을 받지 못했어. 다시 연결할게.':'Invalid response from the work history service. Reconnecting…')
            : (ko?'작업 기록을 불러오지 못했어. 다시 시도할게.':'Could not load work history. Retrying…'));
          retry=window.setTimeout(read,4000);
        }
      }finally{
        running=false;
        if(queued&&!c.signal.aborted){queued=false;void read()}
      }
    }
    const stop=listen(signal=>{
      connected(signal==='sync');
      if(signal==='sync')void read();
    });
    const visible=()=>{if(!document.hidden)void read()};
    document.addEventListener('visibilitychange',visible);
    if(!running)void read();
    return ()=>{stop();c.abort();window.clearTimeout(retry);document.removeEventListener('visibilitychange',visible)};
  },[path,version,ko]);
  return {data,error,online};
}
function useCatalog(version:number){
  const {data,error,online}=useLive<{projects:Project[];types:string[]}>(url,version);
  return {items:data?.projects,types:data?.types??typeList(data?.projects),error,online};
}
export function WorkflowFields({seed,change,disabled}:{seed:Seed;change:(s:Seed)=>void;disabled:boolean}){
  const k=useI18n().locale==='ko'?0:1;
  const {items,types,error}=useCatalog(0);
  const [custom,setCustom]=useState(false);
  const direct=!!items&&!types.length;
  const choices=items?.filter(p=>p.type===seed.videoType);
  return <div className="project-name-field wh-fields">
    {direct?<label>{k?'Video type (required)':'영상 유형 (필수)'}<input required maxLength={40} disabled={disabled} placeholder={k?'Enter a new type':'새 유형 이름 입력'} value={seed.videoType} onChange={e=>change({videoType:e.target.value,workflowFrom:''})}/></label>:
    <label>{k?'Video type (required)':'영상 유형 (필수)'}<StudioSelect required disabled={disabled} value={custom?'*':seed.videoType} onChange={e=>{setCustom(e.target.value==='*');change({videoType:e.target.value==='*'?'':e.target.value,workflowFrom:''})}}>
      <option value="" disabled>{k?'Choose a type':'유형 선택'}</option>
      {types.map(f=><option key={f} value={f}>{formatName(f,k)}</option>)}
      <option value="*">{k?'+ New type':'+ 새 유형 만들기'}</option>
    </StudioSelect></label>}
    {!direct&&custom&&<input aria-label={k?'New type':'새 유형'} placeholder={k?'e.g. Concert film':'예) 공연 실황'} required maxLength={40} disabled={disabled} value={seed.videoType} onChange={e=>change({videoType:e.target.value,workflowFrom:''})}/>}
    {!!choices?.length&&!!seed.videoType&&<label>{k?'Starting sequence':'작업 순서 가져오기'}<StudioSelect disabled={disabled||!items} value={seed.workflowFrom} onChange={e=>change({...seed,workflowFrom:e.target.value})}>
      <option value="">{k?'Start fresh':'새로 시작'}</option>
      {choices?.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </StudioSelect></label>}
    {error&&<small role="alert">{error}</small>}
  </div>
}

export function WorkHistory({initial,open,reuse}:{initial:string;open:(id:string)=>void;reuse:(s:Seed)=>void}){
  const k=useI18n().locale==='ko'?0:1;
  const [version,reload]=useState(0),[filter,filterBy]=useState('*'),[selected,select]=useState(initial);
  const {items,types,error,online}=useCatalog(version);
  const groups=typeList(items);
  const active=groups.includes(filter)?filter:'*';
  const rows=items?.filter(p=>active==='*'||p.type===active)??[];
  const p=rows.find(r=>r.id===selected)??rows[0];
  const [customType,rename]=useState(''),[customFor,add]=useState('');
  const [saving,busy]=useState(false),[problem,report]=useState('');
  async function assign(type:string){
    busy(true); report('');
    try{
      await request(detailUrl(p.id),{method:'POST',body:JSON.stringify({type,revision:p.revision})});
      filterBy('*');select(p.id);add('');rename('');reload(n=>n+1);
    }catch(e){report(String(e))}finally{busy(false)}
  }
  return <section className="wh">
    <div className="wh-bar"><StudioSelect aria-label={k?'Filter':'영상 유형 필터'} disabled={!groups.length} value={active} onChange={e=>filterBy(e.target.value)}>
      <option value="*">{k?'All types':'전체 유형'}</option>
      {groups.map(f=><option key={f} value={f}>{formatName(f,k)} ({items?.filter(r=>r.type===f).length??0})</option>)}
    </StudioSelect><div><small className="wh-live" data-live={online&&!error} role="status">{error?(k?'Retrying':'다시 불러오는 중'):online?(k?'Live':'실시간 연동 중'):(k?'Connecting':'연결 중')}</small><button onClick={()=>{report('');reload(v=>v+1)}}><RefreshCw size={14}/>{k?'Refresh':'새로 고침'}</button></div></div>
    {(error||problem)&&<p role="alert">{error||problem}</p>}
    {!items?(error?null:<p>…</p>):!p?<p>{k?'No work history yet. Projects appear after the first recorded step.':'아직 작업 기록이 없어요. 첫 작업이 기록되면 여기에 표시됩니다.'}</p>:<div className="wh-body">
      <aside>{rows.map(r=><button key={r.id} disabled={saving} aria-pressed={r.id===p.id} onClick={()=>select(r.id)}>
        <small>{r.type&&formatName(r.type,k)+' · '}{r.updated.slice(0,10)}</small><span>{r.name}</span></button>)}</aside>
      <section className="wh-detail">
        <div className="wh-bar wh-title"><strong>{p.name}</strong><button onClick={()=>open(p.id)}>{k?'Open':'프로젝트 열기'}<ArrowRight size={14}/></button></div>
        <div className="wh-bar wh-type"><StudioSelect disabled={saving} aria-label={k?'Project type':'프로젝트 유형'} value={customFor===p.id?'*':p.type} onChange={e=>{if(e.target.value==='*'){add(p.id);rename('')}else{add('');void assign(e.target.value)}}}>
          {!p.type&&<option value="" disabled>{k?'Choose a type':'유형 선택'}</option>}
          {types.map(f=><option key={f} value={f}>{formatName(f,k)}</option>)}
          <option value="*">{k?'+ New type':'+ 새 유형 만들기'}</option>
        </StudioSelect>
        {customFor===p.id&&<div><input aria-label={k?'New type':'새 유형'} maxLength={40} value={customType} onChange={e=>rename(e.target.value)}/><button disabled={!customType.trim()||saving} onClick={()=>void assign(customType)}>{k?'Save':'저장'}</button><button onClick={()=>add('')}>{k?'Cancel':'취소'}</button></div>}
        {p.from&&items?.some(r=>r.id===p.from)&&<button className="wh-link" onClick={()=>{filterBy('*');select(p.from!)}}><span>{k?'Sequence from':'순서 가져온 곳'}</span> {items.find(r=>r.id===p.from)?.name}</button>}</div>
        <Events key={p.id} version={version} project={p} reuse={reuse} k={k}/>
      </section>
    </div>}
  </section>
}
function Events({project:p,reuse,k,version}:{project:Project;reuse:(s:Seed)=>void;k:number;version:number}){
  const [graph,toggle]=useState(false);
  const {data,error}=useLive<Detail>(detailUrl(p.id),version);
  if(error&&!data)return <p role="alert">{error}</p>;
  if(!data)return <p>…</p>;
  const events=data.events;
  const label=(s:string)=>stages[s]?.[k]??s;
  const date=(e:Entry)=>new Date(e.at).toLocaleDateString(k?'en-US':'ko-KR');
  const clock=(e:Entry,n=8)=>new Date(e.at).toTimeString().slice(0,n);
  // Built once per render so each row only touches its own related entries.
  const index=new Map<string,Entry>(),order=new Map<string,number>(),undoneBy=new Map<string,Entry[]>();
  events.forEach((e,i)=>{
    index.set(e.id,e);order.set(e.id,i);
    if(!e.revertedBy)return;
    const list=undoneBy.get(e.revertedBy);
    if(list)list.push(e);else undoneBy.set(e.revertedBy,[e]);
  });
  const description=(e:Entry)=>{
    if(e.stage==='workflow'){
      const [type,...rest]=e.text.split(' · ');
      return [formatName(type,k),...rest].join(' · ');
    }
    if(e.restoredFrom)return k?'Restored v'+e.restoredFrom+' as v'+e.revision:'v'+e.restoredFrom+' 내용을 v'+e.revision+'으로 복원';
    if(e.stage==='timeline'&&e.why)return e.why;
    return e.text||e.why||e.operation||e.tool||'';
  };
  // Entries are named by what a reader sees on the row: a version or a time.
  const name=(e:Entry)=>(e.stage==='plan'&&e.proposal?(k?'Revision':'수정 제안'):label(e.stage))+' '+(e.revision?'v'+e.revision:clock(e));
  const step=(e:Entry)=>e.stage==='timeline'?(k?'Applied':'적용')+' v'+e.revision:name(e);
  const states=(e:Entry)=><>
    {e.disposition&&<b className="wh-state" data-state={e.disposition}>{label(e.disposition)}</b>}
    {e.revertedBy&&<b className="wh-state" data-state="reverted">{label('reverted')}</b>}
  </>;
  const show=(id:string)=>{
    toggle(false);
    requestAnimationFrame(()=>{
      const row=document.getElementById('wh-'+id) as HTMLDetailsElement|null;
      if(row){row.open=true;row.scrollIntoView({block:'center'});row.querySelector('summary')?.focus()}
    });
  };
  // Request → proposal → applied edits → rollback, in recorded order.
  const chain=(e:Entry)=>{
    const undone=undoneBy.get(e.id)??[];
    const root=e.stage==='plan'?e:index.get(e.proposal??'')??index.get(undone.find(x=>x.proposal)?.proposal??'');
    const ids=new Set<string>();
    const add=(x?:Entry)=>{if(x){ids.add(x.id);if(x.revertedBy&&index.has(x.revertedBy))ids.add(x.revertedBy)}};
    if(root){ids.add(root.id);for(const id of root.followups??[])add(index.get(id))}
    else{undone.forEach(add);add(e)}
    if(ids.size<2)return;
    const steps=[...ids].sort((a,b)=>order.get(a)!-order.get(b)!).map(id=>index.get(id)!);
    return {steps,ids,asked:Boolean(root?.request||root?.reportedRequest)};
  };
  const links=(e:Entry,skip?:Set<string>)=>{
    const refs=new Map<string,string>();
    if(e.stage==='plan'&&e.baseRevision)refs.set('timeline-'+e.baseRevision,k?'Based on':'제안 기준');
    if(e.proposal)refs.set(e.proposal,k?'Proposal':'관련 제안');
    if(e.revertedBy)refs.set(e.revertedBy,k?'Reverted by':'되돌린 기록');
    if(e.restoredFrom)refs.set('timeline-'+e.restoredFrom,k?'Restored from':'복원 원본');
    if(e.before&&e.restoredFrom)refs.set('timeline-'+e.before,k?'Before rollback':'롤백 직전');
    if(e.base)refs.set('timeline-'+e.base,k?'Edited from':'편집 시작점');
    for(const id of e.followups??[])refs.set(id,k?'Follow-up':'후속 변경');
    return [...refs].flatMap(([id,relation])=>{
      const to=index.get(id);
      return to&&!skip?.has(id)?[<button className="wh-link" key={id} title={description(to)||undefined} onClick={()=>show(id)}><span>{relation}</span> {name(to)}</button>]:[];
    });
  };
  const canReuse=events.some(e=>!e.revertedBy&&!e.disposition&&!['request','workflow','note','withdrawn','rejected','rollback'].includes(e.stage));
  return <>
    {error&&<p role="alert">{error}</p>}
    <div className="wh-bar wh-views"><div className="wh-seg" role="group" aria-label={k?'View':'보기 방식'}><button aria-pressed={!graph} onClick={()=>toggle(false)}><List size={15}/>{k?'Timeline':'시간순'}</button>
      <button aria-pressed={graph} onClick={()=>toggle(true)}><GitFork size={15}/>{k?'Flow':'흐름도'}</button></div>
      {p.type&&canReuse&&<button className="wh-use" onClick={()=>reuse({videoType:p.type,workflowFrom:p.id})}>{k?'Reuse sequence':'이 순서로 새 프로젝트'}</button>}
    </div>
    {data.steps.length>0&&<p className="wh-steps"><span>{k?'Starting sequence':'가져온 순서'}</span>{data.steps.map(label).join(' → ')}</p>}
    {!events.length?<p>{k?'No recorded steps yet.':'아직 저장된 단계가 없어.'}</p>:graph?
      <div className="wh-graph" tabIndex={0} role="group" aria-label={k?'Flow':'흐름도'}>{events.map((e,i)=><div className="wh-node" data-stage={e.stage} data-off={e.revertedBy?'':undefined} key={e.id}>
        <div className="wh-node-head"><b>{String(i+1).padStart(2,'0')}　{label(e.stage)}</b>{states(e)}<time dateTime={e.at}>{clock(e,5)}</time></div>
        <button onClick={()=>show(e.id)}>{e.revision?'v'+e.revision+' · ':''}{description(e)||date(e)}</button>
        {links(e)}
        {e.cuts?.map(c=><div className="wh-branch" key={c}><span>{k?'Saved cut':'보관한 컷'}</span>{c}</div>)}
        {e.rejected?.map((r,j)=><div className="wh-branch" key={j}><span>{k?'Rejected':'제외한 안'}</span>{r}</div>)}
      </div>)}</div>:
      <div className="wh-log">{events.map((e,i)=>{
        const flow=chain(e),related=links(e,flow?.ids);
        return <div key={e.id}>
        {(!i||date(e)!==date(events[i-1]))&&<h4>{date(e)}</h4>}
        <details id={'wh-'+e.id} data-stage={e.stage} data-off={e.revertedBy?'':undefined}><summary>
          <time dateTime={e.at} title={new Date(e.at).toLocaleString()}>{clock(e)}</time><i/><ChevronRight size={13}/>
          <span><span className="wh-head"><b className="wh-tag">{label(e.stage)}</b>
            {e.revision&&<span className="wh-rev">{e.before?'v'+e.before+' → ':''}v{e.revision}</span>}
            {states(e)}
            {e.clips!=null&&<span className="wh-count">{e.clips}{k?' clips':'컷'}</span>}
            {e.actor&&<small>{e.actor}</small>}</span>
          <em>{description(e)}</em></span>
        </summary><div>
          {flow&&<ol className="wh-chain" aria-label={k?'From request to result':'요청부터 결과까지'}>
            {flow.asked&&<li><span>{k?'Request':'요청'}</span></li>}
            {flow.steps.map(x=><li key={x.id} data-off={x.revertedBy?'':undefined}>{x.id===e.id?<span aria-current="step">{step(x)}</span>:
              <button className="wh-link" title={description(x)||undefined} onClick={()=>show(x.id)}>{step(x)}</button>}</li>)}
          </ol>}
          {(e.request||e.reportedRequest)&&<blockquote><small>{e.request?(k?'Creator request':'사용자 요청'):(k?'Request as noted by the agent':'에이전트가 기록한 요청')}</small>{e.request||e.reportedRequest}</blockquote>}
          {description(e)&&<p>{description(e)}</p>}
          <PlanningSources data={e.research}/>
          <dl>
            {e.review&&<>
              <div><dt>{k?'Draft':'초안'}</dt><dd>{e.review.choice==='revise'?(k?'Revised':'수정'):(k?'Kept':'유지')}</dd></div>
              <div><dt>{k?'Counterpoint':'반대 근거'}</dt><dd>{e.review.counter}</dd></div>
              <div><dt>{k?'Alternative':'대안'}</dt><dd>{e.review.alternative}</dd></div>
              <div><dt>{k?'Test':'검증 방법'}</dt><dd>{e.review.test}</dd></div>
            </>}
            {e.why&&e.why!==description(e)&&<div><dt>{k?'Reason':'판단 근거'}</dt><dd>{e.why}</dd></div>}
            {e.operation&&<div><dt>{k?'Change':'변경'}</dt><dd>{e.operation}{e.delta?(' · '+(e.delta>0?'+':'')+e.delta+(k?' clips':'컷')):''}</dd></div>}
            {e.cuts?.map(c=><div key={c}><dt>{k?'Saved cut':'보관한 컷'}</dt><dd>{c}</dd></div>)}
            {e.rejected?.map((r,j)=><div key={j}><dt>{k?'Rejected':'제외한 안'}</dt><dd>{r}</dd></div>)}
            {e.next&&<div><dt>{k?'Next':'다음 단계'}</dt><dd>{e.next}</dd></div>}
          </dl>
          {related.length>0&&<div className="wh-links">{related}</div>}
        </div></details>
      </div>})}</div>}
  </>
}
