import {it,expect} from 'vitest';
import {splitClip,makeJob,type Clip,type Draft} from './manualModel';
const clip:Clip={name:'letter',id:'a',path:'uploads/a.mp4',startMs:53550,durationMs:15000,fit:true,focusX:.5,cues:[{startMs:2000,endMs:5000,text:'test'}]};
const draft:Draft={version:1,heading:'제목',clips:[clip]};
it('trims both sides of a split and retains timing',()=>{
 const [a,b]=splitClip(clip,3000);
 expect([a.durationMs,b.startMs,b.durationMs]).toEqual([3000,56550,12000]);
 expect(a.cues[0].endMs).toBe(3000);expect(b.cues[0].startMs).toBe(0);expect(b.cues[0].endMs).toBe(2000);
 expect(clip.cues[0].endMs).toBe(5000);
});
it('uses a separate safe frame per output',()=>{
 const jobs=(['shorts','tiktok','reels'] as const).map(p=>makeJob('id',draft,p));
 expect(new Set(jobs.map(x=>x.look.safe.top)).size).toBe(3);
 expect(jobs.every(j=>j.portrait&&!j.normalize&&!j.preview)).toBe(true);
});
it('rejects slivers and oversized jobs',()=>{
 expect(()=>splitClip(clip,14999)).toThrow();
 expect(()=>makeJob('id',{...draft,clips:Array(13).fill(clip)},'shorts')).toThrow();
});
it('emits a transition only for the edited pair and trims split graphics',()=>{
 const a:Clip={...clip,join:{to:'b',type:'dissolve',durationMs:400},fx:[{kind:'image',at:2500,duration:1000,path:'uploads/stamp.png'},{kind:'pop',at:2900,duration:150}]};
 const b={...clip,id:'b'};
 const job=(clips:Clip[])=>makeJob('x',{...draft,clips},'shorts');
 expect(job([a,b]).transitions[0].durationMs).toBe(400);
 expect(job([b,a]).transitions[0].durationMs).toBe(0);
 const parts=splitClip(a,3000);
 expect(parts[1].fx).toHaveLength(1);
 expect(parts[1].fx?.[0].duration).toBe(500);
 expect(job([...parts,b]).transitions.map(t=>t.durationMs)).toEqual([0,400]);
});
it('keeps source time through splits and follows reordered scenes, omitting hidden lanes',()=>{
 const v={lane:2 as const,at:1000,duration:5000,sourceMs:7000,path:'uploads/b.mp4',size:40,x:10,y:20,opacity:80};
 const [a,b]=splitClip({...clip,inserts:[v,{...v,lane:3,hidden:true}]},3000);
 expect(a.inserts?.[0]).toEqual({...v,duration:2000});
 expect(b.inserts?.[0]).toEqual({...v,at:0,duration:3000,sourceMs:9000});
 const job=makeJob('p',{...draft,clips:[b,a]},'shorts');
 expect(job.look.layers).toEqual([{...b.inserts![0],shot:0,kind:'video'},{...a.inserts![0],shot:1,kind:'video'}]);
 expect(job.shots[0].startMs).toBe(56550);
});
