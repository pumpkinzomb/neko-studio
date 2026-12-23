import type {Artifact} from './types';
import {isStill,isSound} from './tracks';
// No persistent copy. Ask the account server only for a short-lived grant;
// original bytes travel solely over loopback. Manual relinking always remains.
export type LinkState='checking'|'changed'|'missing'|'unknown';
export function sourceName(project:string,id:string,name?:string){
  try{
    const key='neko.source.'+project+':'+id;
    if(name)localStorage.setItem(key,name);
    return localStorage.getItem(key);
  }catch{return null}
}
export async function registerProjectSources(project:string,ids:string[]){
  for(let i=0;i<ids.length;i+=100){
    const response=await fetch('/api/render-jobs/sources',{method:'PUT',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({project,ids:ids.slice(i,i+100)})});
    if(!response.ok)throw Error('Project sources not registered');
  }
}
export async function projectSourceIds(project:string,signal:AbortSignal):Promise<string[]>{
  const response=await fetch('/api/render-jobs/sources?project='+encodeURIComponent(project),{signal,cache:'no-store'});
  if(!response.ok)throw Error('Project sources unavailable');
  const {ids}=await response.json();
  if(!Array.isArray(ids))throw Error('Invalid source list');
  return [...new Set(ids.filter((id):id is string=>typeof id==='string'&&/^local\/[0-9a-f]{64}\.(mp4|webm|mov|m4v|png|jpe?g|webp|gif|wav|mp3|m4a|aac|ogg|flac)$/.test(id)))];
}
export async function fromRenderer(project:string, ids:string[], signal:AbortSignal, attach:(file:File,id:string)=>Promise<void>,report?:(id:string,state:LinkState)=>void,stream?:(item:Artifact)=>void){
  if(!ids.length || signal.aborted)return;
  let legacyBudget=512*1024**2;
  for(let offset=0;offset<ids.length&&!signal.aborted;offset+=100){
    await readBatch(ids.slice(offset,offset+100));
  }
  async function readBatch(ids:string[]){
  const response=await fetch('/api/render-jobs/sources',{method:'POST',signal,cache:'no-store',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({project,ids:ids.slice(0,100)})});
  if(response.status!==200)return;
  const grant=await response.json();
  const {port,token}=grant;
  if(!Number.isInteger(port)||port<1024||port>65535||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token)||!Array.isArray(grant.ids))return;
  const allowed=new Set(grant.ids);
  let first=true;
  for(const id of ids.slice(0,100)){
    if(signal.aborted||(!stream&&legacyBudget<=0))return;
    if(!allowed.has(id)||!/^local\/[a-f0-9]{64}\.[a-z0-9]+$/.test(id))continue;
    const url='http://127.0.0.1:'+port+'/source/'+token+'/'+id.slice(6)+(stream?'?stream=1':'');
    const read=()=>fetch(url,{signal,cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer'});
    let r=await read();
    // The two long-poll replies can arrive in either order.
    for(let i=0;first&&r.status===404&&i<3&&!signal.aborted;i++){
      await new Promise(resolve=>setTimeout(resolve,200*(i+1)));
      r=await read();
    }
    first=false;
    if(r.status===409||r.status===410)report?.(id,r.status===409?'changed':'missing');
    if(stream&&r.status===204){
      const key=r.headers.get('X-Source-Stream');
      const size=Number(r.headers.get('X-Source-Size'));
      if(signal.aborted||!key||!/^[a-f0-9]{64}$/.test(key)||!Number.isSafeInteger(size)||size<=0)continue;
      const name=decodeURIComponent(r.headers.get('X-Source-Name')||id.slice(6));
      stream({path:id,name,size,updatedAt:new Date().toISOString(),
        kind:isSound(id)?'audio':isStill(id)?'image':'video',
        url:'http://127.0.0.1:'+port+'/stream/'+key+'/'+id.slice(6)});
      continue;
    }
    // Only older renderers return an entire file. Bound that fallback separately.
    const size=Number(r.headers.get('Content-Length'));
    if(!r.ok||!Number.isSafeInteger(size)||size<=0||size>legacyBudget){
      await r.body?.cancel();continue;
    }
    legacyBudget-=size;
    const name=decodeURIComponent(r.headers.get('X-Source-Name')||id.slice(6));
    const ext=id.split('.').pop()!;
    const type:Record<string,string>={m4a:'audio/mp4',mp3:'audio/mpeg',mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm'};
    const data=await r.blob();
    if(!signal.aborted&&data.size===size)await attach(new File([data],name,{type:type[ext]||''}),id);
  }
  }
}
