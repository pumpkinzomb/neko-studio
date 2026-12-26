// What is known about the captions of a cut: which footage was listened to, which cues are still in
// doubt, which silence is meant. All of it lives on the clip or cue it describes, on SOURCE time, so
// a trim, move or split keeps what still holds and only new footage counts as not listened to.
//
// cue.check   {reasons, confidence?, heard?, note?}  a caption that is shown as usual but not yet sure
// clip.heard  {from,to,speech:[[from,to]],screen?}   the caption pass listened to this range and found speech there;
//                                                    screen:'unread' = nobody looked for text in these pictures yet
// clip.quiet  [{from,to,note?}]                      a stretch that is meant to have no caption
import {arrangeTimeline} from './timeline.mjs';

export const CHECK_REASONS=['low_confidence','overlapping_sound','foreign_speech','guessed_name','timing_unverified','not_listened','differs_from_audio','covers_text','too_short'];
/** Fields no viewer ever sees. A render of the cut with or without them is the same picture. */
export const WORKING_FIELDS=['heard','quiet'];
const int=n=>Number.isSafeInteger(n)&&n>=0;
const optionalText=(v,n)=>v===undefined||typeof v==='string'&&v.length<=n;
export const letters=text=>Array.from(String(text??'').replace(/\s+/gu,'')).length;
/** Time a caption needs on screen: 14 letters a second plus a moment to find it, never under 0.9 s. */
export const readableMs=text=>Math.max(900,Math.ceil(letters(text)*1000/14)+150);

export function cueCheckIssue(check){
 if(check===undefined)return '';
 if(!check||typeof check!=='object'||Array.isArray(check)||!Array.isArray(check.reasons)||!check.reasons.length||new Set(check.reasons).size!==check.reasons.length||
   check.reasons.some(r=>!CHECK_REASONS.includes(r)))return 'check.reasons must list each of these at most once: '+CHECK_REASONS.join(', ');
 if(check.confidence!==undefined&&!(check.confidence>=0&&check.confidence<=1))return 'check.confidence must be 0..1';
 return optionalText(check.heard,500)&&optionalText(check.note,300)?'':'check.heard and check.note are text up to 500 and 300 characters';
}
export function listeningIssue(c){
 const {heard,quiet}=c;
 if(heard!==undefined&&(!heard||!int(heard.from)||!int(heard.to)||heard.to<=heard.from||!Array.isArray(heard.speech)||heard.speech.length>20_000||
   heard.speech.some(s=>!Array.isArray(s)||!int(s[0])||!int(s[1])||s[1]<=s[0])||heard.screen!==undefined&&heard.screen!=='unread'))return 'heard needs from, to and speech [[from,to]] in source ms';
 if(quiet!==undefined&&(!Array.isArray(quiet)||quiet.length>200||quiet.some(q=>!q||!int(q.from)||!int(q.to)||q.to<=q.from||!optionalText(q.note,200))))return 'quiet needs [{from,to,note?}] in source ms';
 return '';
}

const STILL=/\.(png|jpe?g|gif|webp)$/i;
export const audible=c=>!c.muted&&c.gain!==0&&!STILL.test(c.path??'');
export const sourceEnd=c=>c.startMs+Math.round(c.durationMs*(c.rate??1));
export const isSpeech=q=>!['aside','note','title'].includes(q.direction?.look);
/** Parts of the clip's footage the pass has not listened to, in source ms. */
export function unheard(c){
 if(!audible(c))return [];
 const from=c.startMs,to=sourceEnd(c),h=c.heard;
 if(!h||h.to<=from||h.from>=to)return [[from,to]];
 // A frame of difference at an edge is not worth another pass.
 return [[from,Math.min(to,h.from)],[Math.max(from,h.to),to]].filter(([a,b])=>b-a>=120);
}
/** Spans without the holes. One walk over both, so an hour in one clip costs what an hour in many does. */
export function minus(spans,holes){
 const out=[],cut=holes.filter(([a,b])=>b>a).sort((x,y)=>x[0]-y[0]);
 let k=0;
 for(const [a,b] of [...spans].sort((x,y)=>x[0]-y[0])){
  let at=a;
  while(k<cut.length&&cut[k][1]<=a)k++;
  for(let n=k;n<cut.length&&cut[n][0]<b;n++){
   if(cut[n][0]>at)out.push([at,cut[n][0]]);
   at=Math.max(at,cut[n][1]);
   if(at>=b)break;
  }
  if(at<b)out.push([at,b]);
 }
 return out;
}
/** Speech the pass found in this clip that no caption covers and nobody marked as meant to be silent. Clip ms. */
export function bareSpeech(c){
 if(!c.heard||!audible(c))return [];
 const rate=c.rate??1,end=sourceEnd(c),clipTime=t=>Math.round((t-c.startMs)/rate);
 const spans=c.heard.speech.map(([a,b])=>[Math.max(a,c.startMs),Math.min(b,end)]).filter(([a,b])=>b>a);
 const covered=[...(c.quiet??[]).map(q=>[q.from,q.to]),...c.cues.map(q=>[c.startMs+(q.startMs-250)*rate,c.startMs+(q.endMs+250)*rate])];
 return minus(spans,covered).filter(([a,b])=>b-a>=500).map(([a,b])=>[clipTime(a),clipTime(b)]);
}
/**
 * gaps(from,to): uncaptioned stretches between two output times worth a look: long ones over footage
 * nobody listened to, and any speech without a caption where the pass did listen. What a clip holds is
 * worked out once for the whole cut; ask in the order of the cut (from never goes back).
 */
