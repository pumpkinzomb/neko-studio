import {it,expect} from 'vitest';
import {poseAt,removeKey,setPose,rebaseKeys} from './keyframes';
import type {Insert} from './videoLayers';
import {sliceInserts} from './videoLayers';
import {trackView} from './independentTracks';
import {makeJob,type Draft} from './manualModel';
import {checkTimeline} from '../timeline.mjs';
import {trimTo,snapPoints} from './trimModel';
const base:Insert={lane:2,at:200,duration:1600,path:'uploads/test.png',sourceMs:0,x:15,y:30,size:30,opacity:100};
const v=setPose(setPose(base,0,{},true),1000,{x:85,y:70,size:60,opacity:40});
const draft:Draft={version:1,heading:'',overlays:[v],clips:[{id:'a',path:'uploads/a.mp4',name:'a',startMs:0,durationMs:3000,cues:[],fit:true,focusX:.5}]};
it('interpolates all channels with held endpoints just like the FFmpeg fixture',()=>{
 expect(poseAt(v,500)).toEqual({x:50,y:50,size:45,opacity:70});
 expect(poseAt(v,-1).x).toBe(15);
 expect(poseAt(v,1400).opacity).toBe(40);
 const patch=setPose(v,500,{y:23});
 expect(patch.keyframes?.map(k=>k.ms)).toEqual([0,500,1000]);
 expect(setPose(patch,500,{y:24}).keyframes).toHaveLength(3);
 expect(removeKey(patch,500)).toEqual(v);
 expect(removeKey(removeKey(v,0),1000).opacity).toBe(40);
 expect(base.keyframes).toBeUndefined();
});
it('keeps motion phase through a trim, restoration, and scene split',()=>{
 const part=sliceInserts([v],700,1200)[0];
 expect(poseAt(part,0)).toEqual(poseAt(v,500));
 const view=trackView(draft);
 const trim=trimTo(view,{slot:0,track:2,index:0,edge:'in'},700)!.draft.clips[0].inserts![0];
 expect(poseAt(trim,0)).toEqual(poseAt(v,500));
 expect(rebaseKeys(trim,-500).keyframes).toEqual(v.keyframes);
 expect(snapPoints(view,0)).toContain(1200);
});
it('persists the same keys in the timeline and output; rejects invalid data',()=>{
 expect(checkTimeline(draft)).toBe(draft);
 expect(makeJob('test',draft,'none').look.layers[0]).toMatchObject({keyframes:v.keyframes});
 for(const patch of [{x:101},{ms:0},{size:0},{opacity:NaN}]){
  const keys=v.keyframes!;
  expect(()=>checkTimeline({...draft,overlays:[{...v,keyframes:[keys[0],{...keys[1],...patch}]}]})).toThrow();
 }
});

import {applyTimeline} from '../timeline.mjs';
it('merges MCP keys by timestamp and rejects locked tracks and invalid positions',()=>{
 const op={type:'keyframes' as const,index:0,keys:[{ms:500,x:65,y:80,size:25,opacity:30}]};
 const next=applyTimeline(draft,op);
 expect(next.overlays?.[0].keyframes?.map(k=>k.ms)).toEqual([0,500,1000]);
 expect(applyTimeline(next,op)).toEqual(next);
 for(const patch of [{ms:1600},{x:101},{size:9},{ms:-1}]){
  expect(()=>applyTimeline(draft,{...op,keys:[{...op.keys[0],...patch}]})).toThrow();
 }
 for(const type of ['audio','visual'] as const){
  expect(()=>applyTimeline({...draft,tracks:[{id:2,name:'Test',type,role:'overlay',locked:type==='visual'}]},op)).toThrow();
 }
});

it('uses outgoing easing, retains it on key edits and leaves legacy motion linear',()=>{
 for(const [ease,u] of [['linear',.25],['in',.0625],['out',.4375],['smooth',.15625]] as const){
   const keys=v.keyframes!;
   const a={...v,keyframes:[{...keys[0],ease},keys[1]]};
   expect(poseAt(a,250).x).toBeCloseTo(15+70*u);
   expect(poseAt(a,250).opacity).toBeCloseTo(100-60*u);
   expect(setPose(a,0,{x:41}).keyframes?.[0].ease).toBe(ease);
   expect(poseAt(rebaseKeys(a,100),150)).toEqual(poseAt(a,250));
   expect(poseAt(a,1000)).toEqual(poseAt(v,1000));
 }
 expect(poseAt(v,250).x).toBe(32.5);
 expect(()=>checkTimeline({...draft,overlays:[{...v,keyframes:[{...v.keyframes![0],ease:'oops'}]}]})).toThrow();
});
it('keeps the visual mask through export, refuses bad edits and supports off',()=>{
 const mask={shape:'rect' as const,size:85,feather:10};
 const op={type:'mask' as const,index:0,mask};
 const next=applyTimeline(draft,op);
 expect(makeJob('test',next,'none').look.layers[0]).toMatchObject({mask});
 expect(applyTimeline(next,{...op,mask:null})).toEqual(draft);
 for(const patch of [{size:4},{feather:101},{size:10.5}]){
  expect(()=>applyTimeline(next,{...op,mask:{...mask,...patch}})).toThrow();
 }
 for(const type of ['audio','text','visual'] as const){
  expect(()=>applyTimeline({...draft,tracks:[{id:2,name:'Track',type,role:'overlay',locked:type==='visual'}]},op)).toThrow();
 }
});
