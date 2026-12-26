import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {reviewCuts} from './edit-workflow.mjs';
import {arrangeTimeline} from './timeline.mjs';
import {TRACK} from './devices.mjs';

// Validate the entire graph, then evaluate only the requested dependency closure.
export function simulatePlan(project,data,{revision,steps,targets,only_clips},apply){
  const nodes=new Map(steps.map(s=>[s.id,s]));
  if(nodes.size!==steps.length)throw Error('Duplicate step');
  const active=new Set(),done=new Set();
  function visit(id){
    if(done.has(id))return;
    const step=nodes.get(id);
    if(!step||active.has(id))throw Error('Missing or cyclic dependency');
    active.add(id);
    for(const parent of step.after??[])visit(parent);
    active.delete(id);
    done.add(id);
  }
  for(const id of nodes.keys())visit(id);
  done.clear();
  // Target order must not change independent edits.
  const selected=new Set(targets??nodes.keys());
  for(const id of selected)if(!nodes.has(id))throw Error('Unknown target');
  for(const id of nodes.keys())if(selected.has(id))visit(id);
  let next=structuredClone(data);
  const order=[...done],changes=[];
  for(const id of order){
    const step=nodes.get(id);
    const prior=next;
    try{next=apply(next,step);}catch(error){throw Error('Cannot apply step '+id+(error?.message&&error.message!=='invalid timeline'?': '+error.message:''));}
    changes.push({id,operation:step.operation,clip_id:step.clip_id,changed:!isDeepStrictEqual(prior,next)});
  }
  const previous=new Map(data.clips.map((c,i)=>[c.id,{clip:c,left:data.clips[i-1]?.id}]));
  const affected=new Set();
  next.clips.forEach((clip,i)=>{
    const old=previous.get(clip.id),left=next.clips[i-1]?.id;
    if(!isDeepStrictEqual(old.clip,clip))affected.add(clip.id);
    if(old.left!==left){
      affected.add(clip.id);
      if(old.left)affected.add(old.left);
      if(left)affected.add(left);
    }
  });
  // The selected scenes are a promise about everything else: same content, same order.
  if(only_clips){
    const allowed=new Set(only_clips);
    if(only_clips.some(id=>!previous.has(id)))throw Error('Unknown selected scene');
    const rest=d=>d.clips.filter(c=>!allowed.has(c.id));
    const old=rest(data),kept=rest(next),escaped=old.filter((c,i)=>!isDeepStrictEqual(c,kept[i])).map(c=>c.id);
    // Markers and device layers follow their footage when a selected scene changes length.
    const others=({clips,markers,nextTrack,overlays,tracks,...d})=>({...d,overlays:(overlays??[]).filter(v=>!v.device),tracks:(tracks??[]).filter(t=>t.name!==TRACK)});
    const before=others(data),after=others(next);
    if(escaped.length||old.length!==kept.length||!isDeepStrictEqual(before,after))
      throw Error('Plan changes scenes outside the selection: '+escaped.slice(0,5).join(', '));
  }
  const summary=clips=>{
    const {rows,joins,audio,playback}=reviewCuts(clips,affected);
    return {duration_ms:arrangeTimeline(clips).total,rows,joins,audio,playback};
  };
  const instructions=steps.map(s=>Object.entries(s).sort(([a],[b])=>a.localeCompare(b)));
  const plan_id=createHash('sha256').update(JSON.stringify([project,revision,instructions,order,next])).digest('hex');
  return {next,report:{plan_id,changes,skipped:steps.filter(s=>!done.has(s.id)).map(s=>s.id),
    ...(only_clips?{only_clips,untouched_clips:data.clips.length-new Set(only_clips).size}:{}),affected_clips:[...affected],
    changed:!isDeepStrictEqual(data,next),before:summary(data.clips),after:summary(next.clips)}};
}
