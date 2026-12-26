import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {decodeExport} from './cut/exportFrames'
import {cacheThumbs,readThumbs} from './reviewThumbs'
import {reopenFile} from './localLinks'
import {connectFile} from './localMedia'
import {fromRenderer,projectSourceIds} from './rendererLinks'
import {currentAccount} from './accountStorage'
import {mediaUrl} from './useArtifactDocuments'
import type {Artifact} from './types'

/** One frame per clip of the cut, taken from the footage the clip really shows. */
export type Shot={clip_id:string;path:string;start_ms:number;end_ms:number}
export type Thumb={src?:string;state:'waiting'|'ready'|'failed'}
/** owned: an object URL made here, which is given back when its book closes. */
export type Source={url:string;still:boolean;owned?:boolean}

const LOCAL=/^local\/[a-f0-9]{64}\.(mp4|webm|m4v|mov|png|jpe?g|webp|gif)$/
/** A little way in, so a cut on black or on the previous shot's last frame is not what is shown. */
export const shotMs=(s:Shot)=>Math.round(s.start_ms+Math.min(450,Math.max(0,s.end_ms-s.start_ms)/2))
/**
 * What a picture is a picture of: the file and the moment, never the clip. A clip that is trimmed or given other
 * footage has another key, so nothing made for what it used to show can be taken for it.
 * stamp: when a file the server holds was last written, since such a file keeps its name when it is replaced.
 */
export const shotKey=(scope:string,s:Shot,stamp='')=>JSON.stringify(stamp?[scope,s.path,shotMs(s),stamp]:[scope,s.path,shotMs(s)])
/** The pictures of the clips as they are now. A clip whose key has none is simply without one. */
export function thumbsOf(shots:Shot[],made:Record<string,Thumb>,keyOf:(s:Shot)=>string){
 const out:Record<string,Thumb>={}
 for(const s of shots){const t=made[keyOf(s)];if(t)out[s.clip_id]=t}
 return out
}
/** Frames wanted and not yet made, as one decode per file with rising times. */
export function decodePlan(shots:Shot[],sources:Map<string,Source>){
 const groups=new Map<string,Shot[]>()
 for(const s of shots){
  const source=sources.get(s.path)
  if(!source||source.still)continue
  groups.set(source.url,[...groups.get(source.url)??[],s])
 }
 return [...groups].map(([url,list])=>({url,shots:list.slice().sort((a,b)=>shotMs(a)-shotMs(b))}))
}

/**
 * The files one account may read for one project while its board is on the page. Closing it gives back every object
 * URL it made, so nothing outlives the board or is carried over to another account or project.
 * A path that could not be read is remembered as such only until forget(), and only when somebody says so.
 */
export function sourceBook(revoke:(url:string)=>void=url=>URL.revokeObjectURL(url)){
 const known=new Map<string,Source|null>(),opening=new Map<string,Promise<Source|undefined>>()
 let closed=false
 const drop=(s?:Source|null)=>{if(s?.owned)revoke(s.url)}
 return {
  has:(path:string)=>known.has(path),
  get:(path:string)=>known.get(path)??undefined,
  /** null: tried and not readable. */
  put(path:string,source:Source|null){
   if(closed)return drop(source)
   const old=known.get(path)
   if(old&&old.url!==source?.url)drop(old)
   known.set(path,source)
  },
  /** Opens a file once however often it is asked for; a file that arrives after closing is given straight back. */
  open(path:string,make:()=>Promise<Source|undefined>){
   let going=opening.get(path)
   if(!going){
    going=make().catch(()=>undefined).then(source=>{
     opening.delete(path)
     if(closed||known.get(path)){drop(source);return known.get(path)??undefined}
     if(source)known.set(path,source)
     return source
    })
    opening.set(path,going)
   }
   return going
  },
  /** What could not be read may be readable now. */
  forget(){for(const [path,s] of known)if(!s)known.delete(path)},
  close(){closed=true;for(const s of known.values())drop(s);known.clear()},
  get size(){return known.size},
 }
}
export type Book=ReturnType<typeof sourceBook>
/** How device files are reached. Replaced in tests. */
export type Device={registered:(project:string,signal:AbortSignal)=>Promise<string[]>;
 streams:(project:string,ids:string[],signal:AbortSignal,found:(path:string,source:Source)=>void)=>Promise<void>;
 open:(project:string,path:string)=>Promise<Source|undefined>}
const device:Device={
 registered:projectSourceIds,
 // The local renderer checks each file against its content id and serves only what the account granted this project.
 streams:(project,ids,signal,found)=>fromRenderer(project,ids,signal,async()=>{},undefined,item=>found(item.path,{url:item.url,still:item.kind==='image'})),
 // Otherwise a handle remembered for this account and project, still permitted, whose bytes are still that file.
 async open(project,path){
  const file=await reopenFile(project,path),item=file&&await connectFile(file,new Set([path]))
  return item?{url:item.url,still:item.kind==='image',owned:true}:undefined
 },
}
/**
 * Looks for device files and writes what it learns into the book. true: every path was looked for and those without
 * a file are marked unreadable. false: the request was withdrawn on the way; what it had not found is left unsaid,
 * so the next request looks again.
 */
export async function deviceSources(book:Book,project:string,paths:string[],signal:AbortSignal,via:Device=device){
 if(!paths.length)return !signal.aborted
 const registered=await via.registered(project,signal).catch(()=>[] as string[])
 if(signal.aborted)return false
 const granted=paths.filter(p=>registered.includes(p))
 if(granted.length)await via.streams(project,granted,signal,(path,source)=>{if(!signal.aborted&&!book.has(path))book.put(path,source)}).catch(()=>{})
 for(const path of paths){
  if(signal.aborted)return false
  if(!book.get(path))await book.open(path,()=>via.open(project,path))
 }
 if(signal.aborted)return false
 for(const path of paths)if(!book.has(path))book.put(path,null)
 return true
}

