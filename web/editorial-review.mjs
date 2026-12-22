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
