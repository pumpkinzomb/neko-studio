import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent,type ReactNode} from 'react';
import {ArrowRight,ChevronLeft,ChevronRight,ImageOff,Play,TriangleAlert} from 'lucide-react';
import {seekCut,step,type Segment} from './CutBoard';
import {DEVICE,type Sheet} from './IdeaSheet';
import {useBoardThumbs} from './boardThumbs';
import {ISSUES,nextOf,partKey,planIssues,planScenes,planShots,span,type Issue,type PlanScene,type ReactionState} from './planningModel';
import {graphCutPoint,graphCutPosition} from './shotGraphTrace';
import type {Clip} from './manualModel';
import type {Artifact} from './types';
import './planningGraph.css';

export type GraphFocus = {kind:'beat'|'cut'|'shot'; id:string};
export type Words = (ko:string,en:string) => string;

export function traceTime(ms:number) {
  return Math.floor(ms / 60000) + ':' + ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
}

type Props = {
  sheet?:Sheet; sheetStatus?:'loading'|'ready'|'error'; clips?:Clip[]; files?:Artifact[]; projectId:string; focus?:GraphFocus; select:(focus?:GraphFocus)=>void;
  cutShots:ReadonlyMap<string,string>; shotIds:ReadonlySet<string>; onShot:(id:string)=>void; t:Words;
};

export function PlanningGraph(props:Props) {
  const {sheet,sheetStatus,t}=props;
  if (!sheet) return <section className="plan-graph"><p className="pg-empty" role="status">{sheetStatus==='loading'?t('서버 시트를 확인 중입니다.','Checking the server sheet.'):
    sheetStatus==='error'?t('최신 서버 시트를 확인할 수 없습니다.','Could not verify the latest server sheet.'):t('표시할 서버 시트가 없습니다.','No server sheet to show.')}</p></section>;
  return <PlanBoard {...props} sheet={sheet}/>;
}

const NO_CUTS:Segment[]=[];
const CHECK:Record<Exclude<ReactionState,'ok'>,[string,string]>={
  no_cause:['기록된 원인이 없습니다.','No cause named.'],not_in_cut:['반응이 편집본에 없습니다.','Reaction is absent from the cut.'],
  cause_not_in_cut:['원인이 편집본에 없습니다.','Cause is absent from the cut.'],cause_after:['원인이 반응 뒤에 나옵니다.','Cause appears after its reaction.']};
const ISSUE:Record<Issue,[string,string]>={cause:['원인 확인','Check cause'],missing:['빠진 장면','Missing scenes'],partial:['일부만 편집','Partly cut'],
  unlinked:['기획 없는 컷','Unplanned cuts'],reused:['재사용 컷','Reused cuts']};

/** A few first; the rest on request, so one busy scene does not bury what follows it. */
function Few({rows,limit,t}:{rows:ReactNode[];limit:number;t:Words}) {
  const [all,showAll]=useState(false);
  return <>{all?rows:rows.slice(0,limit)}{rows.length>limit&&!all&&<button type="button" className="pg-more" onClick={()=>showAll(true)}>
    {t(`${rows.length-limit}개 더 보기`,`Show ${rows.length-limit} more`)}</button>}</>;
}

