import {useEffect,useRef,useState} from 'react';
import {useI18n} from './LocaleContext';
import './trendScout.css';

type Article={title:string;source:string;url:string;at:number};
type Report={total:number;outlets:number;checkedAt:number;items:Article[];signals:{word:string;count:number;examples:Article[]}[]};

export function TrendScout({disabled,append,remaining}:{disabled:boolean;append:(text:string)=>void;remaining:number}){
  const ko=useI18n().locale==='ko';
  const tx=(kr:string,en:string)=>ko?kr:en;
  const [topic,setTopic]=useState('');
  const [days,setDays]=useState(7);
  const [report,setReport]=useState<Report>();
  const [word,setWord]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [added,setAdded]=useState(false);
  const active=useRef<AbortController>();
  useEffect(()=>()=>active.current?.abort(),[]);
  const q=topic.trim();
  const signal=report?.signals.find(s=>s.word===word);
  function reset(){
    active.current?.abort();setBusy(false);setReport(undefined);setError('');setWord('');setAdded(false);
  }
  async function search(){
    if(!q||busy||disabled)return;
    reset();
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);
    try{
      const response=await fetch('/api/trends',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({topic:q,days}),signal:controller.signal});
      if(!response.ok)throw Error(String(response.status));
      const data:Report=await response.json();
      if(!controller.signal.aborted)setReport(data);
    }catch(e){
      if(!controller.signal.aborted)setError(e instanceof Error&&e.message==='400'?tx('콜론 없이 주제어를 입력하세요.','Enter keywords without colons.'):tx('뉴스를 불러오지 못했어요. 다시 시도하세요.','News unavailable. Try again.'));
    }finally{if(!controller.signal.aborted)setBusy(false)}
  }
  const term=[q,word].filter(Boolean).join(' ');
  const brief=signal?tx(
    '기획 후보: '+term+' — 최근 '+days+'일 한국 뉴스 제목에서 반복된 소재. 시청자 관심도는 미확인. 원본에서 확인되는 장면만 사용하고 근거가 없으면 보류.',
    'Candidate: '+term+' — recurring Korean news topic over '+days+' days, not proven demand. Use only verified footage; defer if unsupported.'
  ):'';
  return <details className="trend-scout">
    <summary>{tx('기획 전 트렌드 탐색','Research before planning')} · {tx('한국 뉴스','Korean news')}</summary>
    <p>{tx('검색할 때만 주제어와 기간을 Google 뉴스에 보내요. 대본이나 프로젝트는 보내지 않아요.','Only the search terms and period go to Google News on search. No script or project data.')}</p>
    <div className="trend-row">
      <input aria-label={tx('검색 주제','Topic')} placeholder={tx('예: 런닝맨, 블랙홀','e.g. 런닝맨')} maxLength={80} value={topic} disabled={disabled}
        onChange={e=>{reset();setTopic(e.target.value)}} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void search()}}}/>
      <select aria-label={tx('검색 기간','Period')} value={days} disabled={disabled} onChange={e=>{reset();setDays(Number(e.target.value))}}>
        {[7,30].map(n=><option key={n} value={n}>{n}{tx('일',' days')}</option>)}
      </select>
      <button className="planner-button" type="button" disabled={!q||busy||disabled} onClick={()=>void search()}>{busy?'…':tx('검색','Search')}</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {report&&<>
      <p role="status">{new Date(report.checkedAt).toLocaleDateString()} · {tx('제목 일치','Matched titles')} {report.total} · {tx('매체','Outlets')} {report.outlets}</p>
      <p>{tx('두 매체 이상에서 반복된 단어예요. 같은 보도자료일 수 있고 조회수나 인기 순위가 아니에요.','Terms across multiple outlets may come from one press release. Not a popularity ranking.')}</p>
      {!report.signals.length&&<p>{tx('반복 근거 부족 · 기간을 늘리거나 검색어를 줄여보세요.','Insufficient evidence. Try fewer terms or a longer period.')}</p>}
      <div className="trend-row">{report.signals.map(s=><button key={s.word} type="button" className="planner-button" aria-pressed={word===s.word}
        onClick={()=>{setWord(word===s.word?'':s.word);setAdded(false)}}>{s.word} · {s.count}</button>)}</div>
      <ul>{(signal?.examples??report.items).map(a=><li key={a.url}><a href={a.url} target="_blank" rel="noreferrer">{a.title} ↗</a><br/>{a.source} · {new Date(a.at).toLocaleDateString()}</li>)}</ul>
      <div className="trend-row">
        <a href={'https://www.youtube.com/results?search_query='+encodeURIComponent(term+' #shorts')} target="_blank" rel="noreferrer">{tx('쇼츠 직접 비교','Compare Shorts')} ↗</a>
        <a href={'https://trends.google.com/trends/explore?geo=KR&date='+(days===7?'now%207-d':'today%201-m')+'&q='+encodeURIComponent(term)} target="_blank" rel="noreferrer">{tx('검색 관심도 확인','Check search interest')} ↗</a>
      </div>
      {signal&&<><p>{brief}</p><button className="planner-button" type="button" disabled={added||disabled||brief.length>remaining} onClick={()=>{append(brief);setAdded(true)}}>
        {added?tx('아이디어에 추가됨','Added'):brief.length>remaining?tx('아이디어 길이 초과','Idea too long'):tx('아이디어에 추가','Append to idea')}</button></>}
    </>}
  </details>;
}
