// Shared editing rules. No media access, paths from the host, or provider calls.
const int=n=>Number.isSafeInteger(n)&&n>=0;
const text=(v,n)=>typeof v==='string'&&v.length<=n;
export const isReviewCut=p=>text(p,512)&&/^exports\/cut-[\w-]+\.mp4$/.test(p);
import {generatedAsset} from './asset-paths.mjs';
import {captionGaps,checkNote,cueCheckIssue,keepMarks,listeningIssue,readableMs,restoreCheck} from './caption-state.mjs';
const source=p=>isReviewCut(p)||generatedAsset(p)||text(p,512)&&/^(?:local|uploads|production)\/[^`:\\\x00-\x1f]+$/.test(p)&&!p.split('/').some(x=>!x||x==='.'||x==='..');
const GENERIC='invalid timeline';
/** why: the field and what is wrong with it, in words a caller can act on. */
const fail=why=>{throw new Error(why||GENERIC)};
// An uncut hour of somebody who never stops talking.
export const MAX_CUES=4000;
// Playback rates of clips and overlays; agent_runtime/cut_render.py MIN_RATE/MAX_RATE match.
export const MIN_RATE=.25,MAX_RATE=2;
// Smallest text layer, per 1000 of the frame width (about 35 px on a 1920 px wide frame). Captions and titles keep 30..100.
export const TEXT_MIN=18;
/** Why a layer's crop or frame cannot be kept, or ''. agent_runtime/edit_layers.py _picture_look matches. */
export function pictureLookIssue(v){
  const {crop,frame}=v;
  if(crop!==undefined&&(!crop||typeof crop!=='object'||!['x','y','w','h'].every(k=>int(crop[k]))||crop.w<5||crop.h<5||crop.x+crop.w>100||crop.y+crop.h>100))
    return 'crop: x, y, w, h in whole percent of the source picture, w and h at least 5, x+w and y+h at most 100';
  if(frame!==undefined&&(!frame||typeof frame!=='object'||!int(frame.width)||frame.width<1||frame.width>12||!/^#[0-9a-f]{6}$/i.test(frame.color)))
    return 'frame: width 1..12 (per 1000 of the frame width) and color #rrggbb';
  return '';
}
export const SHAPES=['arrow','ring','box'];
/**
 * Why a drawn shape cannot be kept, or ''. agent_runtime/edit_layers.py _shape has the same rules.
 * x/y is the tip of an arrow and the middle of a ring or box. size: a ring is that percent of the shorter frame side
 * across, an arrow half as long, a box that percent of the frame both ways. weight is per 100 of the ring's width,
 * so the line grows with the shape. angle: where the arrow points, 0 right, 90 down.
 */
export function shapeIssue(s){
  if(s===undefined)return '';
  if(!s||typeof s!=='object'||!SHAPES.includes(s.kind))return 'shape: kind is '+SHAPES.join(', ');
  if(!/^#[0-9a-f]{6}$/i.test(s.color))return 'shape: color #rrggbb';
  if(s.angle!==undefined&&(!Number.isInteger(s.angle)||Math.abs(s.angle)>180))return 'shape: angle -180..180, where the arrow points (0 right, 90 down)';
  if(s.weight!==undefined&&(!int(s.weight)||s.weight>12||s.kind==='arrow'&&!s.weight))return 'shape: weight 1..12, or 0 for a ring or box without a line';
  return s.fill!==undefined&&(!int(s.fill)||s.fill>100)?'shape: fill 0..100, how solid the inside of a ring or box is':'';
}
/** Why the note of which device something belongs to cannot be kept, or ''. was: what a punch-in or emphasis changed. */
export function deviceIssue(v){
  if(v===undefined)return '';
  const name=(x,n)=>text(x,n)&&!!x;
  if(!v||typeof v!=='object'||!name(v.id,48)||!name(v.kind,20)||v.beat!==undefined&&!name(v.beat,48)||v.note!==undefined&&!text(v.note,120)||
    v.anchor!==undefined&&(!v.anchor||!name(v.anchor.clip_id,150)||!int(v.anchor.source_ms))||v.was!==undefined&&(!v.was||typeof v.was!=='object'))
    return 'device: id and kind, optional beat, note (120 characters) and anchor {clip_id, source_ms}';
  return '';
}
const badRate=r=>!Number.isFinite(r)||r<MIN_RATE||r>MAX_RATE;
/** Why a marker cannot be kept, or ''. seen: ids already used. */
export function markerIssue(m,seen=new Set()){
  if(!m||!text(m.id,150)||!m.id)return 'marker id must be 1 to 150 characters';
  if(seen.has(m.id))return 'marker id '+m.id+' is already used; remove it first or pass another marker_id';
  if(!int(m.at))return 'marker '+m.id+': at must be a whole output time in ms';
  if(!text(m.label,100))return 'marker '+m.id+': label must be text up to 100 characters';
  return !int(m.color)||m.color>3?'marker '+m.id+': color must be 0..3':deviceIssue(m.device);
}
export function checkTimeline(d){
  if(!d||d.version!==1)fail();
  if(!text(d.heading,500))fail('heading must be text up to 500 characters');
  if(!Array.isArray(d.clips)||d.clips.length>5000)fail('clips must be a list of at most 5000');
  if(d.markers!==undefined){
    if(!Array.isArray(d.markers)||d.markers.length>500)fail('markers must be a list of at most 500');
    const seen=new Set();
    for(const m of d.markers){
      const issue=markerIssue(m,seen);
      if(issue)fail(issue);
      seen.add(m.id);
    }
  }
  if(draftLookIssue(d))fail(draftLookIssue(d));
  const ids=new Set();
  for(const c of d.clips){
    if(!c||!text(c.id,150)||!c.id)fail('every clip needs an id of 1 to 150 characters');
    const of='clip '+c.id;
    if(ids.has(c.id))fail(of+' is used twice');
    if(!source(c.path))fail(of+' needs a source file of this project');
    if(!int(c.startMs)||!int(c.durationMs)||!c.durationMs)fail(of+': startMs and durationMs must be whole ms, durationMs above 0');
    if(!Array.isArray(c.cues))fail(of+': cues must be a list');
    if(c.rate!==undefined&&badRate(c.rate))fail(of+': rate must be '+MIN_RATE+'..'+MAX_RATE);
    ids.add(c.id);
    for(const [j,q] of c.cues.entries()){
      if(!q||!text(q.text,4000)||!int(q.startMs)||!int(q.endMs)||q.endMs<=q.startMs)fail(of+' cue '+j+': needs text and 0 <= startMs < endMs');
      const issue=cueCheckIssue(q.check)||deviceIssue(q.device);
      if(issue)fail(of+' cue '+j+': '+issue);
    }
    const issue=clipLookIssue(c)||listeningIssue(c)||deviceIssue(c.device);
    if(issue)fail(of+': '+issue);
  }
  for(const key of ['tracks','overlays'])if(d[key]!==undefined&&!Array.isArray(d[key]))fail(key+' must be a list');
  for(const layer of [...(d.overlays??[]),...d.clips.flatMap(c=>c.inserts??[])]){
    if(!layer||typeof layer!=='object')fail();
    if(layer.rate!==undefined&&badRate(layer.rate))fail('layer rate must be '+MIN_RATE+'..'+MAX_RATE);
    const mask=layer.mask;
    if(mask!==undefined&&(!mask||!['circle','rect','diamond','ellipse'].includes(mask.shape)||!int(mask.size)||mask.size<5||mask.size>100||
       !['cx','cy'].every(k=>mask[k]===undefined||int(mask[k])&&mask[k]<=100)||
       (mask.rotation!==undefined&&(!Number.isInteger(mask.rotation)||Math.abs(mask.rotation)>180))||
       !int(mask.feather)||mask.feather>100||d.tracks?.some(t=>t.id===layer.lane&&t.type!=='visual')))fail('mask: shape circle/rect/diamond/ellipse, size 5..100, feather/cx/cy 0..100, rotation -180..180, on a visual track');
    const look=pictureLookIssue(layer);
    if(look)fail(look);
    if((layer.crop||layer.frame)&&d.tracks?.some(t=>t.id===layer.lane&&t.type!=='visual'))fail('crop and frame belong to a picture or video on a visual track');
    const drawn=shapeIssue(layer.shape)||deviceIssue(layer.device);
    if(drawn)fail(drawn);
    if(layer.shape&&(layer.path||layer.mask||layer.crop||layer.frame||d.tracks?.some(t=>t.id===layer.lane&&t.type!=='visual')))fail('shape: on a visual track, without a source, mask, crop or frame');
    const keys=layer.keyframes;
    if(keys===undefined)continue;
    if(!Array.isArray(keys)||keys.length>32)fail('keyframes must be a list of at most 32');
    let last=-86400001;
    for(const key of keys){
      if(!key||(key.curve!==undefined&&(!Array.isArray(key.curve)||key.curve.length!==2||!key.curve.every(n=>int(n)&&n<=100)))||(key.ease!==undefined&&!['linear','in','out','smooth'].includes(key.ease))||!Number.isSafeInteger(key.ms)||key.ms<=last||key.ms>86400000||
        ![key.x,key.y,key.size,key.opacity].every(n=>int(n)&&n<=100)||key.size<10)fail('keyframe at '+key?.ms+' ms: times must rise, x/y/opacity 0..100, size 10..100');
      last=key.ms;
    }
  }
  JSON.stringify(d,(k,v)=>{
    if(['__proto__','constructor','prototype','url','apiKey','api_key','accessToken'].includes(k))fail();
    if(typeof v==='string'&&(/^(?:blob:|data:|file:)/i.test(v)||v.length>8192))fail();
    if(k==='path'&&v&&!source(v))fail();
    return v;
  });
  return d;
}
export function applyTimeline(d,op){
  checkTimeline(d);
  if(Object.hasOwn(EDITS,op?.type??''))return checkTimeline(EDITS[op.type](d,op));
  if(op?.type==='subtitles'){
    const c=d.clips.find(x=>x.id===op.clipId);
    if(!c)fail('clip_id '+op.clipId+' is not in this timeline');
    if(c.cues.some(q=>q.styleLocked))fail('clip '+c.id+' has locked captions');
    const cues=keepMarks(parseSubtitles(op.text,c.durationMs),c.cues);
    return checkTimeline({...d,clips:d.clips.map(x=>x===c?{...c,cues}:x)});
  }
  if(op?.type==='layerSpeed'){
    const v=d.overlays?.[op.index];
    const row=d.tracks?.find(t=>t.id===v?.lane);
    if(!int(op.index)||!v)fail('layer_index '+op.index+' does not exist');
    if(!v.path||!Number.isFinite(op.rate)||row?.type==='text'||(d.tracks&&!row))fail('layer_index '+op.index+' is not an audio or video layer');
    if(row?.locked)fail('track '+v.lane+' is locked');
    return checkTimeline({...d,overlays:d.overlays.map(x=>x===v?{...v,rate:op.rate}:x)});
  }
  if(op?.type==='speed'){
    const c=d.clips.find(x=>x.id===op.clipId),rate=op.rate;
    if(!c)fail('clip_id '+op.clipId+' is not in this timeline');
    if(badRate(rate))fail('rate must be '+MIN_RATE+'..'+MAX_RATE);
    if(c.inserts?.length)fail('clip '+c.id+' has attached inserts; detach them in Studio first');
    const scale=t=>Math.round(t*(c.rate??1)/rate);
    const durationMs=scale(c.durationMs);
    if(durationMs<100||durationMs>3600000)fail('at this rate clip '+c.id+' would last '+durationMs+' ms; 100..3600000 is allowed');
    const cues=c.cues.map(q=>({...q,startMs:scale(q.startMs),endMs:scale(q.endMs)}));
    const fx=c.fx?.map(f=>({...f,at:scale(f.at),duration:Math.max(1,scale(f.at+f.duration)-scale(f.at))}));
    return checkTimeline({...d,clips:d.clips.map(x=>x===c?{...c,durationMs,rate,cues,fx}:x)});
  }
  if(op?.type==='mask'){
    if(!int(op.index))fail();
    const item=d.overlays?.[op.index];
    if(!item||!int(item.lane)||item.lane<2||!item.path)fail('layer_index '+op.index+' is not a picture or video layer');
    const row=d.tracks?.find(t=>t?.id===item.lane);
    if(d.tracks&&!row||row&&(row.locked||row.type!=='visual'))fail('track '+item.lane+' is locked or not visual');
    const overlays=d.overlays.slice();
    if(op.mask===null){
      overlays[op.index]={...item};
      delete overlays[op.index].mask;
    }else{
      if(!op.mask)fail();
      const {shape,size,feather,cx,cy,rotation}=op.mask;
      overlays[op.index]={...item,mask:{shape,size,feather,...(cx!=null?{cx}:{}),...(cy!=null?{cy}:{}),...(rotation!=null?{rotation}:{})}};
    }
    return checkTimeline({...d,overlays});
  }
  if(op?.type==='keyframes'){
    if(!int(op.index)||!Array.isArray(op.keys)||!op.keys.length||op.keys.length>32)fail();
    const v=d.overlays?.[op.index];
    if(!v||!int(v.lane)||v.lane<2||!int(v.duration))fail('layer_index '+op.index+' does not exist');
    const row=d.tracks?.find(t=>t?.id===v.lane);
    if(d.tracks&&!row||row&&(row.locked||!['visual','text'].includes(row.type)))fail('track '+v.lane+' is locked or holds sound');
    const keys=new Map((v.keyframes??[]).map(k=>[k.ms,k]));
    const touched=new Set();
    for(const {ms,x,y,size,opacity,ease,curve:handles} of op.keys){
      if(!int(ms)||ms>=v.duration||touched.has(ms)||row?.type==='text'&&size<TEXT_MIN)fail('key at '+ms+' ms: must be inside the layer ('+v.duration+' ms), given once, and size '+TEXT_MIN+' or more on text');
      touched.add(ms);
      const curve=ease??keys.get(ms)?.ease;
      const control=handles??(ease===undefined?keys.get(ms)?.curve:undefined);
      keys.set(ms,{ms,x,y,size,opacity,...(control!==undefined?{curve:control}:{}),...(curve!==undefined?{ease:curve}:{})});
    }
    const overlays=d.overlays.slice();
    overlays[op.index]={...v,keyframes:[...keys.values()].sort((a,b)=>a.ms-b.ms)};
    return checkTimeline({...d,overlays});
  }
  if(op?.type==='title'&&text(op.text,70)&&op.text.split('\n').length<=2){
    return {...d,heading:op.text,headingStyle:op.style??d.headingStyle};
  }
  if(op?.type==='title')fail('text: a title has at most 70 characters and 2 lines');
  const i=clipIndex(d,op?.clipId);
  const clip=d.clips[i],clips=d.clips.slice();
  if(op.type==='focus'&&Number.isFinite(op.x)&&op.x>=0&&op.x<=1)
    clips[i]={...clip,focusX:op.x,pan:undefined};
  else if(op.type==='caption'){
    const cue=int(op.index)?clip.cues[op.index]:undefined;
    if(!cue)fail('cue_index '+op.index+': clip '+clip.id+' has '+clip.cues.length+' captions (0-based)');
    if(!text(op.text,500)||!op.text.trim())fail('text must be 1 to 500 characters');
    if(cue.styleLocked||d.tracks?.some(t=>t.role==='captions'&&t.locked))fail('cue_index '+op.index+' or the caption track is locked');
    clips[i]={...clip,cues:clip.cues.map((q,j)=>j===op.index?correctedCue(q,{...q,text:op.text}):q)};
  }else fail(op.type==='focus'?'focus_x must be 0..1':'');
  return {...d,clips};
}

// Times in imported SRT/VTT are relative to the selected scene, not the source file.
export function parseSubtitles(input,duration,limit=MAX_CUES){
  if(!text(input,262144)||!int(duration))fail('subtitles must be SRT or WebVTT text');
  const blocks=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split(/\n[ \t]*\n+/);
  if(/^WEBVTT(?:[ \t\n]|$)/.test(blocks[0])&&!blocks[0].includes('-->'))blocks.shift();
  const cues=[];
  function time(s){
    const m=/^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(s);
    if(!m)fail('subtitle time '+String(s).slice(0,20)+' is not hh:mm:ss,mmm');
    return ((Number(m[1]??0)*60+Number(m[2]))*60+Number(m[3]))*1000+Number(m[4]);
  }
  let check;
  for(const block of blocks){
    // captions_export writes what is still to be checked as a comment before the caption it belongs to.
    if(/^(NOTE|REGION|STYLE)(?:\s|$)/.test(block)){check=restoreCheck(block);continue}
    const lines=block.split('\n');
    if(!lines[0].includes('-->'))lines.shift();
    const m=/^(\S+)\s+-->\s+(\S+)(?:[ \t].*)?$/.exec(lines.shift()?.trim()??'');
    if(!m)fail('subtitle '+(cues.length+1)+' has no "start --> end" line');
    const startMs=time(m[1]),endMs=time(m[2]);
    const value=lines.join('\n').replace(/<\/?(?:b|u|i|c|ruby|rt|v|lang)(?:[ .][^>]*)?>/gi,'')
      .replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&').trim();
    const at='subtitle '+(cues.length+1);
    if(!value||value.length>500||value.includes('-->'))fail(at+' needs 1 to 500 characters of text');
    if(startMs<(cues.at(-1)?.endMs??0))fail(at+' starts before the previous one ends');
    if(endMs<=startMs||endMs>duration)fail(at+' must end after it starts and within the scene ('+duration+' ms)');
    if(cues.length>=limit)fail('at most '+limit+' subtitles');
    cues.push({text:value,startMs,endMs,...(check?{check}:{})});check=undefined;
  }
  if(!cues.length)fail('subtitles hold no captions');
  return cues;
}

// Same rules as arrangement() in src/manualModel.ts and clampTransition() in src/cut/cutModel.ts.
const TRANSITIONS=['dissolve','black','wipeleft','slideright'];
function clampJoin(v,prev,next){
  if(!v||!TRANSITIONS.includes(v.type))return {type:'cut',durationMs:0};
  const cap=Math.min(1500,Math.floor(Math.min(prev,next)/2));
  if(cap<100)return {type:'cut',durationMs:0};
  const raw=typeof v.durationMs==='number'&&Number.isFinite(v.durationMs)?Math.round(v.durationMs):500;
  return {type:v.type,durationMs:Math.max(100,Math.min(cap,raw))};
}
/** Where each main clip starts on the output timeline, the total length and the n-1 joins. */
export function arrangeTimeline(clips){
  const transitions=clips.slice(1).map((next,i)=>clampJoin(clips[i].join?.to===next.id?clips[i].join:undefined,clips[i].durationMs,next.durationMs));
  let total=0;
  const starts=clips.map((c,i)=>{const at=total;total+=c.durationMs-(transitions[i]?.durationMs||0);return at});
  return {starts,total,transitions};
}

/** Indexes of captions that share time with another one. */
function overlapping(cues){
  const order=cues.map((q,i)=>({i,a:q?.startMs,b:q?.endMs})).filter(q=>int(q.a)&&int(q.b)&&q.b>q.a).sort((x,y)=>x.a-y.a),found=new Set();
  let last;
  for(const q of order){
    if(last&&q.a<last.b){found.add(q.i);found.add(last.i)}
    if(!last||q.b>last.b)last=q;
  }
  return found;
}

/**
 * Captions as SRT or WebVTT text. With clipId: that scene only, scene-relative times
 * (the form the `subtitles` edit reads back). Without: every scene on output time.
 */
export function formatCaptions(d,format,clipId){
  checkTimeline(d);
  const {starts}=arrangeTimeline(d.clips);
  const picked=clipId===undefined?d.clips.map((c,i)=>[c,starts[i]]):d.clips.filter(c=>c.id===clipId).map(c=>[c,0]);
  if(!picked.length)fail('unknown clip_id');
  const stamp=ms=>{
    const h=Math.floor(ms/3600000),m=Math.floor(ms/60000)%60,s=Math.floor(ms/1000)%60,f=ms%1000;
    return [h,m,s].map(n=>String(n).padStart(2,'0')).join(':')+(format==='vtt'?'.':',')+String(f).padStart(3,'0');
  };
  const clean=t=>{
    const line=t.replace(/\r\n?/g,'\n').replace(/\n[ \t]*\n+/g,'\n').replaceAll('-->','→').trim();
    return format==='vtt'?line.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'):line;
  };
  const blocks=[],flagged=[];
  for(const [c,offset] of picked)for(const q of c.cues){
    const text=clean(q.text);
    if(!text)continue;
    const end=Math.min(q.endMs,c.durationMs);
    if(end<=q.startMs)continue;
    // The flag is working data. WebVTT can carry it as a comment no player shows; SRT has no such place.
    if(q.check)flagged.push({number:blocks.length+1,atMs:offset+q.startMs,reasons:q.check.reasons});
    blocks.push((format==='vtt'?(q.check?checkNote(q.check)+'\n\n':''):blocks.length+1+'\n')+stamp(offset+q.startMs)+' --> '+stamp(offset+end)+'\n'+text);
  }
  return {text:(format==='vtt'?'WEBVTT\n\n':'')+blocks.join('\n\n')+(blocks.length?'\n':''),cues:blocks.length,...(flagged.length?{needs_check:flagged}:{})};
}

// ---------------------------------------------------------------- clip look, structure edits
// Shared by the Studio editor and the account MCP (project-tools.mjs): every edit
// here behaves the same from either side. The renderer reads the same fields
// (agent_runtime/cut_render.py: zoom, grade, muted, gain; look.fadeOutMs).
export const MAX_CLIPS=5000;
/** Named colour grades. Filter chains live in cut_render.py GRADES; previews in src/clipLook.ts. */
export const GRADES=['warm','lift'];
export const MAX_ZOOM=4,MAX_GAIN=200,MAX_FADE_MS=10000;
const unit=n=>Number.isFinite(n)&&n>=0&&n<=1;
const bool=v=>v===undefined||typeof v==='boolean';
/** Why a clip's zoom, grade or audio settings are invalid, or '' when they are fine. */
export const cameraKinds=['push','pull','snap','pan','tilt'];
export function validCamera(m){
 return m===undefined||!!m&&cameraKinds.includes(m.kind)&&int(m.sourceMs)&&m.sourceMs<=604800000&&
  int(m.spanMs)&&m.spanMs>0&&m.spanMs<=7200000&&(['pan','tilt'].includes(m.kind)?unit(m.from):m.from===undefined);
}
export function clipLookIssue(c){
  if(!validCamera(c.camera))return 'invalid camera move or source interval';
  if(c.zoom!==undefined&&(!Number.isFinite(c.zoom)||c.zoom<1||c.zoom>MAX_ZOOM))return 'zoom must be 1..'+MAX_ZOOM;
  if(c.grade!==undefined&&!GRADES.includes(c.grade))return 'grade must be one of '+GRADES.join(', ');
  if(!bool(c.muted))return 'muted must be true or false';
  if(c.gain!==undefined&&(!int(c.gain)||c.gain>MAX_GAIN))return 'gain must be an integer 0..'+MAX_GAIN;
  return '';
}
/** Why the end fade is invalid, or ''. */
export function draftLookIssue(d){
  if(d.fadeOutMs!==undefined&&(!int(d.fadeOutMs)||d.fadeOutMs<100||d.fadeOutMs>MAX_FADE_MS))return 'fadeOutMs must be an integer 100..'+MAX_FADE_MS;
  if(!bool(d.peakNormalize))return 'peakNormalize must be true or false';
  if(!bool(d.fadeOutAudio))return 'fadeOutAudio must be true or false';
  return '';
}
/** A new wording or timing settles the doubts it answers. Whoever is still unsure sets check again. */
export function correctedCue(old,next){
  if(!old?.check||next.check!==old.check)return next;
  const words=next.text!==old.text,time=next.startMs!==old.startMs||next.endMs!==old.endMs;
  const reasons=old.check.reasons.filter(r=>TIMING.has(r)?!time:r==='covers_text'||!words);
  if(reasons.length===old.check.reasons.length)return next;
  if(reasons.length)return {...next,check:{...next.check,reasons}};
  const {check,...rest}=next;
  return rest;
}
const TIMING=new Set(['timing_unverified','too_short']);
const newId=()=>globalThis.crypto.randomUUID();
const mainLocked=d=>d.tracks?.some(t=>t.locked&&(t.role==='main'||t.id===1));
function clipIndex(d,id){
  const i=d.clips.findIndex(c=>c.id===id);
  if(i<0)fail('clip_id '+id+' is not in this timeline');
  if(mainLocked(d))fail('the main track is locked');
  return i;
}
function picked(d,op){
  const ids=op.clipIds??(op.clipId!==undefined?[op.clipId]:[]);
  if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length)fail('clip_ids must name each clip once');
  ids.forEach(id=>clipIndex(d,id));
  return new Set(ids);
}
const patchClips=(d,op,patch)=>{const ids=picked(d,op);return {...d,clips:d.clips.map(c=>ids.has(c.id)?patch(c):c)}};
const without=(o,...keys)=>{const out={...o};for(const k of keys)delete out[k];return out};
/** Scene-relative cut of a clip from a to b (a may be negative: reveals earlier footage). Same rules as sliceScene in src/manualModel.ts. */
function slice(c,a,b){
  if(c.inserts?.length)fail('clip '+c.id+' has attached inserts; detach them in Studio first');
  const fx=c.fx?.filter(f=>f.at<b&&f.at+f.duration>a&&(f.kind==='image'||f.kind==='badge'||f.at>=a))
    .map(f=>({...f,at:Math.max(0,f.at-a),duration:Math.min(f.at+f.duration,b)-Math.max(a,f.at)}));
  const cues=c.cues.filter(q=>q.startMs<b&&q.endMs>a).map(q=>({...q,startMs:Math.max(0,q.startMs-a),endMs:Math.min(b,q.endMs)-a}));
  return {...c,startMs:c.startMs+Math.round(a*(c.rate??1)),durationMs:b-a,cues,...(fx?{fx}:{})};
}
export {slice as sliceClip};
/** A complete clip from loose fields (MCP import and clip_add). Paths are checked by checkTimeline. */
export function makeClip(v,n=1){
  if(!v||typeof v!=='object'||Array.isArray(v))fail();
  const {id=newId(),name,path,startMs=0,durationMs,rate,fit=false,focusX,pan,zoom,grade,muted,gain,cues=[],...rest}=v;
  if(pan!=null&&(typeof pan!=='object'||!unit(pan.x)||!unit(pan.y)))fail('invalid pan: x and y are 0..1');
  if(focusX!==undefined&&!unit(focusX))fail('invalid focusX: 0..1');
  if(typeof fit!=='boolean')fail('invalid fit: true or false');
  if(name!==undefined&&!text(name,200))fail('invalid name: text up to 200 characters');
  const clip={...rest,id,name:name??'Clip '+n,path,startMs,durationMs,fit,focusX:focusX??pan?.x??.5,cues,
    ...(pan!=null?{pan:{x:pan.x,y:pan.y}}:{}),...(rate!==undefined&&rate!==1?{rate}:{}),
    ...(zoom!==undefined&&zoom!==1?{zoom}:{}),...(grade!=null?{grade}:{}),...(muted?{muted:true}:{}),...(gain!==undefined&&gain!==100?{gain}:{})};
  const issue=clipLookIssue(clip);
  if(issue)throw new Error(issue);
  return clip;
}
function rows(d){
  if(d.tracks)return d.tracks;
  const used=new Set([...d.clips.flatMap(c=>c.inserts??[]),...(d.overlays??[])].map(v=>v.lane));
  return [3,2].filter(id=>d.lanes?.includes(id)||used.has(id)).map(id=>({id,name:'V'+id,type:'visual',role:'overlay'}));
}
const SOUND=/\.(mp3|m4a|aac|wav|ogg|flac)$/i;
const MOVIE=/\.(mp4|mov|m4v|webm)$/i;
const EDITS={
  clipAdd(d,op){
    const index=op.index??d.clips.length;
    if(!int(index)||index>d.clips.length)fail('index must be 0..'+d.clips.length);
    if(mainLocked(d))fail('the main track is locked');
    if(d.clips.length>=MAX_CLIPS)fail('at most '+MAX_CLIPS+' clips');
    if(SOUND.test(op.clip?.path??''))fail('clip is audio; put it on an audio track with layer_add');
    const clip=makeClip(op.clip,d.clips.length+1);
    if(d.clips.some(c=>c.id===clip.id))fail('clip id '+clip.id+' is already used');
    const clips=d.clips.slice();clips.splice(index,0,clip);
    return {...d,clips};
  },
  clipRemove(d,op){
    const i=clipIndex(d,op.clipId);
    return {...d,clips:d.clips.filter((_,j)=>j!==i).map((c,j)=>j===i-1&&c.join?without(c,'join'):c)};
  },
  clipMove(d,op){
    const i=clipIndex(d,op.clipId);
    if(!int(op.index)||op.index>=d.clips.length)fail('index must be 0..'+(d.clips.length-1));
    const clips=d.clips.slice();clips.splice(op.index,0,...clips.splice(i,1));
    return {...d,clips};
  },
  clipSplit(d,op){
    const i=clipIndex(d,op.clipId),c=d.clips[i];
    if(!int(op.at)||op.at<100||c.durationMs-op.at<100)fail('at_ms must leave at least 100 ms on both sides of a '+c.durationMs+' ms clip');
    if(d.clips.length>=MAX_CLIPS)fail('at most '+MAX_CLIPS+' clips');
    const head=without(slice(c,0,op.at),'join'),tail={...slice(c,op.at,c.durationMs),id:op.newId??newId()};
    if(!text(tail.id,150)||!tail.id||d.clips.some(x=>x.id===tail.id))fail();
    return {...d,clips:d.clips.flatMap((x,j)=>j===i?[head,tail]:[x])};
  },
  clipTrim(d,op){
    const i=clipIndex(d,op.clipId),c=d.clips[i];
    const startMs=op.startMs??c.startMs,durationMs=op.durationMs??c.durationMs;
    if(!int(startMs))fail('start_ms must be a whole source time in ms');
    if(!int(durationMs)||durationMs<100||durationMs>3600000)fail('duration_ms must be 100..3600000');
    const a=Math.round((startMs-c.startMs)/(c.rate??1));
    return {...d,clips:d.clips.map((x,j)=>j===i?{...slice(c,a,a+durationMs),startMs}:x)};
  },
  zoom:(d,op)=>{
    if(op.zoom!==null&&(!Number.isFinite(op.zoom)||op.zoom<1||op.zoom>MAX_ZOOM))fail('zoom must be 1..'+MAX_ZOOM);
    return patchClips(d,op,c=>op.zoom===null||op.zoom===1?without(c,'zoom'):{...c,zoom:op.zoom});
  },
  grade:(d,op)=>{
    if(op.grade!==null&&!GRADES.includes(op.grade))fail('grade must be one of '+GRADES.join(', ')+' or none');
    return patchClips(d,op,c=>op.grade===null?without(c,'grade'):{...c,grade:op.grade});
  },
  audio:(d,op)=>{
    if(op.muted===undefined&&op.gain===undefined||!bool(op.muted)||op.gain!==undefined&&(!int(op.gain)||op.gain>MAX_GAIN))fail('pass muted (true or false) or gain 0..'+MAX_GAIN);
    return patchClips(d,op,c=>{
      let next={...c};
      if(op.muted!==undefined)next=op.muted?{...next,muted:true}:without(next,'muted');
      if(op.gain!==undefined)next=op.gain===100?without(next,'gain'):{...next,gain:op.gain};
      return next;
    });
  },
  /** Marks a stretch as meant to be silent, on source time, so it stays with the footage through trims and moves. */
  silence(d,op){
    const i=clipIndex(d,op.clipId),c=d.clips[i],rate=c.rate??1;
    const at=op.at??0,length=op.length??c.durationMs-at;
    if(!int(at)||!int(length)||length<1||at+length>c.durationMs)fail('start_ms and duration_ms must stay inside the '+c.durationMs+' ms clip (clip-relative)');
    const from=c.startMs+Math.round(at*rate),to=c.startMs+Math.round((at+length)*rate);
    // Taking a mark away, or marking again, replaces what was there.
    const kept=(c.quiet??[]).flatMap(q=>q.to<=from||q.from>=to?[q]:[...(q.from<from?[{...q,to:from}]:[]),...(q.to>to?[{...q,from:to}]:[])]);
    const quiet=(op.on===false?kept:[...kept,{from,to,...(op.note?{note:op.note}:{})}]).sort((a,b)=>a.from-b.from);
    return {...d,clips:d.clips.map((x,j)=>j===i?quiet.length?{...x,quiet}:without(x,'quiet'):x)};
  },
  fade(d,op){
    if(op.ms===0)return without(d,'fadeOutMs','fadeOutAudio');
    if(!int(op.ms)||op.ms<100||op.ms>MAX_FADE_MS||!bool(op.audio))fail('fade_out_ms must be 0 or 100..'+MAX_FADE_MS);
    return {...without(d,'fadeOutAudio'),fadeOutMs:op.ms,...(op.audio?{fadeOutAudio:true}:{})};
  },
  markerAdd(d,op){
    const marker={id:op.id??newId(),at:op.at,label:op.label??'',color:op.color??0};
    const issue=markerIssue(marker,new Set((d.markers??[]).map(m=>m.id)));
    if(issue)fail(issue);
    if((d.markers??[]).length>=500)fail('at most 500 markers');
    return {...d,markers:[...(d.markers??[]),marker].sort((a,b)=>a.at-b.at)};
  },
  markerRemove(d,op){
    if(!(d.markers??[]).some(m=>m.id===op.id))fail('marker_id '+op.id+' does not exist');
    return {...d,markers:d.markers.filter(m=>m.id!==op.id)};
  },
  trackAdd(d,op){
    if(!['audio','visual','text'].includes(op.kind)||op.name!==undefined&&(!text(op.name,60)||!op.name.trim()))fail('track_type must be audio, visual or text, name 1 to 60 characters');
    const list=rows(d),id=Math.max(d.nextTrack??4,4,...list.map(t=>t.id+1));
    const row={id,name:op.name?.trim()||(op.kind==='audio'?'Audio ':op.kind==='text'?'Text ':'Video ')+(list.filter(t=>t.type===op.kind).length+2),type:op.kind,role:'overlay'};
    return {...d,tracks:op.kind==='audio'?[...list,row]:[row,...list],nextTrack:id+1,overlays:d.overlays??[]};
  },
  trackRemove(d,op){
    const list=rows(d),row=list.find(t=>t.id===op.id);
    if(!row||row.role!=='overlay')fail('track_id '+op.id+' is not a track that can be removed');
    if(row.locked)fail('track '+op.id+' is locked');
    if(d.clips.some(c=>c.inserts?.some(v=>v.lane===op.id)))fail('track '+op.id+' holds clip inserts');
    return {...d,tracks:list.filter(t=>t!==row),overlays:(d.overlays??[]).filter(v=>v.lane!==op.id)};
  },
  layerAdd(d,op){
    const v=op.layer;
    if(!v||typeof v!=='object')fail('layer must be an object');
    if(d.clips.some(c=>c.inserts?.length))fail('some clips have attached inserts; detach them in Studio first');
    const row=rows(d).find(t=>t.id===v.lane),path=String(v.path??''),drawn=!!v.shape&&row?.type==='visual';
    if(!row||row.role!=='overlay')fail('layer.lane '+v.lane+' is not an overlay track; add one with track_add');
    if(row.locked)fail('track '+v.lane+' is locked');
    if(v.shape&&(!drawn||path))fail('a shape goes on a visual track and has no source');
    if(!drawn&&(row.type==='text'?!!path||!text(v.label,80)||!v.label.trim():!path||row.type==='audio'?!(SOUND.test(path)||MOVIE.test(path)):row.type!=='visual'||SOUND.test(path)))fail('layer does not fit track '+v.lane+' ('+row.type+'): text tracks take a label, audio tracks sound or video, visual tracks pictures or video');
    const video=row.type==='visual'&&MOVIE.test(path);
    if(v.sourceAudio!==undefined&&(!video||typeof v.sourceAudio!=='boolean'))fail('sourceAudio is true or false on a video layer');
    const layer={...(video?{sourceAudio:v.sourceAudio??true}:{}),lane:v.lane,path,at:v.at,duration:v.duration,sourceMs:v.sourceMs??0,x:v.x??50,y:v.y??50,size:v.size??100,opacity:v.opacity??100,
      ...(v.gain!==undefined?{gain:v.gain}:{}),...(v.rate!==undefined&&v.rate!==1?{rate:v.rate}:{}),...(v.label!==undefined?{label:v.label}:{}),
      ...(v.mask!==undefined?{mask:{size:90,feather:8,...v.mask}}:{}),...Object.fromEntries(['typography','keyframes','crop','frame','shape','device'].filter(k=>v[k]!==undefined).map(k=>[k,v[k]]))};
    const min=row.type==='text'?TEXT_MIN:10;
    if(layer.typography!==undefined&&(row.type!=='text'||!layer.typography||typeof layer.typography!=='object'))fail('typography is an object on a text layer');
    if(layer.keyframes!==undefined&&(row.type==='audio'||!Array.isArray(layer.keyframes)||layer.keyframes.some(k=>!int(k?.ms)||k.ms>=layer.duration||k.size<min)))fail('keyframes: on a picture, video or text layer, ms inside the layer, size '+min+' or more');
    if(!int(layer.at)||!int(layer.duration)||!layer.duration||!int(layer.sourceMs)||![layer.x,layer.y,layer.size,layer.opacity].every(n=>int(n)&&n<=100)||layer.size<min||
      layer.gain!==undefined&&(!int(layer.gain)||layer.gain>100)||layer.label!==undefined&&!text(layer.label,80))fail('layer: at, duration and sourceMs in whole ms, x/y/opacity/gain 0..100, size '+min+'..100, label up to 80 characters');
    const hit=(d.overlays??[]).findIndex(x=>x.lane===layer.lane&&x.at<layer.at+layer.duration&&x.at+x.duration>layer.at);
    if(hit>=0)fail('layer overlaps layer_index '+hit+' on track '+layer.lane);
    return {...d,tracks:d.tracks??rows(d),overlays:[...(d.overlays??[]),layer]};
  },
  layerRemove(d,op){
    const v=d.overlays?.[op.index];
    if(!int(op.index)||!v)fail('layer_index '+op.index+' does not exist');
    if(rows(d).find(t=>t.id===v.lane)?.locked)fail('track '+v.lane+' is locked');
    return {...d,overlays:d.overlays.filter((_,i)=>i!==op.index)};
  },
};

/**
 * Markers belong to what they mark: after clips changed length, order or number, each one goes to the
 * same source moment of the same clip. Trimmed away, it stays at that clip's nearest edge; with the
 * clip gone, at the join that took its place.
 */
export function carryMarkers(before,after){
  if(!before.markers?.length||!after.markers?.length)return after;
  const old=arrangeTimeline(before.clips),now=arrangeTimeline(after.clips);
  const place=new Map(after.clips.map((c,i)=>[c.id,i])),known=new Map(before.markers.map(m=>[m.id,m.at]));
  // The second half of a split is a new clip with the same footage.
  const tails=after.clips.filter(c=>!before.clips.some(b=>b.id===c.id)),ends=c=>c.startMs+c.durationMs*(c.rate??1);
  const move=at=>{
    let i=before.clips.length-1;
    while(i>0&&old.starts[i]>at)i--;
    const c=before.clips[i];
    if(!c)return at;
    if(at>=old.total)return at-old.total+now.total;
    const moment=c.startMs+(at-old.starts[i])*(c.rate??1);
    const inside=j=>{const n=after.clips[j];return now.starts[j]+Math.max(0,Math.min(n.durationMs-1,Math.round((moment-n.startMs)/(n.rate??1))))};
    if(place.has(c.id)){
      const j=place.get(c.id);
      const tail=moment>=ends(after.clips[j])&&tails.find(t=>t.path===c.path&&moment>=t.startMs&&moment<ends(t));
      if(tail)return inside(place.get(tail.id));
      return inside(j);
    }
    for(let k=i+1;k<before.clips.length;k++)if(place.has(before.clips[k].id))return now.starts[place.get(before.clips[k].id)];
    return Math.max(0,now.total-1);
  };
  const markers=after.markers.map(m=>known.get(m.id)===m.at?{...m,at:Math.max(0,move(m.at))}:m);
  return markers.every((m,i)=>m.at===after.markers[i].at)?after:{...after,markers:markers.sort((a,b)=>a.at-b.at)};
}

/**
 * Readable problems for a whole timeline (MCP import dry runs). Covers the
 * fields people set by hand; anything else falls back to checkTimeline. Also
 * applies the render rules makeJob enforces (cues inside the clip, no overlap).
 */
export function timelineIssues(d){
  const out=[];
  if(!d||typeof d!=='object')return ['timeline must be an object'];
  if(!text(d.heading,500))out.push('heading must be text up to 500 characters');
  if(!Array.isArray(d.clips))return [...out,'clips must be a list'];
  if(d.clips.length>MAX_CLIPS)out.push('at most '+MAX_CLIPS+' clips');
  const look=draftLookIssue(d);if(look)out.push(look);
  const seen=new Set();
  d.clips.forEach((c,i)=>{
    const at='clips['+i+']';
    if(!c||typeof c!=='object'){out.push(at+' must be an object');return}
    if(!text(c.id,150)||!c.id||seen.has(c.id))out.push(at+'.id must be unique text');
    seen.add(c.id);
    if(!source(c.path))out.push(at+' needs a source (media_id from media_list or a device content id local/<sha256>.<ext>)');
    else if(SOUND.test(c.path))out.push(at+' source is audio; put audio on an audio track layer');
    if(!int(c.startMs))out.push(at+'.startMs must be a non-negative integer');
    if(!int(c.durationMs)||c.durationMs<100)out.push(at+'.durationMs must be an integer of at least 100');
    if(c.rate!==undefined&&badRate(c.rate))out.push(at+'.rate must be '+MIN_RATE+'..'+MAX_RATE);
    const issue=clipLookIssue(c);if(issue)out.push(at+'.'+issue);
    if(!Array.isArray(c.cues)){out.push(at+'.cues must be a list');return}
    if(c.cues.length>MAX_CUES)out.push(at+' has more than '+MAX_CUES+' captions');
    const heard=listeningIssue(c);if(heard)out.push(at+'.'+heard);
    const clash=overlapping(c.cues);
    c.cues.forEach((q,j)=>{
      if(!q||!text(q.text,500)||!q.text.trim()||!int(q.startMs)||!int(q.endMs)||q.endMs<=q.startMs)out.push(at+'.cues['+j+'] needs text and 0 <= startMs < endMs');
      else if(int(c.durationMs)&&q.endMs>c.durationMs)out.push(at+'.cues['+j+'] ends after the clip');
      else if(cueCheckIssue(q.check))out.push(at+'.cues['+j+'].'+cueCheckIssue(q.check));
      else if(clash.has(j))out.push(at+'.cues['+j+'] overlaps another caption');
    });
  });
  const marks=new Set();
  (Array.isArray(d.markers)?d.markers:[]).forEach((m,i)=>{
    const issue=markerIssue(m,marks);
    if(issue)out.push('markers['+i+']: '+issue);
    marks.add(m?.id);
  });
  const lanes=new Map((Array.isArray(d.tracks)?d.tracks:[]).map(t=>[t?.id,t]));
  (Array.isArray(d.overlays)?d.overlays:[]).forEach((v,i)=>{
    const at='overlays['+i+']',row=lanes.get(v?.lane),path=String(v?.path??'');
    if(!v||!int(v.lane)||d.tracks&&!row)out.push(at+'.lane must name a track');
    else if(row&&path&&(row.type==='audio'?!(SOUND.test(path)||MOVIE.test(path)):SOUND.test(path)))out.push(at+' does not match its track type');
    if(v&&(!int(v.at)||!int(v.duration)||!v.duration))out.push(at+' needs integer at and duration');
  });
  if(!out.length)try{checkTimeline(d)}catch(e){out.push(e.message===GENERIC?'the timeline has an invalid field (check markers, tracks, keyframes, masks and paths)':e.message)}
  if(!out.length&&arrangeTimeline(d.clips).total>3600000)out.push('the main track is longer than one hour');
  return out;
}

// Advisory only: time without text is not evidence of missing speech.
// Measure in output time, including overlaps at transitions. Never retime
// or rewrite a speaker's words based on these heuristics.
export function captionAudit(d){
  const {starts,total}=arrangeTimeline(d.clips);
  const normalize=t=>t.replace(/\s+/gu,'');
  const heading=normalize(d.heading||'');
  const findings=[],gaps=[];
  let count=0,covered=0,end=0,issues=0;
  // Marked silence and stretches the caption pass found free of speech are not gaps.
  const within=captionGaps(d.clips,starts);
  function gap(a,b){
    for(const g of within(a,b)){
      gaps.push(g);
      gaps.sort((x,y)=>(y.endMs-y.startMs)-(x.endMs-x.startMs));
      if(gaps.length>6)gaps.pop();
    }
  }
  function flag(q,reason){
    issues++;
    if(findings.length<24)findings.push({clip_id:q.id,cue_index:q.index,atMs:q.start,reason});
  }
  const cues=d.clips.flatMap((c,i)=>c.cues.map((q,index)=>({
    id:c.id,index,start:starts[i]+q.startMs,end:starts[i]+q.endMs,text:q.text
  }))).sort((a,b)=>a.start-b.start);
  for(const q of cues){
    const text=normalize(q.text),ms=q.end-q.start;
    if(heading&&heading===text)flag(q,'repeats_persistent_heading');
    if(q.start<end)flag(q,'overlap');
    else if(count&&q.start>end&&q.start-end<120)flag(q,'brief_blank');
    if(ms<readableMs(q.text))flag(q,'short_read');
    gap(end,q.start);
    covered+=Math.max(0,q.end-Math.max(end,q.start));
    end=Math.max(end,q.end);
    count++;
  }
  gap(end,total);
  return {cueCount:count,visibleMs:covered,totalMs:total,persistentHeading:!!heading,
    issueCount:issues,findings,longestUncaptioned:gaps,
    guidance:'Check gaps against speech before adding dialogue. Verify timing, titles and placement on actual frames. Advisory only.'};
}
