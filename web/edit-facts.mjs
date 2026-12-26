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
/** The thing itself, whichever way it went. */
export const factName=subject=>split(subject)[0];
export const factRole=subject=>LINES[split(subject)[0]][0];
export const factLine=subject=>{const [name,way]=split(subject);return LINES[name][way==='+'?1:2]};

const list=x=>Array.isArray(x)?x:[];
const level=c=>c.muted?0:c.gain??100;
// Times of the footage, not of the cut, so a piece is the same piece whichever clip shows it and however fast.
const TOUCH=40;
const span=c=>[c.startMs,c.startMs+c.durationMs*(c.rate??1)];
/** The parts of `spans`, sorted and apart as footage() makes them, between two times. Asked for every caption, so it looks up where to start. */
function shared(spans,[from,to]){
 let low=0,high=spans.length;
 while(low<high){const mid=(low+high)>>1;if(spans[mid][1]>from)high=mid;else low=mid+1}
 const out=[];
 for(let i=low;i<spans.length&&spans[i][0]<to;i++){const a=Math.max(spans[i][0],from),b=Math.min(spans[i][1],to);if(b>a)out.push([a,b])}
 return out;
}
const long=spans=>spans.reduce((n,[a,b])=>n+b-a,0);
/** What of each file a cut shows: Map path → [[from, to]], in order and without overlaps. */
function footage(draft){
 const out=new Map();
 for(const c of list(draft?.clips)){if(!out.has(c.path))out.set(c.path,[]);out.get(c.path).push(span(c))}
 for(const [path,spans] of out)out.set(path,spans.sort((x,y)=>x[0]-y[0]).reduce((l,x)=>{const last=l.at(-1);if(last&&x[0]<=last[1]+TOUCH)last[1]=Math.max(last[1],x[1]);else l.push([...x]);return l},[]));
 return out;
}
/** Captions by the footage they are on. The halves of one that a cut went through are one again. */
function captionsOn(draft,where){
 const by=new Map();
 for(const c of list(draft?.clips))for(const q of list(c.cues)){
  const rate=c.rate??1,from=c.startMs+q.startMs*rate,to=c.startMs+q.endMs*rate,seen=shared(where(c.path),[from,to]);
  if(!seen.length)continue;
  if(!by.has(c.path))by.set(c.path,[]);
  by.get(c.path).push({from,to,rate,text:String(q.text??''),seen});
 }
 for(const [path,cues] of by)by.set(path,cues.sort((x,y)=>x.from-y.from).reduce((l,q)=>{
  const last=l.at(-1);
  if(last?.text===q.text&&q.from<=last.to+TOUCH){last.to=Math.max(last.to,q.to);last.seen=shared(where(path),[last.from,last.to])}
  else l.push(q);
  return l;
 },[]));
 return by;
}
/** How two lists of captions pair up, in the order of the footage. Both are walked once. */
function pairCues(x,y){
 const pairs=[],lone=[0,0],whole=(q,k)=>{if(long(q.seen)>=(q.to-q.from)*.5)lone[k]++},ends=q=>[q.seen[0][0],q.seen.at(-1)[1]];
 let i=0,j=0;
 while(i<x.length||j<y.length){
  const p=x[i],q=y[j];
  if(!p){whole(q,1);j++;continue}
  if(!q){whole(p,0);i++;continue}
  const [a,b]=ends(p),[c,d]=ends(q);
  if(Math.min(b,d)-Math.max(a,c)>=Math.min(b-a,d-c)*.5){pairs.push([p,q]);i++;j++}
  else if(b<=d){whole(p,0);i++}else{whole(q,1);j++}
 }
 return {pairs,more:lone[1]-lone[0]};
}
/** Tracks something can be heard from. A picture or text track, or an empty one, is no music. */
const heardTracks=d=>list(d?.tracks).filter(t=>t.type==='audio'&&list(d?.overlays).some(v=>v.lane===t.id));
const LOOK=['rate','zoom','gain','muted','grade','focusX','fit','lane'];
/** How many pieces a list shows: two that touch in the footage and look the same are still one. */
const piecesOf=(items,touch)=>items.filter((c,i)=>!(i&&touch(items[i-1],c)&&LOOK.every(k=>items[i-1][k]===c[k]))).length;
const apart=(a,b)=>Math.sign(a)===Math.sign(b)?Math.sign(a)*Math.min(Math.abs(a),Math.abs(b)):0;
/**
 * [{subject:'captions.on_screen:+', count}], most changes first. `clip` looks at one clip only. A thing that went
 * both ways about as often has no direction and is left out.
 *
 * It names a thing only when that thing itself changed. A split shortens nothing, a trim says nothing about the
 * captions and transitions that went with the picture, and another speed says nothing about how long captions stay.
 */
