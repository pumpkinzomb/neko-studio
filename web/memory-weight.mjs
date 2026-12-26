// How much a memory holds where an agent is working now. Used for two things only: which words stand beside the
// sentence ("영상 4편에서 직접", "한 번", "여기서는 다르게 하신 적이 2편") and which line is cut first. No number of it
// is ever in a reply, and nothing is decided by it. Pure.
//
//   weight = Σ videos near × fresh × (for − against)  /  ( Σ videos near × fresh × (for + against) + 2 )
//
// One video is one entry of at most 1, however much happened in it.
import {opposite} from './edit-facts.mjs';
import {likeness} from './memory-core.mjs';
import {ONE_VIDEO,START} from './memory-engine.mjs';
import {standingOf,WORDS} from './memory-standing.mjs';

/** The neutral prior of memory-engine.mjs: two imaginary videos that say nothing. */
const PRIOR=2;
/** How steeply nearness falls with the rank of a situation's likeness. Set by hand. */
export const SHARPNESS=4;
const YEAR=365.25*24*3600_000;
// The moment by its own words. The role it was worked in is no part of it: a call that names no role would be less
// like everything by the same amount.
const place=e=>e.situation??'';
/** at.kin: crafts a video that nobody has described yet is taken to be like (db/experiences.mjs craftFor). */
const sameCraft=(e,at)=>e.craft===at.craft||(at.kin??[]).includes(e.craft);
export const counting=e=>['hand','words','told'].includes(e.backing)&&!e.once;

/**
 * One entry per video from a memory's open links. links: [{side, video, backing, once, acts, at, …experience}].
 * hands: Map(video → Set of the subjects the creator's hand moved there). pinned: the creator wrote the sentence.
 * The hand and the creator's words count; tellings only in a video with neither, never where the hand moved the
 * same thing the other way, and never against a memory that rests on the creator's hand, words or own sentence.
 */
export function entriesOf(links,{hands=new Map(),pinned=false}={}){
 const out=[];
 // What an agent passed on never counts against what the creator wrote, did by hand or said (memory-standing.mjs).
 const firm=standingOf({pinned},links)>=WORDS;
 for(const list of Object.values(Object.groupBy(links.filter(l=>counting(l)&&(l.side==='for'||l.side==='against')),l=>l.video))){
  const video=list[0].video,own=list.filter(l=>l.backing!=='told');
  const told=own.length?[]:list.filter(l=>!(firm&&l.side==='against')&&!(l.acts??[]).some(a=>hands.get(video)?.has(opposite(a.subject))));
  const counted=own.length?own:told,f=counted.filter(l=>l.side==='for').length,a=counted.length-f;
  if(counted.length)out.push({video,for:f/(f+a),against:a/(f+a),told:!own.length,hand:own.some(l=>l.backing==='hand'),at:Math.max(...counted.map(l=>+new Date(l.at))),links:counted});
 }
 return out;
}
/** Videos under an exception nobody has settled count against its rule, from the exception's second video on. */
export function unsettled(entries){
 return [...entries].sort((a,b)=>a.at-b.at).slice(1).map(e=>({...e,for:0,against:1,exception:true}));
}
/** Pairs the scale is read from at most. A few thousand say as much as all of them. Set by hand. */
export const RULER_PAIRS=4000;
/** The pairs across videos the scale is read from: all of them, or every n-th so that RULER_PAIRS are left. */
function* pairsOf(list){
 const all=list.length*(list.length-1)/2,step=Math.max(1,Math.ceil(all/RULER_PAIRS));
 let n=0;
 for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++)if(n++%step===0&&list[i].video!==list[j].video)yield [list[i],list[j]];
}
const rulerFrom=(list,sims)=>{sims.sort((a,b)=>a-b);return {videos:new Set(list.map(e=>e.video)).size,q:sims.length?Array.from({length:21},(_,k)=>Math.round(sims[Math.min(sims.length-1,Math.floor(k*sims.length/21))]*1000)/1000):[]}};
/** The creator's own scale of how alike two moments are: likeness of the situations of pairs across videos. */
export function rulerOf(experiences){
 const list=experiences.filter(e=>!e.generic).slice(0,300),sims=[];
 for(const [a,b] of pairsOf(list))sims.push(likeness(place(a),place(b)));
 return rulerFrom(list,sims);
}
/** The same scale, worked out a little at a time: after every `slice` pairs other work gets its turn. */
export async function rulerSlowly(experiences,{slice=200}={}){
 const list=experiences.filter(e=>!e.generic).slice(0,300),sims=[];
 for(const [a,b] of pairsOf(list)){
  sims.push(likeness(place(a),place(b)));
  if(sims.length%slice===0)await new Promise(next=>setImmediate(next));
 }
 return rulerFrom(list,sims);
}
/**
 * 0..1: how near an experience is to where the work is now. at: {craft, stage, text}. wide: its memory already holds
 * in more than one craft. Another craft is not near at all otherwise. Until there are three videos to measure
 * likeness by, or where nothing is said about the moment, the same craft and stage is near and nothing else is.
 */
