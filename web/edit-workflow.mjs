import {arrangeTimeline,captionAudit,checkTimeline} from './timeline.mjs';

// Derive lineage from exact recorded inputs. Never infer shot ownership from a shared source.
export function editWorkflow(clips,versions=[],identify=p=>p){
 const byFile=new Map(),nodes=new Map(),edges=new Map();
 for(const v of versions)if(v.status==='ready'&&v.file&&['video','frame'].includes(v.kind)&&!byFile.has(v.file))byFile.set(v.file,v);
 const add=(id,kind,detail={})=>{
   if(!nodes.has(id))nodes.set(id,{id,kind,...detail});
   return id;
 };
 const link=(source,target,role)=>{
   if(source!==target)edges.set(JSON.stringify([source,target,role]),{source,target,role});
 };
 const visited=new Set();
 function asset(path){
   const id='asset:'+identify(path);
   const v=byFile.get(path);
   if(visited.has(id))return id;
   visited.add(id);
   add(id,v?.kind??'source',{mediaId:identify(path),...(v?.shot&&v.shot!=='draft'?{shot:v.shot}:{})});
   if(v?.frame)link(asset(v.frame),id,'start');
   if(!v?.frame||!byFile.has(v.frame))for(const ref of v?.references??[]){
     if(ref?.path)link(asset(ref.path),id,'reference');
   }
   return id;
 }
 const {starts,total}=arrangeTimeline(clips);
 clips.forEach((clip,index)=>{
   const id=add('clip:'+clip.id,'clip',{clipId:clip.id,index,at:starts[index],duration:clip.durationMs,sourceAt:clip.startMs});
   link(asset(clip.path),id,'source');
   for(const layer of [...(clip.inserts??[]),...(clip.fx??[])])if(layer.path)link(asset(layer.path),id,'layer');
   if(index)link('clip:'+clips[index-1].id,id,'next');
 });
 return {nodes:[...nodes.values()],edges:[...edges.values()],totalMs:total};
}

// The timeline stays authoritative. Rewiring preserves all clip-relative work and output timing.
export function rewireCuts(draft,ids,from,to,lengthMs){
 const targets=new Set(ids);
 if(!targets.size||targets.size!==ids.length||from===to||!to)throw Error('selection');
 const clips=draft.clips.map(c=>{
   if(!targets.delete(c.id))return c;
   if(c.path!==from)throw Error('stale');
   if(lengthMs!==null&&(!Number.isSafeInteger(lengthMs)||c.startMs+Math.ceil(c.durationMs*(c.rate??1))>lengthMs))throw Error('short');
   // What was heard belongs to the old footage.
   const {heard,quiet,...rest}=c;
   return {...rest,path:to};
 });
 if(targets.size)throw Error('stale');
 const next={...draft,clips};
 checkTimeline(next);
 return next;
}

// Inspect only requested cuts and their real adjacent joins, never stitch disjoint cuts together.
export function reviewCuts(clips,ids){
 const pick=new Set(ids),{starts}=arrangeTimeline(clips);
 const rows=[],joins=[];
 clips.forEach((c,i)=>{
   if(pick.has(c.id)){
     const audit=captionAudit({clips:[c]});
     rows.push({id:c.id,at:starts[i],end:starts[i]+c.durationMs,captionIssues:audit.issueCount,
       gaps:audit.longestUncaptioned.map(g=>({start:starts[i]+g.startMs,end:starts[i]+g.endMs}))});
   }
   if(!i||(!pick.has(c.id)&&!pick.has(clips[i-1].id)))return;
   const a=clips[i-1],at=starts[i];
   const end=a.cues.reduce((t,q)=>Math.max(t,starts[i-1]+q.endMs),-Infinity);
   const start=c.cues.reduce((t,q)=>Math.min(t,at+q.startMs),Infinity);
   const flags=[];
   if(end>start)flags.push('overlap');
   if(end>=at-120)flags.push('exit');
   if(start<=at+120)flags.push('entry');
   joins.push({before:a.id,after:c.id,at,flags});
 });
 if(rows.length!==pick.size)throw Error('stale');
 return {rows,joins,playback:'not_checked',audio:'not_checked'};
}

// Play order is not a dependency: replacing A must not invalidate every later cut.
export function impactedCuts(graph,id){
 const seen=new Set([id]),out=new Map();
 for(const edge of graph.edges){
   if(edge.role==='next')continue;
   if(!out.has(edge.source))out.set(edge.source,[]);
   out.get(edge.source).push(edge.target);
 }
 for(const key of seen)for(const child of out.get(key)??[])seen.add(child);
 return graph.nodes.filter(n=>n.kind==='clip'&&seen.has(n.id));
}
