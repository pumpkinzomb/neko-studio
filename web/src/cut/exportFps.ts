// Frame rate of the review export, for frame-accurate keys and scrubbing in the
// cut timeline. Order: a timing sidecar written next to the export, the rate
// measured from the export itself, the edit's saved output settings, then 30.
import {useEffect,useState,type RefObject} from 'react';
import {parseOutput} from '../outputSettings';
import type {Artifact} from '../types';

export const FALLBACK_FPS=30;
/** Rates encoders actually write; measured values snap to the nearest. */
export const STANDARD_RATES=[23.976,24,25,29.97,30,48,50,59.94,60,120] as const;
const valid=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=1&&n<=240;

export type FpsSource='timing'|'measured'|'output'|'fallback';

export function resolveFps({timing,measured,output}:{timing?:number;measured?:number;output?:number}):{fps:number;source:FpsSource}{
 if(valid(timing))return {fps:timing,source:'timing'};
 if(valid(measured))return {fps:measured,source:'measured'};
 if(valid(output))return {fps:output,source:'output'};
 return {fps:FALLBACK_FPS,source:'fallback'};
}

/** `fps` from a timing sidecar: top level, or under `timing` / `output` / `video`. */
export function timingFps(json:unknown):number|undefined{
 if(!json||typeof json!=='object')return;
 const o=json as Record<string,unknown>;
 for(const v of [o.fps,(o.timing as Record<string,unknown>)?.fps,(o.output as Record<string,unknown>)?.fps,(o.video as Record<string,unknown>)?.fps]){
   const n=typeof v==='string'?Number(v):v;
   if(valid(n))return n;
 }
}

/** Sidecar candidates for an export: `cut-x.timing.json` or `cut-x.mp4.timing.json`. */
export function timingFile(files:Artifact[],exportUrl?:string){
 const video=exportUrl?files.find(f=>f.url===exportUrl):undefined;
 if(!video)return;
 const stem=video.path.replace(/\.[^./]+$/,'');
 const names=[stem+'.timing.json',video.path+'.timing.json'];
 return files.find(f=>names.includes(f.path));
}

/** The edit's saved output rate, only when the user actually saved settings (no default). */
export function savedOutputFps(raw:string|null){
 return raw?parseOutput(raw).fps:undefined;
}

/**
 * Snap to a standard rate within 1.5 %. Anything else (variable-rate sources,
 * jittery samples) is not trusted and falls through to the next source.
 */
export function snapFps(raw:number){
 if(!valid(raw))return;
 let best:number=STANDARD_RATES[0];
 for(const r of STANDARD_RATES)if(Math.abs(r-raw)<Math.abs(best-raw))best=r;
 return Math.abs(best-raw)/best<=.015?best:undefined;
}

/**
 * Rate from consecutive requestVideoFrameCallback samples. Only pairs where
 * exactly one frame was presented count, so dropped frames do not halve it;
 * the median ignores jitter. Needs at least 5 such pairs.
 */
export function fpsFromFrames(samples:{mediaTime:number;presentedFrames:number}[]){
 const deltas:number[]=[];
 for(let i=1;i<samples.length;i++){
   const a=samples[i-1],b=samples[i];
   const d=b.mediaTime-a.mediaTime;
   if(b.presentedFrames-a.presentedFrames===1&&d>0&&d<1)deltas.push(d);
 }
 if(deltas.length<5)return;
 deltas.sort((x,y)=>x-y);
 return snapFps(1/deltas[Math.floor(deltas.length/2)]);
}

const measuredCache=new Map<string,number>();
type FrameVideo=HTMLVideoElement&{requestVideoFrameCallback?:(cb:(now:number,meta:{mediaTime:number;presentedFrames:number})=>void)=>number;cancelVideoFrameCallback?:(id:number)=>void};

/** fps for the review export, re-resolved as better sources arrive. */
export function useExportFps({video,exportUrl,files,projectId}:{video?:RefObject<HTMLVideoElement>;exportUrl?:string;files:Artifact[];projectId:string}){
 const sidecar=timingFile(files,exportUrl);
 const [timing,setTiming]=useState<{url:string;fps?:number}>();
 const [measured,setMeasured]=useState<{url:string;fps:number}>();
 useEffect(()=>{
   if(!sidecar)return;
   let live=true;
   fetch(sidecar.url).then(r=>r.ok?r.json():undefined).then(j=>{if(live)setTiming({url:sidecar.url,fps:timingFps(j)})}).catch(()=>{});
   return ()=>{live=false};
 },[sidecar?.url,sidecar?.updatedAt]);
 useEffect(()=>{
   const v=video?.current as FrameVideo|null|undefined;
   if(!exportUrl||!v||!v.requestVideoFrameCallback)return;
   const known=measuredCache.get(exportUrl);
   if(known){setMeasured({url:exportUrl,fps:known});return}
   // Frames are only presented while playing, so this completes during the first few hundred ms of playback.
   const samples:{mediaTime:number;presentedFrames:number}[]=[];
   let id=0,done=false;
   const tick=(_:number,meta:{mediaTime:number;presentedFrames:number})=>{
     if(done)return;
     samples.push({mediaTime:meta.mediaTime,presentedFrames:meta.presentedFrames});
     if(samples.length>40)samples.shift(); // keep a sliding window until it settles on a standard rate
     const fps=samples.length>=12?fpsFromFrames(samples):undefined;
     if(fps){done=true;measuredCache.set(exportUrl,fps);setMeasured({url:exportUrl,fps});return}
     id=v.requestVideoFrameCallback!(tick);
   };
   id=v.requestVideoFrameCallback(tick);
   return ()=>{done=true;v.cancelVideoFrameCallback?.(id)};
 },[video,exportUrl]);
 let raw:string|null=null;
 try{raw=localStorage.getItem('neko.output.v1.'+encodeURIComponent(projectId))}catch{/* storage unavailable */}
 return resolveFps({
   timing:timing&&timing.url===sidecar?.url?timing.fps:undefined,
   measured:measured&&measured.url===exportUrl?measured.fps:undefined,
   output:savedOutputFps(raw),
 });
}
