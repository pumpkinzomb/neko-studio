import {useEffect,useState,useRef} from 'react';
import {getAgentConfig} from './api';
import type {PromptTarget} from './shotPlan';
import {initPreviewVolume} from './previewVolume';
type Job={token:string;status:string;provider:string;duration:number;ratio:string;shot:string;file?:string};
type Ticket={ticket:string;model:string;host:string;resolution:string;signature:string};
type Props={session:string;shot?:string;provider:PromptTarget;prompt:string;duration:number;blocked:boolean;ko:boolean;references:boolean};
export function ShotMotion({session,shot,provider,prompt,duration,blocked,ko,references}:Props){
 const t=(k:string,e:string)=>ko?k:e;
 const [ratio,aspect]=useState('16:9'),[audio,sound]=useState(true);
 const [ticket,prepare]=useState<Ticket>(),[job,record]=useState<Job>(),[error,fail]=useState('');
 const [busy,wait]=useState(false),lock=useRef(false);
 const [check,recheck]=useState(0);
 const [keyState,keyStatus]=useState<'checking'|'missing'|'ready'|'offline'>('checking');
 useEffect(()=>{
   if(!session)return;
   let current=true;
   keyStatus('checking');
   getAgentConfig().then(config=>{
     if(current)keyStatus(config.motion?.[provider]?.configured===true?'ready':config.motion?.[provider]?.configured===false?'missing':'offline');
   }).catch(()=>{if(current)keyStatus('offline')});
   const refresh=()=>recheck(x=>x+1);
   window.addEventListener('focus',refresh);
   return ()=>{current=false;window.removeEventListener('focus',refresh)};
 },[session,provider,check]);
 const signature=JSON.stringify([session,shot,provider,prompt,duration,ratio,audio]);
 const quote=ticket?.signature===signature?ticket:undefined;
 const max=provider==='magi'?30:15;
 const valid=duration>=4&&duration<=max&&Number.isInteger(duration);
 const pending=job?.status==='pending',uncertain=job?.status==='uncertain';
 async function call(action:string){
   if(lock.current||!session)return;
   lock.current=true;wait(true);fail('');
   try{
     const data=action==='prepare'?{provider,prompt,duration,ratio,audio,shot}:action==='submit'?{ticket:quote?.ticket,confirmed:true}:{token:job?.token,acknowledge:action==='dismiss'};
     const res=await fetch('/api/motion',{method:'POST',headers:{'Content-Type':'application/json','x-neko-billing':'byok'},body:JSON.stringify({session,action,...data})});
     if(!res.headers.get('content-type')?.includes('application/json'))throw Error('restart');
     const result=await res.json();
     if(!res.ok)throw Error(result.error);
     if(action==='prepare')prepare({...result,signature});
     else{record(result.job??undefined);prepare(undefined)}
   }catch(e){
     if(action==='submit')prepare(undefined);
     const reason=e instanceof Error?e.message:'';
     if(reason==='missing_key'||reason==='changed_key')recheck(x=>x+1);
     const errors:Record<string,string>={
       missing_key:t('설정 → 샷 영상 생성에서 해당 키를 저장하세요.','Add the matching key under Settings → Shot generation.'),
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
 return <section className="motion-box">
   <strong>{t('샷 영상 생성','Generate shot')} · {provider==='magi'?'MAGI-2':'Seedance 2.0'}</strong>
   <div><select aria-label={t('화면비','Aspect ratio')} value={ratio} onChange={e=>aspect(e.target.value)}>{['16:9','9:16','1:1'].map(r=><option key={r}>{r}</option>)}</select>
   <label><input type="checkbox" checked={audio} onChange={e=>sound(e.target.checked)}/>{t('생성 음향','Generated audio')}</label></div>
   <small>{duration}s · {t('텍스트만 전송 · 참고 이미지는 첨부하지 않아요.','Text only · no reference files sent.')}</small>
   {references&&<small>{t('복사용 이미지 목록은 전송에서 제외됩니다.','Reference list omitted from generation.')}</small>}
   {!valid&&<small>{t('샷 길이를 조정하세요','Adjust shot duration')}: 4–{max}s</small>}
   {job&&job.status!=='archived'&&<div className="motion-result">
    <small>{t('프로젝트 최근 작업','Latest project job')} · {job.provider} · {job.duration}s · {job.ratio}</small>
    {pending&&<span>{t('생성 중 · 10초 간격 확인','Pending · checking every 10s')}</span>}
    {job.status==='ready'&&job.file&&<><video src={'/api/artifact?session='+encodeURIComponent(session)+'&path='+encodeURIComponent(job.file)} controls playsInline preload="metadata" onLoadStart={initPreviewVolume}/><small>{t('미디어 빈 → AI 생성','Media bin → AI generated')} · {job.file.split('/').pop()}</small></>}
    {job.status==='failed'&&<small>{t('생성 실패 · 제공자 콘솔에서 확인하세요.','Failed. Check provider console.')}</small>}
    {uncertain&&<><small>{t('접수 여부 불명 · 제공사에서 과금과 작업을 확인하세요.','Submission uncertain. Check jobs and billing with provider.')}</small>
      <button type="button" className="planner-button" disabled={busy} onClick={()=>{if(confirm(t('제공사에서 확인했나요? 보류 표시만 해제하며 작업을 취소하지 않아요.','Checked with provider? Clear warning only; does not cancel the job.')))void call('dismiss')}}>{t('확인 후 보류 해제','Acknowledge')}</button></>}
   </div>}
   {error&&<small role="alert">{error}</small>}
   {(error||pending)&&<button type="button" className="planner-button" disabled={busy} onClick={()=>void call(pending?'poll':'status')}>{t('상태 확인','Check status')}</button>}
   {!pending&&!uncertain&&keyState!=='ready'&&<div>
    <small role="status">{keyState==='checking'?t('생성 키 확인 중…','Checking key…'):keyState==='missing'?
      t('전용 키가 없습니다. 설정 → 샷 영상 생성에서 연결하세요. 로컬 편집과 출력은 그대로 가능합니다.','No provider key. Connect in Settings → Shot generation. Local editing and export still work.'):
      t('키 설정을 확인하지 못했어요.','Could not check key settings.')}</small>
    {keyState!=='checking'&&<button type="button" className="planner-button" onClick={()=>recheck(x=>x+1)}>{t('다시 확인','Recheck')}</button>}
   </div>}
   {!pending&&!uncertain&&keyState==='ready'&&!quote&&<button type="button" className="planner-button" disabled={blocked||!valid||busy} onClick={()=>void call('prepare')}>{t('요청 검토 · 무료','Review request · free')}</button>}
   {quote&&keyState==='ready'&&!pending&&!uncertain&&<><small>{quote.host} · {quote.model} · {quote.resolution} · {ratio} · {duration}s</small>
    <pre>{prompt}</pre><strong>{t('비용 미확정 · 개인 API 키로 제공사가 직접 과금합니다.','Price unknown · provider bills your API key directly.')}</strong>
    <button type="button" className="planner-button is-primary" disabled={busy||blocked} onClick={()=>void call('submit')}>{t('유료 생성 1건 승인','Approve 1 paid generation')}</button>
    <button type="button" disabled={busy} className="planner-button" onClick={()=>prepare(undefined)}>{t('취소','Cancel')}</button></>}
 </section>
}
