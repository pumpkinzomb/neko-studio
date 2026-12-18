import {useEffect, useMemo, useState} from 'react';
import {Background, Controls, MarkerType, Position, ReactFlow, useReactFlow, useStore, type Node} from '@xyflow/react';
import dagre from '@dagrejs/dagre';
import {Film, GitFork, Image as ImageIcon, Pencil, Play, X} from 'lucide-react';
import '@xyflow/react/dist/style.css';
import './shotGraphMedia.css';
import {dependencyReasonLabel, shotDependencies} from './shotDependencies';
import {shotMediaIndex, shotThumbnail} from './shotGraphMedia';
import {mediaUrl} from './useArtifactDocuments';
import {useI18n} from './LocaleContext';
import type {Artifact, JsonValue} from './types';
import type {Production} from './production';
import CutTimeline from './cut/CutTimeline';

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

export default function ShotGraph({files, docs, loading, onPreview, planShotId, onEditPlanShot, production, projectId}: {
  files: Artifact[]; docs?: Record<string, JsonValue>; loading: boolean;
  onPreview: (artifact: Artifact) => void;
  /** Maps a shot directory (trailing slash) to its saved plan shot, if any. */
  planShotId?: (dir: string) => string | undefined;
  onEditPlanShot?: (shotId: string) => void;
  /** With a production, a filmstrip cut is shown under the graph. */
  production?: Production | null;
  projectId?: string;
}) {
  const session = files[0] ? new URL(files[0].url, window.location.origin).searchParams.get('session') || '' : '';
  const {t, locale} = useI18n();
  const text = locale === 'ko' ? TEXT.ko : TEXT.en;
  const [selected, select] = useState('');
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
    if (node) setFocus(f => ({id: node, seq: (f?.seq ?? 0) + 1}));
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
      const plan = id ? production?.scenes.flatMap(sc=>sc.shots).find(row=>row.id===id)?.plan : undefined;
      return {id: s.id, width:NODE_W, height:NODE_H,
        handles:[{type:'source',position:Position.Right,x:NODE_W-3,y:NODE_H/2-3,width:6,height:6},
          {type:'target',position:Position.Left,x:-3,y:NODE_H/2-3,width:6,height:6}], position: {x: x - NODE_W / 2, y: y - NODE_H / 2}, className: 'shot-graph-node' + (thumb ? ' has-thumb' : ''),
        sourcePosition: Position.Right, targetPosition: Position.Left, ariaLabel: s.scene + ', ' + s.title,
        data: {label: <>
          {thumb ? <span className="shot-graph-thumb"><img src={mediaUrl(thumb, true)} alt="" loading="lazy" decoding="async"/>
            {m?.clip && <Play size={11} aria-hidden="true"/>}</span>
            : <span className="shot-graph-thumb is-empty" aria-hidden="true">{m?.clip ? <Film size={14}/> : <ImageIcon size={14}/>}</span>}
          <span className="shot-graph-text"><strong>{plan ? s.scene.replace(/[^0-9]/g,'')+' / '+s.title : s.title}</strong><span title={plan?.scene}>{plan?.scene || s.description}</span>
            <small>{m?.clip ? text.hasClip : thumb ? t('media.keyframe') : text.needsFrame}</small></span>
        </>}};
    });
    const edges = graph.edges.map(e => ({id: e.source + '>' + e.target, source: e.source, target: e.target,
      markerEnd: {type: MarkerType.ArrowClosed}, ariaLabel: e.reasons.map(r => dependencyReasonLabel(r, t)).join(', '), selectable: false}));
    return {nodes, edges};
  }, [graph, media, t, text, production, planShotId]);
  // Selection is controlled so the timeline and graph always agree.
  const nodes = useMemo(() => laidOut.map(n => n.id === selected ? {...n, selected: true} : n), [laidOut, selected]);
  const shot = graph.shots.find(s => s.id === selected);
  const upstream = shot ? graph.edges.filter(e => e.target === shot.id) : [];
  const shotMedia = shot ? media.get(shot.id) : undefined;
  const editId = shot && onEditPlanShot ? planShotId?.(shot.id + '/') : undefined;
  const slots = shotMedia && ([['first', shotMedia.first], ['last', shotMedia.last], ['clip', shotMedia.clip]] as const);
  return <div className="shot-graph">
    <div className="graph-summary">{t(edges.length === 1 ? 'graph.summaryOne' : 'graph.summary', {shots: graph.shots.length, edges: edges.length})}</div>
    {nodes.length && !loading ? <div className="graph-canvas"><ReactFlow nodes={nodes} edges={edges} fitView fitViewOptions={{padding: .15, maxZoom: 1}}
      minZoom={.05} maxZoom={2} nodesDraggable={false} nodesConnectable={false} deleteKeyCode={null}
      onNodeClick={(_, node) => {setFocus(null); select(node.id)}} onPaneClick={() => {setFocus(null);select('')}}>
      <Background gap={16} size={1}/><Controls showInteractive={false}/><FocusNode focus={focus}/>
    </ReactFlow></div> : <div className="library-empty"><GitFork size={22}/>{loading ? t('graph.loadingShots') : t('storyboard.empty')}</div>}
    {production && production.scenes.some(sc => sc.shots.length > 0) && <CutTimeline production={production} projectId={projectId ?? ''}
      files={files} media={media} nodeForShot={nodeForShot} selectedShotId={selectedShotId} onSelectShot={selectFromTimeline}
      onEditShot={onEditPlanShot}/>}
    {shot && <section className="graph-inspector"><header><strong>{shot.scene} · {shot.title}</strong>
      <button className="icon-button" aria-label={t('graph.closeDetails')} onClick={() => select('')}><X size={14}/></button></header>
      {slots ? <div className="shot-graph-media">{slots.map(([key, item]) => <figure key={key}>
        {item ? <button type="button" className="shot-graph-tile" onClick={() => onPreview(item)}
          aria-label={text.open.replace('{label}', text[key])} title={text.open.replace('{label}', text[key])}>
          {item.kind === 'image' || item.previewUrl ? <img src={mediaUrl(item, true)} alt="" loading="lazy" decoding="async"/> : <Film size={18} aria-hidden="true"/>}
          {item.kind === 'video' && <Play size={14} className="shot-graph-play" aria-hidden="true"/>}
        </button> : <span className="shot-graph-tile is-empty">{text.missing}</span>}
        <figcaption>{text[key]}</figcaption></figure>)}</div>
        : <p className="shot-graph-none">{text.none}</p>}
      {editId && <button type="button" className="shot-edit-button" onClick={() => onEditPlanShot?.(editId)}>
        <Pencil size={13}/>{t('board.editShot')}</button>}
      <details><summary>{locale==='ko'?'연출 상세':'Direction details'}</summary><p>{shot.description}</p></details>{upstream.map(e => {
        const source = graph.shots.find(s => s.id === e.source)!;
        return <small key={e.source}>{source.scene} · {source.title} · {e.reasons.map(r => dependencyReasonLabel(r, t)).join(', ')}</small>;
      })}</section>}
  </div>;
}
