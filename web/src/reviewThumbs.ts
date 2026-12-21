import type {Clip} from './manualModel'

// One small cache per account-scoped tab. Source IDs are verified content
// fingerprints; never persist URLs, original files, or server media here.
const key='neko.review.thumbs.v1'
const limit=512*1024
export const sampleMs=(c:Clip)=>Math.round(c.startMs+Math.min(450,c.durationMs*(c.rate??1)/2))
export function thumbKey(project:string,c:Clip){
 return project&&/^local\/[a-f0-9]{64}\.(mp4|webm|m4v|mov)$/.test(c.path)
  ?JSON.stringify([project,c.path,sampleMs(c)]):''
}
const jpeg=(src:unknown):src is string=>typeof src==='string'&&src.length<=64000&&src.startsWith('data:image/jpeg;base64,')
export function readThumbs():Record<string,string>{
 try{
  const entries=JSON.parse(sessionStorage.getItem(key)||'[]')
  if(Array.isArray(entries))return Object.fromEntries(entries.filter(e=>Array.isArray(e)&&typeof e[0]==='string'&&jpeg(e[1])))
 }catch{/* Private windows may deny storage. */}
 return {}
}
export function cacheThumbs(batch:[string,string][]){
 const good=batch.filter(([id,src])=>id&&jpeg(src))
 if(!good.length)return
 try{
  const next=new Map<string,string>(Object.entries(readThumbs()))
  for(const [id,src] of good){next.delete(id);next.set(id,src)}
  const entries=[...next].slice(-48)
  while(entries.length&&JSON.stringify(entries).length>limit)entries.shift()
  sessionStorage.setItem(key,JSON.stringify(entries))
 }catch{/* A full cache must never block playback. */}
}
