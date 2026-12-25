import {arrangement,type Draft} from './manualModel';
import {parseSubtitles,checkTimeline,MAX_CUES} from '../timeline.mjs';

// Transcript timestamps refer to the edited movie, not each camera file.
// A transition hands off at the incoming clip's first frame.
export function addDialogue(d:Draft,text:string){
 if(d.tracks?.some(t=>t.locked&&(t.role==='captions'||t.role==='main'||t.id===1)))throw Error('locked');
 const {starts,total}=arrangement(d.clips);
 const list=parseSubtitles(text,total,5000);
 let cursor=0,added=0;
 const clips=d.clips.map((c,i)=>{
  const start=starts[i],end=starts[i+1]??total;
  const cues=c.cues.slice();
  while(cursor<list.length&&list[cursor].endMs<=start)cursor++;
  for(let j=cursor;j<list.length&&list[j].startMs<end;j++){
   const q=list[j],startMs=Math.max(start,q.startMs)-start,endMs=Math.min(end,q.endMs)-start;
   if(endMs<=startMs)continue;
   if(cues.some(x=>startMs<x.endMs&&endMs>x.startMs)||cues.length>=MAX_CUES)throw Error('overlap');
   cues.push({text:q.text,startMs,endMs,...(q.check?{check:q.check}:{})});added++;
  }
  return {...c,cues:cues.sort((a,b)=>a.startMs-b.startMs)};
 });
 if(!added)throw Error('empty');
 return checkTimeline({...d,clips});
}
