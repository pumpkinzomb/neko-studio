import {useEffect,useState} from 'react';
import type {Release,Visibility} from './publishApi';
type Reference={id:string;title:string;views:number;excerpt:string;channel:string};
type Research={sample:number;items:Reference[]};
export type Copy={title:string;description:string;headline:string};
export const visibilityName=(v:Visibility,ko:boolean)=>ko?({private:'비공개',unlisted:'일부 공개',public:'전체 공개'})[v]:v;
export function validCopy(v:unknown):v is Copy{
 const c=v as Copy;
 return !!c&&typeof c.title==='string'&&!!c.title.trim()&&[...c.title].length<=100&&
 typeof c.description==='string'&&new TextEncoder().encode(c.description).length<=5000&&
 typeof c.headline==='string'&&c.headline.length<=40&&!/[<>\0]/.test(c.title+c.description+c.headline);
}
export function ReleaseFields({projectId,ko,release,change,headline,setHeadline,video:player,disabled,title,brief,useCopy}:{
 projectId?:string;ko:boolean;release:Release;change:(r:Release)=>void;headline:string;setHeadline:(s:string)=>void;
 video:{readonly current:HTMLVideoElement|null};disabled:boolean;title:string;brief:string;useCopy:(c:Copy)=>void}){
 const [cover,url]=useState(''),[error,fail]=useState(''),[asking,wait]=useState(false);
 const [proposal,suggest]=useState<Copy>();
 const t=(a:string,b:string)=>ko?a:b;
 useEffect(()=>{
  const s=release.cover?URL.createObjectURL(release.cover):'';
  url(s);return ()=>{if(s)URL.revokeObjectURL(s)};
 },[release.cover]);
 const [topic,setTopic]=useState('');
 const [report,setReport]=useState<Research>();
 const [searching,setSearching]=useState(false);
 async function research(){
  if(!topic.trim()||searching)return;
  setSearching(true);fail('');setReport(undefined);suggest(undefined);
  try{
   const r=await fetch('/api/release-research',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({kind:'release',language:ko?'ko':'en',topic:topic.trim()})});
   const data=await r.json();
   if(!r.ok||!data.sample||!data.items?.length)throw Error(data.error);
   setReport(data);
  }catch(e){fail(e instanceof Error&&e.message==='missingTool'?t('서버에 yt-dlp가 필요해요.','Server needs yt-dlp.'):
   t('인기 사례를 확인하지 못했어요. 서버 버전과 검색어를 확인하세요.','No verified examples. Check the server version and keywords.'))}
  finally{setSearching(false)}
 }
 async function ask(){
  if(!confirm(t('현재 제목·기획 요약·설명 앞 400자와 표시된 참고 문안을 연결된 LLM에 보냅니다. 요금이 발생할 수 있어요.','Send current title, brief, first 400 description characters and listed references to your LLM? Charges may apply.')))return;
  wait(true);fail('');suggest(undefined);
  try{
   const references=report?.items.map(({title,views,excerpt})=>({title,views,excerpt}))??[];
   const body=JSON.stringify({kind:'release',consent:true,language:ko?'ko':'en',title,brief:brief.slice(0,900),notes:release.description.slice(0,400),references});
   const r=await fetch('/api/director',{method:'POST',headers:{'Content-Type':'application/json','x-neko-billing':'byok','x-neko-project':projectId||''},body});
   const p=(await r.json()).release;
   if(!r.ok||!validCopy(p))throw Error();
   suggest(p);
  }catch{fail(t('제안을 가져오지 못했어요. LLM 연결을 확인하세요.','Check the configured LLM and try again.'))}finally{wait(false)}
 }
 function capture(){
  const video=player.current;
  if(!video||video.readyState<2)return fail(t('영상을 먼저 재생하고 멈춰 주세요.','Play and pause the video first.'));
  // The player element carries crossOrigin="anonymous" (PublishPanel) so a media-origin source keeps this canvas readable.
  const c=document.createElement('canvas');c.width=1280;c.height=720;
  const ctx=c.getContext('2d');if(!ctx)return;
  const scale=Math.max(1280/video.videoWidth,720/video.videoHeight);
  const w=video.videoWidth*scale,h=video.videoHeight*scale;
  ctx.drawImage(video,(1280-w)/2,(720-h)/2,w,h);
  if(headline.trim()){
   const g=ctx.createLinearGradient(0,470,0,720);g.addColorStop(0,'transparent');g.addColorStop(1,'#000c');
   ctx.fillStyle=g;ctx.fillRect(0,470,1280,250);ctx.fillStyle='#ffdf61';ctx.textAlign='center';
   ctx.font='bold 71px system-ui';ctx.shadowColor='black';ctx.shadowBlur=12;
   ctx.fillText(headline.trim(),640,635,1160);
  }
  let data;
  try{data=c.toDataURL('image/jpeg',.91)}catch{return fail(t('이 영상에서는 썸네일을 캡처할 수 없어요.','Cannot capture a thumbnail from this video.'))}
  const bytes=Uint8Array.from(atob(data.split(',')[1]),x=>x.charCodeAt(0));
  change({...release,cover:new File([bytes],'thumbnail.jpg',{type:'image/jpeg'})});fail('');
 }
 return <fieldset className="release-fields" disabled={disabled}>
  <legend>YouTube</legend>
  <label>{t('AI PD · 유튜브 인기 사례','AI PD · Popular YouTube examples')}
   <input className="publish-input" value={topic} maxLength={100} disabled={asking||searching}
    placeholder={t('예: 팝송 영화 가사 해석 때잉','e.g. cinematic pop lyric edits')}
    onChange={e=>{setTopic(e.target.value);setReport(undefined);suggest(undefined);fail('')}}/></label>
  <small>{t('검색어만 YouTube로 전송해 검색 결과 최대 20개를 조회수순으로 비교해요.','Only keywords go to YouTube. Rank up to 20 results by views.')}</small>
  <div className="publish-row">
   <button type="button" className="publish-button" disabled={asking||searching||!topic.trim()} onClick={research}>
    {searching?t('비교 중…','Comparing…'):t('인기 영상 찾기','Find examples')}</button>
   <button type="button" className="publish-button" disabled={asking||searching||!!topic.trim()&&!report} onClick={ask}>
    {asking?'…':report?t('사례 반영해 제안','Suggest with examples'):t('기획만으로 제안','Suggest from brief')}</button>
  </div>
  {report&&<div className="publish-note" aria-live="polite">
   {ko?report.sample+'개 중 조회수 상위 '+report.items.length+'개':'Top '+report.items.length+' of '+report.sample+' results'}
   {report.items.map(r=><details key={r.id}><summary>{r.title} · {r.views.toLocaleString()}</summary>
    <a href={'https://www.youtube.com/watch?v='+r.id} target="_blank" rel="noreferrer">{r.channel||'YouTube'} ↗</a>
    <p>{r.excerpt}</p></details>)}</div>}
  {proposal&&<div><strong>{proposal.title}</strong><p>{proposal.description}</p><p>{proposal.headline}</p>
   <button type="button" onClick={()=>{useCopy(proposal);suggest(undefined)}}>{t('문안 적용','Use copy')}</button></div>}
  <label>{t('설명','Description')} · {new TextEncoder().encode(release.description).length}/5000 B
   <textarea className="publish-input" rows={5} value={release.description} onChange={e=>change({...release,description:e.target.value})}/></label>
  <label>{t('썸네일 문구 · 프레임 저장 시 반영','Cover text · applied on capture')}
   <input className="publish-input" value={headline} maxLength={40} onChange={e=>setHeadline(e.target.value)}/></label>
  <div className="publish-row"><button type="button" className="publish-button" onClick={capture}>{t('현재 장면으로 썸네일 만들기','Capture frame')}</button>
   <input type="file" aria-label={t('썸네일','Thumbnail')} accept="image/jpeg,image/png" onChange={e=>{const f=e.target.files?.[0];if(f){change({...release,cover:f});fail('')}e.target.value=''}}/></div>
  {cover&&<div><img src={cover} alt={t('선택한 썸네일','Selected thumbnail')}/><button type="button" onClick={()=>change({...release,cover:null})}>{t('제거','Remove')}</button></div>}
  <label>{t('공개 범위','Visibility')}
   <select className="publish-input" value={release.visibility} onChange={e=>change({...release,visibility:e.target.value as Visibility})}>
   {(['private','unlisted','public'] as const).map(v=><option key={v} value={v}>{visibilityName(v,ko)}</option>)}</select></label>
  {error&&<small role="alert">{error}</small>}
 </fieldset>
}
