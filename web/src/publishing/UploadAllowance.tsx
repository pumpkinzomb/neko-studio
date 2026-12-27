import {useEffect,useState} from 'react';
import type {ChannelStatus} from './publishCore';

export function UploadAllowance({quota,ko,refresh}:{quota:NonNullable<ChannelStatus['quota']>;ko:boolean;refresh:()=>void}){
 useEffect(()=>{
   if(quota.remaining)return;
   const timer=window.setInterval(refresh,60000);
   return ()=>window.clearInterval(timer);
 },[quota.remaining,refresh]);
 return <div className="yt-allowance" role="status">
  {'unavailable' in quota?<span>{ko?'업로드 한도를 확인할 수 없어요.':'Upload allowance unavailable.'}</span>:<>
   <strong>{ko?'오늘 직접 업로드 가능':'Direct uploads left today'} · {quota.remaining}</strong>
   <small>{ko?'공용':'Shared'} {quota.used}/{quota.limit}
    {quota.personal<quota.limit&&<> · {ko?'내 Studio 계정':'My Studio account'} {quota.mine}/{quota.personal}</>}</small>
   <small>{ko?'Studio 요청 기준 추정치 · 미국 서부 자정 초기화':'Estimated from Studio requests · resets at midnight Pacific'}</small>
  </>}
  <button type="button" className="publish-button" onClick={refresh}>{ko?'새로고침':'Refresh'}</button>
 </div>;
}

function save(blob:Blob,name:string){
 const a=document.createElement('a');
 a.href=URL.createObjectURL(blob);a.download=name;
 document.body.append(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

export function ManualYoutube({ko,file,title,description,cover,blocked}:{
 ko:boolean;file:File|null;title:string;description:string;cover:File|null;blocked:boolean
}){
 const [opened,set]=useState(false);
 return <details className="yt-manual" open={blocked||opened} onToggle={e=>{if(!blocked)set(e.currentTarget.open)}}>
  <summary>{ko?'YouTube Studio에서 직접 올리기':'Upload manually in YouTube Studio'}</summary>
  <p>{ko?'파일과 문구를 저장한 뒤 직접 업로드하세요. 자동 전송되지 않아요.':'Save the files and upload them yourself. Nothing is sent automatically.'}</p>
  <div className="publish-row">
   {file&&<button type="button" className="publish-button" onClick={()=>save(file,file.name)}>MP4 ↓</button>}
   {cover&&<button type="button" className="publish-button" onClick={()=>save(cover,cover.name)}>{ko?'썸네일':'Thumbnail'} ↓</button>}
   <button type="button" className="publish-button" disabled={!title&&!description}
    onClick={()=>save(new Blob([title+'\n\n'+description],{type:'text/plain;charset=utf-8'}),'youtube.txt')}>{ko?'제목 · 설명':'Title · description'} ↓</button>
   <a href="https://studio.youtube.com/" target="_blank" rel="noopener noreferrer">YouTube Studio ↗</a>
  </div>
 </details>;
}
