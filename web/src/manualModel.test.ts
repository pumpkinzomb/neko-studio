import {describe,it,expect} from 'vitest';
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

// ---- clip look and the shared structure edits (timeline.mjs), same for the editor and MCP
import {applyTimeline,checkTimeline,timelineIssues,MAX_CLIPS,TEXT_MIN} from '../timeline.mjs';
import {cameraFrame,mediaLook,fadeCover} from './clipLook';
const device=(n:number)=>'local/'+String(n%10).repeat(64)+'.mp4';
const short=(i:number):Clip=>({id:'s'+i,name:String(i),path:device(i),startMs:i*100,durationMs:500,fit:false,focusX:.5,cues:[]});
it('makes device jobs past the old 40-scene limit up to the timeline cap',()=>{
 const many={...draft,heading:'',clips:Array.from({length:77},(_,i)=>({...short(i),zoom:1.385,grade:'warm' as const,muted:true})),fadeOutMs:1750,fadeOutAudio:true};
 const job=makeJob('p',many,'none',undefined,16/9);
 expect(job.shots).toHaveLength(77);
 expect(job.shots[0]).toMatchObject({zoom:1.385,grade:'warm',muted:true});
 expect(job.look).toMatchObject({fadeOutMs:1750,fadeOutAudio:true});
 expect(makeJob('p',{...draft,heading:'',clips:Array.from({length:MAX_CLIPS},(_,i)=>short(i))},'none').shots).toHaveLength(MAX_CLIPS);
 expect(()=>makeJob('p',{...draft,clips:Array.from({length:MAX_CLIPS+1},(_,i)=>short(i))},'none')).toThrow('1–5000 scenes');
 expect(makeJob('p',draft,'none').look).not.toHaveProperty('fadeOutMs');
});
it('applies zoom, grade, clip audio and fade the same way as MCP',()=>{
 const d:Draft={version:1,heading:'',clips:[short(0),short(1)]};
 let x=applyTimeline(d,{type:'zoom',clipIds:['s0','s1'],zoom:1.39});
 x=applyTimeline(x,{type:'grade',clipId:'s1',grade:'lift'});
 x=applyTimeline(x,{type:'audio',clipId:'s0',muted:true,gain:150});
 x=applyTimeline(x,{type:'fade',ms:1750});
 expect(x.clips.map(c=>[c.zoom,c.grade,c.muted,c.gain])).toEqual([[1.39,undefined,true,150],[1.39,'lift',undefined,undefined]]);
 expect(x.fadeOutMs).toBe(1750);
 x=applyTimeline(x,{type:'zoom',clipId:'s0',zoom:1});
 x=applyTimeline(x,{type:'grade',clipId:'s1',grade:null});
 x=applyTimeline(x,{type:'audio',clipId:'s0',muted:false,gain:100});
 x=applyTimeline(x,{type:'fade',ms:0});
 expect(x.clips[0]).toEqual({...short(0)});
 expect(x.clips[1]).toEqual({...short(1),zoom:1.39});
 expect(x).not.toHaveProperty('fadeOutMs');
 for(const bad of [{type:'zoom',clipId:'s0',zoom:4.5},{type:'zoom',clipId:'nope',zoom:2},{type:'grade',clipId:'s0',grade:'peach'},
   {type:'audio',clipId:'s0'},{type:'audio',clipId:'s0',gain:300},{type:'fade',ms:50},{type:'fade',ms:20000}] as never[])
   expect(()=>applyTimeline(d,bad)).toThrow();
 for(const bad of [{zoom:.9},{grade:'x'},{muted:'yes'},{gain:-1}])expect(()=>checkTimeline({...d,clips:[{...short(0),...bad}]})).toThrow();
 expect(()=>checkTimeline({...d,fadeOutMs:99})).toThrow();
});
it('splits and trims like the editor, and edits markers, tracks and layers',()=>{
 const base:Draft={version:1,heading:'',clips:[{...clip,fit:false,rate:2}]};
 const split=applyTimeline(base,{type:'clipSplit',clipId:'a',at:3000,newId:'b'});
 const [a,b]=splitClip({...clip,fit:false,rate:2},3000);
 expect(split.clips.map(c=>[c.startMs,c.durationMs,c.cues])).toEqual([a,b].map(c=>[c.startMs,c.durationMs,c.cues]));
 const trimmed=applyTimeline(split,{type:'clipTrim',clipId:'b',startMs:b.startMs+2000,durationMs:4000});
 expect(trimmed.clips[1]).toMatchObject({startMs:b.startMs+2000,durationMs:4000,cues:[{startMs:0,endMs:1000,text:'test'}]}); // rate 2: 2 s of source is 1 s of timeline
 const moved=applyTimeline(trimmed,{type:'clipMove',clipId:'b',index:0});
 expect(moved.clips.map(c=>c.id)).toEqual(['b','a']);
 expect(applyTimeline(moved,{type:'clipRemove',clipId:'a'}).clips.map(c=>c.id)).toEqual(['b']);
 const added=applyTimeline(moved,{type:'clipAdd',index:1,clip:{id:'n',path:device(3),durationMs:900,zoom:2}});
 expect(added.clips[1]).toMatchObject({id:'n',name:'Clip 3',fit:false,focusX:.5,startMs:0,zoom:2,cues:[]});
 expect(()=>applyTimeline(moved,{type:'clipAdd',clip:{path:'local/'+'1'.repeat(64)+'.m4a',durationMs:900}})).toThrow();
 let t=applyTimeline(added,{type:'trackAdd',kind:'audio',name:'Music'});
 expect(t.tracks?.at(-1)).toEqual({id:4,name:'Music',type:'audio',role:'overlay'});
 t=applyTimeline(t,{type:'layerAdd',layer:{lane:4,path:'local/'+'f'.repeat(64)+'.m4a',at:0,duration:5000,sourceMs:70,gain:100}});
 expect(t.overlays).toEqual([{lane:4,path:'local/'+'f'.repeat(64)+'.m4a',at:0,duration:5000,sourceMs:70,x:50,y:50,size:100,opacity:100,gain:100}]);
 expect(()=>applyTimeline(t,{type:'layerAdd',layer:{lane:4,path:'local/'+'f'.repeat(64)+'.m4a',at:4000,duration:5000}})).toThrow();
 t=applyTimeline(t,{type:'markerAdd',id:'c1',at:1000,label:'Chorus',color:1});
 expect(t.markers).toEqual([{id:'c1',at:1000,label:'Chorus',color:1}]);
 t=applyTimeline(applyTimeline(t,{type:'markerRemove',id:'c1'}),{type:'trackRemove',id:4});
 expect([t.markers,t.overlays,t.tracks?.map(r=>r.id)]).toEqual([[],[],[]]);
 expect(()=>applyTimeline({...t,tracks:[{id:1,name:'Main',type:'visual',role:'main',locked:true}]},{type:'clipRemove',clipId:'a'})).toThrow();
});
it('explains invalid timelines for MCP dry runs',()=>{
 expect(timelineIssues({version:1,heading:'',clips:[short(0)]})).toEqual([]);
 expect(timelineIssues({version:1,heading:'',clips:[{...short(0),durationMs:50,zoom:9,cues:[{text:'a',startMs:0,endMs:900}]},{...short(1),id:'s0'}]}))
   .toEqual(['clips[0].durationMs must be an integer of at least 100','clips[0].zoom must be 1..4','clips[0].cues[0] ends after the clip','clips[1].id must be unique text']);
});
it('previews zoom around the pan point, grades and the end fade',()=>{
 expect(mediaLook({zoom:1.4,fit:false,grade:'warm'})).toMatchObject({transform:'scale(1.4)',transformOrigin:'var(--media-position)',filter:expect.stringContaining('sepia')});
 expect(mediaLook({zoom:1.4,fit:true})).toEqual({});
 expect([0,9000,9500,10000].map(at=>fadeCover({fadeOutMs:1000},at,10000))).toEqual([0,0,.5,1]);
 expect(fadeCover({},9999,10000)).toBe(0);
});

