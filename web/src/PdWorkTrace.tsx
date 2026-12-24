// What the AI PD really looked up and checked in one turn. The server writes the record from its
// own results; nothing here comes from the model's reply.
type State='open'|'recheck'|'unverified'|'resolved'|'dismissed';
export type Trace={rounds?:number;calls?:number;stopped?:string;render?:'current'|'none';
  looked?:{kind:string;ref:string;title?:string;basis:string;frames?:number;license?:string}[];
  notes?:Partial<Record<State,number>>;findings?:{id:string;state:State;issue:string;clip_id?:string;revision:number;basis:string}[]};

const states:Record<State,[string,string]>={open:['남음','open'],recheck:['바뀐 뒤 확인 안 함','changed, not checked again'],unverified:['확인 못 함','could not tell'],resolved:['해결','resolved'],dismissed:['넘어감','dismissed']};
const link=(ref:string)=>{try{return new URL(ref).protocol==='https:'}catch{return false}};

export function traceLines(t:Trace,ko:boolean){
  const seen=(kind:string,basis:string)=>(t.looked??[]).filter(x=>x.kind===kind&&x.basis===basis);
  const add=(n:number,k:string,e:string)=>n?[ko?k:e]:[];
  const images=seen('public_image','seen').length,listed=seen('public_image','listing').length,files=seen('knowledge','read').length;
  const frames=seen('project_media','seen').reduce((n,x)=>n+(x.frames??0),0),measured=seen('project_media','listing').length;
  const compared=(t.looked??[]).filter(x=>x.kind==='reference_video').length;
  const did=[...add(images,`공개 이미지 ${images}장 봄`,`saw ${images} public images`),...add(listed,`${listed}장은 목록만 확인`,`${listed} listed only`),
    ...add(files,`자료 ${files}개 읽음`,`read ${files} files`),...add(frames,`프로젝트 화면 ${frames}장 봄`,`saw ${frames} project frames`),
    ...add(measured,`영상 ${measured}개는 화면을 못 봄`,`${measured} files without seeing pictures`),...add(compared,`기존 영상 ${compared}개와 비교`,`compared ${compared} videos`)];
  const notes=(Object.keys(states) as State[]).flatMap(s=>t.notes?.[s]?[`${states[s][ko?0:1]} ${t.notes[s]}`]:[]);
  const open=[...(t.render==='none'?[ko?'현재 편집본 렌더 없음 · 화면·소리·재생 미확인':'No render of this cut · picture, sound and playback unverified']:[]),
    ...(t.stopped?[({limit:ko?'한 번에 할 수 있는 만큼 하고 멈춤':'Stopped at the limit for one turn',no_progress:ko?'더 나아지지 않아 멈춤':'Stopped, no further progress',
      conflict:ko?'다른 곳에서 편집이 바뀌어 멈춤':'Stopped, the cut changed elsewhere',cancelled:ko?'요청으로 멈춤':'Stopped on request',failed:ko?'도중에 끊김':'Broke off'} as Record<string,string>)[t.stopped]??t.stopped]:[])];
  return {did,notes,open};
}

export function WorkTrace({trace:t,ko}:{trace:Trace;ko:boolean}){
  const {did,notes,open}=traceLines(t,ko);
  const head=[...did,...(notes.length?[(ko?'지적 ':'notes: ')+notes.join(', ')]:[])];
  const sources=(t.looked??[]).filter(x=>x.title);
  if(!head.length&&!open.length)return null;
  const more=sources.length>0||!!t.findings?.length;
  return <>
    {head.length>0&&(more?<details className="pd-consult"><summary>{head.join(' · ')}</summary>
      {sources.length>0&&<ul>{sources.map(x=><li key={x.kind+x.ref}><small>{link(x.ref)?<a href={x.ref} target="_blank" rel="noreferrer">{x.title}</a>:x.title}{x.license?' · '+x.license:''}{x.basis==='listing'?(ko?' · 목록만':' · listed only'):''}</small></li>)}</ul>}
      {!!t.findings?.length&&<ul>{t.findings.map(f=><li key={f.id}><small>{states[f.state][ko?0:1]} · v{f.revision} · {f.issue}{f.basis==='timeline_static'?(ko?' (편집 데이터 기준)':' (edit data only)'):''}</small></li>)}</ul>}
    </details>:<small className="pd-brief-label">{head.join(' · ')}</small>)}
    {open.length>0&&<small className="pd-brief-label">{open.join(' · ')}</small>}
  </>;
}