export function editFacts(before,after,{clip}={}){
 const ways=new Map(),add=(name,delta,n=1)=>{if(!delta)return;const w=ways.get(name)??[0,0];w[delta>0?0:1]+=n;ways.set(name,w)};
 const old=new Map(list(before?.clips).map(c=>[c.id,c])),now=new Map(list(after?.clips).map(c=>[c.id,c]));
 const only=clip!==undefined&&(old.has(clip)||now.has(clip)),was=footage(before),is=footage(after);
 const past=(x,y,by)=>Math.abs((y??0)-(x??0))>=by?(y??0)-(x??0):0;
 for(const [id,q] of now){
  const p=old.get(id);
  if(!p||only&&id!==clip)continue;
  // Footage that came to this clip and was nowhere before, less what it had and is nowhere now.
  if(p.path===q.path)add('clips.length',past(long([span(p)])-long(shared(is.get(p.path)??[],span(p))),long([span(q)])-long(shared(was.get(q.path)??[],span(q))),TOUCH));
  add('clips.speed',past(p.rate??1,q.rate??1,.01));
  add('framing.zoom',past(p.zoom??1,q.zoom??1,.01));
  add('sound.level',past(level(p),level(q),1));
 }
 // Captions are compared on the footage that both cuts show.
 const mine=only?[old.get(clip),now.get(clip)].filter(Boolean):null;
 const where=path=>(was.get(path)??[]).flatMap(s=>shared(is.get(path)??[],s)).flatMap(s=>mine?shared(footage({clips:mine}).get(path)??[],s):[s]);
 const kept=new Map([...was.keys()].map(path=>[path,where(path)])),on=path=>kept.get(path)??[];
 const [x,y]=[captionsOn(before,on),captionsOn(after,on)];
 for(const path of new Set([...x.keys(),...y.keys()])){
  const {pairs,more}=pairCues(x.get(path)??[],y.get(path)??[]);
  add('captions.count',more,Math.abs(more));
  for(const [a,b] of pairs){
   // Longer on screen and over more of the footage: either one alone is what another speed does.
   add('captions.on_screen',apart(past(long(a.seen)/a.rate,long(b.seen)/b.rate,80),past(long(a.seen),long(b.seen),80)));
   if(a.text!==b.text)add('captions.length',past([...a.text].length,[...b.text].length,2));
  }
 }
 if(!only){
  const count=(name,...deltas)=>{const d=deltas.reduce(apart);add(name,d,Math.abs(d))};
  const cuts=(draft)=>piecesOf(list(draft?.clips),(a,b)=>a.path===b.path&&Math.abs(span(a)[1]-b.startMs)<=TOUCH&&a.join?.to!==b.id);
  count('clips.count',now.size-old.size,cuts(after)-cuts(before));
  // Between two clips that both cuts show. One that came or left with a clip is not a choice of its own.
  const joins=(draft,other)=>{const stays=c=>long(shared(other.get(c.path)??[],span(c)))>=long([span(c)])*.5;
   return list(draft?.clips).filter((c,i,l)=>c.join?.to&&c.join.to===l[i+1]?.id&&stays(c)&&stays(l[i+1])).length};
  count('transitions.count',joins(after,was)-joins(before,is));
  const laid=l=>{const order=l.slice().sort((a,b)=>(a.lane??0)-(b.lane??0)||(a.at??0)-(b.at??0));
   return [l.length,piecesOf(order,(a,b)=>a.path!==undefined&&a.path===b.path&&Math.abs((a.at??0)+(a.duration??0)-(b.at??0))<=TOUCH)]};
  for(const [name,rows] of [['layers.count',d=>list(d?.overlays)],['sound.tracks',heardTracks]]){const [a,b]=[laid(rows(before)),laid(rows(after))];count(name,b[0]-a[0],b[1]-a[1])}
  add('ending.fade',(after?.fadeOutMs??0)-(before?.fadeOutMs??0));
 }
 return [...ways].flatMap(([name,[up,down]])=>{
  const most=Math.max(up,down);
  return most>=2*Math.min(up,down)&&up!==down?[{subject:name+(up>down?':+':':-'),count:most}]:[];
 }).sort((a,b)=>b.count-a.count||(a.subject<b.subject?-1:1));
}
/**
 * The same subjects for two whole cuts that share no clips to compare one by one: how the averages and counts differ.
 * A tenth is where a difference is called one. It only decides what is listed; nobody reacts to it, so there is
 * nothing to learn it from.
 */
