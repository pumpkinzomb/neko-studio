import type {Channel} from './publishCore';
import {useEffect, useRef, useState} from 'react';
import {getYoutubeRetention, recentChannelVideos, PublishRequestError, type ChannelVideo, type RetentionReport} from './publishApi';

export function ChannelInsights({channel,binding,ko,analytics,onInvalid}:{onInvalid:()=>void;channel:Channel;binding:string;ko:boolean;analytics:boolean}) {
  const [videos,list]=useState<ChannelVideo[]>();
  const [report,show]=useState<RetentionReport>();
  const [busy,wait]=useState(false);
  const [error,fail]=useState('');
  const [selected,select]=useState('');
  // A reply for an account the user has left must not reach the panel.
  const active=useRef(true);
  useEffect(()=>{active.current=true;return ()=>{active.current=false}},[]);
  async function load(id=''){
    if(busy)return;
    wait(true);fail('');show(undefined);select(id);
    try {
      if(!id){list(undefined);const {videos:next}=await recentChannelVideos(channel,binding);if(active.current)list(next);return}
      const day=(ago:number)=>new Date(Date.now()-ago*86400000).toISOString().slice(0,10);
      const data=await getYoutubeRetention(binding,id,day(28),day(1));
      if(!active.current)return;
      if(data.videoId!==id)throw Error();
      show(data);
    } catch(e) {
      if(!active.current)return;
      const changed=e instanceof PublishRequestError && ['connectionChanged','analyticsConsent','expired','http401'].includes(e.code);
      if(changed){list(undefined);select('');onInvalid()}
      if(e instanceof PublishRequestError && e.code==='rateLimited'){
        fail(ko?'조회 한도에 도달했어요. 잠시 후 다시 시도하세요.':'Rate limit reached. Try again later.');
        return;
      }
      fail(changed?(ko?'연결 상태를 다시 확인하세요.':'Check the channel connection.')
        :(ko?'데이터를 가져오지 못했어요. 계정과 권한을 확인한 뒤 다시 시도하세요.':'Check your account and permissions, then retry.'));
    } finally {if(active.current)wait(false)}
  }
  const count=(n:string|null)=>n==null?'—':BigInt(n).toLocaleString(ko?'ko-KR':'en-US');
  const max=Math.max(1,...(report?.segments??[]).map(s=>s.audienceWatchRatio));
  return <div className="channel-insights" aria-busy={busy}>
    <button type="button" className={'publish-button'+(videos?'':' is-primary')} disabled={busy} onClick={()=>void load()}>
      {busy?(ko?'불러오는 중…':'Loading…'):videos?(ko?'목록 새로고침':'Refresh videos'):(ko?'최근 영상 실적 보기':'View recent videos')}
    </button>
    {videos?.some(v=>v.views===null||v.shares===null)&&channel==='instagram'&&
      <p>{ko?'일부 실적이 제공되지 않았어요. 인사이트 권한 또는 게시물 유형을 확인하세요.':'Some metrics are missing. Check Insights access and media type.'}</p>}
    {videos && (videos.length===0?<p>{ko?'표시할 영상이 없어요.':'No videos to display.'}</p>:<>
      <p>{ko?'최근 업로드 · 누적 수치 · — 미제공':'Recent uploads · Lifetime totals · — unavailable'}</p>
      {videos.map(v=><div key={v.id} className="channel-video">
        <strong>{v.title||(ko?'제목 없는 영상':'Untitled video')}</strong>
        <dl className="channel-metrics">
          <div><dt>{ko?'조회수':'Views'}</dt><dd>{count(v.views)}</dd></div>
          <div><dt>{ko?'좋아요':'Likes'}</dt><dd>{count(v.likes)}</dd></div>
          <div><dt>{ko?'댓글':'Comments'}</dt><dd>{count(v.comments)}</dd></div>
          {v.shares!==undefined&&<div><dt>{ko?'공유':'Shares'}</dt><dd>{count(v.shares)}</dd></div>}
        </dl>
        {channel==='youtube'&&analytics&&<button type="button" className="publish-button" disabled={busy}
          onClick={()=>void load(v.id)}>{ko?'28일 시청 유지율':'28-day retention'}</button>}
        {report?.videoId===v.id&&<>
          <div>{report.startDate} – {report.endDate}</div>
          {report.status==='noData'?<p>{ko?'이 기간에 제공된 데이터가 없어요.':'No data for this period.'}</p>:<>
            {report.cut&&<p>{report.cut.project} · v{report.cut.revision} · {ko?'구간별 수치에서 해당 컷을 확인하세요. 시청 비율만으로 편집의 효과를 판단할 수 없어요.':'See matching cuts in segment values. Watch ratios alone do not establish cause.'}</p>}
            <svg viewBox="0 0 400 88" role="img" aria-label={ko?'영상 진행률별 시청 비율':'Watch ratio by playback position'}>
              <line x1="0" x2="400" y1={82-76/max} y2={82-76/max} stroke="currentColor" strokeDasharray="4 4"/>
              {report.segments.map(s=><rect key={s.bin} x={(s.bin-1)*4} width="3" y={82-76*s.audienceWatchRatio/max}
                height={Math.max(1,76*s.audienceWatchRatio/max)} fill="var(--blue)">
                <title>{s.bin}% · {(s.audienceWatchRatio*100).toFixed(1)}%</title></rect>)}
            </svg>
            <div>{ko?'시작 → 끝 · 점선 100% · 빈칸은 미제공':'Start → end · Dashed line 100% · Gaps unavailable'}</div>
            <details><summary>{ko?'구간별 수치':'Segment values'}</summary>
              {report.segments.map((s,i)=><div key={s.bin}>{s.bin-1}–{s.bin}% : {(s.audienceWatchRatio*100).toFixed(1)}% {report.cut?.segments[i]?.map(n=><small key={n}> · {ko?'컷':'Cut'} {n}</small>)}</div>)}
            </details>
          </>}
        </>}
        {selected===v.id&&error&&<div className="publish-error" role="alert">{error}</div>}
      </div>)}
    </>)}
    {!selected&&error&&<div className="publish-error" role="alert">{error}</div>}
  </div>;
}
