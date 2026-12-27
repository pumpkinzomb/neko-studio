import {useState} from 'react';

type Decision='accepted'|'held'|'excluded'|'unrated';
export type Review={decision:Decision;reason:string;revision:string;updatedAt?:number};
export type Version={token:string;created:number;status:string;shot:string;kind:string;model:string;file?:string;prompt?:string;references?:{path:string}[];cost:number|null;usage?:number;review?:Review|null};
type Translate=(ko:string,en:string)=>string;
const labels=(t:Translate)=>({
  unrated:t('미평가','Unrated'),accepted:t('채택','Accepted'),held:t('보류','On hold'),excluded:t('제외','Excluded'),
});

export function takeLabel(v:Version,t:Translate){
  if(v.review)return labels(t)[v.review.decision];
  if(v.status==='failed')return t('생성 실패','Failed');
  if(v.status==='pending')return t('생성 중','Pending');
  if(v.status==='ready')return t('평가 확인 불가','Review unavailable');
  return t('결과 불명','Unknown outcome');
}

// Call with one project's visible rows. Missing grouping fields never imply equivalence.
export function takeGroups(rows:Version[]){
  const groups=new Map<string,Version[]>();
  for(const row of rows){
    const fields=[row.shot,row.kind,row.model,row.prompt];
    const key=fields.every(x=>typeof x==='string'&&x.trim())?JSON.stringify(fields):row.token;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(row);
  }
  return [...groups.values()];
}

export function takeCounts(rows:Version[]){
  const counts={accepted:0,excluded:0,held:0,unrated:0,failed:0,pending:0,unknown:0};
  for(const row of rows){
    const bucket=row.status==='ready'?row.review?.decision??'unknown':
      row.status==='failed'||row.status==='pending'?row.status:'unknown';
    counts[bucket]++;
  }
  const decided=counts.accepted+counts.excluded;
  return {...counts,total:rows.length,decided,rate:decided?counts.accepted/decided:null};
}

export function TakeStats({rows,t}:{rows:Version[];t:Translate}){
  const c=takeCounts(rows);
  const rate=c.rate===null?t('판정 없음','No decisions'):(c.rate*100).toLocaleString(undefined,{maximumFractionDigits:1})+'%';
  return <small>
    {t('시도','Attempts')} {c.total} · {t('채택','Accepted')} {c.accepted} · {t('제외','Excluded')} {c.excluded}
    {' · '}{t('채택률(채택+제외 기준)','Accepted among accepted + excluded')} {rate}
    <br/>{t('보류','Held')} {c.held} · {t('미평가','Unrated')} {c.unrated} · {t('실패','Failed')} {c.failed}
    {' · '}{t('불명','Unknown')} {c.unknown}{c.pending>0&&` · ${t('생성 중','Pending')} ${c.pending}`}
  </small>;
}

export function TakeReview({review,t,busy,save}:{review:Review;t:Translate;busy:boolean;save:(draft:Review)=>void}){
  const [decision,choose]=useState(review.decision);
  const [reason,edit]=useState(review.reason);
  const dirty=decision!==review.decision||reason.trim()!==review.reason;
  return <div style={{display:'grid',gap:6,minWidth:0}}>
    <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
      <label>{t('제작자 평가','Producer review')}{' '}
        <select disabled={busy} value={decision} onChange={e=>choose(e.target.value as Decision)}>
          {Object.entries(labels(t)).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <button type="button" className="planner-button" disabled={busy||!dirty}
        onClick={()=>save({decision,reason,revision:review.revision})}>{t('평가 저장','Save review')}</button>
      {!dirty&&review.updatedAt&&<small role="status">{t('저장됨','Saved')}</small>}
    </div>
    <textarea rows={2} maxLength={500} disabled={busy} value={reason} onChange={e=>edit(e.target.value)}
      aria-label={t('평가 이유','Review reason')} placeholder={t('이유 (선택, 500자 이내)','Optional reason, up to 500 characters')}
      style={{minWidth:0,width:'100%',boxSizing:'border-box',resize:'vertical',background:'var(--sidebar)',color:'var(--ink)',border:'1px solid var(--line)',borderRadius:6,padding:8,font:'inherit'}}/>
  </div>;
}
