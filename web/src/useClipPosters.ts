import {type RefObject,useEffect,useMemo,useRef,useState} from 'react';
import {decodeExport} from './cut/exportFrames';
import type {Clip} from './manualModel';
import type {Artifact} from './types';

// Decode one source at a time, independent of the playback element. Limit work
// to the current neighborhood on long edits. No frames enter browser storage.
export function posterWindow(starts:number[],selected:number,left:number,right:number){
  const lower=(t:number)=>{
    let a=0,b=starts.length;
    while(a<b){const mid=(a+b)>>>1;if(starts[mid]<=t)a=mid+1;else b=mid}
    return Math.max(0,a-1);
  };
  const first=lower(left),last=lower(right);
  const focus=selected>=first&&selected<=last?selected:Math.floor((first+last)/2);
  const from=last-first<96?Math.max(0,first-Math.min(6,95-(last-first))):Math.max(first,Math.min(last-95,Math.floor(focus/12)*12-36));
  return [from,Math.min(from+96,last+7,starts.length)];
}
export function useClipPosters(clips:Clip[],assets:Artifact[],selected:number,scroll:RefObject<HTMLDivElement|null>,starts:number[],total:number,zoom:number,width:number){
  const [frames,setFrames]=useState<Record<string,string>>({});
  // Per-editor LRU: retain overlapping windows, never persist a media URL.
  const cache=useRef(new Map<string,string>());
  const [left,setLeft]=useState(0);
  useEffect(()=>{
    const el=scroll.current;
    if(!el)return;
    let raf=0;
    const measure=()=>{raf=0;setLeft(el.scrollLeft/Math.max(1,el.scrollWidth))};
    const change=()=>{if(!raf)raf=requestAnimationFrame(measure)};
    measure();el.addEventListener('scroll',change,{passive:true});
    return()=>{el.removeEventListener('scroll',change);cancelAnimationFrame(raf)};
  },[scroll,zoom,width]);
  const [from,to]=posterWindow(starts,selected,left*total,(left+1/Math.max(1,zoom))*total);
  const sources=useMemo(()=>new Map(assets.map(a=>[a.path,a])),[assets]);
  const key=useMemo(()=>{
  const subset=clips.slice(from,to);
  return JSON.stringify(subset.map(c=>{
    const a=sources.get(c.path);
    const t=(c.startMs+Math.min(500,c.durationMs*(c.rate??1)*.4))/1000;
    return [c.id,a?.url,a?.kind,t,a?.updatedAt];
  }));
  },[clips,sources,from,to]);
  useEffect(()=>{
    const byUrl=new Map<string,{id:string;t:number;key:string}[]>();
    const lru=cache.current;
    const remember=(key:string,value:string)=>{
      lru.delete(key);lru.set(key,value);
      if(lru.size>96)lru.delete(lru.keys().next().value!);
    };
    const posters:Record<string,string>=Object.create(null);
    for(const [id,url,kind,t,revision] of JSON.parse(key)){
      if(!url)continue;
      if(kind==='image'){posters[id]=url;continue}
      if(kind!=='video')continue;
      const frameKey=JSON.stringify([url,revision,t]);
      const hit=lru.get(frameKey);
      if(hit){remember(frameKey,hit);posters[id]=hit;continue}
      const list=byUrl.get(url)??[];list.push({id,t,key:frameKey});byUrl.set(url,list);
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
          for(const r of requests)if(r.t===times[images.length-1]){const frame=images[images.length-1];posters[r.id]=frame;remember(r.key,frame)}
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
