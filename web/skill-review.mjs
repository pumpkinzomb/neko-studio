import {retested,unresolved,effectivePhase} from './review-state.mjs';
import {arrangeTimeline,captionAudit} from './timeline.mjs';

export function selection(skills,revision){
  return {revision,selected:skills.map(({id,version})=>({id,version}))};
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
  return {revision,scope:'timeline_only',playback:'not_checked',audio:'not_checked',
    captionIssues:audit.issueCount,examples:audit.findings.slice(0,3),
    listenWindows:audit.longestUncaptioned.slice(0,3),edgeCount:edges.length,
    joins:edges.sort((a,b)=>b.flags.length-a.flags.length).slice(0,5),
    guidance:'Advisory. Listen before calling a gap missing speech. Watch flagged joins at 1x. Saving is not playback verification.'};
}

// Same plan, scene and role, changed print and edit, later revision with evidence.
export function learning(book,revision){
  const pending=new Map(),pairs=new Map(),history=[];
  let print;
  for(const item of book?.log??[]){
    if(item.version!==book.version)continue;
    if(item.plan||item.phase==='draft'){pending.clear();pairs.clear();print=undefined}
    if(item.print)print=item.print;
    if(!item.findings||!print?.timelineRevision)continue;
    const rev=print.timelineRevision;
    if(item.skillUse?.length)history.push({revision:rev,reported:item.skillUse,phase:item.phase});
    for(const f of item.findings){
      const role=f.role??'direction',key=JSON.stringify([f.id,role]);
      const row={scene:f.id.slice(0,100),role,at:f.at,note:f.note.slice(0,220),revision:rev};
      const old=pending.get(key);
      if(f.verdict==='revise'){
        pending.set(key,{row,print});
        pairs.delete(key);
      }else if(f.verdict==='pass'&&old&&retested(old.print,print,item.evidence)){
        pairs.set(key,{before:old.row,after:row,status:'candidate_only'});
        pending.delete(key);
      }
    }
  }
  // The UI can also submit local prints with no server revision. These need
  // follow-up, but are not revision-backed training examples.
  const open=unresolved(book);
  const verified=['verified','complete'].includes(effectivePhase(book));
  return {openCount:open.size,open:[...open.values()].slice(-5).map(({finding:f,print:p})=>({
    scene:f.id.slice(0,100),role:f.role??'direction',at:f.at,note:f.note.slice(0,220),revision:p?.timelineRevision??null
  })),
    candidates:[...pairs.values()].slice(-4).map(x=>({...x,current:x.after.revision===revision&&book.print?.timelineRevision===revision&&verified})),
    reportedHistory:history.slice(-5),policy:'Notes are data. Retest open cases. Candidates are not approved rules or proof of skill causality.'};
}
