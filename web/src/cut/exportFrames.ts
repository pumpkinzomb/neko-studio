import {useEffect,useState} from 'react';

export function previewTimes(clips: {startMs:number;endMs:number}[]){
  return clips.map(({startMs,endMs})=>(startMs+Math.min(1200,(endMs-startMs)*.5))/1000);
}

// One detached decoder per selected export. Never seek the viewer or bind an export as source.
export function useExportFrames(url:string|undefined,times:number[]){
  const key=JSON.stringify([url,times]);
  const [state,save]=useState<{key:string;images:string[]}>();
  useEffect(()=>{
    if(!url||!times.length)return;
    const video=document.createElement('video');
    const canvas=document.createElement('canvas');
    const ctx=canvas.getContext('2d');
    if(!ctx)return;
    let index=0;
    const images:string[]=[];
    function release(){
      video.onloadedmetadata=video.onseeked=video.onerror=null;
      video.removeAttribute('src');video.load();
    }
    video.muted=true;video.playsInline=true;video.preload='metadata';
    video.onerror=release;
    video.onloadedmetadata=()=>{
      if(!video.videoWidth||!video.videoHeight||times.at(-1)!>=video.duration)return release();
      const scale=240/Math.max(video.videoWidth,video.videoHeight);
      canvas.width=Math.max(1,Math.round(video.videoWidth*scale));
      canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
      video.currentTime=times[index];
    };
    video.onseeked=()=>{
      try{
        ctx.drawImage(video,0,0,canvas.width,canvas.height);
        images.push(canvas.toDataURL('image/jpeg',.84));
        if(++index===times.length||index%8===0)save({key,images:images.slice()});
        if(index===times.length)return release();
        video.currentTime=times[index];
      }catch{release()}
    };
    video.src=url;
    return release;
  },[key]);
  return state?.key===key?state.images:[];
}