export function captionGaps(clips,starts){
 const speech=[],open=[];
 clips.forEach((c,i)=>{
  const at=starts[i],rate=c.rate??1,base=c.startMs??0,time=t=>at+Math.round((t-base)/rate);
  for(const [a,b] of bareSpeech(c))speech.push([at+a,at+b]);
  const todo=c.heard?unheard(c):audible(c)||!('path' in c)?[[base,base+Math.round(c.durationMs*rate)]]:[];
  for(const [a,b] of minus(todo,(c.quiet??[]).map(q=>[q.from,q.to])))open.push([time(a),time(b)]);
 });
 for(const list of [speech,open])list.sort((x,y)=>x[0]-y[0]);
 const next=[0,0];
 const within=(list,k,from,to)=>{
  while(next[k]<list.length&&list[next[k]][1]<=from)next[k]++;
  const out=[];
  for(let n=next[k];n<list.length&&list[n][0]<to;n++){const a=Math.max(from,list[n][0]),b=Math.min(to,list[n][1]);if(b>a)out.push([a,b])}
  return out;
 };
 return (from,to)=>{
  if(to<=from)return [];
  const unknown=[];
  for(const [startMs,endMs] of within(open,1,from,to)){
   const last=unknown.at(-1);
   if(last&&startMs<=last.endMs)last.endMs=Math.max(last.endMs,endMs);else unknown.push({startMs,endMs});
  }
  return [...within(speech,0,from,to).map(([startMs,endMs])=>({startMs,endMs,speech:true})),...unknown.filter(g=>g.endMs-g.startMs>=8000)];
 };
}

