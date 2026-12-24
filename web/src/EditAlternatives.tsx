import {useCallback,useEffect,useRef,useState} from 'react';
import {RefreshCw} from 'lucide-react';
import type {Clip} from './manualModel';
import type {Artifact} from './types';
import {issueCount,scenePlan,sceneTones,type Comparison,type RenderCheck,type Tone} from './alternativeState';

const states={ready:['적용 가능','Ready'],applied:['적용됨','Applied'],stale:['편집본이 바뀜','Cut has changed'],broken:['다시 만들 수 없음','Unavailable']};
const verdicts={pass:['대조 일치','Matches'],fail:['불일치','Mismatch'],unverified:['미검증','Unverified'],matched:['의도와 일치','Matches intent'],differs:['의도와 다름','Differs from intent']};
const channels={duration:['길이','Length'],frames:['화면 전환','Picture'],captions:['자막 시각','Caption timing'],audio:['오디오','Sound']};
const channelStates:Record<string,string[]>={matched:['일치','Matched'],mismatch:['불일치','Mismatch'],partial:['일부 확인','Partly checked'],unverified:['미검증','Unverified']};
const tones:Record<Tone,string[]>={conflict:['충돌','Conflict'],mismatch:['렌더 불일치','Render mismatch'],affected:['변경 영향','Affected'],unverified:['미검증','Unverified'],none:['','']};
const fieldNames:Record<string,string[]>={trim:['길이','Trim'],captions:['자막','Captions'],framing:['구도','Framing'],grade:['색감','Grade'],sound:['소리','Sound'],speed:['속도','Speed'],order:['순서','Order'],added:['추가','Added'],removed:['삭제','Removed'],other:['기타','Other']};
type Detail={viewer:{id:string;observations:{id:string;start_ms:number;end_ms:number;text:string}[];comparison?:{scenes:{scene:string;result:string;observation_ids:string[];note?:string}[]}};
 intent:{goal:string;scenes:{scene:string;intent:string;nearby?:string[]}[]}|null};

export function SceneStrip({clips,view,chosen,index,ko,pick}:{clips:Clip[];view:Comparison;chosen?:string;index:number;ko:boolean;pick:(i:number)=>void}){
 const marks=sceneTones(clips.map(c=>c.id),view,chosen);
 const shown=[...new Set(marks)].filter(m=>m!=='none');
 return <div className="alt-impact">
  <div className="alt-strip" role="group" aria-label={ko?'장면별 영향 범위':'Affected scenes'}>
   {clips.map((c,i)=>{
    const label='#'+(i+1)+' '+c.name+(marks[i]==='none'?'':' · '+tones[marks[i]][ko?0:1]);
    return <button key={c.id} type="button" data-tone={marks[i]} aria-current={i===index} title={label} aria-label={label} style={{flexGrow:c.durationMs}} onClick={()=>pick(i)}/>;
   })}
  </div>
  {shown.length>0&&<small>{shown.map(m=><span key={m} data-tone={m}>{tones[m][ko?0:1]} {marks.filter(x=>x===m).length}</span>)}</small>}
 </div>;
}

function RenderResult({check,clips,ko,pick}:{check:RenderCheck;clips:Clip[];ko:boolean;pick:(i:number)=>void}){
 const k=ko?0:1;
 return <article className="alt-card">
  <header><strong>{check.name}</strong><span data-state={check.verdict}>{verdicts[check.verdict][k]}</span></header>
  <small>{check.variant_id?(ko?'편집안 기준':'Against an alternative'):'r'+check.revision}{!check.variant_id&&!check.current?(ko?' · 이전 편집본':' · earlier cut'):''}
   {check.identity==='unverified'&&(ko?' · 이 편집본에서 나온 파일인지 미확인':' · not confirmed as a render of this cut')}</small>
  <dl>{(Object.keys(channels) as (keyof typeof channels)[]).map(name=>{
   const c=check.channels[name];
   return <div key={name}><dt>{channels[name][k]}</dt><dd data-state={c.status}>{(channelStates[c.status]??channelStates.unverified)[k]}{c.total!==undefined&&' '+(c.matched??0)+'/'+c.total}</dd></div>;
  })}</dl>
  {(['frames','captions','audio'] as const).flatMap(name=>(check.channels[name].attention??[]).slice(0,4).map((r,i)=>{
   const at=clips.findIndex(c=>c.id===(r.clip??r.after));
   return <button key={name+i} type="button" disabled={at<0} onClick={()=>pick(at)}>{(r.at/1000).toFixed(2)}s · {channels[name][k]} · {channelStates[r.status][k]}</button>;
  }))}
 </article>;
}

