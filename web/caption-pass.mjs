// Turns what was recognised in the sound of a cut into captions for all of it. Every line goes up,
// also the doubtful ones: those carry a reason, so somebody can find them and compare them again.
// Captions that exist keep their words and times. Nothing here listens or calls a model; the words
// come from the creator's computer (local_captions) or from any recogniser an agent has.
import {arrangeTimeline,MAX_CUES} from './timeline.mjs';
import {audible,bareSpeech,captionFacts,CHECK_REASONS,letters,minus,readableMs,shortCues,sourceEnd,unheard} from './caption-state.mjs';
import {styleCue} from './cueDirection.mjs';

const ms={type:'integer',minimum:0,maximum:604_800_000},unit={type:'number',minimum:0,maximum:1};
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const span=object({start_ms:ms,end_ms:ms});
const text=n=>({type:'string',minLength:1,maxLength:n});
/** One stretch of one clip's footage that was listened to. All times are SOURCE ms. */
export const HEARD={type:'array',minItems:1,maxItems:5000,description:'For caption_pass, one entry per listened stretch. Source ms. words: single words or whole phrases with confidence 0..1, in the language spoken. speech: where a voice was detected, words or not. screen_text: text already in the picture, box in 0..1 of the source frame from the top left; [] when there is none, left out when nobody looked. An entry with words [] and only screen_text adds what is in the picture to captions that exist.',
 items:object({clip_id:text(150),from_ms:ms,to_ms:ms,
  words:{type:'array',maxItems:20_000,items:object({start_ms:ms,end_ms:ms,text:text(500),confidence:unit,reasons:{type:'array',maxItems:4,items:{type:'string',enum:CHECK_REASONS}}},['start_ms','end_ms','text'])},
  speech:{type:'array',maxItems:5000,items:span},
  languages:{type:'array',maxItems:500,items:object({start_ms:ms,end_ms:ms,language:{type:'string',pattern:'[a-z]{2,3}'},probability:unit},['start_ms','end_ms','language'])},
  screen_text:{type:'array',maxItems:5000,items:object({at_ms:ms,x:unit,y:unit,w:unit,h:unit,text:{type:'string',maxLength:200}},['at_ms','x','y','w','h'])}},
  ['clip_id','from_ms','to_ms','words'])};

