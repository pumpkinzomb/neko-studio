import {arrangeTimeline} from './timeline.mjs';

// Rank jumps for human inspection; magnitude alone never marks a cut bad.
export function continuityChecks(clips){
 const {starts}=arrangeTimeline(clips);
 const jumps=[];
 for(let i=1;i<clips.length;i++){
   const a=clips[i-1],b=clips[i];
   if(a.path!==b.path)continue;
   const fromMs=a.startMs+Math.round(a.durationMs*(a.rate??1));
   const deltaMs=b.startMs-fromMs;
   if(Math.abs(deltaMs)<1)continue;
   jumps.push({atMs:starts[i],before:a.id,after:b.id,fromMs,toMs:b.startMs,deltaMs});
 }
 return {count:jumps.length,largest:jumps.sort((a,b)=>Math.abs(b.deltaMs)-Math.abs(a.deltaMs)).slice(0,12),
   guidance:'Check why the next decision follows, what the viewer knows and whether a reaction was lost. Intentional skips and teasers are fine.'};
}

// A text discrepancy is a listening prompt, never an automatic correction.
const words=s=>s.normalize('NFC').replace(/[\s.,!?…。，！？]/gu,'');
export function compareDialogue(clips,lines){
 const {starts}=arrangeTimeline(clips);
 const byId=new Map(clips.map((c,i)=>[c.id,i]));
 return lines.map(({clip_id,cue_index,heard})=>{
   const i=byId.get(clip_id),c=clips[i],q=c?.cues[cue_index];
   const ref={clip_id,cue_index};
   if(!q)return {...ref,result:'missing_cue'};
   return {...ref,atMs:starts[i]+q.startMs,endMs:starts[i]+q.endMs,
     sourceMs:c.startMs+Math.round(q.startMs*(c.rate??1)),
     sourceEndMs:c.startMs+Math.round(q.endMs*(c.rate??1)),
     result:!words(heard)?'unresolved':words(q.text)===words(heard)?'text_match':'relisten'};
 });
}

// Output time, not source time. A short gap between two covers is also visible,
// even when the layers are on different tracks. Never infer intent from timing.
export function exposureWindows({clips=[],overlays,tracks=[]}={}){
 const {starts,total,transitions}=arrangeTimeline(clips);
 const rows=new Map(tracks.map(t=>[t.id,t]));
 const covers=[],windows=[];
 function add(v,offset,limit){
  const track=rows.get(v.lane);
  if(track?.hidden||track&&track.type!=='visual'||v.hidden||v.mask||v.shape||v.label||v.keyframes?.length||
    v.size!==100||(v.opacity??100)!==100||!(/\.(mp4|mov|webm|m4v|png|jpe?g|webp)$/i.test(v.path??v.contentId??'')))return;
  const from=offset+v.at,to=Math.min(limit,from+v.duration);
  if(to>from)covers.push([from,to]);
 }
 if(overlays)overlays.forEach(v=>add(v,0,total));
 else clips.forEach((c,i)=>c.inserts?.forEach(v=>add(v,starts[i],starts[i]+c.durationMs)));
 if(!covers.length)return windows;
 const spans=[];
 for(const [a,b] of covers.sort((x,y)=>x[0]-y[0])){
  const last=spans.at(-1);
  if(last&&a<=last[1])last[1]=Math.max(last[1],b);
  else spans.push([a,b]);
 }
 clips.forEach((c,i)=>{
  // Leave dissolves to decoded-picture review.
  const start=starts[i]+(transitions[i-1]?.durationMs??0),end=starts[i]+c.durationMs-(transitions[i]?.durationMs??0);
  let cursor=start;
  function gap(to,edge){
   const ms=to-cursor;
   if(ms<=0||ms>250)return;
   windows.push({clip_id:c.id,edge,startMs:cursor,endMs:to,exposedMs:ms,
    cueIndexes:(c.cues??[]).flatMap((q,k)=>starts[i]+q.startMs<to+500&&starts[i]+q.endMs>cursor-500?[k]:[]).slice(0,3),
    times_ms:[...new Set([cursor-40,cursor+Math.floor(ms/2),to-1,to+40].filter(t=>t>=0&&t<total))]});
  }
  for(const [a,b] of spans){
   if(b<=start||a>=end)continue;
   if(cursor>start||!transitions[i-1]?.durationMs)gap(a,cursor===start?'entry':'between');
   cursor=Math.max(cursor,b);
  }
  if(cursor>start&&!transitions[i]?.durationMs)gap(end,'exit');
 });
 return windows;
}
