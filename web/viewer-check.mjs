import {arrangeTimeline} from './timeline.mjs';
import {readableMs,shownClip} from './caption-state.mjs';

// Editorial prompts, not a pass/fail standard. All times are output times.
export function viewerCheck(draft){
 const clips=draft?.clips??[],{starts,total}=arrangeTimeline(clips);
 const cues=[];
 for(const [i,c] of clips.entries())for(const [index,q] of (c.cues??[]).entries()){
  const start=starts[i]+q.startMs,end=starts[i]+q.endMs;
  const text=q.text.trim(),style=q.typography??{};
  const title=!!draft.heading&&text===draft.heading.trim()||
    ((style.size??0)>=60&&Math.abs((q.point?.y??1)-.5)<.3);
  const letters=Array.from(text.replace(/\s/g,'')).length;
  const target=title?Math.max(2600,Math.ceil(letters*1000/6)+300):Math.max(readableMs(text),Math.ceil(letters*100)+300);
  const visible=end-start-(style.exit?style.exitMs??0:0);
  const reasons=[];
  if(visible<target)reasons.push('reading');
  if(q.point&&(q.point.x<.08||q.point.x>.92||q.point.y<.08||q.point.y>.92))reasons.push('edge');
  if(title&&q.point&&(Math.abs(q.point.y-.5)>.1||Math.abs(q.point.x-.5)>.1))reasons.push('placement');
  if(text.split('\n').length>3)reasons.push('lines');
  cues.push({clip:c.id,index,start,end,visible,target,reasons,text:text.slice(0,80),title});
 }
 cues.sort((a,b)=>a.start-b.start);
 const attention=[];
 let last;
 for(const c of cues){
  const gap=c.start-(last?.end??-Infinity);
  if(last&&last.text!==c.text){
   if(gap<0)c.reasons.push('overlap');
   else if(gap>0&&gap<150)c.reasons.push('flash');
  }
  if(!last||c.end>last.end)last=c;
  if(c.title||c.reasons.length)attention.push(c);
 }
 return {total,cueCount:cues.length,attentionCount:attention.length,attention:attention.slice(0,60),
  checks:['title_promise','scene_continuity','reading_and_placement','exit_and_reaction'],
  requiresPlayback:true};
}

export function printKey(draft,output){
 // Notes to whoever works on the captions change no picture, so they never make a render outdated.
 const shown=draft?.clips?{...draft,clips:draft.clips.map(shownClip)}:draft;
 return JSON.stringify({draft:shown,output,view:'none',region:null},(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
}