const mean=x=>x.length?x.reduce((a,b)=>a+b,0)/x.length:null;
/** The twelve averages and counts two whole cuts are compared by. Also what a record of a change keeps of the cut. */
export function cutMeasures(draft){
  const clips=list(draft?.clips),cues=clips.flatMap(c=>list(c.cues));
  return {'captions.count':cues.length,'captions.on_screen':mean(cues.map(q=>q.endMs-q.startMs)),'captions.length':mean(cues.map(q=>[...String(q.text??'')].length)),
   'clips.count':clips.length,'clips.length':mean(clips.map(c=>c.durationMs*(c.rate??1))),'clips.speed':mean(clips.map(c=>c.rate??1)),'transitions.count':clips.filter(c=>c.join).length,
   'framing.zoom':mean(clips.map(c=>c.zoom??1)),'layers.count':list(draft?.overlays).length,'sound.level':mean(clips.map(level)),'sound.tracks':heardTracks(draft).length,'ending.fade':draft?.fadeOutMs??0};
}
export function cutFacts(before,after){
 const [x,y]=[cutMeasures(before),cutMeasures(after)];
 return Object.keys(x).flatMap(name=>x[name]===null||y[name]===null||Math.abs(y[name]-x[name])<=Math.max(x[name],y[name])*.1?[]:[{subject:name+(y[name]>x[name]?':+':':-'),count:1}]);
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

// ---- The edit as it stood after one change, in numbers. A record keeps this; nothing here is a judgement.
export const MEASURE=1,SNAPSHOT_BYTES=2000;
const round=(x,by=1)=>x===null||x===undefined?x:Math.round(x*by)/by;
const size=x=>Buffer.byteLength(JSON.stringify(x));
/** Parts of the cut when no plan says where its sections are. Three is hand-set. */
const SECTIONS=3;
/**
 * {length_ms, clips, captions, means, pace, sound, text, structure, sources, effects}, within SNAPSHOT_BYTES.
 * design: the saved design (scene-design.mjs), for the order of its beats. A key whose field does not exist is left out.
 */
export function cutSnapshot(draft,design){
 const clips=list(draft?.clips),{starts,total}=arrangeTimeline(clips),shown=c=>c.durationMs,cues=clips.flatMap(c=>list(c.cues)),minutes=total/60000||null;
 const lengths=clips.map(c=>c.durationMs*(c.rate??1)).sort((a,b)=>a-b),at=p=>lengths.length?lengths[Math.min(lengths.length-1,Math.floor(p*lengths.length))]:null;
 const per=n=>minutes?round(n/minutes,10):null;
 const sum=pick=>clips.reduce((n,c)=>n+(pick(c)?shown(c):0),0);
 const layers=list(draft?.overlays),rows=new Map(list(draft?.tracks).map(t=>[t.id,t.type])),sounds=layers.filter(l=>rows.get(l.lane)==='audio');
 const covered=spans=>{let end=0,n=0;for(const [a,b] of spans.sort((x,y)=>x[0]-y[0])){if(b>end){n+=b-Math.max(a,end);end=b}}return n};
 const up=covered(clips.flatMap((c,i)=>list(c.cues).map(q=>[starts[i]+q.startMs,starts[i]+Math.min(q.endMs,c.durationMs)]).filter(([a,b])=>b>a)));
 const sizes=cues.map(q=>q.typography?.size).filter(Number.isFinite);
 const count=(items,pick)=>{const out={};for(const x of items){const k=pick(x);if(k)out[k]=(out[k]??0)+1}return out};
 const used=new Map();for(const c of clips)used.set(c.path,(used.get(c.path)??0)+shown(c));
 const out={length_ms:total,clips:clips.length,captions:cues.length,
  means:Object.fromEntries(Object.entries(cutMeasures(draft)).map(([k,v])=>[k,round(v,100)])),
  pace:{shortest:round(lengths[0]??null),q1:round(at(.25)),median:round(at(.5)),q3:round(at(.75)),longest:round(lengths.at(-1)??null),cuts_per_min:per(clips.length),
   // Thirds of the cut by time: a clip belongs to the part it starts in.
   sections:total?Array.from({length:SECTIONS},(_,k)=>per(clips.filter((_,i)=>Math.min(SECTIONS-1,Math.floor(starts[i]/total*SECTIONS))===k).length*SECTIONS)):[]},
  sound:{speech_ms:sum(c=>c.heard?.speech?.length&&!c.muted),quiet_ms:sum(c=>c.quiet?.length&&!c.muted),muted_ms:sum(c=>c.muted),unknown_ms:sum(c=>!c.muted&&!c.heard&&!c.quiet?.length),
   tracks:list(draft?.tracks).filter(t=>t.type==='audio').length,layers:sounds.length,covered:total?round(covered(sounds.map(l=>[l.at??0,Math.min(total,(l.at??0)+(l.duration??0))]))/total,100):0},
  text:{captions_per_min:per(cues.length),share:total?round(up/total,100):0,...(sizes.length?{size:round(mean(sizes))}:{}),layers:layers.filter(l=>rows.get(l.lane)==='text'||l.text!==undefined).length},
  structure:list(design?.beats).slice(0,20).map(b=>[String(b.id),String(b.situation??'').slice(0,30)]),
  sources:[...used].sort((a,b)=>b[1]-a[1]).slice(0,12).map(([path,ms])=>[String(path).slice(-60),ms]),
  effects:{transitions:count(clips.filter((c,i)=>c.join?.to&&c.join.to===clips[i+1]?.id),c=>c.join.kind??'cut'),graded:clips.filter(c=>c.grade).length,speed:clips.filter(c=>(c.rate??1)!==1).length,fade_ms:draft?.fadeOutMs??0}};
 // Too long: sources beyond six go first, then beats beyond ten, then the sections.
 if(size(out)>SNAPSHOT_BYTES)out.sources=out.sources.slice(0,6);
 if(size(out)>SNAPSHOT_BYTES)out.structure=out.structure.slice(0,10);
 if(size(out)>SNAPSHOT_BYTES)out.pace.sections=[];
 if(size(out)>SNAPSHOT_BYTES)out.structure=[];
 return out;
}
/** What moved between two snapshots: numbers as new minus old, lists as what came and went. Nothing for what stayed. */
export function snapshotDelta(before,after){
 const walk=(x,y)=>{
  if([x,y].every(v=>Array.isArray(v)&&v.every(Number.isFinite))&&x.length===y.length){const d=y.map((v,i)=>Math.round((v-x[i])*100)/100);return d.some(Boolean)?d:undefined}
  if(Array.isArray(x)||Array.isArray(y)){
   const key=v=>JSON.stringify(Array.isArray(v)?v[0]:v),[a,b]=[list(x),list(y)],was=new Set(a.map(key)),is=new Set(b.map(key));
   const added=b.filter(v=>!was.has(key(v))).map(v=>Array.isArray(v)?v[0]:v),removed=a.filter(v=>!is.has(key(v))).map(v=>Array.isArray(v)?v[0]:v);
   return added.length||removed.length?{...(added.length?{added}:{}),...(removed.length?{removed}:{})}:undefined;
  }
  if(typeof x==='object'&&x||typeof y==='object'&&y){
   const out={};
   for(const k of new Set([...Object.keys(x??{}),...Object.keys(y??{})])){const d=walk(x?.[k],y?.[k]);if(d!==undefined)out[k]=d}
   return Object.keys(out).length?out:undefined;
  }
  const d=(y??0)-(x??0);
  return Number.isFinite(d)&&d?Math.round(d*100)/100:undefined;
 };
 return walk(before,after)??{};
}
const NUMBERS=['durationMs','rate','zoom','gain'];
/**
 * Up to `most` clips a change touched, with what each was and is: {clip, was, is, before?, after?}. `was`/`is` hold
 * length, speed, zoom, sound, how many captions, and whether speech or silence was heard there; null: not in that cut.
 * before, after: the clips on either side in the new cut, the same way and shorter. No caption, name or file is in it.
 */
export function clipParts(before,after,ids,most=8){
 const old=new Map(list(before?.clips).map(c=>[c.id,c])),order=list(after?.clips),now=new Map(order.map((c,i)=>[c.id,[c,i]]));
 const of=c=>c?{...Object.fromEntries(NUMBERS.filter(k=>c[k]!==undefined).map(k=>[k,c[k]])),...(c.muted?{muted:true}:{}),cues:list(c.cues).length,
  ...(c.heard?{speech:c.heard.speech?.length>0}:{}),...(c.quiet?.length?{quiet:true}:{})}:null;
 const brief=c=>c&&{durationMs:c.durationMs,...(c.heard?{speech:c.heard.speech?.length>0}:{}),...(c.quiet?.length?{quiet:true}:{})};
 return ids.slice(0,most).map(id=>{const [c,i]=now.get(id)??[];return {clip:id,was:of(old.get(id)),is:of(c),...(c&&order[i-1]?{before:brief(order[i-1])}:{}),...(c&&order[i+1]?{after:brief(order[i+1])}:{})}});
}
