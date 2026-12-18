import {useState} from 'react';
import {ReactFlow,Controls,Background,MarkerType,Position,type XYPosition} from '@xyflow/react';
import {Join,type Live} from './LiveCut';
import {arrangement,type Clip} from './manualModel';
import {linkMove} from './nodeOrder';
import type {Artifact} from './types';
import './editNodes.css';

export function EditNodes({live,clips,files,ko,index,pick,open}:{live?:Live;clips:Clip[];files:Artifact[];ko:boolean;index:number;pick:(i:number)=>void;open:()=>void}){
 const [positions,setPositions]=useState<Record<string,XYPosition>>({});
 const {starts,transitions,total}=arrangement(clips);
 const names={cut:'컷',black:'암전',slideright:'슬라이드',wipeleft:'와이프',dissolve:'디졸브'};
 const nodes=clips.map((c,i)=>{
  const f=files.find(a=>a.path===c.path);
  return {id:c.id,position:positions[c.id]??{x:0,y:i*126},sourcePosition:Position.Bottom,targetPosition:Position.Top,
   className:'edit-node'+(i===index?' current':''),ariaLabel:(i+1)+' '+c.name,
   data:{label:<>{f?.kind==='video'?<video muted playsInline preload="metadata" src={f.url+'#t='+(c.startMs+40)/1000}/>:f?.kind==='image'?<img alt="" src={f.url}/>:<span>—</span>}
    <div><small>{String(i+1).padStart(2,'0')} · {(starts[i]/1000).toFixed(2)}s</small><strong>{c.name}</strong>
    <small>{c.durationMs/1000}s · {c.cues.length} {ko?'자막':'CC'} · {c.fx?.length||0} FX</small></div></>}};
 });
 const edges=transitions.map((t,i)=>({id:'join'+i,source:clips[i].id,target:clips[i+1].id,
  label:(ko?names[t.type]:t.type)+(t.durationMs?' '+t.durationMs+'ms':''),labelBgStyle:{fill:'var(--surface)'},labelStyle:{fill:'var(--ink)',fontSize:11},
  style:{stroke:'var(--muted)',strokeWidth:1.6},markerEnd:{type:MarkerType.ArrowClosed,color:'var(--muted)'},data:{i}}));
 return <>
 <div className="graph-summary">{(total/1000).toFixed(2)}s · {live?(ko?'아래 점에서 다음 컷의 위 점으로 연결 · 선을 눌러 전환 편집':'Link bottom to top to reorder · Click a line for transitions'):(ko?'출력 순서 미리보기 · 편집을 열어 연결 변경':'Output order preview · Open editor to rewire')}</div>
 <div className="graph-canvas edit-nodes"><ReactFlow nodes={nodes} edges={edges} fitView fitViewOptions={{padding:.12,minZoom:.68,maxZoom:1}} minZoom={.08} maxZoom={2}
 deleteKeyCode={null} edgesReconnectable={false} nodesConnectable={!!live} elementsSelectable={false}
 onNodeDrag={(_,node)=>setPositions(p=>({...p,[node.id]:node.position}))}
 onNodeClick={(_,node)=>pick(clips.findIndex(c=>c.id===node.id))}
 onEdgeClick={(_,edge)=>pick(edge.data!.i)}
 onConnect={({source,target})=>{
  const m=linkMove(clips.map(c=>c.id),source,target);
  if(live&&m){live.move(m.from,m.to);setPositions({})}
 }}>
 <Background gap={16} size={1}/><Controls showInteractive={false}/></ReactFlow></div>
 <div className="mx-modes node-actions">
 {!live?<button onClick={open}>{ko?'노드 편집':'Edit nodes'}</button>:<>
 <Join clips={clips} i={index} ko={ko} onChange={v=>live.join(index,v)}/>
 {index>0&&<button onClick={()=>live.move(index,0)}>{ko?'맨 앞으로':'Move to start'}</button>}</>}
 <button onClick={()=>setPositions({})}>{ko?'자동 정렬':'Auto layout'}</button></div></>
}