export function nearOf(ruler,e,at,wide=false){
 if(!sameCraft(e,at)&&!wide)return 0;
 if(!(ruler?.videos>=3)||!ruler.q?.length||!at.text||e.generic)return !at.stage||!e.stage||e.stage===at.stage?1:0;
 const sim=likeness(at.text,place(e));
 // Nothing alike is not near, however many of the creator's own pairs are nothing alike either.
 return sim>0?(ruler.q.filter(x=>x<=sim).length/ruler.q.length)**SHARPNESS:0;
}
/** -1..1. entries: [{for, against, at, near}]. */
export function weigh(entries,{now=Date.now(),rate=START.rate}={}){
 let up=0,all=0;
 for(const e of entries){const w=e.near*Math.exp(-rate*Math.max(0,now-e.at)/YEAR);up+=w*(e.for-e.against);all+=w*(e.for+e.against)}
 return up/(all+PRIOR);
}
const SAY={ko:{videos:n=>`영상 ${n}편에서`,hand:'직접',last:d=>`마지막 ${d}`,told:n=>`연결한 AI가 전한 말, 영상 ${n}편`,both:(n,m)=>`직접 ${n}편 · 연결한 AI가 전한 말 ${m}편`,once:'한 번',
  other:(name,n)=>`${name?name+' ':''}${n}편에서. 이런 영상에서는 아직 없음`,against:n=>`여기서는 다르게 하신 적이 ${n}편`},
 en:{videos:n=>`in ${n} videos`,hand:'by hand',last:d=>`last ${d}`,told:n=>`passed on by an agent, ${n} videos`,both:(n,m)=>`by hand in ${n} · passed on by an agent in ${m}`,once:'once',
  other:(name,n)=>`in ${n} ${name||'other'} videos. Not yet in videos like this`,against:n=>`here the creator went another way in ${n}`}};
/**
 * The words beside a memory, and the weight they were chosen by (for ordering, never shown).
 * memory: {acts, pinned, lang, crafts:[names]}. links: its open links. exceptions: entries of its unsettled exceptions.
 * at: {craft, stage, text}. Returns {weight, words, elsewhere}.
 */
export function sayWeight(memory,links,{at={},ruler,hands,rate,now=Date.now(),exceptions=[]}={}){
 const say=SAY[memory.lang==='en'?'en':'ko'],entries=entriesOf(links,{hands,pinned:memory.pinned});
 const wide=new Set(entries.filter(e=>e.for>0).flatMap(e=>e.links.filter(l=>l.side==='for').map(l=>l.craft))).size>1;
 const near=e=>Math.max(0,...e.links.map(l=>nearOf(ruler,l,at,wide)));
 const all=[...entries,...exceptions].map(e=>({...e,near:near(e)})),weight=weigh(all,{now,rate});
 const on=entries.filter(e=>e.for>=e.against),month=new Date(Math.max(0,...on.map(e=>e.at))).toISOString().slice(0,7);
 const own=on.filter(e=>!e.told).length,told=on.filter(e=>e.told).length;
 // Nothing under it is from a video like this one.
 if(on.length&&!wide&&!entries.some(e=>e.links.some(l=>sameCraft(l,at)))){
  const names=[...new Map(on.flatMap(e=>e.links).filter(l=>l.craft_name).map(l=>[l.craft??l.craft_name,l.craft_name])).values()];
  const short=[...names[0]??''];
  return {weight,elsewhere:true,words:say.other(names.length===1?short.length>24?short.slice(0,23).join('')+'…':names[0]:'',on.length)};
 }
 if(weight<0)return {weight,words:say.against(all.filter(e=>e.near>0&&e.against>e.for).length||all.filter(e=>e.against>e.for).length)};
 if(weight<=ONE_VIDEO)return {weight,once:true,words:say.once};
 const hand=on.some(e=>e.hand);
 return {weight,words:own&&told?say.both(own,told):told?say.told(told):[say.videos(own),hand&&say.hand].filter(Boolean).join(' ')+', '+say.last(month)};
}