const LOW=.6,VERY_LOW=.3,BREATH=450,LONGEST=4500,WIDEST=56,LEAD=250;
const wide=/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/u;
const width=t=>Array.from(t).reduce((n,c)=>n+(wide.test(c)?2:1),0);
const ended=t=>/[.?!…。！？]["”’」』»]*$/u.test(t);
const plain=t=>t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const clean=t=>t.replace(/\uFFFD/gu,'').replace(/\s+/gu,' ').replace(/-->/g,'→').trim();

/** Share of letters two lines have in common, in order. 1 = the same words. */
export function alike(a,b){
 const [x,y]=[a,b].map(t=>Array.from(plain(t)).slice(0,300));
 if(!x.length||!y.length)return x.length===y.length?1:0;
 let row=new Array(y.length+1).fill(0);
 for(const c of x){const next=[0];for(let j=0;j<y.length;j++)next.push(c===y[j]?row[j]+1:Math.max(row[j+1],next[j]));row=next}
 return 2*row[y.length]/(x.length+y.length);
}

/** Words into lines, split at breaths and sentence ends rather than at a letter count. */
function phrases(words){
 const out=[];
 for(const w of words){
  const last=out.at(-1);
  if(!last||w.a-last.b>=BREATH||ended(last.text)||w.b-last.a>LONGEST||width(last.text+w.text)>WIDEST)out.push({a:w.a,b:w.b,text:w.text,words:[w]});
  else{last.b=Math.max(last.b,w.b);last.text+=w.text;last.words.push(w)}
 }
 return out.map(p=>({...p,text:clean(p.text)})).filter(p=>p.text);
}
function doubts(p,{speech,languages,main}){
 const known=p.words.filter(w=>w.p!==undefined),reasons=new Set(p.words.flatMap(w=>w.reasons??[]));
 const mean=known.length?known.reduce((n,w)=>n+w.p,0)/known.length:undefined;
 if(mean===undefined||mean<LOW||known.some(w=>w.p<VERY_LOW)||p.words.some(w=>w.text.includes('\uFFFD')))reasons.add('low_confidence');
 // A number heard wrong still reads well, so it takes more to be sure of it.
 if(p.words.some(w=>/\p{N}/u.test(w.text)&&(w.p??0)<.85))reasons.add('guessed_name');
 const here=languages.find(l=>(p.a+p.b)/2>=l.start_ms&&(p.a+p.b)/2<l.end_ms);
 if(here&&main&&here.language!==main)reasons.add('foreign_speech');
 if(speech){
  const voiced=speech.reduce((n,s)=>n+Math.max(0,Math.min(p.b,s.end_ms)-Math.max(p.a,s.start_ms)),0);
  if(voiced<(p.b-p.a)*.4)reasons.add('timing_unverified');
 }
 return {reasons:CHECK_REASONS.filter(r=>reasons.has(r)),confidence:mean===undefined?undefined:Math.round(mean*100)/100};
}
const flag=(q,reasons,extra={})=>{
 const all=CHECK_REASONS.filter(r=>reasons.includes(r)||q.check?.reasons.includes(r));
 return all.length?{...q,check:{...q.check,...extra,reasons:all}}:q;
};

/** Where a source-frame box lands on the output, or null when it is cropped away. Same crop as cut_render.py for a source of the output's shape. */
function onScreen(b,c){
 const z=c.fit?1:c.zoom??1,px=c.pan?.x??c.focusX??.5,py=c.pan?.y??.5;
 const left=(1-1/z)*px,top=(1-1/z)*py,x=(b.x-left)*z,y=(b.y-top)*z,w=b.w*z,h=b.h*z;
 return x+w<=0||x>=1||y+h<=0||y>=1?null:{x:Math.max(0,x),y:Math.max(0,y),w:Math.min(1,x+w)-Math.max(0,x),h:Math.min(1,y+h)-Math.max(0,y)};
}
/** Moves a caption off text that is already in the picture, or says that it could not. */
function clearOf(q,boxes,ours=true){
 // Sizes are per 1000 of the width; heights below are shares of a 16:9 frame (social_frame.py social_layer).
 const size=q.typography?.size??62,line=size*1.19/1000*16/9;
 const lines=Math.max(q.text.split('\n').length,Math.ceil(width(q.text)*size/2000/.88)),half=lines*line/2;
 const low=q.point?.y??({middle:.4,picture:.49}[q.direction?.placement]??.88)-(lines-1)*line/2;
 const span=Math.min(.46,width(q.text)*size/4000+.02),hits=(y,b)=>b.y<y+half&&b.y+b.h>y-half&&b.x<.5+span&&b.x+b.w>.5-span;
 const covering=boxes.filter(b=>hits(low,b));
 if(!covering.length)return q;
 // Where the creator put it, it stays.
 if(q.styleLocked||!ours&&q.point)return flag(q,['covers_text']);
 let y=low;
 for(let step=0;step<6;step++){
  const hit=boxes.filter(b=>hits(y,b));
  if(!hit.length)break;
  y=Math.min(...hit.map(b=>b.y))-half-.015;
 }
 // Too far up it would sit on the face or the action. Leave it and say so.
 if(y-half<.45||boxes.some(b=>hits(y,b)))return flag(q,['covers_text']);
 return {...q,point:{x:.5,y:Math.round(y*1000)/1000}};
}

/** One caption made of two keeps the doubts of both. */
function together(a,joined,b){
 const {check,...line}=joined,sure=[a.check?.confidence,b.check?.confidence].filter(n=>n!==undefined);
 return flag(line,[...(a.check?.reasons??[]),...(b.check?.reasons??[])],sure.length?{confidence:Math.min(...sure)}:{});
}
/** Gives short lines the time they need from the free space around them. Words are never dropped. */
function settle(cues,length,fresh){
 cues.sort((a,b)=>a.startMs-b.startMs);
 for(let i=0;i<cues.length;i++){
  const q=cues[i],after=cues[i+1];
  if(!fresh.has(q))continue;
  // Recognisers let neighbouring words run into each other; two captions cannot.
  if(after&&q.endMs>after.startMs){
   if(after.startMs>q.startMs)q.endMs=after.startMs;
   else if(fresh.has(after)){const both=together(q,{...after,text:clean(q.text+' '+after.text).slice(0,500),endMs:Math.max(after.endMs,q.endMs)},after);fresh.delete(q);fresh.delete(after);fresh.add(both);cues.splice(i,2,both);i--;continue}
  }
  const need=readableMs(q.text),next=cues[i+1]?.startMs??length,before=cues[i-1]?.endMs??0;
  if(q.endMs-q.startMs<need)q.endMs=Math.min(next,q.startMs+need);
  // Not earlier than a moment before the voice, or it would give the line away.
  if(q.endMs-q.startMs<need)q.startMs=Math.max(before,q.startMs-LEAD,q.endMs-need);
  const other=cues[i+1];
  if(q.endMs-q.startMs<need&&other&&fresh.has(other)&&other.startMs-q.endMs<BREATH&&width(q.text)+width(other.text)<=WIDEST&&other.endMs-q.startMs<=LONGEST+1500){
   const both=together(q,{...q,text:q.text+' '+other.text,endMs:other.endMs},other);
   fresh.delete(q);fresh.delete(other);fresh.add(both);cues.splice(i,2,both);i--;
  }
 }
 // A blink of nothing between two lines reads as a flicker.
 cues.forEach((q,i)=>{const next=cues[i+1];if(next&&fresh.has(q)&&next.startMs>q.endMs&&next.startMs-q.endMs<120)q.endMs=next.startMs});
 return cues.map(q=>fresh.has(q)&&q.endMs-q.startMs<readableMs(q.text)?flag(q,['too_short']):q);
}

/**
 * heard: see HEARD. style=false leaves captions unstyled. Returns {next, report} or {reason}.
 * A clip is finished once every part of its footage was listened to; a second pass adds only what is new.
 */
export function applyCaptionPass(data,heard,{style=true}={}){
 const byId=new Map(data.clips.map((c,i)=>[c.id,i])),rows=new Map();
 if(data.tracks?.some(t=>t.locked&&(t.role==='captions'||t.role==='main'||t.id===1)))return {reason:'the caption or main track is locked'};
 for(const [i,h] of heard.entries()){
  if(!byId.has(h.clip_id))return {reason:'heard['+i+'].clip_id '+h.clip_id+' is not in this timeline'};
  if(h.to_ms<=h.from_ms)return {reason:'heard['+i+']: to_ms must be after from_ms'};
  const c=data.clips[byId.get(h.clip_id)];
  if(h.to_ms<=c.startMs||h.from_ms>=sourceEnd(c))return {reason:'heard['+i+']: '+h.from_ms+'..'+h.to_ms+' is outside the footage of '+c.id+' ('+c.startMs+'..'+sourceEnd(c)+' source ms)'};
  const wrong=h.words.findIndex(w=>w.end_ms<=w.start_ms);
  if(wrong>=0)return {reason:'heard['+i+'].words['+wrong+']: end_ms must be after start_ms'};
  rows.set(h.clip_id,[...(rows.get(h.clip_id)??[]),h]);
 }
 const spoken={};
 for(const h of heard)for(const l of h.languages??[]){
  const n=h.words.filter(w=>w.start_ms>=l.start_ms&&w.start_ms<l.end_ms).reduce((n,w)=>n+w.end_ms-w.start_ms,0);
  spoken[l.language]=(spoken[l.language]??0)+n*(l.probability??1);
 }
 const main=Object.entries(spoken).sort((a,b)=>b[1]-a[1])[0]?.[0];
 const report={added:0,kept:0,different:0,moved_off_screen_text:0,reads_screen_text:0,blocked:[],unrecognised:[],language:main};
 const clips=data.clips.map(c=>{
  const parts=rows.get(c.id);
  if(!parts)return c;
  parts.sort((a,b)=>a.from_ms-b.from_ms);
  const rate=c.rate??1,end=sourceEnd(c),here=t=>Math.max(0,Math.min(c.durationMs,Math.round((t-c.startMs)/rate)));
  let cues=c.cues.map(q=>({...q}));
  const fresh=new Set(),speechCue=q=>!['aside','note','title'].includes(q.direction?.look);
  for(const h of parts){
   // Recognisers mark a new word with a leading space. Without any, only scripts that use none stay joined.
   const spaced=h.words.some(w=>/^\s/.test(w.text))||/[\u3040-\u30ff\u4e00-\u9fff]/.test(h.words.map(w=>w.text).join(''));
   const words=h.words.filter(w=>(w.start_ms+w.end_ms)/2>=c.startMs&&(w.start_ms+w.end_ms)/2<end&&w.text.trim())
    .map(w=>({a:Math.max(c.startMs,w.start_ms),b:Math.min(end,w.end_ms),text:spaced?w.text:' '+w.text,p:w.confidence,reasons:w.reasons})).filter(w=>w.b>w.a).sort((a,b)=>a.a-b.a);
   const under=(w,near)=>c.cues.findIndex(q=>{const t=here((w.a+w.b)/2),slack=speechCue(q)?near:0;return t>=q.startMs-slack&&t<q.endMs+slack});
   const free=[],said=new Map(),edge=new Map(),unsure=new Set();
   for(const w of words){
    const k=under(w,0),beside=k<0?under(w,150):-1;
    if(beside>=0)edge.set(beside,[...(edge.get(beside)??[]),w]);
    else if(k<0)free.push(w);
    else if(speechCue(c.cues[k]))said.set(k,(said.get(k)??'')+w.text);
    // One caption at a time: a line under a title or an aside has no room of its own.
    else report.blocked.push({clip_id:c.id,cue_index:k,startMs:here(w.a),endMs:here(w.b),text:clean(w.text),reason:'under a caption that is not speech'});
   }
   // A word right at the edge of a caption: its own, unless the caption is complete without it. Then it is a new line.
   for(const [k,list] of edge)for(const w of list){
    const text=c.cues[k].text,line=said.get(k)??'',own=line&&w.b<=c.startMs+c.cues[k].startMs*rate+150?w.text+line:line+w.text;
    const before=alike(line,text);
    if(alike(own,text)>before){said.set(k,own);continue}
    if(before>=.95){free.push(w);continue}
    said.set(k,own);unsure.add(k);
   }
   free.sort((a,b)=>a.a-b.a);
   for(const [k,line] of said){
    if(!unsure.has(k)&&alike(line,c.cues[k].text)>=.75){report.kept++;continue}
    report.different++;
    cues[k]=flag(cues[k],['differs_from_audio'],{heard:clean(line).slice(0,500)});
   }
   for(const p of phrases(free)){
    const found=doubts(p,{speech:h.speech,languages:h.languages??[],main});
    let q={startMs:here(p.a),endMs:here(p.b),text:p.text.slice(0,500)};
    if(q.endMs<=q.startMs)q.endMs=Math.min(c.durationMs,q.startMs+1);
    if(q.endMs<=q.startMs)q.startMs=q.endMs-1;
    const clash=c.cues.filter(o=>o.startMs<q.endMs&&o.endMs>q.startMs);
    for(const o of clash)if(o.startMs<=q.startMs)q.startMs=o.endMs;else q.endMs=o.startMs;
    if(q.endMs<=q.startMs){report.blocked.push({clip_id:c.id,startMs:here(p.a),endMs:here(p.b),text:q.text,reason:'no free time between captions'});continue}
    const seen=(h.screen_text??[]).filter(b=>b.text&&b.at_ms>=p.a-2500&&b.at_ms<=p.b+1500);
    // Saying what the picture says is reading aloud, not a remark of his own.
    const reads=letters(p.text)>=4&&seen.some(b=>letters(b.text)>=4&&(alike(b.text,p.text)>=.65||plain(b.text).includes(plain(p.text))));
    if(style)q=styleCue(q,reads?'reading':'dialogue');
    if(reads)report.reads_screen_text++;
    q=flag(q,found.reasons,found.confidence===undefined?{}:{confidence:found.confidence});
    fresh.add(q);cues.push(q);
   }
  }
  // An existing caption nobody styled gets the same plain look, so a cut never mixes dressed and bare lines.
  if(style)cues=cues.map(q=>fresh.has(q)||q.styleLocked||q.typography||q.direction||q.point?q:styleCue(q,'dialogue'));
  // styleCue made new objects only for old cues; `fresh` still names the new ones.
  cues=settle(cues,c.durationMs,fresh);
  const boxes=parts.flatMap(h=>(h.screen_text??[]).flatMap(b=>{const s=onScreen(b,c);return s?[{...s,t:here(b.at_ms),raw:b.at_ms}]:[]}));
  cues=cues.map(q=>{
   const seen=boxes.filter(b=>b.raw>=c.startMs+(q.startMs-1200)*rate&&b.raw<=c.startMs+(q.endMs+1200)*rate);
   const next=seen.length?clearOf(q,seen,fresh.has(q)):q;
   if(next.point&&next.point!==q.point)report.moved_off_screen_text++;
   return next;
  });
  if(cues.length>MAX_CUES)return {tooMany:c.id};
  report.added+=cues.length-c.cues.length;
  // Everything between the first and the last listened moment, as long as it is one stretch.
  const ranges=[...(c.heard?[[c.heard.from,c.heard.to]]:[]),...parts.map(h=>[Math.max(h.from_ms,c.startMs),Math.min(h.to_ms,end)])].sort((a,b)=>a[0]-b[0]);
  const joined=[];
  for(const [a,b] of ranges){const last=joined.at(-1);if(last&&a<=last[1]+120)last[1]=Math.max(last[1],b);else joined.push([a,b])}
  const [from,to]=joined.sort((a,b)=>(b[1]-b[0])-(a[1]-a[0]))[0];
  const speech=[...(c.heard?.speech??[]),...parts.flatMap(h=>(h.speech??h.words).map(s=>[s.start_ms,s.end_ms]))].filter(([a,b])=>b>from&&a<to&&b>a).sort((a,b)=>a[0]-b[0]);
  const merged=[];
  for(const [a,b] of speech){const last=merged.at(-1);if(last&&a<=last[1]+60)last[1]=Math.max(last[1],b);else merged.push([a,b])}
  // Words without a look at the picture: said on the clip, so a later pass reads only the pictures.
  const looked=parts.filter(h=>h.screen_text).map(h=>[h.from_ms-120,h.to_ms+120]);
  const unread=parts.some(h=>h.words.length&&!h.screen_text)||c.heard?.screen==='unread'&&minus([[c.startMs,end]],looked).length>0;
  const done={...c,cues,heard:{from,to,speech:merged,...(unread?{screen:'unread'}:{})}};
  for(const [a,b] of bareSpeech(done))report.unrecognised.push({clip_id:c.id,startMs:a,endMs:b});
  return done;
 });
 const full=clips.find(c=>c.tooMany);
 if(full)return {reason:'clip '+full.tooMany+' would hold more than '+MAX_CUES+' captions; split it first'};
 const next={...data,clips},{starts}=arrangeTimeline(clips),at=new Map(clips.map((c,i)=>[c.id,starts[i]]));
 const short=shortCues(clips);
 for(const list of [report.blocked,report.unrecognised])for(const r of list)r.atMs=at.get(r.clip_id)+r.startMs;
 return {next,report:{...report,blocked:report.blocked.slice(0,30),unrecognised:report.unrecognised.slice(0,30),short:short.slice(0,20),facts:captionFacts(clips),
  still_to_listen:clips.filter(c=>audible(c)&&unheard(c).length).map(c=>c.id).slice(0,50)}};
}
