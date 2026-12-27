import {useEffect,useState,useRef} from 'react';
import {getAgentConfig} from './api';
import type {PromptTarget} from './shotPlan';
import type {AgentConfig,ModelChoice} from './types';
import {choiceProblem,compatible,connectionLabel,overrides,problemText,serviceOf} from './connections';
import {ModelPicker} from './ModelPicker';
import './connections.css';
import {initPreviewVolume} from './previewVolume';
import {supportsMotionReferences} from './direction/references';
import {shotModel} from '../shot-models.mjs';
import {TakeReview,TakeStats,takeGroups,takeLabel,type Version,type Review} from './TakeReview';
type Job={kind?:string;token:string;status:string;provider:string;duration:number;ratio:string;shot:string;file?:string};
type Ticket={ticket:string;model:string;host:string;resolution:string;ratio:string;duration:number;audio:boolean;revision:number};
type Props={session:string;shot?:string;provider:PromptTarget;prompt:string;duration:number;blocked:boolean;ko:boolean;entryFocus?:boolean;referenceVersion?:number;referencesReady:boolean;inputVersion:number;inputsCurrent:()=>boolean;verifyTarget:()=>Promise<boolean>;onRecheckReferences:()=>void;references:import('./direction/references').ResolvedReference[]};
export function ShotMotion(props:Props){
 return <ProjectMotion key={props.session} {...props}/>;
}
function ProjectMotion({session,shot,provider,prompt,duration,blocked,ko,references,entryFocus,referenceVersion,referencesReady,inputVersion,inputsCurrent,verifyTarget,onRecheckReferences}:Props){
 const t=(k:string,e:string)=>ko?k:e;
 const [filter,findUses]=useState('');
 const [reviewError,setReviewError]=useState('');
 const [versions,listVersions]=useState<Version[]>();
 const [review,reviewImage]=useState<{ticket:string;model:string;connectionName?:string;maximum:number;revision:number}>();
 const [ratio,aspect]=useState('16:9'),[audio,sound]=useState(true);
 const [ticket,prepare]=useState<Ticket>(),[job,record]=useState<Job>(),[error,fail]=useState('');
 const [busy,wait]=useState(false),lock=useRef(false);
 const [statusReady,setStatusReady]=useState(false);
 const [check,recheck]=useState(0);
 const [endpoint,routeTo]=useState('');
 const [config,setConfig]=useState<AgentConfig>();
 // One keyframe request only. The saved default never changes here.
 const [frameModel,chooseFrameModel]=useState<ModelChoice>();
 const [keyState,keyStatus]=useState<'checking'|'missing'|'ready'|'offline'>('checking');
 useEffect(()=>{
   if(!session)return;
   let current=true;
   keyStatus('checking');
   getAgentConfig().then(config=>{
     if(!current)return;
     setConfig(config);
     routeTo(config.motion?.seedance?.endpoint??'');
     keyStatus(config.motion?.[provider]?.configured===true?'ready':config.motion?.[provider]?.configured===false?'missing':'offline');
   }).catch(()=>{if(current)keyStatus('offline')});
   const refresh=()=>recheck(x=>x+1);
   window.addEventListener('focus',refresh);
   return ()=>{current=false;window.removeEventListener('focus',refresh)};
 },[session,provider,check]);
 const refs=references.map(r=>({path:r.path,kind:r.asset?.kind,note:r.asset?.note}));
 const linked=refs.length>0;
 const supported=supportsMotionReferences(references);
 const scene=JSON.stringify([session,shot,provider,prompt,ratio,refs]);
 const [history,update]=useState<{scene:string;paths:string[];selected?:string}>();
 const [compare,pair]=useState('');
 const paths=history?.scene===scene?history.paths:[];
 const frame=history?.scene===scene?history.selected:undefined;
 const inputs=JSON.stringify([scene,duration,audio,frame,supported,inputVersion,referenceVersion,referencesReady,blocked,frameModel]);
 const [approval,setApproval]=useState({inputs,revision:0});
 const revision=approval.inputs===inputs?approval.revision:approval.revision+1;
 if(approval.inputs!==inputs)setApproval({inputs,revision});
 const ready = referencesReady && statusReady && !blocked && !job?.status.match(/^(pending|uncertain)$/);
 const latest=useRef({revision,ready,inputsCurrent});
 latest.current={revision,ready,inputsCurrent};
 const mounted=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const frameDefault=config?.defaults?.image,frameChoice=frameModel??frameDefault;
 const frameLinks=config?compatible(config,'image',true):[];
 const frameProblem=config&&frameChoice?choiceProblem(config,'image',frameChoice,true):undefined;
 const frameLink=config?.connections?.find(c=>c.id===frameChoice?.connectionId);
 const readyFrame=!linked||!!(supported&&frame);
 const src=(path:string)=>'/api/artifact?session='+encodeURIComponent(session)+'&path='+encodeURIComponent(path);
 const quote=ticket?.revision===revision?ticket:undefined;
 const {name,max}=shotModel(provider,endpoint);
 const valid=duration>=4&&duration<=max&&Number.isInteger(duration);
 const pending=job?.status==='pending',uncertain=job?.status==='uncertain';
 async function call(action:string,restore?:string,draft?:Review){
   if(lock.current||!session)return;
   const paid=action==='frame'||action==='submit';
   const requested=paid||action==='reviewFrame'||action==='prepare';
   if(paid&&(action==='submit'?!quote:review?.revision!==revision))return;
   if(requested&&(!ready||!supported||!inputsCurrent())){
     prepare(undefined);reviewImage(undefined);
     fail(t('참조 또는 샷 상태를 다시 확인하세요.','Recheck the shot and its references.'));
     return;
   }
   lock.current=true;wait(true);
   if(action!=='reviewTake')fail('');
   if(action==='reviewTake'||action==='history')setReviewError('');
   try{
     if(paid){
       const verified=await verifyTarget();
       if(!mounted.current||!verified||!latest.current.ready||latest.current.revision!==revision||!latest.current.inputsCurrent()){
         prepare(undefined);reviewImage(undefined);
         if(mounted.current)fail(t('샷 또는 참조가 변경되었거나 확인할 수 없습니다. 새로 검토하세요.','Shot or references changed or could not be verified. Review again.'));
         return;
       }
     }
     const imageSelection=action==='frame'||action==='reviewFrame'?overrides(config,{image:frameModel},['image'])?.image:undefined;
     const data=action==='reviewTake'?{token:restore,...draft}:['prepare','frame','frames','reviewFrame'].includes(action)?{provider,prompt,duration,ratio,audio,shot,referenceVersion:shot&&action!=='frames'?referenceVersion:undefined,references:refs,frame,imageSelection,ticket:action==='frame'?review?.ticket:undefined,confirmed:action==='frame'}:action==='submit'?{ticket:quote?.ticket,confirmed:true}:{token:job?.token,acknowledge:action==='dismiss'};
     const res=await fetch('/api/motion',{method:'POST',headers:{'Content-Type':'application/json','x-neko-billing':'byok'},body:JSON.stringify({session,action,...data})});
     if(!res.headers.get('content-type')?.includes('application/json'))throw Error('restart');
     const result=await res.json();
     if(!res.ok)throw Error(result.error);
     if(action==='reviewTake'){
       listVersions(rows=>rows?.map(v=>v.token===restore?{...v,review:result.review}:v));
       return;
     }
     if(action==='history'){listVersions(result.versions);return}
     if((action==='reviewFrame'||action==='prepare')&&(!mounted.current||latest.current.revision!==revision||!latest.current.inputsCurrent()))return;
     if(action==='reviewFrame'){reviewImage({...result,revision});prepare(undefined);return}
     if(action==='frame'){chooseFrameModel(undefined);reviewImage(undefined);listVersions(undefined);if(result.job){record(result.job);return}}
     if(action==='frame'||action==='frames'){
       const list:string[]=action==='frames'?result.frames:[...new Set([result.frame,...paths])];
       if(restore&&!list.includes(restore)){fail(t('현재 샷 설정이나 소재가 달라 이 시안은 미리보기만 가능해요.','This version does not match the current inputs.'));return}
       update({scene,paths:list,selected:restore?restore:action==='frame'?result.frame:list.includes(frame??'')?frame:undefined});
       if(!list.length)fail(t('이 설정의 저장된 시안이 없어요.','No saved frames for this setup.'));
       prepare(undefined);
     }else if(action==='prepare'){reviewImage(undefined);prepare({...result,revision})}
     else{record(result.job??undefined);prepare(undefined);if(action==='status')setStatusReady(true)}
   }catch(e){
     if(action==='status'||paid)setStatusReady(false);
     if(paid){prepare(undefined);reviewImage(undefined)}
     const reason=e instanceof Error?e.message:'';
     if(action==='reviewTake'){
       setReviewError(t('저장을 확인할 수 없어요. 이유를 복사한 뒤 이력을 새로고침해 주세요.','Save unconfirmed. Copy your note and refresh history.'));
       return;
     }
     if(reason==='stale'){prepare(undefined);reviewImage(undefined);onRecheckReferences()}
     if(reason==='missing_key'||reason==='changed_key')recheck(x=>x+1);
     const errors:Record<string,string>={
       capabilities:t('이미지 모델의 참조 지원 정보를 확인할 수 없어 전송하지 않았어요.','Could not verify reference support. Nothing sent.'),
       reference_limit:t('선택한 이미지 모델의 참조 한도를 초과했어요.','Too many references for this image model.'),
       reference:t('참조 파일이나 시안이 변경됐어요. 연결과 이미지 크기(각 7MB 이하)를 확인하세요.','Check references and keyframe. Images must be at most 7 MB each.'),
       image_config:t('설정에서 OpenRouter 이미지 모델과 키를 확인하세요.','Check the OpenRouter image model and key.'),
       missing_key:t('설정 → AI 연결에서 해당 키를 저장하세요.','Add the matching key under Settings → AI connections.'),
       changed_key:t('작업에 사용한 키를 확인하세요.','Check the original provider key.'),
       invalid:t('길이와 프롬프트를 확인하세요.','Check duration and prompt.'),
       restart:t('생성 기능을 사용하려면 서버를 다시 시작하세요.','Restart Studio to enable generation.'),
       busy:t('처리 중입니다. 상태를 다시 확인하세요.','Busy. Check status again.'),
       stale:t('확인이 만료됐어요. 상태를 확인하세요.','Confirmation expired. Check status.'),
       media_host:t('예상하지 못한 다운로드 주소입니다. 재생성하지 마세요.','Unrecognized result host. Do not resubmit.'),
     };
     fail(errors[reason]??t('상태 확인이 필요합니다. 중복 제출하지 마세요.','Check status before retrying. Do not submit twice.'));
   }finally{lock.current=false;wait(false)}
 }
 useEffect(()=>{if(session)void call('status')},[session]);
 useEffect(()=>{
   if(!pending||busy||error)return;
   const timer=setTimeout(()=>void call('poll'),10000);
   return()=>clearTimeout(timer);
 },[pending,job,busy,error]);
 if(!session)return <small>{t('프로젝트를 먼저 열어 주세요.','Open a project to generate video.')}</small>;
 const visible=versions?.filter(v=>filter?v.references?.some(r=>r.path===filter):v.shot===(shot||'draft'));
 return <section className="motion-box" tabIndex={entryFocus?-1:undefined} aria-label={t('샷 영상 생성','Generate shot')}>
   <strong>{t('샷 영상 생성','Generate shot')} · {name}</strong>
   <div><select aria-label={t('화면비','Aspect ratio')} value={ratio} onChange={e=>aspect(e.target.value)}>{['16:9','9:16','1:1'].map(r=><option key={r}>{r}</option>)}</select>
   <label><input type="checkbox" checked={audio} onChange={e=>sound(e.target.checked)}/>{t('생성 음향','Generated audio')}</label></div>
   <small>{duration}s · {!referencesReady?t('참조 확인 필요','References need verification'):!linked?t('텍스트만 전송','Text only'):t('참조 '+refs.length+'장 → 키프레임 → 영상',refs.length+' references → Keyframe → Video')}</small>
   {!referencesReady&&<div><small role="status">{t('참조 상태를 확인할 수 없어 생성 승인이 잠겼습니다.','Generation approval is blocked until references can be verified.')}</small>
    <button type="button" className="planner-button" onClick={onRecheckReferences}>{t('참조 다시 확인','Recheck references')}</button></div>}
   {linked&&(!supported?<small role="status">{t('PNG·JPEG·WebP 참조 연결을 확인하세요.','Check linked PNG, JPEG or WebP files.')}</small>:<>
    <div>{references.map(r=><img key={r.path} src={r.thumbnail||src(r.path)} alt={r.name} title={r.path} width={52} height={42} style={{objectFit:'contain'}}/>)}</div>
    {!!config?.connections&&<div className="frame-model">
      <label htmlFor="frame-model">{t('시안 모델','Keyframe model')}</label>
      {frameLinks.length?<ModelPicker id="frame-model" role="image" mode="request" openRouterOnly label={t('시안 모델','Keyframe model')} config={config} value={frameChoice} onChange={chooseFrameModel} disabled={busy} ko={ko}
        emptyLabel={frameDefault?undefined:config.models.image.current}/>
        :<small>{t('설정 → AI 연결에서 이미지용 OpenRouter 연결을 추가하세요.','Add an OpenRouter connection for images under Settings → AI connections.')}</small>}
      {frameModel&&<button type="button" className="planner-button" disabled={busy} onClick={()=>chooseFrameModel(undefined)}>{t('기본값으로','Use default')}</button>}
      {frameProblem&&<small role="alert">{frameProblem==='role'&&frameLink&&serviceOf(frameLink.base_url)!=='openrouter'?t('키프레임은 OpenRouter 연결로만 만들 수 있어요. 모델을 변경하세요.','Keyframes need an OpenRouter connection. Change the model.'):problemText(frameProblem,ko)}</small>}
    </div>}
    <div>
      <button type="button" className="planner-button" disabled={busy||!ready||!!frameProblem}
       onClick={()=>void call('reviewFrame')}>{t('키프레임 요청 검토','Review keyframe')}</button>
      {review?.revision===revision&&<><small>{frameLink?connectionLabel(frameLink,config?.connections):review.connectionName||'OpenRouter'} · {review.model} · {refs.length}/{review.maximum} · {t('샷 설명과 연결 이미지를 전송합니다. 비용 미확정.','Sends prompt and images. Price unknown.')}</small>
        <button type="button" className="planner-button is-primary" disabled={busy||!ready} onClick={()=>void call('frame')}>{t('유료 시안 1장 승인','Approve one paid still')}</button></>}
      <button type="button" className="planner-button" disabled={busy||pending||uncertain} onClick={()=>void call('frames')}>{t('저장된 시안 보기','Load saved frames')}</button>
    </div>
    {!!paths.length&&<div>{paths.map((path,i)=><button key={path} type="button" disabled={busy} className="planner-button" aria-pressed={path===frame} onClick={()=>{update({scene,paths,selected:path});prepare(undefined)}}>
     <img width={88} height={56} style={{objectFit:'contain'}} src={src(path)} alt={t('시안 ','Frame ')+(i+1)}/>{path===frame?'✓':''}
    </button>)}</div>}
    {frame&&<>
     {paths.length>1&&<select aria-label={t('시안 비교','Compare frames')} value={paths.includes(compare)&&compare!==frame?compare:''} onChange={e=>pair(e.target.value)}>
       <option value="">{t('선택한 시안만 보기','Selected frame only')}</option>
       {paths.map((path,i)=>path!==frame&&<option value={path} key={path}>{t('비교 대상: 시안 '+(i+1),'Compare with frame '+(i+1))}</option>)}
     </select>}
     <div className="shot-frame-pair">
       <img src={src(frame)} alt={t('영상 시작 프레임','Video start frame')}/>
       {paths.includes(compare)&&compare!==frame&&<img src={src(compare)} alt={t('비교용 시안','Comparison frame')}/>}
     </div>
     <small>{t('✓ 선택한 시안 '+(paths.indexOf(frame)+1)+'만 영상의 첫 프레임으로 전송됩니다.','✓ Only frame '+(paths.indexOf(frame)+1)+' is sent as the first frame.')}</small></>}
   </>)}
   {!valid&&<small>{t('샷 길이를 조정하세요','Adjust shot duration')}: 4–{max}s</small>}
   {job&&job.status!=='archived'&&!(job.kind==='frame'&&job.status==='ready')&&<div className="motion-result">
    <small>{t('프로젝트 최근 작업','Latest project job')} · {job.provider} · {job.kind==='frame'?'Image':job.duration+'s'} · {job.ratio}</small>
    {pending&&<span>{t('생성 중 · 10초 간격 확인','Pending · checking every 10s')}</span>}
    {job.status==='ready'&&job.file&&<><video src={'/api/artifact?session='+encodeURIComponent(session)+'&path='+encodeURIComponent(job.file)} controls playsInline preload="metadata" onLoadStart={initPreviewVolume}/><small>{t('미디어 빈 → AI 생성','Media bin → AI generated')} · {job.file.split('/').pop()}</small></>}
    {job.status==='failed'&&<small>{t('생성 실패 · 제공자 콘솔에서 확인하세요.','Failed. Check provider console.')}</small>}
    {uncertain&&<><small>{t('접수 여부 불명 · 제공사에서 과금과 작업을 확인하세요.','Submission uncertain. Check jobs and billing with provider.')}</small>
      <button type="button" className="planner-button" disabled={busy} onClick={()=>{if(confirm(t('제공사에서 확인했나요? 보류 표시만 해제하며 작업을 취소하지 않아요.','Checked with provider? Clear warning only; does not cancel the job.')))void call('dismiss')}}>{t('확인 후 보류 해제','Acknowledge')}</button></>}
   </div>}
   <details onToggle={e=>{if(e.target===e.currentTarget&&e.currentTarget.open&&!busy)void call('history')}}>
     <summary>{t('생성 이력 · 소재 사용처','Versions & asset usage')}</summary>
     <div style={{display:'grid',minWidth:0,gap:8}}>
      <button className="planner-button" type="button" disabled={busy} onClick={()=>void call('history')}>{t('이력 새로고침','Refresh history')}</button>
      {reviewError&&<small role="alert">{reviewError}</small>}
      <select style={{maxWidth:'100%'}} aria-label={t('소재로 필터','Filter by asset')} value={filter} onChange={e=>findUses(e.target.value)}>
        <option value="">{t('현재 샷의 모든 버전','All versions of this shot')}</option>
        {[...new Set(versions?.flatMap(v=>v.references?.map(r=>r.path)??[]))].map(p=><option key={p} value={p}>{p}</option>)}
      </select>
      {visible?.length===0&&<small>{t('기록된 버전이 없어요.','No recorded versions.')}</small>}
      {!!visible?.length&&<small>{t('표시된 이력에서 샷·종류·모델·프롬프트가 같은 시도를 묶었어요. 실제 참조·시드는 다를 수 있어요. 평가는 본편에 반영되지 않아요.','Visible attempts grouped by shot, type, model and prompt. References and seeds may differ. Reviews do not change the cut.')}</small>}
      {takeGroups(visible??[]).map(rows=>
       <div key={rows[0].token} style={{display:'grid',gap:6,minWidth:0,overflowWrap:'anywhere',borderTop:'1px solid var(--line)',paddingTop:8}}>
       <strong>{rows[0].shot} · {rows[0].kind} · {rows[0].model}</strong>
       {rows[0].prompt&&<div style={{whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{rows[0].prompt}</div>}
       <TakeStats rows={rows} t={t}/>
       {rows.map(v=>
       <details key={v.token}>
        <summary>{new Date(v.created).toLocaleString()} · {v.status} · {takeLabel(v,t)}</summary>
        <small style={{display:'block'}}>{v.cost==null?t('비용 미확인','Cost unknown'):'$'+v.cost} {v.usage!=null&&(' · '+v.usage+' tokens')}</small>
        {v.file&&(v.kind==='frame'?<img loading="lazy" style={{maxWidth:'100%'}} src={src(v.file)} alt={v.shot}/>:<video controls preload="none" src={src(v.file)} onLoadStart={initPreviewVolume}/>)}
        {v.kind==='frame'&&v.file&&v.shot===(shot||'draft')&&linked&&<button type="button" className="planner-button" disabled={busy||pending||uncertain} onClick={()=>void call('frames',v.file)}>{t('이 시안 다시 선택','Restore this frame')}</button>}
        <pre style={{margin:'6px 0'}}>{v.prompt}</pre>
        {v.references?.map(r=><div key={r.path}><small>{r.path}</small></div>)}
        {v.review&&<TakeReview key={v.review.revision} review={v.review} t={t} busy={busy} save={draft=>void call('reviewTake',v.token,draft)}/>}
       </details>)}
       </div>)}
     </div>
   </details>
   {error&&<small role="alert">{error}</small>}
   {(error||pending)&&<button type="button" className="planner-button" disabled={busy} onClick={()=>void call(pending?'poll':'status')}>{t('상태 확인','Check status')}</button>}
   {!pending&&!uncertain&&keyState!=='ready'&&<div>
    <small role="status">{keyState==='checking'?t('생성 키 확인 중…','Checking key…'):keyState==='missing'?
      t('전용 키가 없습니다. 설정 → 샷 영상 생성에서 연결하세요. 로컬 편집과 출력은 그대로 가능합니다.','No provider key. Connect in Settings → Shot generation. Local editing and export still work.'):
      t('키 설정을 확인하지 못했어요.','Could not check key settings.')}</small>
    {keyState!=='checking'&&<button type="button" className="planner-button" onClick={()=>recheck(x=>x+1)}>{t('다시 확인','Recheck')}</button>}
   </div>}
   {!pending&&!uncertain&&keyState==='ready'&&!quote&&<button type="button" className="planner-button" disabled={!ready||!valid||busy||!readyFrame} onClick={()=>void call('prepare')}>{t('요청 검토 · 무료','Review request · free')}</button>}
   {quote&&keyState==='ready'&&!pending&&!uncertain&&<><small>{quote.host} · {quote.model} · {quote.resolution} · {quote.ratio==='adaptive'?t('첫 프레임 비율 그대로 (adaptive)','First frame’s ratio (adaptive)'):quote.ratio} · {quote.duration}s · {quote.audio?t('음향 포함','With audio'):t('무음','Silent')}</small>
    <pre>{prompt}</pre><strong>{t('비용 미확정 · 개인 API 키로 제공사가 직접 과금합니다.','Price unknown · provider bills your API key directly.')}</strong>
    <button type="button" className="planner-button is-primary" disabled={busy||!ready||!readyFrame} onClick={()=>void call('submit')}>{t('유료 생성 1건 승인','Approve 1 paid generation')}</button>
    <button type="button" disabled={busy} className="planner-button" onClick={()=>prepare(undefined)}>{t('취소','Cancel')}</button></>}
 </section>
}
