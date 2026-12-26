import {useEffect,useState} from 'react';
type Row={kind:string;provider:string;model:string;basis:string;calls:number;input:number|null;output:number|null;incomplete:number;failed:number;usd:number|null};
const names:Record<string,string>={shot:'샷',production:'기획',edit:'편집',release:'게시 문안',memory:'기억 정리'};
export function PDUsage({projectId,ko,busy}:{projectId:string;ko:boolean;busy:boolean}){
 const [open,setOpen]=useState(false);
 const [rows,setRows]=useState<Row[]|null>();
 useEffect(()=>{
   if(!open||busy)return;
   const ctrl=new AbortController();
   setRows(undefined);
   fetch('/api/director/usage',{headers:{'x-neko-project':projectId},signal:ctrl.signal,cache:'no-store'})
     .then(async r=>{if(!r.ok)throw Error();return (await r.json()).rows})
     .then(value=>{if(!ctrl.signal.aborted)setRows(value)})
     .catch(()=>{if(!ctrl.signal.aborted)setRows(null)});
   return ()=>ctrl.abort();
 },[projectId,open,busy]);
 const known=rows?.filter(r=>r.usd!==null)??[];
 const missing=rows?.reduce((n,r)=>n+(r.usd===null?r.calls:0),0)??0;
 const money=(n:number)=>n>0&&n<.0001?'<$0.0001':'$'+n.toFixed(4);
 return <details onToggle={e=>setOpen(e.currentTarget.open)}>
   <summary>{ko?'이 프로젝트의 AI PD 사용량':'Project AI PD usage'} · BYOK</summary>
   {busy||rows===undefined?'…':rows===null?(ko?'기록을 불러오지 못했어요.':'Usage unavailable.'):!rows.length?(ko?'아직 기록이 없어요.':'No calls recorded yet.'):
   <div style={{overflowWrap:'anywhere',fontSize:'0.85em'}}>
     {known.length>0&&<strong>{ko?'확인 가능한 비용 합계':'Known costs'} {money(known.reduce((n,r)=>n+(r.usd??0),0))}</strong>}
     {missing>0&&<div>{ko?'금액 미확인 (합계 제외)':'Unpriced (excluded)'} × {missing}</div>}
     {rows.map(r=><p key={JSON.stringify([r.kind,r.provider,r.model,r.basis])}>
       {ko?names[r.kind]:r.kind} · {r.model} × {r.calls} {r.failed>0&&(' · '+(ko?'실패 ':'Failed ')+r.failed)}<br/>
       {ko?'입력 / 출력':'In / out'} {r.input??'—'} / {r.output??'—'} {r.incomplete>0&&(ko?'(일부 미확인)':'(incomplete)')}
       {r.usd!==null&&<> · {r.basis==='reported'?(ko?'제공사':'Reported'):(ko?'추정':'Estimated')} {money(r.usd)}</>}
     </p>)}
     <small>{ko?'기록 시작 이후의 PD 요청만 포함해요. 실제 청구액은 제공사에서 확인하세요.':'Director requests since tracking began. Check your provider for actual charges.'}</small>
   </div>}
 </details>
}
