import {useEffect,useMemo,useState} from 'react';
import {WorkflowLinks} from './WorkflowLinks';
import type {Artifact} from './types';
import type {Live} from './LiveCut';
import {editableAsset} from './assetUse';
import {editWorkflow,impactedCuts,reviewCuts} from '../edit-workflow.mjs';
import type {Clip} from './manualModel';
import {EditAlternatives} from './EditAlternatives';
import './editWorkflow.css';

export function EditWorkflow({owner,clips,index,ko,pick,files,live,said}:{said?:string;files:Artifact[];live?:Live;owner:string;clips:Clip[];index:number;ko:boolean;pick:(i:number)=>void}){
 const [versions,set]=useState<unknown[]>(),[failed,fail]=useState(false);
 const [focus,choose]=useState('');
 const [retry,reload]=useState(0);
 const t=(k:string,e:string)=>ko?k:e;
 useEffect(()=>{
   const c=new AbortController();
   fail(false);
   fetch('/api/motion',{method:'POST',signal:c.signal,headers:{'Content-Type':'application/json','x-neko-billing':'byok'},body:JSON.stringify({session:owner,action:'lineage'})})
    .then(async r=>{if(!r.ok)throw Error();const v=await r.json();if(!Array.isArray(v.versions))throw Error();if(!c.signal.aborted)set(v.versions)})
    .catch(()=>{if(!c.signal.aborted)fail(true)});
   return()=>c.abort();
 },[owner,retry]);
 const graph=useMemo(()=>editWorkflow(clips,versions),[clips,versions]);
 const active=clips[index]??clips[0];
 const ancestors=new Set(['clip:'+active.id]);
 const parents=new Map<string,string[]>();
 for(const e of graph.edges)if(e.role!=='next')parents.set(e.target,[...(parents.get(e.target)??[]),e.source]);
 for(const id of ancestors)for(const p of parents.get(id)??[])ancestors.add(p);
 const steps=graph.nodes.filter(n=>n.mediaId&&ancestors.has(n.id)).reverse();
 const key=ancestors.has(focus)?focus:'asset:'+active.path;
 const matches=impactedCuts(graph,key);
 const [choice,change]=useState<{id:string;from:string;to:string;all:boolean}>();
 const [busy,wait]=useState(false),[message,report]=useState('');
 const [review,setReview]=useState<{key:string;clips:Clip[];result:ReturnType<typeof reviewCuts>}>();
 const options=files.filter(f=>f.kind!=='audio'&&f.kind!=='document'&&f.path!==active.path&&editableAsset(f.path));
 const candidate=choice?.id===active.id&&choice.from===active.path?options.find(f=>f.path===choice.to):undefined;
 const targetIds=choice?.all?clips.filter(c=>c.path===active.path).map(c=>c.id):[active.id];
 function propose(path:string){
   report(path&&!options.some(f=>f.path===path)?t('이 소재는 직접 연결할 수 없어요.','Cannot connect this asset.'):'');
   change({id:active.id,from:active.path,to:path,all:false});
 }
 async function apply(){
   if(!candidate||!live?.rewire||busy)return;
   wait(true);report('');
   try{
     await live.rewire(targetIds,active.path,candidate);
     choose('');change(undefined);report(t('초안에 반영했어요. 편집기에서 실행 취소할 수 있어요.','Draft updated. Undo in the editor.'));
   }catch(e){
     report(e instanceof Error&&e.message==='short'?t('교체할 영상의 길이가 부족해요.','Replacement is too short.'):t('연결하지 못했어요. 소재 변경, 편집 상태와 잠금을 확인하세요.','Check media, draft and locks.'));
   }finally{wait(false)}
 }
 const result=review?.clips===clips&&review.key===key?review.result:undefined;
 const labels={source:t('소재','Asset'),frame:t('키프레임','Keyframe'),video:t('생성 영상','Generated video'),clip:t('컷','Cut')};
 return <div className="edit-flow">
   <label>{t('편집 컷','Cut')}<select value={active.id} onChange={e=>{choose('');pick(e.target.selectedIndex)}}>
    {clips.map((c,i)=><option key={c.id} value={c.id}>#{i+1} · {c.name}</option>)}
   </select></label>
   {failed&&<button onClick={()=>reload(retry+1)}>{t('생성 이력 다시 불러오기','Retry generation history')}</button>}
   <WorkflowLinks graph={graph} ids={ancestors} current={'clip:'+active.id} candidate={candidate} ko={ko} select={choose} connect={live?.rewire&&!busy?propose:undefined}/>
   {live?.rewire?<><label>{t('원본 교체','Replace source')}<select disabled={busy} value={candidate?.path??''} onChange={e=>propose(e.target.value)}>
     <option value="">{t('연결할 소재 선택','Choose an asset')}</option>
     {options.map(f=><option key={f.path} value={f.path}>{f.path}</option>)}
   </select></label>
   {candidate&&choice&&<>
     <small>{t('원본 시작 시각, 컷 길이, 자막과 효과는 유지됩니다.','Keeps source offset, duration, captions and effects.')}</small>
     <label><input type="checkbox" checked={choice.all} disabled={busy} onChange={e=>change({...choice,all:e.target.checked})}/>{t('같은 원본을 쓰는 모든 메인 컷','All main cuts using this source')}</label>
     <button disabled={busy} onClick={()=>void apply()}>{t('연결 적용','Apply connection')} · {targetIds.length}</button>
   </>}</>:<button onClick={()=>pick(clips.indexOf(active))}>{t('편집기에서 연결 변경','Open editor to change connections')}</button>}
   {message&&<small role="status">{message}</small>}
   <strong>{t('연결된 소재','Inputs')}</strong>
   {steps.map(n=><button key={n.id} title={n.mediaId} aria-pressed={key===n.id} onClick={()=>choose(n.id)}>
    <small>{labels[n.kind]} {n.shot}</small><span>{n.mediaId?.split('/').pop()}</span>
   </button>)}
   <strong>{t('이 소재를 쓰는 컷','Affected cuts')} · {matches.length}</strong>
   <button onClick={()=>setReview({clips,key,result:reviewCuts(clips,matches.map(n=>n.clipId!))})}>{t('영향 컷만 다시 검사','Recheck affected cuts')}</button>
   {live?.rangeForCut&&<button disabled={busy} onClick={()=>live.rangeForCut?.(active.id)}>{t('이 컷으로 출력 범위 설정 · 미리보기 열기','Set range to this cut · Open preview options')}</button>}
   {result&&<section role="status">
     <small>{t('정적 검사 · 재생과 음성은 미확인','Static checks · playback and audio unchecked')}</small>
     <div>{t('자막 주의','Caption warnings')} {result.rows.reduce((a,r)=>a+r.captionIssues,0)} · {t('경계 주의','Flagged joins')} {result.joins.filter(j=>j.flags.length).length}/{result.joins.length}</div>
     {result.joins.filter(j=>j.flags.length).map(j=><button key={j.after} onClick={()=>pick(clips.findIndex(c=>c.id===j.after))}>{(j.at/1000).toFixed(2)}s · {j.flags.map(f=>ko?({overlap:'겹침',entry:'시작',exit:'끝'}[f]??f):f).join(', ')}</button>)}
   </section>}
   {matches.map(n=><button key={n.id} aria-pressed={active.id===n.clipId} onClick={()=>pick(n.index!)}>
    <small>#{n.index!+1} · {(n.at!/1000).toFixed(2)}s</small><span>{clips[n.index!].name}</span>
   </button>)}
   <EditAlternatives owner={owner} clips={clips} index={clips.indexOf(active)} files={files} ko={ko} pick={pick} said={said}/>
 </div>;
}
