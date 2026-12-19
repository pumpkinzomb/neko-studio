import {useEffect,useState} from 'react';

export function previewTimes(clips: {startMs:number;endMs:number}[]){
  return clips.map(({startMs,endMs})=>(startMs+Math.min(1200,(endMs-startMs)*.5))/1000);
}

type FrameState={key:string;images:string[];pending:boolean};
// Memory only. Never persist images in shared browser storage.
const cache=new Map<string,string[]>();
function remember(key:string,images:string[]){
  if(images.length>96)return;
  cache.delete(key);
  cache.set(key,images);
  while(cache.size>4)cache.delete(cache.keys().next().value!);
}

// One detached decoder. Do not seek the viewer or bind an export as source.
export function decodeExport(url:string,times:number[],publish:(images:string[],pending:boolean)=>void){
  const video=document.createElement('video');
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d');
  const images:string[]=[];
  let closed=false;
  let timer:ReturnType<typeof setTimeout>;
  function release(){
    if(closed)return;
    closed=true;
    clearTimeout(timer);
    video.onloadedmetadata=video.onseeked=video.onerror=null;
    video.removeAttribute('src');video.load();
  }
  function fail(){
    if(closed)return;
    release();
    publish(images.slice(),false);
  }
  function watch(){
    clearTimeout(timer);
    timer=setTimeout(fail,30000);
  }
  if(!ctx||!times.length){fail();return release}
  // Media is served from the separate media origin (CORS). Without this, set before src,
  // drawing the frame taints the canvas and toDataURL throws a SecurityError.
  video.crossOrigin='anonymous';
  video.muted=true;video.playsInline=true;video.preload='metadata';
  video.onerror=fail;
  video.onloadedmetadata=()=>{
    if(closed)return;
    if(!video.videoWidth||!video.videoHeight||!Number.isFinite(video.duration)||times.at(-1)!>=video.duration)return fail();
    const scale=240/Math.max(video.videoWidth,video.videoHeight);
    canvas.width=Math.max(1,Math.round(video.videoWidth*scale));
    canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
    watch();
    video.currentTime=times[0];
  };
  video.onseeked=()=>{
    if(closed)return;
    try{
      ctx.drawImage(video,0,0,canvas.width,canvas.height);
      images.push(canvas.toDataURL('image/jpeg',.84));
      const pending=images.length<times.length;
      publish(images.slice(),pending);
      if(!pending)return release();
      watch();
      video.currentTime=times[images.length];
    }catch{fail()}
  };
  watch();
  video.src=url;
  return release;
}

export function useExportFrames(url:string|undefined,times:number[],revision:string){
  const key=JSON.stringify([url,revision,times]);
  const [state,save]=useState<FrameState>();
  const cached=revision?cache.get(key):undefined;
  useEffect(()=>{
    if(!url||!times.length||(revision&&cache.has(key)))return;
    save({key,images:[],pending:true});
    return decodeExport(url,times,(images,pending)=>{
      if(revision&&!pending&&images.length===times.length)remember(key,images);
      save({key,images,pending});
    });
  },[key]);
  if(cached)return {images:cached,pending:false};
  return state?.key===key?state:{images:[],pending:!!url&&!!times.length};
}
