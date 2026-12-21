import {useEffect,useMemo,useRef,useState} from 'react'
import {ChevronLeft,ChevronRight} from 'lucide-react'
import {cacheThumbs,readThumbs,sampleMs,thumbKey} from './reviewThumbs'
import {decodeExport} from './cut/exportFrames'
import type {Clip} from './manualModel'
import type {Artifact} from './types'
import type {LinkState} from './rendererLinks'

export function linkLabel(state:LinkState|undefined,ko:boolean){
 switch(state){
  case 'changed':return ko?'원본 파일이 변경됐어요':'Source file changed'
  case 'missing':return ko?'원본 파일을 찾을 수 없어요':'Source file not found'
  case 'unknown':return ko?'원본 연결을 확인하세요':'Check source connection'
  default:return ko?'원본 연결 중…':'Connecting source…'
 }
}

const size=8
export function ReviewClips({project='',clips,assets,starts,index,issues,ko,clock,jump}:{project?:string;clips:Clip[];assets:Artifact[];starts:number[];index:number;issues:Record<string,LinkState>;ko:boolean;clock:(ms:number)=>string;jump:(ms:number)=>void}){
 const [page,setPage]=useState(Math.floor(index/size))
 const rail=useRef<HTMLDivElement>(null)
 useEffect(()=>{setPage(Math.floor(index/size))},[index])
 useEffect(()=>{
  const el=rail.current,btn=el?.querySelector<HTMLElement>('[aria-current="true"]')
  if(el&&btn)el.scrollLeft=btn.offsetLeft-(el.clientWidth-btn.offsetWidth)/2
  else if(el)el.scrollLeft=0
 },[index,page])
 const items=useMemo(()=>{
  const media=new Map(assets.map(f=>[f.path,f]))
  const cached=readThumbs()
  return clips.slice(page*size,page*size+size).map((c,n)=>{
   const key=thumbKey(project,c)
   return {c,i:page*size+n,file:media.get(c.path),key,thumbnail:key?cached[key]:undefined}
  })
 },[page,clips,assets,project])
 const [frames,setFrames]=useState<Record<number,string>>({})
 // Group by original and decode serially. No player per clip and no seeking the monitor.
 useEffect(()=>{
  setFrames({})
  const needed=items.filter(item=>!item.thumbnail)
  const urls=[...new Set(needed.flatMap(({file})=>file?.kind==='video'?[file.url]:[]))]
  let cancel:(()=>void)|undefined,stopped=false
  function next(){
   const url=urls.shift()
   if(!url||stopped)return
   const group=needed.filter(x=>x.file?.url===url)
   const times=group.map(({c})=>sampleMs(c)/1000)
   cancel=decodeExport(url,times,(images,pending)=>{
    if(stopped)return
    setFrames(old=>({...old,...Object.fromEntries(images.map((src,i)=>[group[i].i,src]))}))
    if(!pending){
     cacheThumbs(images.map((src,i)=>[group[i].key,src]))
     queueMicrotask(next)
    }
   })
  }
  next()
  return ()=>{stopped=true;cancel?.()}
 },[items])
 return <section className="review-clips" aria-label={ko?'실제 편집 클립':'Edited clips'}>
  <header><strong>{ko?'편집본':'Current edit'} · {clips.length}{ko?'개 클립':' clips'}</strong>
   {clips.length>size&&<><button type="button" aria-label={ko?'이전 클립 목록':'Previous clips'} disabled={!page} onClick={()=>setPage(page-1)}><ChevronLeft size={14}/></button>
   <span>{page+1} / {Math.ceil(clips.length/size)}</span>
   <button type="button" aria-label={ko?'다음 클립 목록':'More clips'} disabled={(page+1)*size>=clips.length} onClick={()=>setPage(page+1)}><ChevronRight size={14}/></button></>}
  </header>
  <div ref={rail}>{items.map(({c,i,file,thumbnail})=>{
   const state=issues[c.path]
   const pending=!file&&(!state||state==='checking')
   const src=file?.kind==='image'?file.url:file?(thumbnail||frames[i]):pending?thumbnail:undefined
   return <button key={c.id} type="button" aria-current={index===i} onClick={()=>jump(starts[i])}>
    {src?<img alt="" src={src} title={pending?linkLabel('checking',ko):undefined}/>:<span>{file?'…':c.path.startsWith('local/')?linkLabel(issues[c.path],ko):ko?'미디어 없음':'No media'}</span>}
    <strong>{i+1}. {c.name||file?.name||c.id}</strong>
    <small>{clock(starts[i])}</small>
   </button>
  })}</div>
 </section>
}
