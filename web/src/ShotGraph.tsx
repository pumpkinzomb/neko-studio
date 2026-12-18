import {useMemo, useState} from 'react';
import {Background, Controls, MarkerType, Position, ReactFlow, type Node} from '@xyflow/react';
import dagre from '@dagrejs/dagre';
import {Film, GitFork, Image as ImageIcon, Pencil, Play, X} from 'lucide-react';
import '@xyflow/react/dist/style.css';
import './shotGraphMedia.css';
import {dependencyReasonLabel, shotDependencies} from './shotDependencies';
import {shotMediaIndex, shotThumbnail} from './shotGraphMedia';
import {mediaUrl} from './useArtifactDocuments';
import {useI18n} from './LocaleContext';
import type {Artifact, JsonValue} from './types';

// Graph-only labels; kept local so the shared catalogue stays untouched.
const TEXT = {
  en: {first: 'First frame', last: 'Last frame', clip: 'Clip', missing: 'Not generated', none: 'No frames or clip for this shot yet.',
    open: 'Open {label}', needsFrame: 'Needs keyframe', hasClip: 'Clip ready'},
  ko: {first: '첫 프레임', last: '마지막 프레임', clip: '클립', missing: '아직 없음', none: '이 샷에는 아직 프레임이나 클립이 없습니다.',
    open: '{label} 열기', needsFrame: '키프레임 필요', hasClip: '클립 있음'},
};

export default function ShotGraph({files, docs, loading, onPreview, planShotId, onEditPlanShot}: {
  files: Artifact[]; docs?: Record<string, JsonValue>; loading: boolean;
  onPreview: (artifact: Artifact) => void;
  /** Maps a shot directory (trailing slash) to its saved plan shot, if any. */
  planShotId?: (dir: string) => string | undefined;
  onEditPlanShot?: (shotId: string) => void;
}) {
  const session = files[0] ? new URL(files[0].url, window.location.origin).searchParams.get('session') || '' : '';
  const {t, locale} = useI18n();
  const text = locale === 'ko' ? TEXT.ko : TEXT.en;
  const [selected, select] = useState('');
  const graph = useMemo(() => shotDependencies(docs || {}, session, t), [docs, session, t]);
  const media = useMemo(() => shotMediaIndex(files), [files]);
  const {nodes, edges} = useMemo(() => {
    const layout = new dagre.graphlib.Graph().setGraph({rankdir: 'LR', ranksep: 64, nodesep: 26}).setDefaultEdgeLabel(() => ({}));
    for (const shot of graph.shots) layout.setNode(shot.id, {width: 182, height: 78});
    for (const e of graph.edges) layout.setEdge(e.source, e.target);
    dagre.layout(layout);
    const nodes: Node[] = graph.shots.map(s => {
      const {x, y} = layout.node(s.id);
      const m = media.get(s.id), thumb = shotThumbnail(m);
      return {id: s.id, position: {x: x - 91, y: y - 39}, className: 'shot-graph-node' + (thumb ? ' has-thumb' : ''),
        sourcePosition: Position.Right, targetPosition: Position.Left, ariaLabel: s.scene + ', ' + s.title,
        data: {label: <>
          {thumb ? <span className="shot-graph-thumb"><img src={mediaUrl(thumb, true)} alt="" loading="lazy" decoding="async"/>
            {m?.clip && <Play size={11} aria-hidden="true"/>}</span>
            : <span className="shot-graph-thumb is-empty" aria-hidden="true">{m?.clip ? <Film size={14}/> : <ImageIcon size={14}/>}</span>}
          <span className="shot-graph-text"><strong>{s.title}</strong><span>{s.description}</span>
            <small>{m?.clip ? text.hasClip : thumb ? t('media.keyframe') : text.needsFrame}</small></span>
        </>}};
    });
    const edges = graph.edges.map(e => ({id: e.source + '>' + e.target, source: e.source, target: e.target,
      markerEnd: {type: MarkerType.ArrowClosed}, ariaLabel: e.reasons.map(r => dependencyReasonLabel(r, t)).join(', '), selectable: false}));
    return {nodes, edges};
  }, [graph, media, t, text]);
  const shot = graph.shots.find(s => s.id === selected);
  const upstream = shot ? graph.edges.filter(e => e.target === shot.id) : [];
  const shotMedia = shot ? media.get(shot.id) : undefined;
  const editId = shot && onEditPlanShot ? planShotId?.(shot.id + '/') : undefined;
  const slots = shotMedia && ([['first', shotMedia.first], ['last', shotMedia.last], ['clip', shotMedia.clip]] as const);
  return <div className="shot-graph">
    <div className="graph-summary">{t(edges.length === 1 ? 'graph.summaryOne' : 'graph.summary', {shots: graph.shots.length, edges: edges.length})}</div>
    {nodes.length && !loading ? <div className="graph-canvas"><ReactFlow nodes={nodes} edges={edges} fitView fitViewOptions={{padding: .15, maxZoom: 1}}
      minZoom={.05} maxZoom={2} nodesDraggable={false} nodesConnectable={false} deleteKeyCode={null}
      onNodeClick={(_, node) => select(node.id)} onPaneClick={() => select('')}>
      <Background gap={16} size={1}/><Controls showInteractive={false}/>
    </ReactFlow></div> : <div className="library-empty"><GitFork size={22}/>{loading ? t('graph.loadingShots') : t('storyboard.empty')}</div>}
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
      <p>{shot.description}</p>{upstream.map(e => {
        const source = graph.shots.find(s => s.id === e.source)!;
        return <small key={e.source}>{source.scene} · {source.title} · {e.reasons.map(r => dependencyReasonLabel(r, t)).join(', ')}</small>;
      })}</section>}
  </div>;
}
