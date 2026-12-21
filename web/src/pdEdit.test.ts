import {it,expect} from 'vitest';
import {pdCandidate,pdRequest,withReviewMarks} from './pdEdit';
import type {Draft} from './manualModel';
const draft:Draft={version:1,heading:'a',overlays:[],clips:[{id:'x',name:'X',path:'uploads/private.mp4',startMs:300,durationMs:5000,fit:true,focusX:.5,cues:[{startMs:200,endMs:700,text:'단어'},{startMs:800,endMs:2000,text:'단어',styleLocked:true}]}]};
const plan={intent:'a',hook:'h',ending:'e',cuts:[{id:1,from:100,to:2600,accent:'단어',join:'cut' as const,why:'x'}]};
it('directs attention without restyling reactions and maps review times after reorder and trim',()=>{
 const beat={focus:'person' as const,atMs:350,evidence:'spoken line',check:'Is the response readable?'};
 const d={...draft,clips:[draft.clips[0],{...draft.clips[0],id:'y',rate:2}]};
 const cut={id:1,from:100,to:2600,accent:'단어',join:'cut' as const,why:'reaction',beat};
 const p={intent:'i',hook:'h',ending:'e',cuts:[{...cut,id:2},cut]};
 const r=pdCandidate(d,p,false,{split:true});
 expect(r.screening.map(x=>[x.clip,x.outputMs,x.sourceMs])).toEqual([['y',250,1000],['x',2750,650]]);
 expect(r.next.clips[0].cues[0].typography).toBeUndefined();
 expect(r.accents).toHaveLength(0);
 const marked=withReviewMarks(r);
 expect(marked.markers?.map(m=>m.at)).toEqual([250,2750]);
 expect(marked.markers?.[0].label).toBe(beat.check);
 expect(r.next.markers).toBeUndefined();
 expect(withReviewMarks({...r,next:marked}).markers).toEqual(marked.markers);
 expect(()=>pdCandidate(d,{...p,cuts:[{...cut,beat:{...beat,atMs:2600}}]})).toThrow();
});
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

const long='오늘은 여기까지 하고, 내일 다시 처음부터 시작해 보자';
const scene={...draft.clips[0],cues:[{text:long,startMs:100,endMs:4900}]};
const full={...draft,clips:[scene]};
const punch={...plan,cuts:[{...plan.cuts[0],to:4900,accent:'내일',notes:[{cue:1,tone:'punch' as const,place:'keep' as const,reason:'turn'}]}]};
it('times a single payoff after trimming, without changing the original',()=>{
 const bins=Array(70).fill(1);bins[24]=0;
 const r=pdCandidate(full,punch,false,{split:true,energy:()=>bins});
 expect(r.pauses).toBe(1);
 const lines=r.next.clips[0].cues;
 expect(lines.map(q=>q.startMs)).toEqual([0,2050]);
 expect(lines[0].typography).toBeUndefined();
 expect(lines[1].typography?.intro).toBe('pop');
 expect(r.accents[0].line).toBe(lines[1]);
 expect(r.pacing[0].parts).toEqual(lines);
 expect(scene.cues).toEqual([{text:long,startMs:100,endMs:4900}]);
 expect(pdCandidate(full,punch).pacing).toHaveLength(0);
});
it('can reuse a local caption style only on the accented phrase',()=>{
 const r=pdCandidate(full,punch,false,{split:true,sample:{kind:'caption',comicRole:'aside',direction:undefined,point:{x:.4,y:.6},typography:{ink:'#ffee00',keyword:undefined,marks:undefined}}});
 expect(r.accents[0].line).toMatchObject({text:'내일 다시 처음부터 시작해 보자',point:{x:.4,y:.6},typography:{ink:'#ffee00',keyword:'내일'}});
 expect(r.next.clips[0].cues[0].point).toBeUndefined();
});
it('leaves held, protected and bilingual lines intact',()=>{
 for(const tone of ['quiet','aside','preserve'] as const){
  const cut=punch.cuts[0];
  expect(pdCandidate(full,{...punch,cuts:[{...cut,notes:[{...cut.notes[0],tone}]}]},false,{split:true}).pacing).toHaveLength(0);
 }
 for(const q of [{...scene.cues[0],styleLocked:true},{...scene.cues[0],text:long+'\ntranslation'}]){
  expect(pdCandidate({...full,clips:[{...scene,cues:[q]}]},punch,false,{split:true}).pacing).toHaveLength(0);
 }
});