/** Captions still to be checked, in cut order, with where to listen. */
export function flaggedCues(clips){
 const {starts}=arrangeTimeline(clips);
 return clips.flatMap((c,i)=>(c.cues??[]).flatMap((q,cue_index)=>q.check?[{clip_id:c.id,cue_index,text:q.text,reasons:q.check.reasons,
  ...(q.check.confidence===undefined?{}:{confidence:q.check.confidence}),...(q.check.heard?{heard:q.check.heard}:{}),...(q.check.note?{note:q.check.note}:{}),
  atMs:starts[i]+q.startMs,endMs:starts[i]+q.endMs,sourceMs:c.startMs+Math.round(q.startMs*(c.rate??1)),sourceEndMs:c.startMs+Math.round(q.endMs*(c.rate??1))}]:[]));
}
/** The ones nobody has settled yet. A note means somebody listened again and it stays unclear. Every count a creator sees is this one. */
export const openChecks=clips=>flaggedCues(clips).filter(q=>!q.note);
/** Captions shown for less time than they take to read, and how much room there is to help them. */
export function shortCues(clips){
 return clips.flatMap(c=>{
  const order=c.cues.map((q,cue_index)=>({q,cue_index})).sort((x,y)=>x.q.startMs-y.q.startMs);
  return order.flatMap(({q,cue_index},k)=>{
   const visible_ms=q.endMs-q.startMs,needs_ms=readableMs(q.text);
   if(visible_ms>=needs_ms)return [];
   let after=k+1,before=k-1;
   while(after<order.length&&order[after].q.startMs<q.endMs)after++;
   while(before>=0&&order[before].q.endMs>q.startMs)before--;
   const until=Math.min(c.durationMs,order[after]?.q.startMs??c.durationMs),since=Math.max(0,order[before]?.q.endMs??0);
   return [{clip_id:c.id,cue_index,visible_ms,needs_ms,can_end_at_ms:Math.min(until,q.startMs+needs_ms),can_start_at_ms:Math.max(since,Math.min(q.startMs,until-needs_ms)),fits:until-since>=needs_ms}];
  }).sort((x,y)=>x.cue_index-y.cue_index);
 });
}
/** Counts only, for a save result, a brief or the record of a render. */
export function captionFacts(clips=[]){
 const cues=clips.reduce((n,c)=>n+(c.cues?.length??0),0),reasons={};
 let need=0,noted=0,never=0,heardClips=0,audibleClips=0,bare=0,without=0,unread=0;
 for(const c of clips){
  const todo=audible(c)?unheard(c):[],open=bareSpeech(c).length;
  if(audible(c)){audibleClips++;if(!todo.length)heardClips++;if(!c.cues?.length&&(todo.length||open))without++}
  bare+=open;
  if(audible(c)&&c.heard?.screen==='unread')unread++;
  for(const q of c.cues??[]){
   if(q.check){need++;if(q.check.note)noted++;for(const r of q.check.reasons)reasons[r]=(reasons[r]??0)+1}
   const at=c.startMs+Math.round((q.startMs+q.endMs)/2*(c.rate??1));
   if(isSpeech(q)&&todo.some(([a,b])=>at>=a&&at<b))never++;
  }
 }
 return {cues,needs_check:need,...(noted?{noted}:{}),...(need?{reasons}:{}),not_compared_with_audio:never,clips_with_sound:audibleClips,clips_listened:heardClips,clips_without_captions:without,speech_without_caption:bare,...(unread?{clips_screen_text_unread:unread}:{})};
}

const NOTE=/^NOTE needs-check:[ \t]*([a-z_, ]+)((?:\n(?:confidence|heard|note): .*)*)$/;
const oneLine=t=>t.replace(/\s+/gu,' ').replaceAll('-->','→').trim();
/** A mark as a WebVTT comment, which no player shows. Everything known goes along, one fact per line. */
export function checkNote({reasons,confidence,heard,note}){
 return ['NOTE needs-check: '+reasons.join(', '),...(confidence===undefined?[]:['confidence: '+confidence]),...(heard?['heard: '+oneLine(heard)]:[]),...(note?['note: '+oneLine(note)]:[])].join('\n');
}
/** The mark such a comment carries, or undefined. */
export function restoreCheck(block){
 const [,list,rest]=NOTE.exec(block.trim())??[],reasons=[...new Set((list??'').split(',').map(r=>r.trim()).filter(r=>CHECK_REASONS.includes(r)))];
 if(!reasons.length)return undefined;
 const said=Object.fromEntries(rest.split('\n').filter(Boolean).map(l=>[l.slice(0,l.indexOf(':')),l.slice(l.indexOf(':')+2).trim()])),confidence=Number(said.confidence);
 return {reasons,...(said.confidence&&confidence>=0&&confidence<=1?{confidence}:{}),...(said.heard?{heard:said.heard.slice(0,500)}:{}),...(said.note?{note:said.note.slice(0,300)}:{})};
}
/** Imported captions with the marks they had: SRT cannot carry one, so the same words at the same time keep theirs. */
export function keepMarks(cues,before){
 if(cues.some(q=>q.check))return cues;
 const known=new Map(before.filter(q=>q.check).map(q=>[q.startMs+' '+q.endMs+' '+oneLine(q.text),q.check]));
 return known.size?cues.map(q=>{const check=known.get(q.startMs+' '+q.endMs+' '+oneLine(q.text));return check?{...q,check}:q}):cues;
}
/** The clip as a viewer gets it, without notes to whoever works on it. */
export function shownClip(c){
 if(!c||typeof c!=='object'||Array.isArray(c))return c;
 if(!('heard' in c)&&!('quiet' in c)&&!c.cues?.some(q=>q?.check))return c;
 const {heard,quiet,...rest}=c;
 return {...rest,...(c.cues?{cues:c.cues.map(q=>{if(!q?.check)return q;const {check,...shown}=q;return shown})}:{})};
}
