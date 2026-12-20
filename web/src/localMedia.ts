import type {Artifact} from './types';
import type {Draft} from './manualModel';
import {isStill,isSound} from './tracks';

// Incremental block fingerprint: memory stays bounded for large originals.
// A reselected file with the same basename is never silently matched by name alone.
export async function localId(file:Blob & {name:string}){
  const ext=file.name.match(/\.(mp4|mov|m4v|webm|png|webp|gif|jpe?g|wav|mp3|aac|m4a|ogg|flac)$/i)?.[1].toLowerCase();
  if(!ext||!file.size)throw Error('Unsupported or empty file');
  const chunk=4*1024*1024;
  const leaves=new Uint8Array(Math.ceil(file.size/chunk)*32);
  for(let i=0;i<leaves.length/32;i++){
    const block=await file.slice(i*chunk,(i+1)*chunk).arrayBuffer();
    leaves.set(new Uint8Array(await crypto.subtle.digest('SHA-256',block)),32*i);
  }
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',leaves));
  return 'local/'+Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('')+'.'+ext;
}
export async function connectFile(file:File):Promise<Artifact>;
export async function connectFile(file:File,expected:ReadonlySet<string>):Promise<Artifact|undefined>;
export async function connectFile(file:File,expected?:ReadonlySet<string>){
  const path=await localId(file);
  if(expected&&!expected.has(path))return;
  return {path,name:file.name,size:file.size,kind:isSound(path)?'audio':isStill(path)?'image':'video',
    url:URL.createObjectURL(file),updatedAt:new Date(file.lastModified).toISOString()};
}
export function localPaths(d:Draft){
  const found=new Set<string>();
  JSON.stringify(d,(k,v)=>{if(k==='path'&&typeof v==='string'&&v.startsWith('local/'))found.add(v);return v});
  return [...found];
}
