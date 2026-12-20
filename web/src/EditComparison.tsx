import {useEffect,useMemo,useRef,useState} from 'react';
import {combineEdits,stable,type Delta,type Side} from './editCompare';
import type {Draft} from './manualModel';
import type {Artifact} from './types';
import {CompareFrame} from './CompareFrame';
import './editComparison.css';

function label(v:unknown,ko:boolean){
 if(v===undefined)return ko?'없음':'Absent';
 if(v&&typeof v==='object'&&'x' in v&&'y' in v)return 'X '+(+String(v.x)*100).toFixed(2)+'% · Y '+(+String(v.y)*100).toFixed(2)+'%'+('size' in v?' · '+v.size:'');
 return typeof v==='string'?v:stable(v);
}
export function EditComparison({local,remote,changes,ko,assets,apply,close,jump,proposal=false}:{
 local:Draft;remote:Draft;changes:Delta[];ko:boolean;assets:Artifact[];apply:(next:Draft)=>void;close:()=>void;jump:(id:string,offset:number)=>void;proposal?:boolean;
}){
 const t=(k:string,e:string)=>ko?k:e;
 const dialog=useRef<HTMLDialogElement>(null);
 const [index,pick]=useState(0),[choices,set]=useState<Record<string,Side>>({});
 const [split,mode]=useState(false),[playing,play]=useState(false);
 const rows=useMemo(()=>{const a=new Map(local.clips.map((c,i)=>[c.id,i])),b=new Map(remote.clips.map((c,i)=>[c.id,i]));
 return changes.map(d=>{const i=d.clip?a.get(d.clip)??b.get(d.clip):undefined;
 const field=d.field==='point'?t('위치','Position'):d.field==='$clip'?(d.local?t('서버에 없음','Only here'):t('새 클립','New clip')):d.field==='$order'?t('컷 순서','Clip order'):d.field;
 return {d,name:[i===undefined?'':t('클립 ','Clip ')+(i+1),d.cue===undefined?'':t('자막 ','Caption ')+(d.cue+1),field].filter(Boolean).join(' · ')}})},[local,remote,changes,ko]);
 const d=rows[index].d;
 const find=(v:Draft)=>d.clip?v.clips.find(x=>x.id===d.clip):v.clips[0];
 const a=find(local),b=find(remote),duration=Math.max(a?.durationMs??0,b?.durationMs??0,1);
 const start=d.cue===undefined?0:(a??b)?.cues[d.cue]?.startMs??0;
 const [ms,seek]=useState(start);
 const overlay=d.field==='point'&&!!a&&a.path===b?.path&&!split;
 const titles=[t('내 편집본','Browser edit'),proposal?'AI PD':t('서버 편집본','Server edit')];
 const selection=(x:Delta)=>choices[x.id]??x.auto;
 const count=changes.filter(x=>!selection(x)).length;
 const next=useMemo(()=>{if(count)return;try{return combineEdits(local,remote,changes,choices)}catch{return}},[local,remote,changes,choices,count]);
 useEffect(()=>{const el=dialog.current!;el.showModal();return()=>el.close()},[]);
 useEffect(()=>{play(false);seek(start);if(d.clip)jump(d.clip,start)},[d.id]);
 useEffect(()=>{
  if(!playing)return;
  const begin=performance.now(),origin=ms>=duration?0:ms;
  const timer=setInterval(()=>{const at=Math.round(origin+performance.now()-begin);seek(Math.min(at,duration-1));if(at>=duration)play(false)},50);
  return()=>clearInterval(timer);
 },[playing,duration]);
 const all=(side:Side)=>set(Object.fromEntries(changes.map(x=>[x.id,side])));
 const y=(p:unknown)=>p&&typeof p==='object'&&'y' in p?Number(p.y):NaN;
 const delta=(y(d.local)-y(d.remote))*100;
 return <dialog className="edit-comparison" ref={dialog} onCancel={e=>{e.preventDefault();close()}} onKeyDown={e=>e.stopPropagation()} aria-label={t('편집 비교','Compare edits')}>
  <header><strong>{t('편집 비교','Compare edits')} · {rows.length}</strong><button onClick={close}>{t('닫기','Close')} ×</button></header>
  <div className="cmp-body">
   <aside>{rows.map(({name,d:x},i)=><button key={x.id} aria-pressed={index===i} onClick={()=>pick(i)}><b>{name}</b><small>{selection(x)?(choices[x.id]?'✓ ':'Auto · ')+titles[selection(x)==='local'?0:1]:t('선택 필요','Choose version')}</small></button>)}</aside>
   <section><div className="cmp-line"><strong>{rows[index].name}</strong>
    {d.field==='point'&&a&&a.path===b?.path&&<button onClick={()=>mode(!split)}>{overlay?t('나란히','Side by side'):t('겹쳐 보기','Overlay')}</button>}</div>
    <div className="cmp-pair" data-overlay={overlay}>
     <CompareFrame clip={a} other={overlay?b:undefined} ms={ms} assets={assets} ko={ko} side="local"/>
     {!overlay&&<CompareFrame clip={b} ms={ms} assets={assets} ko={ko} side="remote"/>}
    </div>
    <div className="cmp-line"><button onClick={()=>play(!playing)}>{playing?t('정지','Pause'):t('재생','Play')}</button>
    <input aria-label={t('비교 위치','Compare position')} type="range" min={0} max={duration-1} value={ms} onChange={e=>{play(false);seek(+e.target.value)}}/><small>{(ms/1000).toFixed(2)} s</small></div>
    <small>{t('원본·자막 기준 미리보기 · 최종 합성 제외','Source and caption preview · not the final composite')}</small>
    {Number.isFinite(delta)&&delta!==0&&<p>{titles[0]} {delta<0?'↑':'↓'} {Math.abs(delta).toFixed(2)}%</p>}
    <div className="cmp-pair">{(['local','remote'] as const).map((s,i)=><button key={s} data-side={s} aria-pressed={selection(d)===s} onClick={()=>set({...choices,[d.id]:s})}><b>{titles[i]}</b><span>{label(d[s],ko)}</span></button>)}</div>
   </section>
  </div>
  <footer><button onClick={()=>all('local')}>{t('모두 내 편집','Keep all mine')}</button><button onClick={()=>all('remote')}>{proposal?t('모두 제안','All proposed'):t('모두 서버','All server')}</button>
   <small>{count?count+t('개 미결정',' unresolved'):next?t('브라우저에만 적용 · 실행 취소 가능','Browser only · undo available'):t('조합 오류 · 선택을 바꾸세요','Invalid combination')}</small>
   <button disabled={!next} onClick={()=>next&&apply(next)}>{t('선택 적용','Apply choices')}</button></footer>
 </dialog>
}
