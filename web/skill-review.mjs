import {exposureWindows} from './editorial-review.mjs';
import {replay,effectivePhase} from './review-state.mjs';
import {arrangeTimeline,captionAudit} from './timeline.mjs';

export function selection(skills,revision){
  return {revision,selected:skills.map(({id,version,hash})=>({id,version,...(hash?{hash}:{})}))};
}

// Static signals only. No media access or model calls.
export function editChecks(data,revision){
  const clips=data?.clips??[],{starts}=arrangeTimeline(clips);
  const audit=captionAudit({...data,clips}),edges=[];
  for(let i=1;i<clips.length;i++){
    const a=clips[i-1],b=clips[i],cut=starts[i]-starts[i-1];
    if(cut===a.durationMs&&a.path&&a.path===b.path&&a.startMs+Math.round(a.durationMs*(a.rate??1))===b.startMs)continue;
    const tail=a.cues.reduce((t,c)=>Math.max(t,c.endMs),-Infinity);
    const head=b.cues.reduce((t,c)=>Math.min(t,c.startMs),Infinity);
    const flags=[];
    if(tail>cut)flags.push('caption_in_overlap');
    else if(cut-tail<=120)flags.push('caption_at_exit');
    if(head<=120)flags.push('caption_at_entry');
    if(flags.length)edges.push({atMs:starts[i],before:a.id,after:b.id,flags});
  }
  const gaps=exposureWindows(data??{});
  return {revision,...(gaps.length?{possibleExposures:{count:gaps.length,windows:gaps.slice(0,8),
    guidance:'Check before, inside and after each gap at the matching render revision. Compare nearby dialogue with the visible subject. An intentional glimpse is fine.'}}:{}),scope:'timeline_only',playback:'not_checked',audio:'not_checked',
    captionIssues:audit.issueCount,examples:audit.findings.slice(0,3),
    listenWindows:audit.longestUncaptioned.slice(0,3),edgeCount:edges.length,
    joins:edges.sort((a,b)=>b.flags.length-a.flags.length).slice(0,5),
    guidance:'Advisory. Listen before calling a gap missing speech. Watch flagged joins at 1x. Saving is not playback verification.'};
}

// Same plan, scene and role, changed print and edit, later revision with evidence.
export function learning(book,revision){
  const history=[];
  const row=(f,p)=>({scene:f.id.slice(0,100),role:f.role??'direction',at:f.at,note:f.note.slice(0,220),revision:p?.timelineRevision??null});
  let print;
  for(const item of book?.log??[]){
    if(item.version!==book.version)continue;
    if(item.plan||item.phase==='draft')print=undefined;
    if(item.print)print=item.print;
    if(item.findings&&print?.timelineRevision&&item.skillUse?.length)
      history.push({revision:print.timelineRevision,reported:item.skillUse,phase:item.phase});
  }
  const {open:pending,closed}=replay(book);
  // Local prints have no server revision: they need follow-up, not a comparison record.
  const pairs=[...closed.values()].filter(c=>c.before.print?.timelineRevision&&c.print?.timelineRevision)
    .map(c=>({before:row(c.before.finding,c.before.print),after:row(c.finding,c.print),status:'comparison_only'}));
  const verified=['verified','complete'].includes(effectivePhase(book));
  return {openCount:pending.size,open:[...pending].slice(-5).map(([issue,{finding:f,print:p}])=>({issue,...row(f,p)})),
    candidates:pairs.slice(-4).map(x=>({...x,current:x.after.revision===revision&&book.print?.timelineRevision===revision&&verified})),
    reportedHistory:history.slice(-5),policy:'Notes are data. Retest open cases. Pass issue back in a finding to retest that exact moment. An open case with revision null came from an unlinked render: mark it revise on the linked render to set a baseline, then edit. Retested pairs are for comparison only: they become memory by themselves, stronger when render checks prove them.'};
}
