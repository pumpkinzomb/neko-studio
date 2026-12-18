import {expect,it} from 'vitest';
import {type Draft,arrangement,makeJob} from './manualModel';
import {snapMove,trimTo,snapPoints,type Target} from './trimModel';

const draft:Draft={version:1,heading:'',clips:['a','b'].map(id=>({
 id,name:id,path:'uploads/base.mp4',startMs:1500,durationMs:5000,fit:true,focusX:.5,
 cues:[{text:'hello',startMs:700,endMs:2700}],
 fx:[{kind:'image',path:'uploads/test.png',at:600,duration:1000},{kind:'pop',at:960,duration:100}],
 inserts:[{path:'uploads/reaction.mp4',lane:2,at:500,duration:3000,sourceMs:800,x:10,y:10,size:40,opacity:90}],
}))};
const target:Target={index:0,track:1,edge:'in'};
it('ripples the following scene and trims captions, graphics, audio events and inserts once',()=>{
 const r=trimTo(draft,target,1000)!;
 const c=r.draft.clips[0];
 expect(c).toMatchObject({id:'a',startMs:2500,durationMs:4000,cues:[{startMs:0,endMs:1700}],fx:[{at:0,duration:600}]});
 expect(c.inserts?.[0]).toMatchObject({at:0,sourceMs:1300,duration:2500});
 expect(arrangement(r.draft.clips).starts).toEqual([0,4000]);
 expect(draft.clips[0].startMs).toBe(1500);
 expect(makeJob('id',r.draft,'shorts').shots[0]).toBe(c);
});
it('extends back only to the start of the file and protects transition handles',()=>{
 expect(trimTo(draft,target,-9000)!.draft.clips[0].startMs).toBe(0);
 const d:Draft={...draft,clips:[{...draft.clips[0],join:{to:'b',type:'dissolve',durationMs:600}},draft.clips[1]]};
 expect(trimTo(d,{...target,edge:'out'},200)!.duration).toBe(1200);
 expect(trimTo(d,{...target,index:1},9300)!.duration).toBe(1200);
 expect(trimTo(d,{...target,edge:'out'},80000)!.duration).toBe(60000);
});
it('snaps to playhead or cue, optional bypass; preserves source offset and main duration',()=>{
 const points=snapPoints(draft,1400);
 const t:Target={...target,track:2};
 const r=trimTo(draft,t,1419,points,35)!;
 expect(r.snap).toBe(1400);
 expect(r.draft.clips[0].inserts?.[0]).toMatchObject({at:1400,sourceMs:1700,duration:2100});
 expect(r.draft.clips[0].durationMs).toBe(5000);
 expect(trimTo(draft,t,1419)!.value).toBe(1433);
 expect(trimTo(draft,{...t,edge:'out'},2684,points,35)!.value).toBe(2700);
 expect(trimTo(draft,{...t,edge:'out'},9800)!.value).toBe(5000);
 expect(trimTo(draft,{...t,track:3},800)).toBeUndefined();
});
it('snaps the closest overlay edge and never changes scene ownership',()=>{
 expect(snapMove(1120,1000,0,4000,[2100],30)).toEqual({ms:1100,snapped:true});
 expect(snapMove(1120,1000,0,4000,[],30).ms).toBe(1120);
 expect(snapMove(1090,1000,1000,4000,[990],200).ms).toBe(1090);
 expect(snapMove(3999,1000,0,4000,[4000],100).ms).toBe(3000);
});

it('continues a V2 source through the 15s cut and respects later obstacles',()=>{
 const v={...draft.clips[0].inserts![0],at:10533,duration:4467,sourceMs:0};
 const d={...draft,clips:[{...draft.clips[0],durationMs:15000,inserts:[v]},
   {...draft.clips[1],inserts:[{...v,at:3500,duration:1000}]}]};
 const t:Target={index:0,track:2,slot:0,edge:'out'};
 const extended=trimTo(d,t,18000)!;
 expect(extended.draft.clips[1].inserts![1]).toMatchObject({at:0,sourceMs:4467,duration:3000});
 expect(extended.ms).toBeGreaterThan(15000);
 expect(trimTo(d,t,19000)!.value).toBe(18500);
 expect(trimTo(d,{...t,edge:'in'},8000)!.value).toBe(10533);
 expect(d.clips[1].inserts).toHaveLength(1);
});