it('adds independent text layers without media or default visual tracks',()=>{
 const d=applyTimeline({version:1,heading:'',clips:[]},{type:'trackAdd',kind:'text'});
 expect(d.tracks?.map(t=>t.name)).toEqual(['Text 2']);
 const layer={lane:4,path:'',label:'한 번 더',at:0,duration:1200};
 expect(applyTimeline(d,{type:'layerAdd',layer}).overlays?.[0].label).toBe(layer.label);
 expect(()=>applyTimeline(d,{type:'layerAdd',layer:{...layer,label:' '}})).toThrow();
});

describe('layer look fields',()=>{
 const path='local/'+'a'.repeat(64)+'.mp4';
 const base=applyTimeline(applyTimeline({version:1,heading:'',clips:[]},{type:'trackAdd',kind:'visual'}),{type:'trackAdd',kind:'text'});
 const inset={lane:4,path,at:0,duration:2000,size:40,x:90,y:10};
 const label={lane:5,path:'',label:'다시 보기',at:0,duration:2000,size:20,x:50,y:80};
 const add=(layer:object)=>applyTimeline(base,{type:'layerAdd',layer:layer as typeof inset}).overlays![0];
 it('keeps every look field a new layer is given',()=>{
  const look={crop:{x:25,y:0,w:50,h:80},frame:{width:4,color:'#ffdb70'},mask:{shape:'rect' as const,size:80,feather:0,cx:40},
   keyframes:[{ms:0,x:90,y:10,size:40,opacity:100},{ms:1999,x:10,y:10,size:30,opacity:100,ease:'smooth' as const}]};
  expect(add({...inset,...look})).toMatchObject(look);
  expect(add({...inset,mask:{shape:'circle'}}).mask).toEqual({shape:'circle',size:90,feather:8});
  expect(add({...label,typography:{plate:true,ink:'#ffffff'}})).toMatchObject({size:20,typography:{plate:true,ink:'#ffffff'}});
  expect(Object.keys(add(inset))).not.toEqual(expect.arrayContaining(['crop']));
 });
 it.each([{x:60,y:0,w:50,h:50},{x:0,y:0,w:4,h:50},{x:0,y:0,w:50},{x:-1,y:0,w:50,h:50},{x:.5,y:0,w:50,h:50},null])('refuses crop %j',crop=>{
  expect(()=>add({...inset,crop})).toThrow(/^crop:/);
 });
 it.each([{width:0,color:'#ffffff'},{width:13,color:'#ffffff'},{width:4,color:'white'},{width:4},null])('refuses frame %j',frame=>{
  expect(()=>add({...inset,frame})).toThrow(/^frame:/);
 });
 it('keeps look fields on the tracks that draw them',()=>{
  expect(()=>add({...label,frame:{width:4,color:'#ffffff'}})).toThrow(/visual track/);
  expect(()=>add({...inset,typography:{plate:true}})).toThrow(/text layer/);
  expect(()=>add({...inset,keyframes:[{ms:2000,x:0,y:0,size:40,opacity:100}]})).toThrow(/inside the layer/);
 });
 it('has one smallest text size, for layers and their keys',()=>{
  const key={ms:0,x:50,y:50,opacity:100};
  expect(TEXT_MIN).toBe(18);
  expect(add({...label,size:TEXT_MIN}).size).toBe(TEXT_MIN);
  expect(()=>add({...label,size:TEXT_MIN-1})).toThrow('size 18..100');
  expect(()=>add({...label,keyframes:[{...key,size:TEXT_MIN-1}]})).toThrow('size 18');
  const saved=applyTimeline(base,{type:'layerAdd',layer:label});
  expect(applyTimeline(saved,{type:'keyframes',index:0,keys:[{...key,size:TEXT_MIN}]}).overlays![0].keyframes).toHaveLength(1);
  expect(()=>applyTimeline(saved,{type:'keyframes',index:0,keys:[{...key,size:TEXT_MIN-1}]})).toThrow('size 18');
 });
});

it('eases in source time and keeps the same frame after splitting at 2x',()=>{
 const c:Clip={...clip,fit:false,zoom:2,rate:2,pan:{x:1,y:0},camera:{kind:'push',sourceMs:clip.startMs,spanMs:2000}};
 expect([0,500,1000,1200].map(ms=>cameraFrame(c,ms).zoom)).toEqual([1,1.5,2,2]);
 const [,right]=splitClip(c,500);
 expect(cameraFrame(right,0)).toEqual(cameraFrame(c,500));
 const at=(kind:'pull'|'snap'|'pan'|'tilt')=>cameraFrame({...c,camera:{...c.camera!,kind,from:kind==='tilt'?1:0}},500);
 expect(at('snap').zoom).toBe(1.875);
 expect(at('pull').zoom).toBe(1.5);
 expect(at('pan').pan).toEqual({x:.5,y:0});
 expect(at('tilt').pan).toEqual({x:1,y:.5});
});
