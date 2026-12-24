// Shared editing rules. No media access, paths from the host, or provider calls.
const int=n=>Number.isSafeInteger(n)&&n>=0;
const text=(v,n)=>typeof v==='string'&&v.length<=n;
export const isReviewCut=p=>text(p,512)&&/^exports\/cut-[\w-]+\.mp4$/.test(p);
import {generatedAsset} from './asset-paths.mjs';
const source=p=>isReviewCut(p)||generatedAsset(p)||text(p,512)&&/^(?:local|uploads|production)\/[^`:\\\x00-\x1f]+$/.test(p)&&!p.split('/').some(x=>!x||x==='.'||x==='..');
const fail=()=>{throw new Error('invalid timeline')};
// Playback rates of clips and overlays; agent_runtime/cut_render.py MIN_RATE/MAX_RATE match.
export const MIN_RATE=.25,MAX_RATE=2;
const badRate=r=>!Number.isFinite(r)||r<MIN_RATE||r>MAX_RATE;
export function checkTimeline(d){
  if(!d||d.version!==1||!text(d.heading,500)||!Array.isArray(d.clips)||d.clips.length>5000)fail();
  if(d.markers!==undefined){
    if(!Array.isArray(d.markers)||d.markers.length>500)fail();
    const seen=new Set();
    for(const m of d.markers){
      if(!m||!text(m.id,150)||!m.id||seen.has(m.id)||!int(m.at)||!text(m.label,100)||!int(m.color)||m.color>3)fail();
      seen.add(m.id);
    }
  }
  if(draftLookIssue(d))fail();
  const ids=new Set();
  for(const c of d.clips){
    if(!c||!text(c.id,150)||!c.id||ids.has(c.id)||!source(c.path)||!int(c.startMs)||!int(c.durationMs)||!c.durationMs||!Array.isArray(c.cues))fail();
    if(c.rate!==undefined&&badRate(c.rate))fail();
    ids.add(c.id);
    for(const q of c.cues)if(!q||!text(q.text,4000)||!int(q.startMs)||!int(q.endMs)||q.endMs<=q.startMs)fail();

    if(clipLookIssue(c))fail();
  }
  for(const key of ['tracks','overlays'])if(d[key]!==undefined&&!Array.isArray(d[key]))fail();
  for(const layer of [...(d.overlays??[]),...d.clips.flatMap(c=>c.inserts??[])]){
    if(!layer||typeof layer!=='object')fail();
    if(layer.rate!==undefined&&badRate(layer.rate))fail();
    const mask=layer.mask;
    if(mask!==undefined&&(!mask||!['circle','rect','diamond','ellipse'].includes(mask.shape)||!int(mask.size)||mask.size<5||mask.size>100||
       !['cx','cy'].every(k=>mask[k]===undefined||int(mask[k])&&mask[k]<=100)||
       (mask.rotation!==undefined&&(!Number.isInteger(mask.rotation)||Math.abs(mask.rotation)>180))||
       !int(mask.feather)||mask.feather>100||d.tracks?.some(t=>t.id===layer.lane&&t.type!=='visual')))fail();
    const keys=layer.keyframes;
    if(keys===undefined)continue;
    if(!Array.isArray(keys)||keys.length>32)fail();
    let last=-86400001;
    for(const key of keys){
      if(!key||(key.curve!==undefined&&(!Array.isArray(key.curve)||key.curve.length!==2||!key.curve.every(n=>int(n)&&n<=100)))||(key.ease!==undefined&&!['linear','in','out','smooth'].includes(key.ease))||!Number.isSafeInteger(key.ms)||key.ms<=last||key.ms>86400000||
        ![key.x,key.y,key.size,key.opacity].every(n=>int(n)&&n<=100)||key.size<10)fail();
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
    if(!c||c.cues.some(q=>q.styleLocked))fail();
    const cues=parseSubtitles(op.text,c.durationMs);
    return checkTimeline({...d,clips:d.clips.map(x=>x===c?{...c,cues}:x)});
  }
  if(op?.type==='layerSpeed'){
    const v=d.overlays?.[op.index];
    const row=d.tracks?.find(t=>t.id===v?.lane);
    if(!int(op.index)||!v||!v.path||!Number.isFinite(op.rate)||row?.locked||row?.type==='text'||(d.tracks&&!row))fail();
    return checkTimeline({...d,overlays:d.overlays.map(x=>x===v?{...v,rate:op.rate}:x)});
  }
  if(op?.type==='speed'){
    const c=d.clips.find(x=>x.id===op.clipId),rate=op.rate;
    if(!c||badRate(rate)||c.inserts?.length)fail();
    const scale=t=>Math.round(t*(c.rate??1)/rate);
    const durationMs=scale(c.durationMs);
    if(durationMs<100||durationMs>3600000)fail();
    const cues=c.cues.map(q=>({...q,startMs:scale(q.startMs),endMs:scale(q.endMs)}));
    const fx=c.fx?.map(f=>({...f,at:scale(f.at),duration:Math.max(1,scale(f.at+f.duration)-scale(f.at))}));
    return checkTimeline({...d,clips:d.clips.map(x=>x===c?{...c,durationMs,rate,cues,fx}:x)});
  }
  if(op?.type==='mask'){
    if(!int(op.index))fail();
    const item=d.overlays?.[op.index];
    if(!item||!int(item.lane)||item.lane<2||!item.path)fail();
    const row=d.tracks?.find(t=>t?.id===item.lane);
    if(d.tracks&&!row||row&&(row.locked||row.type!=='visual'))fail();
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
    if(!v||!int(v.lane)||v.lane<2||!int(v.duration))fail();
    const row=d.tracks?.find(t=>t?.id===v.lane);
    if(d.tracks&&!row||row&&(row.locked||!['visual','text'].includes(row.type)))fail();
    const keys=new Map((v.keyframes??[]).map(k=>[k.ms,k]));
    const touched=new Set();
    for(const {ms,x,y,size,opacity,ease,curve:handles} of op.keys){
      if(!int(ms)||ms>=v.duration||touched.has(ms)||row?.type==='text'&&size<30)fail();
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
  const i=d.clips.findIndex(c=>c.id===op?.clipId);
  if(i<0||d.tracks?.some(t=>t.locked&&(t.role==='main'||t.id===1)))fail();
  const clip=d.clips[i],clips=d.clips.slice();
  if(op.type==='focus'&&Number.isFinite(op.x)&&op.x>=0&&op.x<=1)
    clips[i]={...clip,focusX:op.x,pan:undefined};
  else if(op.type==='caption'&&int(op.index)&&clip.cues[op.index]&&text(op.text,500)&&op.text.trim()){
    if(clip.cues[op.index].styleLocked||d.tracks?.some(t=>t.role==='captions'&&t.locked))fail();
    clips[i]={...clip,cues:clip.cues.map((q,j)=>j===op.index?{...q,text:op.text}:q)};
  }else fail();
  return {...d,clips};
}

// Times in imported SRT/VTT are relative to the selected scene, not the source file.
export function parseSubtitles(input,duration,limit=100){
  if(!text(input,262144)||!int(duration))fail();
  const blocks=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split(/\n[ \t]*\n+/);
  if(/^WEBVTT(?:[ \t\n]|$)/.test(blocks[0])&&!blocks[0].includes('-->'))blocks.shift();
  const cues=[];
  function time(s){
    const m=/^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(s);
    if(!m)fail();
    return ((Number(m[1]??0)*60+Number(m[2]))*60+Number(m[3]))*1000+Number(m[4]);
  }
  for(const block of blocks){
    if(/^(NOTE|REGION|STYLE)(?:\s|$)/.test(block))continue;
    const lines=block.split('\n');
    if(!lines[0].includes('-->'))lines.shift();
    const m=/^(\S+)\s+-->\s+(\S+)(?:[ \t].*)?$/.exec(lines.shift()?.trim()??'');
    if(!m)fail();
    const startMs=time(m[1]),endMs=time(m[2]);
    const value=lines.join('\n').replace(/<\/?(?:b|u|i|c|ruby|rt|v|lang)(?:[ .][^>]*)?>/gi,'')
      .replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&').trim();
    if(!value||value.length>500||value.includes('-->')||startMs<(cues.at(-1)?.endMs??0)||endMs<=startMs||endMs>duration||cues.length>=limit)fail();
    cues.push({text:value,startMs,endMs});
  }
  if(!cues.length)fail();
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

/**
 * Captions as SRT or WebVTT text. With clipId: that scene only, scene-relative times
 * (the form the `subtitles` edit reads back). Without: every scene on output time.
 */
export function formatCaptions(d,format,clipId){
  checkTimeline(d);
  const {starts}=arrangeTimeline(d.clips);
  const picked=clipId===undefined?d.clips.map((c,i)=>[c,starts[i]]):d.clips.filter(c=>c.id===clipId).map(c=>[c,0]);
  if(!picked.length)fail();
  const stamp=ms=>{
    const h=Math.floor(ms/3600000),m=Math.floor(ms/60000)%60,s=Math.floor(ms/1000)%60,f=ms%1000;
    return [h,m,s].map(n=>String(n).padStart(2,'0')).join(':')+(format==='vtt'?'.':',')+String(f).padStart(3,'0');
  };
  const clean=t=>{
    const line=t.replace(/\r\n?/g,'\n').replace(/\n[ \t]*\n+/g,'\n').replaceAll('-->','→').trim();
    return format==='vtt'?line.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'):line;
  };
  const blocks=[];
  for(const [c,offset] of picked)for(const q of c.cues){
    const text=clean(q.text);
    if(!text)continue;
    const end=Math.min(q.endMs,c.durationMs);
    if(end<=q.startMs)continue;
    blocks.push((format==='vtt'?'':blocks.length+1+'\n')+stamp(offset+q.startMs)+' --> '+stamp(offset+end)+'\n'+text);
  }
  return {text:(format==='vtt'?'WEBVTT\n\n':'')+blocks.join('\n\n')+(blocks.length?'\n':''),cues:blocks.length};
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
export function clipLookIssue(c){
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
const newId=()=>globalThis.crypto.randomUUID();
const mainLocked=d=>d.tracks?.some(t=>t.locked&&(t.role==='main'||t.id===1));
function clipIndex(d,id){
  const i=d.clips.findIndex(c=>c.id===id);
  if(i<0||mainLocked(d))fail();
  return i;
}
function picked(d,op){
  const ids=op.clipIds??(op.clipId!==undefined?[op.clipId]:[]);
  if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length)fail();
  ids.forEach(id=>clipIndex(d,id));
  return new Set(ids);
}
const patchClips=(d,op,patch)=>{const ids=picked(d,op);return {...d,clips:d.clips.map(c=>ids.has(c.id)?patch(c):c)}};
const without=(o,...keys)=>{const out={...o};for(const k of keys)delete out[k];return out};
/** Scene-relative cut of a clip from a to b (a may be negative: reveals earlier footage). Same rules as sliceScene in src/manualModel.ts. */
function slice(c,a,b){
  if(c.inserts?.length)fail();
  const fx=c.fx?.filter(f=>f.at<b&&f.at+f.duration>a&&(f.kind==='image'||f.kind==='badge'||f.at>=a))
    .map(f=>({...f,at:Math.max(0,f.at-a),duration:Math.min(f.at+f.duration,b)-Math.max(a,f.at)}));
  const cues=c.cues.filter(q=>q.startMs<b&&q.endMs>a).map(q=>({...q,startMs:Math.max(0,q.startMs-a),endMs:Math.min(b,q.endMs)-a}));
  return {...c,startMs:c.startMs+Math.round(a*(c.rate??1)),durationMs:b-a,cues,...(fx?{fx}:{})};
}
/** A complete clip from loose fields (MCP import and clip_add). Paths are checked by checkTimeline. */
export function makeClip(v,n=1){
  if(!v||typeof v!=='object'||Array.isArray(v))fail();
  const {id=newId(),name,path,startMs=0,durationMs,rate,fit=false,focusX,pan,zoom,grade,muted,gain,cues=[],...rest}=v;
  if(pan!=null&&(typeof pan!=='object'||!unit(pan.x)||!unit(pan.y)))fail();
  if(focusX!==undefined&&!unit(focusX)||typeof fit!=='boolean'||name!==undefined&&!text(name,200))fail();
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
    if(!int(index)||index>d.clips.length||mainLocked(d)||d.clips.length>=MAX_CLIPS||SOUND.test(op.clip?.path??''))fail();
    const clip=makeClip(op.clip,d.clips.length+1);
    if(d.clips.some(c=>c.id===clip.id))fail();
    const clips=d.clips.slice();clips.splice(index,0,clip);
    return {...d,clips};
  },
  clipRemove(d,op){
    const i=clipIndex(d,op.clipId);
    return {...d,clips:d.clips.filter((_,j)=>j!==i).map((c,j)=>j===i-1&&c.join?without(c,'join'):c)};
  },
  clipMove(d,op){
    const i=clipIndex(d,op.clipId);
    if(!int(op.index)||op.index>=d.clips.length)fail();
    const clips=d.clips.slice();clips.splice(op.index,0,...clips.splice(i,1));
    return {...d,clips};
  },
  clipSplit(d,op){
    const i=clipIndex(d,op.clipId),c=d.clips[i];
    if(!int(op.at)||op.at<100||c.durationMs-op.at<100||d.clips.length>=MAX_CLIPS)fail();
    const head=without(slice(c,0,op.at),'join'),tail={...slice(c,op.at,c.durationMs),id:op.newId??newId()};
    if(!text(tail.id,150)||!tail.id||d.clips.some(x=>x.id===tail.id))fail();
    return {...d,clips:d.clips.flatMap((x,j)=>j===i?[head,tail]:[x])};
  },
  clipTrim(d,op){
    const i=clipIndex(d,op.clipId),c=d.clips[i];
    const startMs=op.startMs??c.startMs,durationMs=op.durationMs??c.durationMs;
    if(!int(startMs)||!int(durationMs)||durationMs<100||durationMs>3600000)fail();
    const a=Math.round((startMs-c.startMs)/(c.rate??1));
    return {...d,clips:d.clips.map((x,j)=>j===i?{...slice(c,a,a+durationMs),startMs}:x)};
  },
  zoom:(d,op)=>{
    if(op.zoom!==null&&(!Number.isFinite(op.zoom)||op.zoom<1||op.zoom>MAX_ZOOM))fail();
    return patchClips(d,op,c=>op.zoom===null||op.zoom===1?without(c,'zoom'):{...c,zoom:op.zoom});
  },
  grade:(d,op)=>{
    if(op.grade!==null&&!GRADES.includes(op.grade))fail();
    return patchClips(d,op,c=>op.grade===null?without(c,'grade'):{...c,grade:op.grade});
  },
  audio:(d,op)=>{
    if(op.muted===undefined&&op.gain===undefined||!bool(op.muted)||op.gain!==undefined&&(!int(op.gain)||op.gain>MAX_GAIN))fail();
    return patchClips(d,op,c=>{
      let next={...c};
      if(op.muted!==undefined)next=op.muted?{...next,muted:true}:without(next,'muted');
      if(op.gain!==undefined)next=op.gain===100?without(next,'gain'):{...next,gain:op.gain};
      return next;
    });
  },
  fade(d,op){
    if(op.ms===0)return without(d,'fadeOutMs','fadeOutAudio');
    if(!int(op.ms)||op.ms<100||op.ms>MAX_FADE_MS||!bool(op.audio))fail();
    return {...without(d,'fadeOutAudio'),fadeOutMs:op.ms,...(op.audio?{fadeOutAudio:true}:{})};
  },
  markerAdd(d,op){
    const marker={id:op.id??newId(),at:op.at,label:op.label??'',color:op.color??0};
    if((d.markers??[]).some(m=>m.id===marker.id))fail();
    return {...d,markers:[...(d.markers??[]),marker].sort((a,b)=>a.at-b.at)};
  },
  markerRemove(d,op){
    if(!(d.markers??[]).some(m=>m.id===op.id))fail();
    return {...d,markers:d.markers.filter(m=>m.id!==op.id)};
  },
  trackAdd(d,op){
    if(!['audio','visual','text'].includes(op.kind)||op.name!==undefined&&(!text(op.name,60)||!op.name.trim()))fail();
    const list=rows(d),id=Math.max(d.nextTrack??4,4,...list.map(t=>t.id+1));
    const row={id,name:op.name?.trim()||(op.kind==='audio'?'Audio ':op.kind==='text'?'Text ':'Video ')+(list.filter(t=>t.type===op.kind).length+2),type:op.kind,role:'overlay'};
    return {...d,tracks:op.kind==='audio'?[...list,row]:[row,...list],nextTrack:id+1,overlays:d.overlays??[]};
  },
  trackRemove(d,op){
    const list=rows(d),row=list.find(t=>t.id===op.id);
    if(!row||row.locked||row.role!=='overlay'||d.clips.some(c=>c.inserts?.some(v=>v.lane===op.id)))fail();
    return {...d,tracks:list.filter(t=>t!==row),overlays:(d.overlays??[]).filter(v=>v.lane!==op.id)};
  },
  layerAdd(d,op){
    const v=op.layer;
    if(!v||typeof v!=='object'||d.clips.some(c=>c.inserts?.length))fail();
    const row=rows(d).find(t=>t.id===v.lane),path=String(v.path??'');
    if(!row||row.locked||row.role!=='overlay'||(row.type==='text'?!!path||!text(v.label,80)||!v.label.trim():!path||row.type==='audio'?!(SOUND.test(path)||MOVIE.test(path)):row.type!=='visual'||SOUND.test(path)))fail();
    const video=row.type==='visual'&&MOVIE.test(path);
    if(v.sourceAudio!==undefined&&(!video||typeof v.sourceAudio!=='boolean'))fail();
    const layer={...(video?{sourceAudio:v.sourceAudio??true}:{}),lane:v.lane,path,at:v.at,duration:v.duration,sourceMs:v.sourceMs??0,x:v.x??50,y:v.y??50,size:v.size??100,opacity:v.opacity??100,
      ...(v.gain!==undefined?{gain:v.gain}:{}),...(v.rate!==undefined&&v.rate!==1?{rate:v.rate}:{}),...(v.label!==undefined?{label:v.label}:{})};
    if(!int(layer.at)||!int(layer.duration)||!layer.duration||!int(layer.sourceMs)||![layer.x,layer.y,layer.size,layer.opacity].every(n=>int(n)&&n<=100)||layer.size<10||
      layer.gain!==undefined&&(!int(layer.gain)||layer.gain>100)||layer.label!==undefined&&!text(layer.label,80)||
      (d.overlays??[]).some(x=>x.lane===layer.lane&&x.at<layer.at+layer.duration&&x.at+x.duration>layer.at))fail();
    return {...d,tracks:d.tracks??rows(d),overlays:[...(d.overlays??[]),layer]};
  },
  layerRemove(d,op){
    const v=d.overlays?.[op.index];
    if(!int(op.index)||!v||rows(d).find(t=>t.id===v.lane)?.locked)fail();
    return {...d,overlays:d.overlays.filter((_,i)=>i!==op.index)};
  },
};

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
    if(c.cues.length>100)out.push(at+' has more than 100 captions');
    c.cues.forEach((q,j)=>{
      if(!q||!text(q.text,500)||!q.text.trim()||!int(q.startMs)||!int(q.endMs)||q.endMs<=q.startMs)out.push(at+'.cues['+j+'] needs text and 0 <= startMs < endMs');
      else if(int(c.durationMs)&&q.endMs>c.durationMs)out.push(at+'.cues['+j+'] ends after the clip');
      else if(c.cues.some((o,k)=>k!==j&&o&&q.startMs<o.endMs&&q.endMs>o.startMs))out.push(at+'.cues['+j+'] overlaps another caption');
    });
  });
  const marks=new Set();
  (Array.isArray(d.markers)?d.markers:[]).forEach((m,i)=>{
    if(!m||!text(m.id,150)||!m.id||marks.has(m.id))out.push('markers['+i+'].id must be unique text');
    else if(!int(m.at)||!text(m.label,100)||!int(m.color)||m.color>3)out.push('markers['+i+'] needs at (ms), label (up to 100 characters) and color 0..3');
    marks.add(m?.id);
  });
  const lanes=new Map((Array.isArray(d.tracks)?d.tracks:[]).map(t=>[t?.id,t]));
  (Array.isArray(d.overlays)?d.overlays:[]).forEach((v,i)=>{
    const at='overlays['+i+']',row=lanes.get(v?.lane),path=String(v?.path??'');
    if(!v||!int(v.lane)||d.tracks&&!row)out.push(at+'.lane must name a track');
    else if(row&&path&&(row.type==='audio'?!(SOUND.test(path)||MOVIE.test(path)):SOUND.test(path)))out.push(at+' does not match its track type');
    if(v&&(!int(v.at)||!int(v.duration)||!v.duration))out.push(at+' needs integer at and duration');
  });
  if(!out.length)try{checkTimeline(d)}catch{out.push('the timeline has an invalid field (check markers, tracks, keyframes, masks and paths)')}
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
  function gap(a,b){
    if(b-a<8000)return;
    gaps.push({startMs:a,endMs:b});
    gaps.sort((x,y)=>(y.endMs-y.startMs)-(x.endMs-x.startMs));
    if(gaps.length>6)gaps.pop();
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
    if(ms<800||Array.from(text).length*1000>ms*14)flag(q,'short_read');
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