// Frames already made, by what they show. Only frames of content-addressed device files go to the tab's small store.
const made=new Map<string,string>()
function remember(key:string,stored:string,src:string){
 made.delete(key);made.set(key,src)
 while(made.size>400)made.delete(made.keys().next().value!)
 if(stored)cacheThumbs([[stored,src]])
}
const NONE:Record<string,Thumb>={}
/**
 * Thumbnails for the shots asked for, by clip id, and a way to say one could not be shown. Nothing is read until a shot
 * is wanted; a frame made once is not made again; a file that cannot be read leaves its shots failed, and the list
 * works without them. Everything starts over with another account, project or revision of the cut.
 */
export function useBoardThumbs(project:string,revision:number,shots:Shot[],files:Artifact[],wanted:ReadonlySet<string>){
 const scope=(typeof document==='undefined'?'':currentAccount()??'')+'\n'+project
 const [state,set]=useState<{scope:string;revision:number;by:Record<string,Thumb>}>({scope,revision,by:NONE})
 // What was made for another cut is not shown for this one, even before the state has caught up.
 const by=state.scope===scope&&state.revision===revision?state.by:NONE
 const stamps=useMemo(()=>new Map(files.map(f=>[f.path,f.updatedAt])),[files])
 const keyOf=useCallback((s:Shot)=>shotKey(scope,s,stamps.get(s.path)),[scope,stamps])
 const merge=useCallback((next:Record<string,Thumb>)=>set(old=>old.scope===scope&&old.revision===revision?{...old,by:{...old.by,...next}}:{scope,revision,by:next}),[scope,revision])
 const book=useRef<Book>(),live=useRef({shots,files,by,keyOf})
 live.current={shots,files,by,keyOf}
 const [turn,again]=useState(0)
 useEffect(()=>{const b=book.current=sourceBook();return()=>{b.close();if(book.current===b)book.current=undefined}},[scope])
 useEffect(()=>{book.current?.forget()},[revision])
 useEffect(()=>{
  const b=book.current
  if(!project||!b)return
  const {shots,files,by,keyOf}=live.current,stored=readThumbs(),ready:Record<string,Thumb>={}
  const kept=(s:Shot)=>LOCAL.test(s.path)?shotKey(project,s):''
  const open=shots.filter(s=>wanted.has(s.clip_id)&&by[keyOf(s)]?.state!=='ready'&&by[keyOf(s)]?.state!=='failed')
  for(const s of open){
   const src=made.get(keyOf(s))??stored[kept(s)]
   if(src)ready[keyOf(s)]={src,state:'ready'}
  }
  const rest=open.filter(s=>!ready[keyOf(s)])
  if(!rest.length){if(Object.keys(ready).length)merge(ready);return}
  const controller=new AbortController(),{signal}=controller
  let stop:(()=>void)|undefined
  const done=(next:Record<string,Thumb>)=>{if(!signal.aborted)merge(next)}
  const mark=(list:Shot[],t:Thumb)=>Object.fromEntries(list.map(s=>[keyOf(s),t]))
  void (async()=>{
   done({...ready,...mark(rest,{state:'waiting'})})
   // The project's own files first; they are read from the list each time, since a replaced file has a new address.
   const own=new Map(files.map(f=>[f.path,f])),known=new Map<string,Source>()
   for(const s of rest){
    const f=own.get(s.path)
    if(f&&(f.kind==='image'||f.kind==='video'))known.set(s.path,{url:mediaUrl(f,f.kind==='image'),still:f.kind==='image'})
   }
   const paths=[...new Set(rest.map(s=>s.path))].filter(p=>!known.has(p))
   const whole=await deviceSources(b,project,paths.filter(p=>!b.has(p)&&LOCAL.test(p)),signal)
   // Withdrawn while looking: nothing is concluded about what was not found, and nothing is written.
   if(!whole||signal.aborted)return
   for(const p of paths){const source=b.get(p);if(source)known.set(p,source)}
   const out:Record<string,Thumb>={}
   for(const s of rest){
    const source=known.get(s.path)
    if(!source)out[keyOf(s)]={state:'failed'}
    else if(source.still)out[keyOf(s)]={src:source.url,state:'ready'}
   }
   done(out)
   for(const group of decodePlan(rest,known)){
    if(signal.aborted)break
    await new Promise<void>(resolve=>{
     stop=decodeExport(group.url,group.shots.map(s=>shotMs(s)/1000),(images,pending)=>{
      const next:Record<string,Thumb>={}
      images.forEach((src,i)=>{const s=group.shots[i];remember(keyOf(s),kept(s),src);next[keyOf(s)]={src,state:'ready'}})
      // The decoder stopped early: what it did not reach has no picture.
      if(!pending)Object.assign(next,mark(group.shots.slice(images.length),{state:'failed'}))
      done(next)
      if(!pending)resolve()
     })
    })
   }
  })().catch(()=>done(mark(rest,{state:'failed'}))).finally(()=>{if(!signal.aborted)again(n=>n+1)})
  return()=>{controller.abort();stop?.()}
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[scope,revision,wanted,turn,keyOf])
 const thumbs=useMemo(()=>thumbsOf(shots,by,keyOf),[shots,by,keyOf])
 /** The picture came but could not be drawn. */
 const fail=useCallback((clip_id:string)=>{const s=live.current.shots.find(x=>x.clip_id===clip_id);if(s)merge({[live.current.keyOf(s)]:{state:'failed'}})},[merge])
 return [thumbs,fail] as const
}
