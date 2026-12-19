import {describe,expect,it} from 'vitest';
import {fpsFromFrames,resolveFps,savedOutputFps,snapFps,timingFile,timingFps} from './exportFps';
import {boundaryMs,stepMs} from '../timelineKeys';
import type {Artifact} from '../types';

const art=(path:string,url=path):Artifact=>({path,url,name:path.split('/').pop()!,kind:path.endsWith('.json')?'document':'video',size:1,updatedAt:'2026-12-20'});
// Frame callbacks during playback at a given rate, with an optional dropped frame.
const frames=(fps:number,n=16,drop=-1)=>{
 const out=[];let presented=0;
 for(let i=0;i<n;i++){if(i===drop)continue;presented=i;out.push({mediaTime:i/fps,presentedFrames:presented})}
 return out;
};

describe('export frame rate',()=>{
 it('prefers the timing sidecar, then the measured rate, then saved output settings, and 30 only when unknown',()=>{
   expect(resolveFps({timing:24,measured:30,output:60})).toEqual({fps:24,source:'timing'});
   expect(resolveFps({measured:24,output:30})).toEqual({fps:24,source:'measured'});
   expect(resolveFps({output:24})).toEqual({fps:24,source:'output'});
   expect(resolveFps({})).toEqual({fps:30,source:'fallback'});
   expect(resolveFps({timing:0,measured:NaN})).toEqual({fps:30,source:'fallback'});
 });
 it('reads fps from a timing sidecar in its common shapes',()=>{
   expect(timingFps({fps:24})).toBe(24);
   expect(timingFps({timing:{fps:'23.976'}})).toBe(23.976);
   expect(timingFps({output:{fps:25}})).toBe(25);
   expect(timingFps({fps:-1})).toBeUndefined();
   expect(timingFps(null)).toBeUndefined();
 });
 it('finds the sidecar that belongs to the selected export only',()=>{
   const files=[art('exports/cut-a.mp4','/m/a'),art('exports/cut-a.timing.json'),art('exports/cut-b.mp4','/m/b'),art('exports/cut-b.mp4.timing.json')];
   expect(timingFile(files,'/m/a')?.path).toBe('exports/cut-a.timing.json');
   expect(timingFile(files,'/m/b')?.path).toBe('exports/cut-b.mp4.timing.json');
   expect(timingFile(files,'/m/none')).toBeUndefined();
   expect(timingFile(files,undefined)).toBeUndefined();
 });
 it('uses saved output settings only when the user saved them',()=>{
   expect(savedOutputFps(null)).toBeUndefined();
   expect(savedOutputFps(JSON.stringify({fps:24,resolution:1080,quality:'standard'}))).toBe(24);
 });
 it('measures 24, 23.976, 25 and 30 fps from frame callbacks, ignoring a dropped frame',()=>{
   expect(fpsFromFrames(frames(24))).toBe(24);
   expect(fpsFromFrames(frames(24000/1001))).toBe(23.976);
   expect(fpsFromFrames(frames(25,16,6))).toBe(25);
   expect(fpsFromFrames(frames(30))).toBe(30);
   expect(fpsFromFrames(frames(24,4))).toBeUndefined();
   expect(snapFps(24.2)).toBe(24);
   expect(snapFps(37)).toBeUndefined();
   expect(snapFps(21.739)).toBeUndefined(); // jittery / variable-rate: not trusted
   expect(fpsFromFrames(frames(1/0.046))).toBeUndefined();
 });
 it('a 24 fps export steps by 24 fps frames, not 30',()=>{
   const {fps}=resolveFps({measured:fpsFromFrames(frames(24))});
   expect(stepMs(0,'frame',1,fps,10000)).toBe(42);
   expect(stepMs(1000,'frame',-1,fps,10000)).toBe(958);
   expect(stepMs(0,'second',1,fps,10000)).toBe(1000);
   expect(boundaryMs(1980,[0,2000],1,fps)).toBe(1980); // within half a 24 fps frame (20.8 ms): already at the cut
 });
});
