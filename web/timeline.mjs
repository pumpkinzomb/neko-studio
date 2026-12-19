// Shared editing rules. No media access, paths from the host, or provider calls.
const int=n=>Number.isSafeInteger(n)&&n>=0;
const text=(v,n)=>typeof v==='string'&&v.length<=n;
const source=p=>text(p,512)&&/^(?:local|uploads|production)\/[^`:\\\x00-\x1f]+$/.test(p)&&!p.split('/').some(x=>!x||x==='.'||x==='..');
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
  const ids=new Set();
  for(const c of d.clips){
    if(!c||!text(c.id,150)||!c.id||ids.has(c.id)||!source(c.path)||!int(c.startMs)||!int(c.durationMs)||!c.durationMs||!Array.isArray(c.cues))fail();
    if(c.rate!==undefined&&badRate(c.rate))fail();
    ids.add(c.id);
    for(const q of c.cues)if(!q||!text(q.text,4000)||!int(q.startMs)||!int(q.endMs)||q.endMs<=q.startMs)fail();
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
export function parseSubtitles(input,duration){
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
    if(!value||value.length>500||value.includes('-->')||startMs<(cues.at(-1)?.endMs??0)||endMs<=startMs||endMs>duration||cues.length>=100)fail();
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