function PlanBoard({sheet,clips,files=[],projectId,focus,select,cutShots,shotIds,onShot,t}:Props&{sheet:Sheet}) {
  const {design,board}=sheet;
  const segments=board?.segments??NO_CUTS;
  const scenes=useMemo(()=>planScenes(sheet),[sheet]);
  const byBeat=useMemo(()=>new Map(scenes.map(row=>[row.beat.id,row])),[scenes]);
  const byCut=useMemo(()=>new Map(segments.map(row=>[row.clip_id,row])),[segments]);
  const issues=useMemo(()=>planIssues(scenes,segments),[scenes,segments]);
  const [listed,list]=useState<'beats'|'cuts'>('beats');

  // Before anything is chosen the first scene is shown. A choice that no longer exists is said, never swapped for another.
  const cut=focus?.kind==='cut'?byCut.get(focus.id):focus?.kind==='shot'?segments.find(row=>cutShots.get(row.clip_id)===focus.id):
    !focus&&!scenes.length?segments[0]:undefined;
  const scene=focus?.kind==='beat'?byBeat.get(focus.id):!focus?scenes[0]:undefined;

  const root=useRef<HTMLElement>(null),panel=useRef<HTMLDivElement>(null),heading=useRef<HTMLHeadingElement>(null);
  const follow=useRef(false);
  const land=()=>{heading.current?.focus({preventScroll:true});panel.current?.scrollIntoView({block:'nearest'});};
  useLayoutEffect(()=>{if(follow.current){follow.current=false;land();}},[focus]);
  /** From the flow or the list the pressed card gives way to the chosen one, so focus goes there. The map keeps its own. */
  const go=(kind:'beat'|'cut',id:string,stay=false)=>{
    if(focus?.kind===kind&&focus.id===id){if(!stay)land();return;}
    follow.current=!stay;
    select({kind,id});
  };

  // ---- pictures, from the footage each place really shows
  const shots=useMemo(()=>planShots(scenes,segments),[scenes,segments]);
  const [wanted,want]=useState<ReadonlySet<string>>(new Set());
  const revision=board?.timeline_revision??0;
  const [thumbs,failed]=useBoardThumbs(projectId,revision,shots,files,wanted);
  const ask=useCallback((ids:string[])=>want(old=>ids.every(id=>old.has(id))?old:new Set([...old,...ids])),[]);
  useEffect(()=>{want(new Set());},[projectId,revision]);
  useEffect(()=>{
    const pictures=[...root.current?.querySelectorAll<HTMLElement>('[data-picture]')??[]];
    if(typeof IntersectionObserver==='undefined'||!pictures.length)return;
    const seen=new IntersectionObserver(entries=>{
      const ids=entries.flatMap(entry=>entry.isIntersecting?[(entry.target as HTMLElement).dataset.picture!]:[]);
      if(ids.length)ask(ids);
    },{rootMargin:'160px 0px'});
    pictures.forEach(el=>seen.observe(el));
    return()=>seen.disconnect();
  });

  const cutTitle=(row:Segment)=>row.name||t('컷 ','Cut ')+(row.index+1);
  const absent=(row:PlanScene)=>row.state==='no_footage'?t('원본 없음','No footage'):row.state==='out'?t('편집본에 없음','Not in the cut'):
    !row.state?t('저장된 편집본 없음','No saved cut'):'';
  const picture=(id:string|undefined,none='')=>{
    const thumb=id?thumbs[id]:undefined;
    return <span className="pg-pic" data-picture={id} data-state={id?thumb?.state??'idle':'none'}>
      {thumb?.src?<img src={thumb.src} alt="" decoding="async" onError={()=>failed(id!)}/>:
        id?thumb?.state==='failed'&&<span className="pg-blank"><ImageOff size={14} aria-hidden/><span>{t('화면 못 불러옴','Picture unavailable')}</span></span>:
          <span className="pg-blank"><span>{none}</span></span>}
    </span>;
  };
  const scenePicture=(row:PlanScene)=>picture(row.go&&row.parts.some(part=>part.clip_id===row.go!.clip_id&&part.out_ms===row.go!.out_ms)?partKey(row.beat.id,row.go):undefined,absent(row));

  const alarm=(text:string)=><p className="pg-alarm"><TriangleAlert size={14} aria-hidden/><span>{text}</span></p>;
  const sceneCard=(id:string,note?:string)=>{
    const row=byBeat.get(id)!;
    return <button type="button" className="pg-scene" key={id} title={row.beat.situation} onClick={()=>go('beat',id)}>
      {scenePicture(row)}
      <span className="pg-card-text"><span className="pg-title"><b>{row.index+1}</b> {row.beat.situation}</span>
        <small>{[row.go&&traceTime(row.go.out_ms),note].filter(Boolean).join(' · ')}</small>
        {row.check&&<small className="pg-flag">{t(...CHECK[row.check])}</small>}</span>
    </button>;
  };
  /** The picture is the way to that place in the open edit, found again by cut and footage; the name shows the cut's links. */
  const cutCard=(row:Segment,at=row.out_ms,id=row.clip_id,named=true)=>{
    const point=graphCutPoint(row,at),output=clips&&graphCutPosition(clips,point);
    const tags=[row.state==='unlinked'&&t('기획 연결 없음','Not in the plan'),row.state==='partial'&&t('일부 연결','Partly linked'),row.reuse_of?.length&&t('재사용','Reused')].filter(Boolean);
    return <div className="pg-cut" key={id+at}>
      {output===undefined?<div className="pg-shot">{picture(id)}</div>:
        <button type="button" className="pg-shot" aria-label={t('편집본으로 이동','Go to cut')+' · '+traceTime(output)+' · '+cutTitle(row)}
          onClick={()=>seekCut(projectId,point.clip_id,output,point.source_ms,point.path)}>{picture(id)}
          <span className="pg-time"><Play size={11} fill="currentColor" aria-hidden/>{traceTime(output)}</span></button>}
      {named&&<button type="button" className="pg-name" title={cutTitle(row)} onClick={()=>go('cut',row.clip_id)}>{cutTitle(row)}</button>}
      {!!tags.length&&<small className={row.reuse_of?.length||row.state==='unlinked'?'pg-flag':undefined}>{tags.join(' · ')}</small>}
      {output===undefined?<small>{clips?t('현재 편집본에 같은 구간 없음','Position unavailable in current edit'):t('현재 편집본 확인 중','Checking current edit')} · {t('서버 ','Server ')}{traceTime(at)}</small>:
        Math.abs(output-at)>=1&&<small>{t('서버 저장본 ','Saved on server ')}{traceTime(at)}</small>}
    </div>;
  };

  const stepper=(rows:{id:string}[],at:number,kind:'beat'|'cut')=><span className="pg-steps">
    {([-1,1] as const).map(by=><button type="button" key={by} aria-disabled={!rows[at+by]} onClick={()=>rows[at+by]&&go(kind,rows[at+by].id,true)}
      aria-label={by<0?t(kind==='beat'?'이전 장면':'이전 컷',kind==='beat'?'Previous scene':'Previous cut'):t(kind==='beat'?'다음 장면':'다음 컷',kind==='beat'?'Next scene':'Next cut')}>
      {by<0?<ChevronLeft size={16} aria-hidden/>:<ChevronRight size={16} aria-hidden/>}</button>)}</span>;
  const column=(name:string,side:'from'|'to',children:ReactNode)=><section className="pg-side" data-side={side}><h4>{name}</h4>{children}</section>;
  const none=(text:string)=><p className="pg-none">{text}</p>;

  // ---- the map: plan order above, the cut to scale below, and what joins them
  const total=Math.max(1,board?.total_ms??0);
  const at=(index:number)=>(index+.5)/scenes.length;
  const arcs=scenes.flatMap(row=>row.causes.map(cause=>({from:byBeat.get(cause)!,to:row,on:!!scene&&(cause===scene.beat.id||row===scene)})));
  const threads=scenes.flatMap(row=>row.parts.map(part=>({row,part,on:row===scene||part.clip_id===cut?.clip_id})));
  const near=new Set(scene?[...scene.causes,...scene.effects]:cut?.beats.map(row=>row.beat));
  const held=new Set(scene?.parts.map(part=>part.clip_id));
  const walk=(event:KeyboardEvent<HTMLElement>,index:number,ids:string[],pick?:(id:string)=>void)=>{
    const key=({ArrowUp:'ArrowLeft',ArrowDown:'ArrowRight'} as Record<string,string>)[event.key]??event.key;
    const next=step(key,index,ids.length,['ArrowLeft','ArrowRight']);
    if(next<0)return;
    event.preventDefault();
    event.currentTarget.closest('[data-walk]')?.querySelectorAll<HTMLElement>('[data-stop]')[next]?.focus();
    pick?.(ids[next]);
  };
  const beatIds=scenes.map(row=>row.beat.id),cutIds=segments.map(row=>row.clip_id);
  const sceneStop=scene?.index??0,cutStop=cut?.index??0;
  const map=<div className="pg-map">
    {!!scenes.length&&<>
      <div className="pg-lane-name"><span>{t('기획 순서','Plan order')}</span><span>{t(`장면 ${scenes.length}개`,`${scenes.length} scenes`)}</span></div>
      {!!arcs.length&&<svg className="pg-arcs" viewBox="0 0 1000 20" preserveAspectRatio="none" aria-hidden>
        {[...arcs].sort((a,b)=>+a.on-+b.on).map(({from,to,on})=>{
          const a=at(from.index)*1000,b=at(to.index)*1000,top=20-Math.min(26,10+Math.abs(a-b)/18);
          return <path key={from.beat.id+'>'+to.beat.id} data-on={on||undefined} d={`M${a} 20C${a} ${top} ${b} ${top} ${b} 20`}/>;
        })}</svg>}
      <div className="pg-scenes" role="group" data-walk data-many={scenes.length>12||undefined} data-crowd={scenes.length>40||undefined}
        aria-label={t('기획 순서. 좌우 화살표로 장면을 고릅니다.','Plan order. Arrow keys choose a scene.')}>
        {scenes.map((row,index)=><button type="button" key={row.beat.id} data-stop data-state={row.state??'unsaved'} data-check={!!row.check||!!row.unknown.length||undefined}
          data-near={near.has(row.beat.id)||undefined} aria-current={row===scene||undefined} tabIndex={index===sceneStop?0:-1} title={row.beat.situation}
          aria-label={[index+1,row.beat.situation,absent(row),row.check&&t(...CHECK[row.check])].filter(Boolean).join(' · ')}
          onClick={()=>go('beat',row.beat.id,true)} onKeyDown={event=>walk(event,index,beatIds,id=>go('beat',id,true))}><i>{index+1}</i></button>)}
      </div>
    </>}
    {segments.length?<>
      {!!scenes.length&&<svg className="pg-threads" viewBox="0 0 1000 30" preserveAspectRatio="none" aria-hidden>
        {[...threads].sort((a,b)=>+a.on-+b.on).map(({row,part,on})=>{
          const a=at(row.index)*1000,b=span(part.out_ms,part.ms,total).mid*1000;
          return <path key={partKey(row.beat.id,part)} data-on={on||undefined} d={`M${a} 0C${a} 16 ${b} 14 ${b} 30`}/>;
        })}</svg>}
      <div className="pg-cuts" role="group" data-walk aria-label={t('실제 편집 순서. 좌우 화살표로 컷을 고릅니다.','The saved cut to scale. Arrow keys choose a cut.')}>
        {segments.map((row,index)=>{
          const {from,size}=span(row.out_ms,row.ms,total);
          return <button type="button" key={row.clip_id} data-stop data-state={row.state} data-reuse={!!row.reuse_of?.length||undefined} data-near={held.has(row.clip_id)||undefined}
            aria-current={row===cut||undefined} tabIndex={index===cutStop?0:-1} style={{left:from*100+'%',width:size*100+'%'}} title={traceTime(row.out_ms)+' · '+cutTitle(row)}
            aria-label={[traceTime(row.out_ms),cutTitle(row),row.state==='unlinked'&&t('기획 연결 없음','Not in the plan'),row.reuse_of?.length&&t('재사용','Reused')].filter(Boolean).join(' · ')}
            onClick={()=>go('cut',row.clip_id,true)} onKeyDown={event=>walk(event,index,cutIds,id=>go('cut',id,true))}/>;
        })}
      </div>
      <div className="pg-lane-name"><span>{t('실제 편집 시간','Saved cut')}</span><span>{t(`컷 ${segments.length}개`,`${segments.length} cuts`)} · {traceTime(total)}</span></div>
    </>:<p className="pg-none">{t('서버에 저장된 편집 컷이 없습니다.','No saved cuts on the server.')}</p>}
    {ISSUES.some(kind=>issues[kind].length)&&<div className="pg-issues" role="group" aria-label={t('확인할 곳으로 이동','Go to what needs a look')}>
      {ISSUES.filter(kind=>issues[kind].length).map(kind=>{
        const target=kind==='unlinked'||kind==='reused'?'cut':'beat',ids=issues[kind];
        return <button type="button" key={kind} data-kind={kind} onClick={()=>go(target,nextOf(ids,target==='cut'?cut?.clip_id:scene?.beat.id),true)}
          title={t('누를 때마다 다음 위치로 이동','Each press goes to the next one')}>{t(...ISSUE[kind])} <b>{ids.length}</b></button>;
      })}
    </div>}
  </div>;

  const watched=(row:Segment)=><small>{t('화면 확인 기록','Frame evidence')} {traceTime(row.watched_ms)} / {traceTime(row.ms)}</small>;
  const unproven=<small className="pg-unproven">{t('연결은 원본 구간 기준 · 시청자 이해 미검증','Linked by source span · Viewer understanding unverified')}</small>;

  let flow:ReactNode;
  if(scene) {
    const {beat}=scene;
    flow=<div className="pg-flow" ref={panel}>
      {column(t('원인','Cause'),'from',<>
        {scene.check&&scene.check!=='not_in_cut'&&alarm(t(...CHECK[scene.check]))}
        <Few key={beat.id} t={t} limit={2} rows={scene.causes.map(id=>sceneCard(id))}/>
        {scene.unknown.map(id=><div key={id}>{alarm(t('시트에 없는 원인 장면','Cause scene missing from sheet')+' · '+id)}</div>)}
        {!beat.needs?.length&&!scene.check&&none(t('적힌 원인 없음','No cause named'))}
      </>)}
      <span className="pg-join" data-off={!scene.causes.length||undefined}><ArrowRight size={16} aria-hidden/></span>
      <section className="pg-main" aria-label={t('선택한 장면','Selected scene')}>
        <div className="pg-kicker"><span>{t(`장면 ${scene.index+1}`,`Scene ${scene.index+1}`)}<small> / {scenes.length} · {beat.state==='observed'?t('화면에서 관찰','Observed'):t('기획만 있음','Planned only')}</small></span>
          {stepper(beatIds.map(id=>({id})),scene.index,'beat')}</div>
        <h3 tabIndex={-1} ref={heading}>{beat.situation}</h3>
        <dl>
          {beat.viewer&&<div><dt>{t('의도','Intent')}</dt><dd>{beat.viewer===design.promise?t('기획 약속과 같음','Same as the viewer promise'):beat.viewer}</dd></div>}
          {beat.devices?.map((device,i)=><div key={i}><dt>{DEVICE[device.kind]?t(...DEVICE[device.kind]):device.kind}</dt>
            <dd>{[device.line,device.note].filter(Boolean).join(' · ')||t('연출 계획','Planned')}</dd></div>)}
        </dl>
        <div className="pg-linked" data-none={!scene.parts.length||undefined}>
          <h4>{t('실제 컷','Actual cuts')}{!!scene.parts.length&&' '+scene.parts.length}
            {(scene.state==='partial'||scene.reused)&&<small className="pg-flag">{[scene.state==='partial'&&t('원본 일부만 사용','Partly used'),
              scene.reused&&t('같은 구간 재사용','Span reused')].filter(Boolean).join(' · ')}</small>}</h4>
          {scene.check==='not_in_cut'&&alarm(t(...CHECK.not_in_cut))}
          {scene.parts.length?<><div className="pg-film" data-one={scene.parts.length===1||undefined}><Few key={beat.id} t={t} limit={6} rows={scene.parts.map(part=>cutCard(part.segment,part.out_ms,partKey(beat.id,part)))}/></div>{unproven}</>:
            <p className="pg-gap">{scene.state==='no_footage'?t('연결된 원본이 없어 컷을 찾을 수 없습니다.','No footage is linked, so no cut can be found.'):
              scene.state?t('원본은 있지만 편집본에 이 구간이 없습니다.','Footage is linked, but this span is not in the cut.'):t('저장된 편집본이 없습니다.','There is no saved cut yet.')}</p>}
        </div>
      </section>
      <span className="pg-join" data-off={!scene.effects.length||undefined}><ArrowRight size={16} aria-hidden/></span>
      {column(t('결과','Result'),'to',scene.effects.length?<Few key={beat.id} t={t} limit={2} rows={scene.effects.map(id=>sceneCard(id))}/>:
        none(t('이 장면을 원인으로 적은 장면 없음','No scene names this as its cause')))}
    </div>;
  } else if(cut) {
    const shot=cutShots.get(cut.clip_id),beats=[...new Set(cut.beats.map(row=>row.beat))].filter(id=>byBeat.has(id));
    const places=[...(cut.reuse_of??[]),...(cut.reused_at??[])].flatMap(place=>{const row=byCut.get(place.clip_id);return row?[{row,at:place.out_ms}]:[];});
    flow=<div className="pg-flow" ref={panel}>
      {column(t('기획 장면','Planned scenes'),'from',beats.length?<Few key={cut.clip_id} t={t} limit={2} rows={beats.map(id=>sceneCard(id))}/>:none(t('연결된 시트 장면 없음','No linked scene')))}
      <span className="pg-join" data-off={!beats.length||undefined}><ArrowRight size={16} aria-hidden/></span>
      <section className="pg-main" aria-label={t('선택한 컷','Selected cut')}>
        <div className="pg-kicker"><span>{t(`컷 ${cut.index+1}`,`Cut ${cut.index+1}`)}<small> / {segments.length} · {t('서버 ','Server ')}{traceTime(cut.out_ms)}–{traceTime(cut.out_ms+cut.ms)}</small></span>
          {stepper(cutIds.map(id=>({id})),cut.index,'cut')}</div>
        <h3 tabIndex={-1} ref={heading}>{cutTitle(cut)}</h3>
        <div className="pg-film" data-one>{cutCard(cut,cut.out_ms,cut.clip_id,false)}</div>
        {watched(cut)}{unproven}
        {shot?<button type="button" className="pg-action" onClick={()=>onShot(shot)}>{t('이 컷에 쓴 제작 샷의 참조 보기','See references for this cut’s shot')}<ArrowRight size={14} aria-hidden/></button>:
          <small>{shotIds.has(cut.clip_id)?t('같은 ID의 샷 후보 · 실제 결과 연결 미확인','Same-ID shot candidate · result linkage unverified'):t('확인된 제작 샷 연결 없음','No verified production shot link')}</small>}
      </section>
      <span className="pg-join" data-off={!places.length||undefined} data-plain><ArrowRight size={16} aria-hidden/></span>
      {column(t('같은 원본을 쓴 컷','Same footage'),'to',places.length?<div className="pg-film"><Few key={cut.clip_id} t={t} limit={4} rows={places.map(({row,at})=>cutCard(row,at))}/></div>:none(t('재사용 없음','Not reused')))}
    </div>;
  } else flow=<p className="pg-empty" role="status">{focus?.kind==='shot'?t('이 샷의 결과가 사용된 서버 컷을 확인하지 못했습니다.','No verified saved cut uses this shot’s result.'):
    focus?t('선택했던 항목이 현재 시트나 편집본에 없습니다.','What was selected is no longer on the sheet or in the cut.'):t('시트에 장면이 없습니다.','No scenes on the sheet.')}</p>;

  const listStop=listed==='beats'?sceneStop:cutStop;
  const listIds=listed==='beats'?beatIds:cutIds;
  const listItem=(id:string,index:number,on:boolean,body:ReactNode)=><li key={id}><button type="button" data-stop aria-current={on||undefined} tabIndex={index===listStop?0:-1}
    onKeyDown={event=>walk(event,index,listIds)} onClick={()=>go(listed==='beats'?'beat':'cut',id)}>{body}</button></li>;
  return <section className="plan-graph" ref={root} aria-label={t('기획과 편집 그래프','Plan and cut graph')}>
    <header className="pg-promise"><h2>{t('기획 약속','Viewer promise')}<small>{t('서버 시트','Server sheet')} r{sheet.revision}</small></h2>
      <p>{design.promise||t('시트에 약속이 없습니다.','The sheet has no viewer promise.')}</p></header>
    {map}
    {flow}
    {(!!scenes.length||!!segments.length)&&<section className="pg-index" aria-label={t('전체 목록','Everything')}>
      <div className="pg-switch" role="group" aria-label={t('목록 기준','List by')}>
        <button type="button" aria-pressed={listed==='beats'} onClick={()=>list('beats')}>{t('모든 장면','All scenes')} {scenes.length}</button>
        <button type="button" aria-pressed={listed==='cuts'} onClick={()=>list('cuts')}>{t('모든 컷','All cuts')} {segments.length}</button>
      </div>
      <ol data-walk>{listed==='beats'?scenes.map((row,index)=>listItem(row.beat.id,index,row===scene,<>{scenePicture(row)}
          <span className="pg-card-text"><span className="pg-title"><b>{index+1}</b> {row.beat.situation}</span>
            <small>{row.go?traceTime(row.go.out_ms):absent(row)}{row.parts.length>1&&' · '+t(`컷 ${row.parts.length}개`,`${row.parts.length} cuts`)}</small>
            {row.check&&<small className="pg-flag">{t(...CHECK[row.check])}</small>}</span></>)):
        segments.map((row,index)=>listItem(row.clip_id,index,row===cut,<>{picture(row.clip_id)}
          <span className="pg-card-text"><span className="pg-title"><b>{index+1}</b> {cutTitle(row)}</span>
            <small>{traceTime(row.out_ms)}</small>
            {(row.state==='unlinked'||!!row.reuse_of?.length)&&<small className="pg-flag">{[row.state==='unlinked'&&t('기획 연결 없음','Not in the plan'),row.reuse_of?.length&&t('재사용','Reused')].filter(Boolean).join(' · ')}</small>}</span></>))}</ol>
      {!listIds.length&&none(listed==='beats'?t('시트에 장면이 없습니다.','No scenes on the sheet.'):t('서버에 저장된 편집 컷이 없습니다.','No saved cuts on the server.'))}
    </section>}
  </section>;
}
