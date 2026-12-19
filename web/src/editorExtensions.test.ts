import {it,expect} from 'vitest';
import {applyTimeline} from '../timeline.mjs';
import {type Draft,splitClip,makeJob} from './manualModel';
import {poseAt} from './keyframes';
import {visibleRange} from './VisibleWave';
import {maskStyle} from './layerMask';

const d:Draft={version:1,heading:'',clips:[{id:'c',name:'test',path:'uploads/test.mp4',startMs:500,durationMs:4000,focusX:.5,fit:false,cues:[{text:'hello',startMs:500,endMs:2000}]}],
 overlays:[{lane:2,path:'uploads/test.mp4',at:0,duration:900,sourceMs:0,opacity:100,size:50,x:10,y:30}]};
it('preserves source range, cue timing and absolute layers',()=>{
 const next=applyTimeline(d,{type:'speed',rate:2,clipId:'c'});
 expect(next.clips[0].durationMs).toBe(2000);
 expect(next.clips[0].cues[0].endMs).toBe(1000);
 expect(next.overlays).toBe(d.overlays);
 expect(splitClip(next.clips[0],500)[1].startMs).toBe(1500);
 expect(makeJob('session',next,'none').shots[0].rate).toBe(2);
 expect(()=>applyTimeline(d,{type:'speed',rate:0,clipId:'c'})).toThrow();
 expect(applyTimeline(d,{type:'speed',rate:.25,clipId:'c'}).clips[0].rate).toBe(.25);
 expect(()=>applyTimeline(d,{type:'speed',rate:.2,clipId:'c'})).toThrow();
});
it('imports both formats and rejects overlapping, locked or overflowing cues',()=>{
 const sub=(text:string,base=d)=>applyTimeline(base,{type:'subtitles',clipId:'c',text});
 const s='\uFEFF1\r\n00:00:00,000 --> 00:00:01,000\r\n안녕\r\nHello';
 expect(sub(s).clips[0].cues[0].text).toBe('안녕\nHello');
 expect(sub('WEBVTT\n\n00:00.100 --> 00:01.100 align:center\n<i>A</i>').clips[0].cues[0].text).toBe('A');
 expect(()=>sub(s+'\n\n'+s)).toThrow();
 expect(()=>sub(s.replace('01,000','07,000'))).toThrow();
 expect(()=>sub(s,{...d,clips:[{...d.clips[0],cues:[{...d.clips[0].cues[0],styleLocked:true}]}]})).toThrow();
});
it('evaluates custom controls consistently and rejects invalid handles',()=>{
 const keys=[{ms:0,x:0,y:0,size:50,opacity:100,curve:[0,0] as [number,number]},{ms:800,x:100,y:100,size:90,opacity:50}];
 const next=applyTimeline(d,{type:'keyframes',index:0,keys});
 expect(poseAt(next.overlays![0],400).x).toBe(12.5);
 expect(()=>applyTimeline(d,{type:'keyframes',index:0,keys:[{...keys[0],curve:[101,0]}]})).toThrow();
});
it('validates mask geometry and rejects out-of-range rotation',()=>{
 const mask={shape:'diamond' as const,size:80,feather:10,cx:20,cy:70,rotation:30};
 expect(applyTimeline(d,{type:'mask',index:0,mask}).overlays![0].mask).toEqual(mask);
 expect(maskStyle(mask).maskImage).toContain('polygon');
 expect(()=>applyTimeline(d,{type:'mask',index:0,mask:{...mask,rotation:181}})).toThrow();
});
it('draws only a padded window at high zoom',()=>{
 const [a,b]=visibleRange(-50000,100000,700);
 expect(a).toBeLessThan(50000);expect(b).toBeGreaterThan(50700);expect(b-a).toBeLessThan(1000);
 expect(visibleRange(5000,100,500)).toEqual([0,0,0]);
});
