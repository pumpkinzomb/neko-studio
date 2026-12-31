import {useEffect,useState} from 'react';
import {loadImage,paint,still,type Art,type Layer} from '../thumbnailLayers';

type ProjectCover={file?:File;stale?:boolean;error?:boolean;loading?:boolean};
type Artwork={layers:Layer[];images:{url:string;mediaId:string}[];revision:number;timeline_revision?:number;current_timeline_revision?:number};

export async function renderCover(data:Artwork):Promise<ProjectCover>{
  const layers=data.layers.filter(l=>!l.hidden&&l.opacity>0);
  if(!layers.length)return {};
  const art=new Map<string,Art>();
  for(const layer of layers){
    if(layer.kind!=='image')continue;
    const image=data.images.find(i=>i.mediaId===layer.mediaId);
    if(!image)throw Error('missing thumbnail asset');
    art.set(layer.id,still(await loadImage(image.url)));
  }
  const canvas=document.createElement('canvas');
  canvas.width=1280;canvas.height=720;
  paint(canvas.getContext('2d')!,layers,art);
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.92));
  if(!blob||!blob.size||blob.type!=='image/jpeg')throw Error('thumbnail encoding failed');
  return {file:new File([blob],'thumbnail-r'+data.revision+'.jpg',{type:blob.type}),
    stale:data.timeline_revision!=null&&data.current_timeline_revision!=null&&data.timeline_revision!==data.current_timeline_revision};
}

export function useProjectCover(id?:string){
  const [attempt,retry]=useState(0);
  const [state,set]=useState<ProjectCover&{id?:string;attempt:number}>({attempt:-1});
  useEffect(()=>{
    if(!id)return;
    const stop=new AbortController();
    void (async()=>{
      const res=await fetch('/api/thumbnail?session='+encodeURIComponent(id),{cache:'no-store',signal:stop.signal});
      if(!res.ok)throw Error('thumbnail unavailable');
      const cover=await renderCover(await res.json());
      if(!stop.signal.aborted)set({...cover,id,attempt});
    })().catch(()=>{if(!stop.signal.aborted)set({error:true,id,attempt})});
    return ()=>stop.abort();
  },[id,attempt]);
  const cover:ProjectCover=!id?{}:state.id===id&&state.attempt===attempt?state:{loading:true};
  return {...cover,reload:()=>retry(v=>v+1)};
}

export function CoverImage({file,ko}:{file:File;ko:boolean}){
  const [image,set]=useState<{file:File;url:string}>();
  useEffect(()=>{
    const url=URL.createObjectURL(file);
    set({file,url});
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  return image?.file===file?<img className="publish-cover-image" src={image.url} alt={ko?'업로드할 썸네일':'Thumbnail to upload'}/>:null;
}
