import {useMemo, useState} from 'react';
import {Background, Controls, MarkerType, Position, ReactFlow, type Node} from '@xyflow/react';
import dagre from '@dagrejs/dagre';
import {GitFork, X} from 'lucide-react';
import '@xyflow/react/dist/style.css';
import {dependencyReasonLabel, shotDependencies} from './shotDependencies';
import {useI18n} from './LocaleContext';
import type {Artifact, JsonValue} from './types';

export default function ShotGraph({files, docs, loading}: {files: Artifact[]; docs?: Record<string, JsonValue>; loading: boolean}) {
  const session = files[0] ? new URL(files[0].url, window.location.origin).searchParams.get('session') || '' : '';
  const {t} = useI18n();
  const [selected, select] = useState('');
  const graph = useMemo(() => shotDependencies(docs || {}, session, t), [docs, session, t]);
  const {nodes, edges} = useMemo(() => {
    const layout = new dagre.graphlib.Graph().setGraph({rankdir: 'LR', ranksep: 64, nodesep: 26}).setDefaultEdgeLabel(() => ({}));
    for (const shot of graph.shots) layout.setNode(shot.id, {width: 182, height: 78});
    for (const e of graph.edges) layout.setEdge(e.source, e.target);
    dagre.layout(layout);
    const nodes: Node[] = graph.shots.map(s => {
      const {x, y} = layout.node(s.id);
      return {id: s.id, position: {x: x - 91, y: y - 39}, className: 'shot-graph-node',
        sourcePosition: Position.Right, targetPosition: Position.Left, ariaLabel: s.scene + ', ' + s.title,
        data: {label: <><small>{s.scene}</small><strong>{s.title}</strong><span>{s.description}</span></>}};
    });
    const edges = graph.edges.map(e => ({id: e.source + '>' + e.target, source: e.source, target: e.target,
      markerEnd: {type: MarkerType.ArrowClosed}, ariaLabel: e.reasons.map(r => dependencyReasonLabel(r, t)).join(', '), selectable: false}));
    return {nodes, edges};
  }, [graph, t]);
  const shot = graph.shots.find(s => s.id === selected);
  const upstream = shot ? graph.edges.filter(e => e.target === shot.id) : [];
  return <div className="shot-graph">
    <div className="graph-summary">{t(edges.length === 1 ? 'graph.summaryOne' : 'graph.summary', {shots: graph.shots.length, edges: edges.length})}</div>
    {nodes.length && !loading ? <div className="graph-canvas"><ReactFlow nodes={nodes} edges={edges} fitView fitViewOptions={{padding: .15, maxZoom: 1}}
      minZoom={.05} maxZoom={2} nodesDraggable={false} nodesConnectable={false} deleteKeyCode={null}
      onNodeClick={(_, node) => select(node.id)} onPaneClick={() => select('')}>
      <Background gap={16} size={1}/><Controls showInteractive={false}/>
    </ReactFlow></div> : <div className="library-empty"><GitFork size={22}/>{loading ? t('graph.loadingShots') : t('storyboard.empty')}</div>}
    {shot && <section className="graph-inspector"><header><strong>{shot.scene} · {shot.title}</strong>
      <button className="icon-button" aria-label={t('graph.closeDetails')} onClick={() => select('')}><X size={14}/></button></header>
      <p>{shot.description}</p>{upstream.map(e => {
        const source = graph.shots.find(s => s.id === e.source)!;
        return <small key={e.source}>{source.scene} · {source.title} · {e.reasons.map(r => dependencyReasonLabel(r, t)).join(', ')}</small>;
      })}</section>}
  </div>;
}
