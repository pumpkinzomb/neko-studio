import {ReactFlow,Background,Position,MarkerType,type Node} from '@xyflow/react';
import type {Workflow} from '../edit-workflow.mjs';
import type {Artifact} from './types';

export function WorkflowLinks({graph,ids,current,candidate,ko,select,connect}:{graph:Workflow;ids:Set<string>;current:string;candidate?:Artifact;ko:boolean;select:(id:string)=>void;connect?:(path:string)=>void}){
 const steps=graph.nodes.filter(n=>ids.has(n.id));
 const known=new Set(steps.map(n=>n.id));
 const edges=graph.edges.filter(e=>e.role!=='next'&&known.has(e.source)&&known.has(e.target));
 const depth=new Map([[current,0]]);
 for(let pass=0;pass<steps.length;pass++){
   let changed=false;
   for(const e of edges)if(depth.has(e.target)&&!depth.has(e.source)){
     depth.set(e.source,depth.get(e.target)!+1);changed=true;
   }
   if(!changed)break;
 }
 const extra=candidate?'asset:'+candidate.path:'';
 if(candidate&&!known.has(extra)){steps.push({id:extra,kind:'source',mediaId:candidate.path});depth.set(extra,1)}
 const cols=new Map<number,number>();
 const nodes:Node[]=steps.map(n=>{
   const level=depth.get(n.id)??1,row=cols.get(level)??0;
   cols.set(level,row+1);
   const label=n.id===current?'#'+(n.index!+1):n.mediaId?.split('/').pop();
   const roles={clip:ko?'컷':'Cut',source:ko?'소재':'Asset',video:ko?'영상':'Video',frame:ko?'시안':'Frame'};
   return {id:n.id,position:{x:-level*184,y:row*78},type:n.id===current?'output':edges.some(e=>e.target===n.id)?'default':'input',
     sourcePosition:Position.Right,targetPosition:Position.Left,
     className:'wf-node'+(n.id===extra?' candidate':''),ariaLabel:label,
     data:{label:<span title={n.mediaId}><small>{n.id===extra?(ko?'교체 후보':'Candidate'):roles[n.kind]}</small>{label}</span>}};
 });
 return <div className="wf-canvas">
   <ReactFlow key={JSON.stringify(nodes.map(n=>n.id))} nodes={nodes} edges={edges.map((e,i)=>({...e,id:String(i),markerEnd:{type:MarkerType.ArrowClosed}}))}
     fitView minZoom={0.1} fitViewOptions={{padding:.12,maxZoom:1}} nodesDraggable={false} nodesConnectable={!!connect}
     deleteKeyCode={null} edgesReconnectable={false} onNodeClick={(_,n)=>{if(known.has(n.id)&&n.id!==current)select(n.id)}}
     isValidConnection={link=>link.target===current&&!!link.source?.startsWith('asset:')&&!edges.some(e=>e.role==='source'&&e.source===link.source&&e.target===current)}
     onConnect={link=>connect?.(link.source.slice(6))}>
     <Background gap={16}/>
   </ReactFlow>
 </div>;
}
