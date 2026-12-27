import {useI18n} from './LocaleContext';

type Rhythm={basis:'unavailable';reason:string}|{basis:'sampled_picture';seconds:number;cuts:number;medianShotSeconds:number;firstCuts:number[];pace:number[]};
export type PlanningSourcesData={
  status:string;priorCount?:number;missing?:string[];query?:string;method?:string;feedbackCount?:number;checkedAt?:number;
  references:{url:string;title:string;purpose?:string;rhythm?:Rhythm}[];
  compared?:{project:string;event:string}[];
};
const time=(s:number)=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
export function PlanningSources({data}:{data?:PlanningSourcesData}){
  const ko=useI18n().locale==='ko';
  if(!data||!Array.isArray(data.references))return null;
  const refs=data.references.filter(r=>r&&typeof r.title==='string'&&typeof r.url==='string'&&/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(r.url));
  const count=refs.filter(r=>r.rhythm?.basis==='sampled_picture').length;
  return <details className="planning-sources">
    <summary>{ko?'기획 근거':'Planning sources'} · {ko?'이전 사례 ':'Prior cases '}{data.priorCount??data.compared?.length??0} · YouTube {refs.length} · {ko?'화면 분석 ':'Analyzed '}{count}</summary>
    {!!data.feedbackCount&&<p>{ko?'현재 프로젝트의 피드백 및 검토 기록':'Feedback and reviews on this project'} · {data.feedbackCount}</p>}
    {data.method&&<p>{ko?'연출 검색어':'Technique query'} · {data.method}</p>}
    <p>{data.query} {count?(ko?'· 초당 8장으로 추정한 화면 전환입니다. 소리와 장면의 의미는 분석하지 않았어요.':'· Visual estimates at 8 fps. No audio or scene interpretation.'):refs.length?(ko?'· 공개 제목과 설명만 확인했어요.':'· Public titles and descriptions only.'):data.status==='off'?(ko?'외부 검색 제외':'External search off'):(ko?'참고 영상 미확인 · 추가 검토가 필요해요.':'No references verified. Further review needed.')}</p>
    {!!refs.length&&data.missing?.includes('technique_search')&&<p>{ko?'편집 기법 자료는 확인하지 못했어요.':'No technique references verified.'}</p>}
    {!!refs.length&&data.missing?.includes('comparable_search')&&<p>{ko?'유사 작품 자료는 확인하지 못했어요.':'No comparable works verified.'}</p>}
    {refs.map(({url,title,purpose,rhythm:r})=><div key={url} className="planning-source">
      <a target="_blank" rel="noreferrer" href={url}>{purpose==='technique_search'?(ko?'연출 조사':'Technique'):(ko?'유사 사례':'Example')} · {title}</a>
      {r?.basis==='sampled_picture'?<>
        <div>{time(r.seconds)} · {ko?'화면 전환 약 '+r.cuts+'회 · 숏 길이 중앙값 '+r.medianShotSeconds+'초':r.cuts+' estimated cuts · median shot '+r.medianShotSeconds+'s'}</div>
        <div>{ko?'초반 → 중반 → 후반 (분당 전환)':'Opening → middle → ending (cuts/min)'} · {r.pace.map(n=>n.toFixed(1)).join(' → ')}</div>
        {r.firstCuts.length>0&&<div>{ko?'전환 지점':'Cut points'} · {r.firstCuts.slice(0,4).map(s=><a key={s} href={url+'&t='+Math.floor(s)+'s'} target="_blank" rel="noreferrer">{s.toFixed(1)}s </a>)}</div>}
      </>:<small>{r?.basis==='unavailable'?(ko?'화면 분석 불가 · 제목과 설명만 확인':'Video unavailable · metadata only'):(ko?'제목과 설명만 확인':'Metadata only')}</small>}
    </div>)}
  </details>;
}
