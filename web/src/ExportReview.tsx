import {useEffect,useState,useRef} from 'react';
import {useI18n} from './LocaleContext';
import {adjustedInsets,type SafeAreaPrefs} from './safeArea/safeModel';

type Box={at:number;kind:'text'|'face';x:number;y:number;w:number;h:number};
type Report={cursor?:{frame:number;stamp:string}|null;frames:number;fps:number;reportedFrames:number;truncated:boolean;issues:{code:string;start:number;end:number;detail:string}[];checks:string[];boxes:Box[]|null};
export function ExportReview({session,name,prefs,seek,portrait}:{session:string;name:string;prefs:SafeAreaPrefs;seek:(s:number)=>void;portrait:boolean}){
  const ko=useI18n().locale==='ko';
  const key='neko.review.auto.'+session;
  const [auto,setAuto]=useState(()=>localStorage.getItem(key)==='yes');
  const [intro,setIntro]=useState(false);
  const [report,setReport]=useState<Report>();
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const run=useRef(0);
  useEffect(()=>{setReport(undefined);setMessage('');setBusy(false);return ()=>{run.current++}},[session,name]);
  async function scan(){
    const token=++run.current;
    let last:Report|undefined;
    setBusy(true);setMessage('');setReport(undefined);
    try{
      do {
      const res=await fetch('/api/export-review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session,name,cursor:last?.cursor,title:intro?{roi:[.08,.08,.84,.2],until:2.5,sample:.4}:undefined})});
      if(!res.ok)throw Error();
      const page:Report=await res.json();
      if(token!==run.current)return;
      if(last && page.frames<=last.frames)throw Error();
      last={...page,boxes:last?.boxes??page.boxes,truncated:!!last?.truncated||page.truncated,
        checks:[...new Set([...(last?.checks??[]),...page.checks])],
        issues:[...(last?.issues??[]),...page.issues.filter(i=>!last?.issues.some(j=>j.code===i.code&&i.start===j.start&&i.end===j.end))]};
      setReport(last);
      }while(last.cursor);
    }catch{if(token===run.current)setMessage(ko?'검수 실패 · 잠시 후 다시 시도해 주세요.':'Review unavailable. Retry shortly.')}
    finally{if(token===run.current)setBusy(false)}
  }
  useEffect(()=>{if(auto){const t=setTimeout(scan,200);return ()=>clearTimeout(t)}},[auto,name,session]);
  const inset=adjustedInsets(prefs.platform,prefs.extra);
  const groups=new Map<string,Set<number>>();
  if(portrait&&prefs.platform!=='off')for(const b of report?.boxes??[]){
    const sides=[b.y<inset.top&&(ko?'상단':'Top'),b.y+b.h>1-inset.bottom&&(ko?'하단':'Bottom'),b.x<inset.left&&(ko?'왼쪽':'Left'),b.x+b.w>1-inset.right&&(ko?'오른쪽':'Right')].filter(Boolean);
    for(const side of sides){
      const id=side+' · '+(b.kind==='text'?(ko?'글자':'Text'):(ko?'얼굴':'Face'));
      if(!groups.has(id))groups.set(id,new Set());
      groups.get(id)!.add(b.at);
    }
  }
  return <div className="edit-head" style={{flexWrap:'wrap'}}>
    <button type="button" disabled={busy} onClick={scan}>{busy?(ko?'검수 중…':'Checking…'):(ko?'로컬 검수':'Check cut')}</button>
    <label><input type="checkbox" checked={auto} disabled={busy} onChange={e=>{setAuto(e.target.checked);localStorage.setItem(key,e.target.checked?'yes':'no')}}/>{ko?'열 때 자동 검수':'Check on open'}</label>
    <label><input type="checkbox" checked={intro} disabled={busy} onChange={e=>{setIntro(e.target.checked);setReport(undefined)}}/>{ko?'도입 전용 제목 (2.5초)':'Intro-only title (2.5s)'}</label>
    <span role="status">{message}</span>
    {report&&<div style={{flexBasis:'100%'}}>
      <small>{report.cursor?(ko?'일부 구간 검수':'Partial scan'):(ko?'검수 범위':'Scanned')} · 0–{(report.frames/report.fps).toFixed(1)}s {report.truncated?(ko?'· 일부 경고 생략':'· warnings truncated'):''} · {ko?'추정 결과 · 검토할 구간':'Heuristic review · points to inspect'} · {report.issues.length} / {report.checks.join(', ')}</small>
      {report.issues.map((i,j)=><div key={j}><button type="button" onClick={()=>seek(i.code==='brief_shot'?(i.start+i.end)/2:i.start)}>{i.start.toFixed(2)}s · {ko&&i.code==='brief_shot'?'짧은 장면 끼어듦 의심':ko&&i.code==='black_flash'?'검은 화면 깜빡임 의심':ko&&i.code==='transient_banner'?'하단 배너 의심':i.code}</button> {ko&&i.code==='brief_shot'?`${Math.round((i.end-i.start)*1000)}ms 동안 다른 장면이 보여요. 의도한 삽입인지, 아래 영상이 드러났는지 확인하세요.`:ko&&i.code==='transient_banner'?'원본의 구독·홍보 배너가 잠깐 보이는지 확인하세요.':i.detail}</div>)}
      <div>{!report.boxes?(ko?'얼굴·글자 분석 불가':'Face/text scan unavailable'):!portrait||prefs.platform==='off'?(ko?'세로 영상에서 플랫폼을 선택하면 가림 위험을 표시해요.':'Choose a platform on a vertical cut to check overlap.'):!groups.size?(ko?'표본에서 가림 위험 미검출':'No overlaps detected in samples'):Array.from(groups,([id,times])=><details key={id}><summary>{id} · {times.size}</summary>{Array.from(times,t=><button type="button" key={t} onClick={()=>seek(t)}>{t.toFixed(1)}s</button>)}</details>)}</div>
    </div>}
  </div>
}
