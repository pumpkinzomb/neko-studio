import {GenerationGraph} from './GenerationGraph';
import {PlanningGraph,type GraphFocus} from './PlanningGraph';
import type {Sheet} from './IdeaSheet';
import {shotTimeline} from './production';
import {EditWorkflow} from './EditWorkflow';
import {EditAlternatives} from './EditAlternatives';
import {draftKey,shownClips} from './draftSync';
import {watchTimeline} from './timelinePull';
import {EditNodes} from './EditNodes';
import {arrangement,type Clip} from './manualModel';
import {LiveGraph,useLive} from './LiveCut';
import {useEffect, useMemo, useState} from 'react';
import {Background, Controls, MarkerType, Position, ReactFlow, useReactFlow, useStore, type Node} from '@xyflow/react';
import dagre from '@dagrejs/dagre';
import {Film, GitFork, Image as ImageIcon, Pencil, Play, X} from 'lucide-react';
import '@xyflow/react/dist/style.css';
import './graphAttribution.css';
import './shotGraphMedia.css';
import './shotGraphTrace.css';
import {dependencyReasonLabel, shotDependencies} from './shotDependencies';
import {useMotionLineage} from './useMotionLineage';
import {clipShotId, cutOccurrences, shotMediaIndex, shotResultOwners, shotThumbnail, verifiedCutShot} from './shotGraphMedia';
import {mediaUrl} from './useArtifactDocuments';
import {useI18n} from './LocaleContext';
import type {Artifact, JsonValue} from './types';
import type {Production} from './production';

const NODE_W = 182, NODE_H = 78;
/** Selection key for a production shot the graph has no node for yet. */
const PLAN = 'plan:';

/** Pans the graph to a shot picked in the timeline, keeping the user's zoom. */
function FocusNode({focus}: {focus: {id: string; seq: number} | null}) {
  const {getNode, getZoom, setCenter} = useReactFlow();
  const canvasSize = useStore(s => s.width + ":" + s.height);
  useEffect(() => {
    const node = focus && getNode(focus.id);
    if (!node) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    void setCenter(node.position.x + NODE_W / 2, node.position.y + NODE_H / 2, {zoom: Math.max(getZoom(), .6), duration: reduce ? 0 : 320});
  }, [focus, getNode, getZoom, setCenter, canvasSize]);
  return null;
}

// Graph-only labels; kept local so the shared catalogue stays untouched.
const TEXT = {
  en: {first: 'First frame', last: 'Last frame', clip: 'Clip', missing: 'Not generated', none: 'No frames or clip for this shot yet.',
    open: 'Open {label}', needsFrame: 'Needs keyframe', hasClip: 'Clip ready'},
  ko: {first: '첫 프레임', last: '마지막 프레임', clip: '클립', missing: '아직 없음', none: '이 샷에는 아직 프레임이나 클립이 없습니다.',
    open: '{label} 열기', needsFrame: '키프레임 필요', hasClip: '클립 있음'},
};

