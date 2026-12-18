import {it,expect} from 'vitest';
import {pdCandidate,pdRequest} from './pdEdit';
import type {Draft} from './manualModel';
const draft:Draft={version:1,heading:'a',overlays:[],clips:[{id:'x',name:'X',path:'uploads/private.mp4',startMs:300,durationMs:5000,fit:true,focusX:.5,cues:[{startMs:200,endMs:700,text:'단어'},{startMs:800,endMs:2000,text:'단어',styleLocked:true}]}]};
const plan={intent:'a',hook:'h',ending:'e',cuts:[{id:1,from:100,to:2600,accent:'단어',join:'cut' as const,why:'x'}]};
it('only sends text, respects locks, keeps overlays and rejects invalid AI cuts',()=>{
 expect(JSON.stringify(pdRequest(draft,'none','go',true))).not.toContain('private.mp4');
 const {next}=pdCandidate(draft,plan);
 expect(next.clips[0].startMs).toBe(400);
 expect(next.clips[0].cues[0].typography?.keyword).toBe('단어');
 expect(next.clips[0].cues[1].typography).toBeUndefined();
 expect(next.overlays).toBe(draft.overlays);
 expect(()=>pdCandidate(draft,{...plan,cuts:[{...plan.cuts[0],to:5001}]})).toThrow();
});
it('uses callback direction only on request, without forcing pop or changing locked text',()=>{
 expect(pdRequest(draft,'shorts','x',true)).not.toHaveProperty('structure');
 expect(pdRequest(draft,'shorts','',true,true)).toMatchObject({structure:'callback',intent:expect.stringContaining('질문')});
 const clips=Array.from({length:4},(_,i)=>({...draft.clips[0],id:String(i)}));
 const cuts=clips.map((_,i)=>({...plan.cuts[0],id:i+1}));
 const {next}=pdCandidate({...draft,clips},{...plan,cuts},true);
 expect(next.clips.map(c=>c.cues[0].typography?.accent)).toEqual(['#76E3D1','#76E3D1','#76E3D1',undefined]);
 expect(next.clips[0].cues[0].typography?.intro).toBe('off');
 expect(next.clips.every(c=>!c.cues[1].typography)).toBe(true);
});
it('maps a narrative note to the original cue after trim and respects locks',()=>{
 const note={cue:2,tone:'quiet' as const,place:'picture' as const,reason:'leave room for the reply'};
 const d:Draft={...draft,storyLayout:'mint',clips:[{...draft.clips[0],cues:[...draft.clips[0].cues,{startMs:2100,endMs:2500,text:'답'}]}]};
 const p={...plan,closingTitle:'마침내',cuts:[{...plan.cuts[0],from:740,notes:[note,{...note,cue:3}]}]};
 const r=pdCandidate(d,p);
 expect(r.directions.map(x=>x.line)).toEqual(['답']);
 expect(r.next.endingTitle).toBe('마침내');
 expect(r.next.clips[0].cues[0].typography).toBeUndefined();
 expect(r.next.clips[0].cues[1]).toMatchObject({point:{x:.5,y:.59},typography:{face:'serif',intro:'off'}});
 expect(()=>pdCandidate(d,{...p,cuts:[{...p.cuts[0],notes:[note,note]}]})).toThrow();
});
it('moves dialogue above the action without changing the type or locked lines',()=>{
 const typography={ink:'#eeaabb',outline:6,size:56};
 const d={...draft,clips:[{...draft.clips[0],cues:draft.clips[0].cues.map(q=>({...q,typography,point:{x:.47,y:.72,size:58}}))}]};
 const notes=[1,2].map(cue=>({cue,tone:'preserve' as const,place:'upper' as const,reason:'Check space above the speaker at the cut'}));
 const result=pdCandidate(d,{...plan,cuts:[{...plan.cuts[0],notes}]});
 const [moved,locked]=result.next.clips[0].cues;
 expect(moved.point).toEqual({x:.47,y:.29,size:58});
 expect(moved.typography).toEqual(typography);
 expect(locked.point?.y).toBe(.72);
 expect(result.directions).toHaveLength(1);
});
