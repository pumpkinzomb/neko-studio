import {useEffect,useMemo,useState} from 'react';
import {decodeExport} from './cut/exportFrames';
import type {Clip} from './manualModel';
import type {Artifact} from './types';

// Decode one source at a time, independent of the playback element. Limit work
// to the current neighborhood on long edits. No frames enter browser storage.
export function useClipPosters(clips:Clip[],assets:Artifact[],selected:number){
  const [frames,setFrames]=useState<Record<string,string>>({});
  const group=Math.floor(selected/48);
  const sources=useMemo(()=>new Map(assets.map(a=>[a.path,a])),[assets]);
  const key=useMemo(()=>{
  const subset=clips.slice(Math.max(0,group*48-24),group*48+72);
  return JSON.stringify(subset.map(c=>{
    const a=sources.get(c.path);
    const t=(c.startMs+Math.min(500,c.durationMs*(c.rate??1)*.4))/1000;
    return [c.id,a?.url,a?.kind,t,a?.updatedAt];
  }));
  },[clips,sources,group]);
  useEffect(()=>{
    const byUrl=new Map<string,{id:string;t:number}[]>();
    const posters:Record<string,string>=Object.create(null);
    for(const [id,url,kind,t] of JSON.parse(key)){
      if(!url)continue;
      if(kind==='image'){posters[id]=url;continue}
      if(kind!=='video')continue;
      const list=byUrl.get(url)??[];list.push({id,t});byUrl.set(url,list);
    }
    setFrames({...posters});
    const queue=byUrl.entries();
    let cancel:(()=>void)|undefined,closed=false;
    let flush:number|undefined;
    function next(){
      const item=queue.next();
      if(item.done||closed)return;
      const [url,requests]=item.value;
      requests.sort((a,b)=>a.t-b.t);
      const times=[...new Set(requests.map(r=>r.t))];
      cancel=decodeExport(url,times,(images,pending)=>{
        if(closed)return;
        if(images.length){
          for(const r of requests)if(r.t===times[images.length-1])posters[r.id]=images[images.length-1];
          flush??=window.setTimeout(()=>{flush=undefined;setFrames({...posters})},100);
        }
        if(!pending)queueMicrotask(next);
      });
    }
    const timer=setTimeout(next,120);
    return()=>{closed=true;clearTimeout(timer);clearTimeout(flush);cancel?.()};
  },[key]);
  return frames;
}