export default function ShotGraph({files, docs, loading, onPreview, planShotId, onEditPlanShot, onEditBoardShot, production, projectId, sheet, sheetStatus, allFiles=files}: {
  files: Artifact[]; docs?: Record<string, JsonValue>; loading: boolean;
  onPreview: (artifact: Artifact) => void;
  /** Maps a shot directory (trailing slash) to its saved plan shot, if any. */
  planShotId?: (dir: string) => string | undefined;
  onEditPlanShot?: (shotId: string, generation?:boolean) => void;
  onEditBoardShot?: (directory:string, shotId:string)=>void;
  sheet?:Sheet;
  sheetStatus?:'loading'|'ready'|'error';
  allFiles?:Artifact[];
  /** Plan references stay separate from the central edit timeline. */
  production?: Production | null;
  projectId?: string;
}) {
  const session = files[0] ? new URL(files[0].url, window.location.origin).searchParams.get('session') || '' : '';
  const {t, locale} = useI18n();
  const text = locale === 'ko' ? TEXT.ko : TEXT.en;
  const [selected, select] = useState('');
  const [trace,setTrace] = useState<GraphFocus>();
  const graph = useMemo(() => shotDependencies(docs || {}, session, t), [docs, session, t]);
  const media = useMemo(() => shotMediaIndex(files), [files]);
  const [focus, setFocus] = useState<{id: string; seq: number} | null>(null);
  const nodeForShot = useMemo(() => {
    const map = new Map<string, string>();
    if (planShotId) for (const s of graph.shots) {
      const id = planShotId(s.id + '/');
      if (id && !map.has(id)) map.set(id, s.id);
    }
    return map;
  }, [graph, planShotId]);
  const selectedShotId = selected.startsWith(PLAN) ? selected.slice(PLAN.length) : selected ? planShotId?.(selected + '/') : undefined;
  function selectFromTimeline(shotId: string) {
    const node = nodeForShot.get(shotId);
    select(node ?? PLAN + shotId);
    setTrace({kind:'shot',id:shotId});
    if (node) setFocus(f => ({id: node, seq: (f?.seq ?? 0) + 1}));
  }
  const owner=projectId||session;
  useEffect(()=>{
    function focusShot(e:Event){
      const d=(e as CustomEvent).detail;
      if(d?.id===owner&&d.shot)selectFromTimeline(d.shot);
    }
    window.addEventListener('neko-timeline-select',focusShot);
    return()=>window.removeEventListener('neko-timeline-select',focusShot);
  },[owner,nodeForShot]);
  const live=useLive(owner);
  const [fallback,setFallback]=useState<{owner:string;clips:Clip[]}>();
  const sourceDoc=allFiles.find(f=>f.path==='production/manual-edit.json')?.url;
  useEffect(()=>{
    if(live)return;
    let turn=0;
    // The open cut can change without an editor here.
    const read=()=>{
      const now=++turn;
      setFallback(undefined);
      void shownClips(owner??'',sourceDoc).then(clips=>{if(now===turn)setFallback({owner,clips})},()=>{if(now===turn)setFallback(undefined)});
    };
    read();
    const stop=watchTimeline(owner??'',()=>0,read);
    const storage=(event:StorageEvent)=>{if(event.key===null||event.key===draftKey(owner))read()};
    window.addEventListener('focus',read);
    window.addEventListener('storage',storage);
    return()=>{turn=-1;stop();window.removeEventListener('focus',read);window.removeEventListener('storage',storage)};
  },[owner,sourceDoc,!!live]);
  const [keptCount,countKept]=useState(0),[opened,sayOpened]=useState<{owner?:string;text:string}>();
  const clips=live?.clips??(fallback?.owner===owner?fallback.clips:undefined);
  const bound=useMemo(()=>new Map((clips||[]).map((clip,i)=>[clip.id,{clip,i,file:files.find(f=>f.path===clip.path)}])),[clips,files]);
  const productionShots=useMemo(()=>production?shotTimeline(production):[],[production]);
  const shotIds=useMemo(()=>new Set(productionShots.map(row=>row.shot.id)),[productionShots]);
  const {versions}=useMotionLineage(projectId??'',allFiles);
  const owners=useMemo(()=>{
    const manifestOutputs:[string,string][]=[];
    for(const [id,dir] of nodeForShot){
      const row=media.get(dir);
      for(const file of [row?.first,row?.last,row?.clip])if(file)manifestOutputs.push([file.path,id]);
    }
    return shotResultOwners(shotIds,allFiles,manifestOutputs,versions);
  },[shotIds,allFiles,nodeForShot,media,versions]);
  const savedCutShots=useMemo(()=>{
    const matches=new Map<string,string>();
    for(const segment of sheet?.board?.segments??[]){
      const current=bound.get(segment.clip_id)?.clip;
      const id=verifiedCutShot(current,segment.source.path,owners);
      if(id)matches.set(segment.clip_id,id);
    }
    return matches;
  },[sheet,bound,owners]);
  function openCut(id:string){
    const match=bound.get(id);
    if(!match||!clips)return;
    if(live)live.pick(match.i);
    else window.dispatchEvent(new CustomEvent('neko-open-cut',{detail:{id:owner,at:arrangement(clips).starts[match.i]/1000}}));
  }
  const {nodes: laidOut, edges} = useMemo(() => {
    const layout = new dagre.graphlib.Graph().setGraph({rankdir: 'LR', ranksep: 64, nodesep: 26}).setDefaultEdgeLabel(() => ({}));
    for (const shot of graph.shots) layout.setNode(shot.id, {width: NODE_W, height: NODE_H});
    for (const e of graph.edges) layout.setEdge(e.source, e.target);
    dagre.layout(layout);
    const nodes: Node[] = graph.shots.map(s => {
      const {x, y} = layout.node(s.id);
      const m = media.get(s.id), thumb = shotThumbnail(m);
      const id = planShotId?.(s.id + '/');
      const binding=id?[...bound.values()].find(entry=>clipShotId(entry.clip,owners)===id):undefined;
      const source=binding?.file;
      const plan = id ? production?.scenes.flatMap(sc=>sc.shots).find(row=>row.id===id)?.plan : undefined;
      return {id: s.id, width:NODE_W, height:NODE_H,
        handles:[{type:'source',position:Position.Right,x:NODE_W-3,y:NODE_H/2-3,width:6,height:6},
          {type:'target',position:Position.Left,x:-3,y:NODE_H/2-3,width:6,height:6}], position: {x: x - NODE_W / 2, y: y - NODE_H / 2}, className: 'shot-graph-node' + (thumb ? ' has-thumb' : ''),
        sourcePosition: Position.Right, targetPosition: Position.Left, ariaLabel: s.scene + ', ' + s.title,
        data: {label: <>
          {!thumb&&source&&binding?<span className="shot-graph-thumb">{source.kind==='video'?<video muted playsInline preload="metadata" src={source.url+'#t='+(binding.clip.startMs+40)/1000} style={{width:'100%',height:'100%',objectFit:'contain'}}/>:<img src={source.url} alt=""/>}</span>:thumb ? <span className="shot-graph-thumb"><img src={mediaUrl(thumb, true)} alt="" loading="lazy" decoding="async"/>
            {m?.clip && <Play size={11} aria-hidden="true"/>}</span>
            : <span className="shot-graph-thumb is-empty" aria-hidden="true">{m?.clip ? <Film size={14}/> : <ImageIcon size={14}/>}</span>}
          <span className="shot-graph-text"><strong>{plan ? s.scene.replace(/[^0-9]/g,'')+' / '+s.title : s.title}</strong><span title={plan?.scene}>{plan?.scene || s.description}</span>
            <small>{source&&binding ? (locale==='ko'?'원본 연결 · ':'Source · ')+(binding.clip.startMs/1000).toFixed(2)+'s' : m?.clip ? text.hasClip : thumb ? t('media.keyframe') : text.needsFrame}</small></span>
        </>}};
    });
    const edges = graph.edges.map(e => ({id: e.source + '>' + e.target, source: e.source, target: e.target,
      markerEnd: {type: MarkerType.ArrowClosed}, ariaLabel: e.reasons.map(r => dependencyReasonLabel(r, t)).join(', '), selectable: false}));
    return {nodes, edges};
  }, [graph, media, t, text, production, planShotId, bound, locale, owners]);
  // Selection is controlled so the timeline and graph always agree.
  const nodes = useMemo(() => laidOut.map(n => n.id === selected ? {...n, selected: true} : n), [laidOut, selected]);
  const shot = graph.shots.find(s => s.id === selected);
  const upstream = shot ? graph.edges.filter(e => e.target === shot.id) : [];
  const shotMedia = shot ? media.get(shot.id) : undefined;
  const uses=useMemo(()=>cutOccurrences(clips??[],selectedShotId,shotMedia,owners),[clips,selectedShotId,shotMedia,owners]);
  const [picked,setPicked]=useState<{owner:string;shot:string;clip:string}>();
  const pickedIndex=picked?.owner===owner&&picked.shot===selected&&clips?.some(c=>c.id===picked.clip)?clips.findIndex(c=>c.id===picked.clip):undefined;
  const editId = shot && onEditBoardShot ? planShotId?.(shot.id + '/') : undefined;
  const refShots = useMemo(()=>productionShots.map(({shot,number,scene})=>{
    const thumb = shotThumbnail(media.get(nodeForShot.get(shot.id)??''));
    return {id:shot.id,number,title:shot.plan.scene||scene.title,thumbnail:thumb&&mediaUrl(thumb,true)};
  }),[productionShots, nodeForShot, media]);
  const slots = shotMedia && ([['first', shotMedia.first], ['last', shotMedia.last], ['clip', shotMedia.clip]] as const);

  const [mode,setMode]=useState(projectId?'plan':'refs');
  const ko=locale==='ko', words=(k:string,e:string)=>ko?k:e;
  const modes=<div className="mx-modes trace-modes" role="group" aria-label={words('그래프 관점','Graph views')}>
    {[...(projectId?[['plan',words('기획·연출','Plan & cut')],['assets',words('생성 참조','Generation references')]]:[]),
      ['refs',words('카메라·키프레임','Camera & keyframes')],
      ...(clips?.length?[['nodes',words('편집 노드','Edit nodes')],['workflow',words('워크플로우','Workflow')],...(live?[['list',words('목록','List')]]:[])]:[])]
      .map(([v,label])=><button type="button" key={v} aria-pressed={mode===v} onClick={()=>setMode(v)}>{label}</button>)}</div>;
  const showShot=(id:string|undefined)=>{
    if(id)selectFromTimeline(id);
    else setTrace(undefined);
  };
  if(mode==='plan')return <div className="shot-graph">{modes}<PlanningGraph sheet={sheet} sheetStatus={sheetStatus} clips={clips} files={allFiles} projectId={owner} focus={trace}
    select={setTrace} cutShots={savedCutShots} shotIds={shotIds} onShot={id=>{showShot(id);setMode('assets')}} t={words}/></div>;
  if(mode==='assets')return <div className="shot-graph">{modes}<GenerationGraph projectId={projectId??''} shots={refShots}
    shotId={trace?.kind==='shot'?trace.id:undefined} onShot={showShot} onCut={id=>{setTrace({kind:'cut',id});setMode('plan')}}
    cuts={id=>(sheet?.board?.segments??[]).filter(row=>savedCutShots.get(row.clip_id)===id)} onEdit={onEditPlanShot} t={words}/></div>;
  if(live&&mode==='list')return <div className="shot-graph">{modes}<LiveGraph live={live} ko={ko}/></div>;
  if(clips?.length&&mode!=='refs'){
    const current=live?.index??pickedIndex??uses.find(u=>u.direct)?.i??0;
    if(mode==='workflow')return <div className="shot-graph">{modes}<EditWorkflow key={owner} said={opened?.owner===owner?opened?.text:undefined} files={files} live={live} owner={owner} clips={clips} ko={ko} index={current} pick={i=>{
      const clip=clips[i];
      if(!clip)return;
      const id=clipShotId(clip,owners);
      const key=(id&&nodeForShot.get(id))||PLAN+(id??clip.id);
      setPicked({owner,shot:key,clip:clip.id});
      select(key);
      setTrace({kind:'cut',id:clip.id});
      openCut(clip.id);
    }}/></div>;
    return <div className="shot-graph">{modes}<EditNodes key={owner} clips={clips} files={files} live={live} ko={ko} index={current}
      open={()=>openCut(clips[current].id)} pick={i=>{
        const clip=clips[i];
        if(!clip)return;
        const id=clipShotId(clip,owners);
        const node=id?nodeForShot.get(id):undefined;
        const key=node??PLAN+(id??clip.id);
        select(key);
        setTrace({kind:'cut',id:clip.id});
        setPicked({owner,shot:key,clip:clip.id});
        if(node)setFocus(f=>({id:node,seq:(f?.seq??0)+1}));
        if(live)live.pick(i);
        else if(id)window.dispatchEvent(new CustomEvent('neko-graph-select',{detail:{id:owner,shot:id}}));
      }}/></div>;
  }
  // Kept cuts are something to show, so a project with nothing else does not read as empty.
  const onlyKept=!!clips&&!nodes.length&&!loading&&keptCount>0;
  return <div className="shot-graph">{modes}
    {!onlyKept&&<><div className="graph-summary">{locale==='ko'?'기획 참조 · 카드를 눌러 원본과 연출 확인':'Plan references · Select a card to inspect'} · {t(edges.length === 1 ? 'graph.summaryOne' : 'graph.summary', {shots: graph.shots.length, edges: edges.length})}</div>
    {nodes.length && !loading ? <div className="graph-canvas"><ReactFlow nodes={nodes} edges={edges} fitView fitViewOptions={{padding: .15, maxZoom: 1}}
      minZoom={.05} maxZoom={2} nodesDraggable={false} nodesConnectable={false} deleteKeyCode={null}
      onNodeClick={(_, node) => {const i=live?.clips.findIndex(c=>clipShotId(c,owners)===planShotId?.(node.id+'/')&&owners.has(c.path));if(i!=null&&i>=0)live?.pick(i);if(!live)window.dispatchEvent(new CustomEvent('neko-graph-select',{detail:{id:owner,shot:planShotId?.(node.id+'/')}}));setFocus(null); select(node.id);const id=planShotId?.(node.id+'/');setTrace(id?{kind:'shot',id}:undefined)}} onPaneClick={() => {setFocus(null);select('')}}>
      <Background gap={16} size={1}/><Controls showInteractive={false}/><FocusNode focus={focus}/>
    </ReactFlow></div> : <div className="library-empty"><GitFork size={22}/>{loading ? t('graph.loadingShots') : t('storyboard.empty')}</div>}</>}
    {shot && <section className="graph-inspector"><header><strong>{shot.scene} · {shot.title}</strong>
      <button className="icon-button" aria-label={t('graph.closeDetails')} onClick={() => select('')}><X size={14}/></button></header>
      {[true,false].map(direct=>{
        const rows=uses.filter(row=>row.direct===direct);
        if(!rows.length)return null;
        const label=direct?(ko?'편집 타임라인':'Edit timeline'):(ko?'같은 원본을 사용하는 컷 후보':'Candidate cuts using the same media');
        const links=<div className="shot-cut-links">{rows.map(({clip,i,at})=>
          <button key={clip.id} type="button" title={clip.name} className="shot-edit-button"
            onClick={()=>{setPicked({owner,shot:selected,clip:clip.id});openCut(clip.id);setMode('nodes')}}>
            <Film size={13}/>#{i+1} · {Math.floor(at/60000)}:{((at%60000)/1000).toFixed(3).padStart(6,'0')}
          </button>)}</div>;
        return direct?<div key="timeline"><small>{label} · {rows.length}</small>{links}</div>:
          <details key="related"><summary>{label} · {rows.length}</summary>{links}</details>;
      })}
      {slots ? <div className="shot-graph-media">{slots.map(([key, item]) => <figure key={key}>
        {item ? <button type="button" className="shot-graph-tile" onClick={() => onPreview(item)}
          aria-label={text.open.replace('{label}', text[key])} title={text.open.replace('{label}', text[key])}>
          {item.kind === 'image' || item.previewUrl ? <img src={mediaUrl(item, true)} alt="" loading="lazy" decoding="async"/> : <Film size={18} aria-hidden="true"/>}
          {item.kind === 'video' && <Play size={14} className="shot-graph-play" aria-hidden="true"/>}
        </button> : <span className="shot-graph-tile is-empty">{text.missing}</span>}
        <figcaption>{text[key]}</figcaption></figure>)}</div>
        : uses.length?null:<p className="shot-graph-none">{text.none}</p>}
      {!editId && production && <small>{words('제작 샷 연결을 확인할 수 없어 읽기만 가능합니다.','Read-only until the production shot link is verified.')}</small>}
      {editId && <button type="button" className="shot-edit-button" onClick={() => onEditBoardShot?.(shot.id+'/',editId)}>
        <Pencil size={13}/>{t('board.editShot')}</button>}
      <details><summary>{locale==='ko'?'연출 상세':'Direction details'}</summary><p>{shot.description}</p></details>{upstream.map(e => {
        const source = graph.shots.find(s => s.id === e.source)!;
        return <small key={e.source}>{source.scene} · {source.title} · {e.reasons.map(r => dependencyReasonLabel(r, t)).join(', ')}</small>;
      })}</section>}
    {clips&&!clips.length&&!!owner&&<div className="edit-flow"><EditAlternatives owner={owner} clips={clips} index={0} files={files} ko={ko} pick={()=>{}} onKept={n=>{countKept(n);if(n)setMode('workflow')}} onSaid={text=>sayOpened({owner,text})}/></div>}
  </div>;
}