/** Status of alternatives and evidence. Every control is optional; none unlocks another. */
export function EditAlternatives({owner,clips,index,files,ko,pick}:{owner:string;clips:Clip[];index:number;files:Artifact[];ko:boolean;pick:(i:number)=>void}){
 const t=(a:string,b:string)=>ko?a:b,k=ko?0:1;
 const url='/api/edit-review?session='+encodeURIComponent(owner);
 const [view,show]=useState<Comparison>(),[shared,share]=useState(true),[message,say]=useState(''),[busy,wait]=useState('');
 const [chosen,choose]=useState<string>(),[detail,open]=useState<Detail>();
 const [op,setOp]=useState<'clip_trim'|'zoom'|'speed'>('clip_trim'),[value,setValue]=useState(''),[name,setName]=useState(''),[file,setFile]=useState('');
 const request=useRef(0);
 const load=useCallback(async()=>{
  const turn=++request.current;
  try{
   const res=await fetch(url,{cache:'no-store'}),data=await res.json();
   if(turn!==request.current)return;
   if(!res.ok)throw Error();
   share(data.status!=='not_shared');show(data.status==='ok'?data:undefined);
  }catch{if(turn===request.current)say(ko?'편집안 상태를 불러오지 못했어요.':'Could not load alternatives.')}
 },[url,ko]);
 useEffect(()=>{
  void load();
  const changed=(e:Event)=>{if(e.type==='focus'||(e as CustomEvent).detail?.id===owner)void load()};
  window.addEventListener('focus',changed);window.addEventListener('studio-timeline-change',changed);
  return()=>{request.current++;window.removeEventListener('focus',changed);window.removeEventListener('studio-timeline-change',changed)};
 },[load,owner]);
 async function send(kind:string,body:Record<string,unknown>,done:string){
  if(busy||!view)return;
  wait(kind);say('');
  try{
   const res=await fetch('/api/edit-review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session:owner,...body})});
   const data=await res.json().catch(()=>({}));
   if(res.ok&&data.status==='saved'){say(done);return true}
   say(data.status==='conflict'?t('그 사이 편집본이나 검토 기록이 바뀌었어요. 최신 상태를 확인하고 다시 시도하세요. 바뀐 것은 없습니다.','The cut or its notes changed meanwhile. Nothing was changed; check the latest state and retry.'):
    data.status==='unchanged'?t('이미 같은 결과예요.','Already the same result.'):
    data.status==='busy'?t('다른 출력본을 검사 중이에요.','Another export is being checked.'):
    t('처리하지 못했어요.','Could not complete.')+(data.reason?' '+data.reason:''));
  }catch{say(t('연결하지 못했어요. 다시 확인하세요.','Connection failed. Check again.'))}
  finally{wait('');void load()}
 }
 async function reveal(id:string){
  if(detail?.viewer.id===id)return open(undefined);
  try{const res=await fetch(url+'&viewer='+encodeURIComponent(id),{cache:'no-store'});if(!res.ok)throw Error();open(await res.json())}
  catch{say(t('관찰 기록을 불러오지 못했어요.','Could not load the observations.'))}
 }
 if(!shared)return <small>{t('서버에 저장된 편집본이 생기면 편집안과 렌더를 비교할 수 있어요.','Alternatives and render checks appear once the cut is saved to the server.')}</small>;
 if(!view)return message?<small role="status">{message}</small>:null;
 const active=clips[index]??clips[0],exports=files.filter(f=>/^exports\/cut-[\w-]+\.mp4$/.test(f.path));
 const label=(id:string)=>{const i=clips.findIndex(c=>c.id===id);return i<0?id:'#'+(i+1)};
 const variant=view.variants.find(v=>v.id===chosen),amount=Number(value),checks=view.renders.slice(-3).reverse();
 return <section className="alt-panel">
  <header><strong>{t('편집안 비교와 확인','Alternatives and checks')} · r{view.revision}</strong>
   <button type="button" aria-label={t('새로고침','Refresh')} onClick={()=>void load()}><RefreshCw size={13}/></button></header>
  <SceneStrip clips={clips} view={view} chosen={chosen} index={index} ko={ko} pick={pick}/>
  {message&&<small role="status">{message}</small>}

  {view.variants.map(v=>{
   const delta=v.before&&v.after?v.after.duration_ms-v.before.duration_ms:0;
   return <article key={v.id} className="alt-card" data-chosen={chosen===v.id}>
    <header><button type="button" aria-pressed={chosen===v.id} onClick={()=>choose(chosen===v.id?undefined:v.id)}><strong>{v.label}</strong></button>
     <span data-state={v.state}>{states[v.state][k]}</span></header>
    {v.before&&v.after&&<small>{(v.before.duration_ms/1000).toFixed(2)}s → {(v.after.duration_ms/1000).toFixed(2)}s ({delta>0?'+':''}{(delta/1000).toFixed(2)}s) · {t('정적 주의','Static flags')} {issueCount(v.before)} → {issueCount(v.after)}</small>}
    {v.evidence&&<small>{t('렌더','Render')}: <span data-state={v.evidence.render}>{verdicts[v.evidence.render][k]}</span> · {t('시청자','Viewer')}: <span data-state={v.evidence.viewer}>{verdicts[v.evidence.viewer][k]}</span></small>}
    {chosen===v.id&&<>
     {v.differences?.map(d=><button key={d.clip} type="button" disabled={!clips.some(c=>c.id===d.clip)} onClick={()=>pick(clips.findIndex(c=>c.id===d.clip))}>{label(d.clip)} · {d.fields.map(f=>(fieldNames[f]??fieldNames.other)[k]).join(', ')}</button>)}
     {v.state==='stale'&&<small role="alert">{v.conflicts?.length?t('같은 장면이 그 사이 바뀌었어요: ','The same scenes changed since: ')+v.conflicts.map(label).join(', '):t('다른 장면만 바뀌었어요. 현재 편집본에서 같은 편집안을 새로 저장하세요.','Only other scenes changed. Save the same alternative again on the current cut.')}</small>}
     {v.reason&&<small>{v.reason}</small>}
     <footer>{v.state==='ready'&&<button type="button" disabled={!!busy} onClick={()=>void send('apply',{action:'variant_apply',revision:v.revision,edit_plan:v.edit_plan,plan_id:v.plan_id},t('새 편집본으로 저장했어요. 이전 편집본으로 복원할 수 있어요.','Saved as a new revision. The previous one can be restored.'))}>{t('이 편집안 적용','Apply this one')}</button>}
      <button type="button" disabled={!!busy} onClick={()=>void send('remove',{action:'variant_remove',review_revision:view.review_revision,variant_id:v.id},t('편집안을 목록에서 뺐어요.','Alternative removed.'))}>{t('목록에서 빼기','Remove')}</button></footer>
    </>}
   </article>;
  })}
  {variant&&view.pairs.filter(p=>p.a===variant.id||p.b===variant.id).map(p=>{
   const other=view.variants.find(v=>v.id===(p.a===variant.id?p.b:p.a))!;
   return <small key={p.a+p.b}>{t('비교','Versus')} {other.label}: {p.differences.map(d=>label(d.clip)+' '+d.fields.map(f=>(fieldNames[f]??fieldNames.other)[k]).join('/')).join(' · ')}</small>;
  })}

  <details><summary>{t('이 컷만 바꾼 편집안 만들기','New alternative for this cut only')}</summary>
   <small>{t('현재 편집본은 그대로 두고, 다른 컷이 바뀌면 저장하지 않아요.','Leaves the cut as it is and is refused if any other cut would change.')}</small>
   <div className="alt-form"><select aria-label={t('바꿀 항목','Change')} value={op} onChange={e=>setOp(e.target.value as typeof op)}>
     <option value="clip_trim">{t('길이 (초)','Length (s)')}</option><option value="zoom">{t('확대 (배)','Zoom (×)')}</option><option value="speed">{t('속도 (배)','Speed (×)')}</option></select>
    <input type="number" step="0.1" min="0.1" value={value} aria-label={t('값','Value')} placeholder={op==='clip_trim'?(active.durationMs/1000).toFixed(1):'1.2'} onChange={e=>setValue(e.target.value)}/>
    <input value={name} maxLength={80} aria-label={t('편집안 이름','Alternative name')} placeholder={t('이름','Name')} onChange={e=>setName(e.target.value)}/>
    <button type="button" disabled={!!busy||!name.trim()||!(amount>0)} onClick={async()=>{
     if(await send('save',{action:'variant_save',review_revision:view.review_revision,label:name,edit_plan:scenePlan(view.revision,active.id,op,amount)},t('편집안을 저장했어요. 편집본은 바뀌지 않았어요.','Alternative saved. The cut is unchanged.'))){setName('');setValue('')}
    }}>#{clips.indexOf(active)+1} {t('저장','Save')}</button></div>
  </details>

  <details open={checks.length>0}><summary>{t('실제 렌더 대조','Rendered file check')} · {view.renders.some(r=>r.current)?verdicts[view.renders.filter(r=>r.current).at(-1)!.verdict][k]:verdicts.unverified[k]}</summary>
   <small>{t('내보낸 파일의 화면·소리·자막 시각을 편집본과 비교합니다. 자막 내용과 대사는 읽지 않아요.','Compares picture, sound and caption timing of an exported file with the cut. It does not read wording or dialogue.')}</small>
   {view.available.render_check&&exports.length>0?<div className="alt-form"><select aria-label={t('출력 파일','Export')} value={file} onChange={e=>setFile(e.target.value)}>
     <option value="">{t('출력 파일 선택','Choose an export')}</option>{exports.map(f=><option key={f.path} value={f.name}>{f.name}</option>)}</select>
    <button type="button" disabled={!!busy||!file} onClick={()=>void send('render',{action:'render_check',review_revision:view.review_revision,name:file,...(variant&&variant.state!=='broken'?{variant_id:variant.id}:{revision:view.revision})},t('대조를 마쳤어요.','Check finished.'))}>
     {busy==='render'?t('대조 중…','Checking…'):variant?t('선택한 편집안과 대조','Check against alternative'):t('현재 편집본과 대조','Check against this cut')}</button></div>:
    <small>{view.available.render_check?t('서버에 내보낸 컷이 아직 없어요.','No exported cut on the server yet.'):t('이 환경에서는 실행할 수 없어요.','Not available here.')}</small>}
   {checks.map(c=><RenderResult key={c.id} check={c} clips={clips} ko={ko} pick={pick}/>)}
  </details>

  <details><summary>{t('독립 시청자','Independent viewer')} · {view.viewers.length}</summary>
   <small>{t('의도를 모르는 시청자의 관찰을 먼저 저장한 뒤 기획 의도와 비교합니다. AI PD에게 첫인상 검토를 요청할 수 있어요.','Observations are saved before the intent is shown. Ask the AI PD for a first-impression review.')}</small>
   {view.viewers.slice().reverse().map(v=><article key={v.id} className="alt-card">
    <header><button type="button" aria-expanded={detail?.viewer.id===v.id} onClick={()=>void reveal(v.id)}>r{v.revision} · {t('관찰','Observations')} {v.observations}</button>
     <span data-state={v.comparison?.status??'unverified'}>{verdicts[v.comparison?.status??'unverified'][k]}</span></header>
    <small>{({caption_timing:t('자막·컷 시각만 봄','Captions and cut times only'),sampled_media:t('일부 화면·소리','Sampled frames and sound'),watched:t('재생해서 봄','Watched')} as Record<string,string>)[v.basis]}
     {v.isolation==='reported'&&t(' · 독립 여부는 작성자 보고',' · independence self-reported')}{!v.current&&t(' · 이전 편집본',' · earlier cut')}{v.comparison?.outdated&&t(' · 기획이 바뀜',' · plan changed')}</small>
    {detail?.viewer.id===v.id&&<>
     {detail.intent?detail.intent.scenes.map(s=>{
      const row=detail.viewer.comparison?.scenes.find(x=>x.scene===s.scene),ids=row?.observation_ids.length?row.observation_ids:s.nearby??[];
      return <div key={s.scene} className="alt-intent"><p><b>{t('의도','Intent')}</b> {s.intent}</p>
       <p><b>{t('관찰','Seen')}</b> {detail.viewer.observations.filter(o=>ids.includes(o.id)).map(o=>(o.start_ms/1000).toFixed(1)+'s '+o.text).join(' / ')||t('관련 관찰 없음','Nothing observed')}</p>
       <small>{row?.result==='matched'?t('일치','Matched'):row?.result==='differs'?t('다름','Differs'):t('미확인','Unverified')}{row?.note&&' · '+row.note}</small></div>;
     }):<>{detail.viewer.observations.map(o=><p key={o.id}>{(o.start_ms/1000).toFixed(1)}s {o.text}</p>)}<small>{t('비교할 기획 의도가 저장되어 있지 않아요.','No saved plan to compare with.')}</small></>}
    </>}
   </article>)}
  </details>
  <small>{t('모든 단계는 선택 사항이고 결과는 비교용입니다. 경험 후보는 렌더 대조를 통과한 개선 중 최종 승인에서 직접 고른 것만 만들어져요. 미검증은 통과가 아닙니다.','Every step is optional and results are for comparison. Lessons come only from fixes with a passed render check that you pick at final sign-off. Unverified is not a pass.')}</small>
 </section>;
}
