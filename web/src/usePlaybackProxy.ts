import {useEffect,useRef,useState} from 'react';
import {playbackSize,ProxyCache,type PlaybackSize} from './proxySize';

const pref='studio.playbackSize';
type State={key:string;url?:string;status:'ready'|'building'|'original'|'fallback';pct?:number};
const limit=256*1024**2,localLimit=512*1024**2;

export function usePlaybackProxy(src:string|undefined,active:boolean){
  const [size,set]=useState<PlaybackSize>(()=>{try{return playbackSize(localStorage.getItem(pref))}catch{return 0}});
  const [result,update]=useState<State>();
  const cache=useRef<ProxyCache>();
  const key=active&&src&&size?size+':'+src:'';
  useEffect(()=>{
    if(!key||!src){update(undefined);return}
    const files=cache.current??=new ProxyCache();
    const controller=new AbortController();
    let worker:Worker|undefined,url='',stopped=false;
    function show(file:Blob){
      url=URL.createObjectURL(file);
      update({key,url,status:'ready'});
    }
    function fallback(){
      worker?.terminate();
      if(!stopped)update({key,status:'fallback'});
    }
    async function build(source:string){
      try{
        const parsed=new URL(source,location.href);
        if(parsed.protocol!=='blob:' && parsed.origin!==location.origin)return fallback();
        const r=await fetch(source,{signal:controller.signal});
        const bytes=Number(r.headers.get('content-length'));
        const local=parsed.protocol==='blob:';
        if(!r.ok||(local?bytes>localLimit:!bytes||bytes>limit)){
          await r.body?.cancel();return fallback();
        }
        const file=await r.blob();
        if(stopped)return;
        if(!file.size||file.size>(local?localLimit:limit))return fallback();
        const w=worker=new Worker(new URL('./previewProxy.worker.ts',import.meta.url),{type:'module'});
        w.onerror=fallback;
        w.onmessage=({data})=>{
          if(stopped)return;
          if(data.state==='building'){update({key,status:'building',pct:data.pct});return}
          w.terminate();
          if(data.state==='ready'){
            files.put(key,data.file);
            show(data.file);
          }else update({key,status:data.state==='original'?'original':'fallback'});
        };
        w.postMessage({file,size});
      }catch{fallback()}
    }
    const hit=files.get(key);
    if(hit)show(hit);
    else update({key,status:'building'});
    const timer=hit?undefined:setTimeout(()=>void build(src),400);
    return ()=>{
      stopped=true;clearTimeout(timer);controller.abort();worker?.terminate();
      if(url)URL.revokeObjectURL(url);
    };
  },[key,src,size]);
  const current=key&&result?.key===key?result:undefined;
  return {size,url:current?.url??src,status:current?.status,pct:current?.pct,
    choose(raw:string){
      const next=playbackSize(raw);
      set(next);
      try{localStorage.setItem(pref,String(next))}catch{/* This tab only. */}
    },
    error(){
      if(!current?.url)return;
      cache.current?.remove(key);
      update({key,status:'fallback'});
    }};
}
