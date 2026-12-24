import {createContext} from 'react';
import {applyTimeline} from '../timeline.mjs';
import {generatedAsset} from '../asset-paths.mjs';
import type {Artifact} from './types';
import type {Draft} from './manualModel';
import {independent} from './independentTracks';
import {isSound} from './tracks';
export type AssetRequest={project:string;file:Artifact;target:'clip'|'layer';token:string};
export const AssetUse=createContext<{
 request?:AssetRequest;
 open?:(file:Artifact,target:AssetRequest['target'])=>void;
 done?:(token:string)=>void;
 refresh?:()=>void;
}>({});
export function editableAsset(path:string){
 return generatedAsset(path)||/^uploads\/[^/\\]+\.(png|webp|jpe?g|gif|mp4|webm|mov|m4v|wav|mp3|m4a|aac|ogg|flac)$/i.test(path)||/^exports\/cut-[\w-]+\.mp4$/.test(path);
}
export function resolveAsset(request:AssetRequest,id:string,files:Artifact[]){
 if(request.project!==id||!editableAsset(request.file.path))return;
 return files.find(f=>f.path===request.file.path&&f.updatedAt===request.file.updatedAt&&f.kind===request.file.kind);
}
// New track + placement form one edit, so an occupied or locked layer is never overwritten.
export function placeAsset(draft:Draft,file:Artifact,target:AssetRequest['target'],duration:number,at:number){
 if(!editableAsset(file.path)||file.kind==='document'||!Number.isSafeInteger(duration)||duration<=0)throw Error('media');
 const path=file.path;
 if(target==='clip')return applyTimeline(draft,{type:'clipAdd',index:draft.clips.length,
   clip:{id:crypto.randomUUID(),name:file.name,path,startMs:0,durationMs:duration,fit:true,focusX:.5,pan:{x:.5,y:.5},cues:[]}});
 if(!draft.clips.length)throw Error('empty');
 const next=applyTimeline(independent(draft),{type:'trackAdd',kind:isSound(path)?'audio':'visual'});
 const lane=next.nextTrack!-1;
 return applyTimeline(next,{type:'layerAdd',layer:{path,lane,at:Math.round(at),duration,size:isSound(path)?100:45}});
}
