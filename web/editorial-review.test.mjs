import {exposureWindows} from './editorial-review.mjs';
import {editChecks} from './skill-review.mjs';
import {workState} from './work-state.mjs';

import {expect,it} from 'vitest';
import {createProjectTools} from './project-tools.mjs';
import {resolve} from './production-skills.mjs';

it('routes concepts before runtime and keeps opt-outs and explicit roles',()=>{
 const intent='원본으로 영상 편집해줘';
 const skills=resolve({},{intent});
 expect(skills.slice(0,2).map(s=>s.id)).toEqual(['analysis','planning']);
 expect(skills[1].steps).toContain('Estimate runtime');
 expect(resolve({personal:{rules:{planning:{enabled:false}}}},{intent}).map(s=>s.id)).not.toContain('planning');
 expect(resolve({},{intent,ids:['dialogue']}).map(s=>s.id)).toEqual(['dialogue']);
 expect(resolve({},{intent:'원음 대조',role:'editor'})[0].id).toBe('dialogue');
});
it('distinguishes a text match from unresolved or stale evidence',async()=>{
 const lines=['썼어요!', '', '다른 말'].map((heard,i)=>({clip_id:'a',cue_index:i===2?1:0,heard}));
 const r=await read({caption_check:{revision:5,lines}});
 expect(r.captionComparison.map(x=>x.result)).toEqual(['text_match','unresolved','missing_cue']);
 expect((await read()).captionComparison).toBeUndefined();
});

const clips=[
 {id:'a',path:'uploads/a.mp4',startMs:43500,durationMs:8400,rate:1,
  cues:[{startMs:6930,endMs:8400,text:'썼어요'}]},
 {id:'b',path:'uploads/a.mp4',startMs:141200,durationMs:16500,cues:[]},
 {id:'c',path:'uploads/a.mp4',startMs:1165700,durationMs:7660,cues:[]}
];
const tools=createProjectTools({
 readProjects:async()=>({sessions:[{sessionId:'p1'}]}),
 stores:{edits:()=>({read:async()=>({revision:5,data:{version:1,heading:'',clips}})})}
});
const read=(extra={})=>tools.call('timeline_read',{project_id:'p1',...extra},
 {source:'mcp'});
it('flags missing context and changed words without rewriting dialogue',async()=>{
 const lines=[{clip_id:'a',cue_index:0,heard:'적었어요'}];
 const r=await read({detail:'full',caption_check:{revision:5,lines}});
 expect(r).toMatchObject({continuityChecks:{largest:[expect.objectContaining({atMs:24900,deltaMs:1008000}),expect.anything()]},
  captionComparison:[{result:'relisten',atMs:6930,sourceMs:50430}]});
 expect(clips[0].cues[0].text).toBe('썼어요');
 expect(await read({caption_check:{revision:4,lines}})).toMatchObject({status:'conflict'});
});

const base={id:'last',path:'local/game.mp4',durationMs:3970,startMs:3953970,cues:[{startMs:380,endMs:2220,text:'말만 해도'}]};
const cover={at:75600,duration:3790,path:'local/game.mp4',sourceMs:364220,sourceAudio:false,lane:7,size:100,opacity:100};
const cut={clips:[{...base,id:'first',durationMs:75420,cues:[]},base],overlays:[cover]};
it('finds a five-frame leak, recommends the actual join and clears it after alignment',()=>{
 const checks=editChecks(cut,5);
 const gap=checks.possibleExposures.windows[0];
 expect(gap).toMatchObject({clip_id:'last',edge:'entry',exposedMs:180,startMs:75420,endMs:75600,cueIndexes:[0]});
 expect(gap.times_ms).toEqual([75380,75510,75599,75640]);
 const options={project_id:'p',revision:5,data:cut,messages:[],observations:[],linked:[]};
 expect(workState(options).offers.screening.arguments.times_ms).toEqual(gap.times_ms);
 expect(workState({...options,exports:[{name:'exports/cut-x.mp4',linkable:true}]}).offers.screening.arguments.start_ms).toBe(74920);
 expect(editChecks({...cut,overlays:[{...cover,at:75420,duration:3970}]},6)).not.toHaveProperty('possibleExposures');
});
it('unions visible layers across lanes, and checks exits and legacy clip inserts in output time',()=>{
 const head={...cover,lane:8,at:75420,duration:180};
 expect(exposureWindows({...cut,overlays:[cover,head]})).toEqual([]);
 expect(exposureWindows({...cut,overlays:[cover,{...head,duration:80}]})).toMatchObject([{edge:'between',exposedMs:100}]);
 expect(exposureWindows({...cut,overlays:[{...head,duration:3860}]})).toMatchObject([{edge:'exit',exposedMs:110}]);
 expect(exposureWindows({clips:[cut.clips[0],{...base,rate:2,inserts:[{...cover,at:180}]}]})).toMatchObject([{startMs:75420,endMs:75600}]);
});
it('does not flag small insets, hidden or animated layers, long holds or dissolves',()=>{
 for(const mod of [{size:45},{hidden:true},{opacity:50},{mask:{}},{keyframes:[{}]},{at:75700,duration:3690}])
  expect(exposureWindows({...cut,overlays:[{...cover,...mod}]})).toEqual([]);
 expect(exposureWindows({...cut,tracks:[{id:7,type:'visual',hidden:true}]})).toEqual([]);
 const joined={...cut.clips[0],join:{to:base.id,type:'dissolve',durationMs:120}};
 expect(exposureWindows({...cut,clips:[joined,base],overlays:[{...cover,at:75430,duration:4000}]})).toEqual([]);
});
