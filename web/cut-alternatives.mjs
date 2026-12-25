// Whole cuts kept side by side. A cut that is not the current one lives in the 'alternative' scope of the
// edit store (append-only, like the timeline); the review document holds its name and where it is.
// The current cut follows the timeline, so nothing here copies what the creator is editing.
import {arrangeTimeline,captionAudit} from './timeline.mjs';
import {audible,captionFacts,sourceEnd} from './caption-state.mjs';

export const MAX_CUTS=12;
export const cutsOf=doc=>doc?.cuts??[];
export const cutLabel=text=>String(text??'').replace(/\s+/g,' ').trim().slice(0,80);
/** A name nobody uses yet, so two cuts are never told apart by an id alone. */
export function freeLabel(doc,want){
 const names=new Set(cutsOf(doc).map(c=>c.label)),base=cutLabel(want)||'Cut';
 for(let n=1;;n++){const name=n===1?base:base.slice(0,75)+' '+n;if(!names.has(name))return name}
}

const merge=spans=>{
 const out=[];
 for(const [a,b] of [...spans].sort((x,y)=>x[0]-y[0])){const last=out.at(-1);if(last&&a<=last[1])last[1]=Math.max(last[1],b);else out.push([a,b])}
 return out;
};
const overlap=(x,y)=>merge(x.flatMap(([a,b])=>y.flatMap(([c,d])=>Math.min(b,d)>Math.max(a,c)?[[Math.max(a,c),Math.min(b,d)]]:[])));
const minus=(spans,holes)=>holes.reduce((left,[a,b])=>left.flatMap(([x,y])=>b<=x||a>=y?[[x,y]]:[[x,a],[b,y]].filter(([p,q])=>q>p)),spans);
const total=spans=>spans.reduce((n,[a,b])=>n+b-a,0);
function footage(data,media){
 const by=new Map();
 for(const c of data.clips){const id=media(c.path);by.set(id,[...(by.get(id)??[]),[c.startMs,sourceEnd(c)]])}
 return new Map([...by].map(([k,v])=>[k,merge(v)]));
}
/** One cut in numbers and named moments. No judgement: which one is better is for whoever watches both. */
export function cutSummary(data){
 const {starts,total:length}=arrangeTimeline(data.clips),shots=data.clips.map(c=>c.durationMs).sort((a,b)=>a-b),audit=captionAudit(data);
 return {totalMs:length,clips:data.clips.length,median_shot_ms:shots[Math.floor(shots.length/2)]??0,longest_shot_ms:shots.at(-1)??0,
  beats:(data.markers??[]).slice().sort((a,b)=>a.at-b.at).slice(0,30).map(m=>({atMs:m.at,label:m.label})),
  opens_with:data.clips.slice(0,3).map((c,i)=>({clip_id:c.id,atMs:starts[i],text:c.cues[0]?.text.slice(0,80)})),
  silent_clips:data.clips.filter(c=>!audible(c)).length,captions:{...captionFacts(data.clips),static_issues:audit.issueCount}};
}
export function compareCuts(a,b,media){
 const x=footage(a,media),y=footage(b,media),shared=[],only_a=[],only_b=[];
 const rows=(id,spans)=>spans.filter(([p,q])=>q-p>=200).map(([start_ms,end_ms])=>({source:id,start_ms,end_ms}));
 let both=0,left=0,right=0;
 for(const id of new Set([...x.keys(),...y.keys()])){
  const p=x.get(id)??[],q=y.get(id)??[],s=overlap(p,q),pa=minus(p,s),qb=minus(q,s);
  both+=total(s);left+=total(pa);right+=total(qb);
  shared.push(...rows(id,s));only_a.push(...rows(id,pa));only_b.push(...rows(id,qb));
 }
 const top=list=>list.sort((p,q)=>(q.end_ms-q.start_ms)-(p.end_ms-p.start_ms)).slice(0,20).sort((p,q)=>p.source.localeCompare(q.source)||p.start_ms-q.start_ms);
 const reach=both+left+right;
 return {a:cutSummary(a),b:cutSummary(b),footage:{shared_ms:both,only_a_ms:left,only_b_ms:right,shared_share:reach?Math.round(both/reach*100)/100:0,
  counts:{shared:shared.length,only_a:only_a.length,only_b:only_b.length},shared:top(shared),only_a:top(only_a),only_b:top(only_b)},
  note:'Original ms of the main track, longest ranges first when there are more than 20. Numbers describe the cuts; watch both before preferring one.'};
}
