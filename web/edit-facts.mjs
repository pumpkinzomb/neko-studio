// What an edit changed, measured from the two cuts: which kind of thing and in which direction. No wording of
// the film, of a note or of an agent is in here, so this is what memory may be built from and what may reach
// another project.
import {kindOf} from './memory-core.mjs';
import {arrangeTimeline} from './timeline.mjs';

// One subject and its opposite are the same thing the other way round. Both languages, so either one finds it.
const LINES={
 'captions.count':['text','자막 더 많이 · more captions','자막 더 적게 · fewer captions'],
 'captions.on_screen':['text','자막을 화면에 더 오래 · captions stay on screen longer','자막을 화면에 더 짧게 · captions stay on screen shorter'],
 'captions.length':['text','자막 문장을 더 길게 · longer caption lines','자막 문장을 더 짧게 · shorter caption lines'],
 'clips.count':['cut','컷 수를 더 많이 · more clips','컷 수를 더 적게 · fewer clips'],
 'clips.length':['cut','컷 길이를 더 길게 · clips held longer','컷 길이를 더 짧게 · clips trimmed tighter'],
 'clips.speed':['cut','컷 속도를 더 빠르게 · faster clips','컷 속도를 더 느리게 · slower clips'],
 'transitions.count':['cut','전환 효과 더 많이 · more transitions','전환 효과 더 적게 · fewer transitions'],
 'framing.zoom':['direction','화면을 더 가깝게 확대 · closer framing, zoomed in','화면을 더 넓게 축소 · wider framing, zoomed out'],
 'layers.count':['text','화면 레이어 더 많이 · more on-screen layers','화면 레이어 더 적게 · fewer on-screen layers'],
 'sound.level':['sound','원본 소리를 더 크게 · louder clip sound','원본 소리를 더 작게 · quieter clip sound'],
 'sound.tracks':['sound','음악과 효과음 더 많이 · more music and sound tracks','음악과 효과음 더 적게 · fewer music and sound tracks'],
 'ending.fade':['direction','마지막 페이드 더 길게 · longer fade at the end','마지막 페이드 더 짧게 · shorter fade at the end'],
};
const split=subject=>[subject.slice(0,-2),subject.at(-1)];
export const opposite=subject=>subject.slice(0,-1)+(subject.at(-1)==='+'?'-':'+');
export const factRole=subject=>LINES[split(subject)[0]][0];
export const factLine=subject=>{const [name,way]=split(subject);return LINES[name][way==='+'?1:2]};

const list=x=>Array.isArray(x)?x:[];
const level=c=>c.muted?0:c.gain??100;
/** How two caption lists of one clip pair up, in the order they play. Both are walked once. */
function pairCues(a,b){
 const by=q=>list(q).slice().sort((x,y)=>x.startMs-y.startMs),[x,y]=[by(a),by(b)],pairs=[];
 let i=0,j=0;
 while(i<x.length&&j<y.length){
  const p=x[i],q=y[j],shared=Math.min(p.endMs,q.endMs)-Math.max(p.startMs,q.startMs);
  if(shared>=Math.min(p.endMs-p.startMs,q.endMs-q.startMs)*.5){pairs.push([p,q]);i++;j++}
  else if(p.endMs<=q.endMs)i++;else j++;
 }
 return {pairs,more:y.length-x.length};
}
/**
 * [{subject:'captions.on_screen:+', count}], most changes first. `clip` looks at one clip only. A thing that went
 * both ways about as often has no direction and is left out.
 */
export function editFacts(before,after,{clip}={}){
 const ways=new Map(),add=(name,delta,n=1)=>{if(!delta)return;const w=ways.get(name)??[0,0];w[delta>0?0:1]+=n;ways.set(name,w)};
 const old=new Map(list(before?.clips).map(c=>[c.id,c])),now=new Map(list(after?.clips).map(c=>[c.id,c]));
 const only=clip!==undefined&&(old.has(clip)||now.has(clip));
 for(const [id,q] of now){
  const p=old.get(id);
  if(!p||only&&id!==clip)continue;
  const past=(x,y,by)=>Math.abs((y??0)-(x??0))>=by?(y??0)-(x??0):0;
  // In footage, not in playing time: a slower clip lasts longer without being held longer.
  add('clips.length',past(p.durationMs*(p.rate??1),q.durationMs*(q.rate??1),40));
  add('clips.speed',past(p.rate??1,q.rate??1,.01));
  add('framing.zoom',past(p.zoom??1,q.zoom??1,.01));
  add('sound.level',past(level(p),level(q),1));
  const {pairs,more}=pairCues(p.cues,q.cues);
  add('captions.count',more,Math.abs(more));
  for(const [a,b] of pairs){
   add('captions.on_screen',past(a.endMs-a.startMs,b.endMs-b.startMs,80));
   if(a.text!==b.text)add('captions.length',past([...String(a.text??'')].length,[...String(b.text??'')].length,2));
  }
 }
 if(!only){
  const count=(name,x,y)=>add(name,y-x,Math.abs(y-x));
  count('clips.count',old.size,now.size);
  const joins=draft=>list(draft?.clips).filter(c=>c.join).length;
  count('transitions.count',joins(before),joins(after));
  for(const [name,key] of [['layers.count','overlays'],['sound.tracks','tracks']])count(name,list(before?.[key]).length,list(after?.[key]).length);
  add('ending.fade',(after?.fadeOutMs??0)-(before?.fadeOutMs??0));
 }
 return [...ways].flatMap(([name,[up,down]])=>{
  const most=Math.max(up,down);
  return most>=2*Math.min(up,down)&&up!==down?[{subject:name+(up>down?':+':':-'),count:most}]:[];
 }).sort((a,b)=>b.count-a.count||(a.subject<b.subject?-1:1));
}
/** The clip that plays at this time of the cut. */
const playing=(draft,ms)=>{const clips=list(draft?.clips),{starts}=arrangeTimeline(clips);return clips.findLast((_,i)=>starts[i]<=ms)?.id};
/**
 * What one edit can teach about a remark: things that changed where it was made (a clip, or a time of the cut
 * before), of the reviewer's field when something there changed. An edit that changed more than `most` things
 * does not say which of them it was.
 */
export function lessonFacts(before,after,{clip,at,role,most=3}={}){
 if(!before||!after)return [];
 const here=clip===undefined&&at!==undefined?editFacts(before,after,{clip:playing(before,at)}):[];
 const facts=here.length?here:editFacts(before,after,{clip}),mine=role?facts.filter(f=>factRole(f.subject)===kindOf(role)):[];
 const chosen=mine.length?mine:facts;
 return chosen.length<=most?chosen:[];
}
/** A finished job in numbers, for another project that is like it. */
export const jobFacts=draft=>({clips:list(draft?.clips).length,captions:list(draft?.clips).reduce((n,c)=>n+list(c.cues).length,0),
 seconds:Math.round(list(draft?.clips).reduce((n,c)=>n+(c.durationMs??0),0)/1000)});
