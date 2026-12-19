// Keyboard edits at the playhead for the manual editor. Each returns a new Draft
// built with the same model functions the buttons, trim handles and MCP edits use
// (splitClip, trimTo, arrangement), so the caller commits it through
// timelineCommit/change and it lands in history like any other edit.
import {arrangement,splitClip,type Draft} from './manualModel';
import {trimTo} from './trimModel';
import {MAX_CLIPS} from '../timeline.mjs';

// The timeline cap (5000), the same one MCP clip_split and device renders use.
export {MAX_CLIPS};

/** The Split button's and S key's rule: keep 100 ms and both transition handles on each side, at most MAX_CLIPS scenes. */
export function canSplitAt(d:Draft,index:number,time:number){
 const c=d.clips[index];
 if(!c||d.clips.length>=MAX_CLIPS)return false;
 const {transitions}=arrangement(d.clips);
 return time>=Math.max(100,2*(transitions[index-1]?.durationMs||0))&&time<=c.durationMs-Math.max(100,2*(transitions[index]?.durationMs||0));
}

/** Split scene `index` at scene-relative `time`; undefined when the rule forbids it. */
export function splitAtPlayhead(d:Draft,index:number,time:number):Draft|undefined{
 if(!canSplitAt(d,index,time))return;
 const c=d.clips[index];
 return {...d,clips:d.clips.flatMap(x=>x===c?splitClip(c,Math.round(time)):x)};
}

/**
 * I/O: move the selected scene's start or end to the playhead (output time).
 * trimTo applies source bounds, minimum lengths and transition handles; the
 * caller's timelineCommit applies ripple. Undefined when nothing would change.
 */
export function trimAtPlayhead(d:Draft,index:number,edge:'in'|'out',absoluteMs:number,fps:number){
 if(!d.clips[index])return;
 const result=trimTo(d,{index,track:1,edge},absoluteMs,[],0,fps);
 return result?.delta?result:undefined;
}

/** Cut boundaries on the output timeline: 0, every scene start, the main end and the overall end. */
export function cutBoundaries(d:Draft,total?:number){
 const {starts,total:mainEnd}=arrangement(d.clips);
 return [...new Set([0,...starts,mainEnd,...(total!=null?[total]:[])])].sort((a,b)=>a-b);
}
