import {expect,it} from 'vitest';
import {direct,defaultDirection,type Caption} from './captionDirection';
import {splitClip,makeJob,type Clip} from './manualModel';
const q:Caption={startMs:0,endMs:2000,text:'연출'};
const d={look:'emphasis',placement:'picture'} as const;
it('allows PD restyling after a human edit by default',()=>{
 const human=direct(q,d,'user');
 expect(human.styleLocked).toBeFalsy();
 expect(direct(human,defaultDirection,'pd').direction).toEqual(defaultDirection);
 expect(human.direction).toEqual(d);
});
it('only explicit locks block PD changes; the owner can still style a locked cue',()=>{
 const locked={...q,styleLocked:true};
 expect(direct(locked,d,'pd')).toBe(locked);
 expect(direct(locked,d,'user').direction).toEqual(d);
});
it('keeps explicit locks and direction on both sides of a cut for all three outputs',()=>{
 const clip:Clip={name:'clip',id:'a',path:'uploads/a.mp4',startMs:0,durationMs:2000,fit:true,focusX:.5,cues:[{...q,direction:d,styleLocked:true}]};
 const clips=splitClip(clip,1000);
 for(const p of ['shorts','reels','tiktok'] as const){
 const job=makeJob('x',{version:1,heading:'',clips},p);
 for(const s of job.shots)expect(s.cues[0]).toMatchObject({styleLocked:true,direction:d});
 }
});
