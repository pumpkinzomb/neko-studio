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
 {source:'mcp',projects:['p1'],scopes:['read']});
it('flags missing context and changed words without rewriting dialogue',async()=>{
 const lines=[{clip_id:'a',cue_index:0,heard:'적었어요'}];
 const r=await read({detail:'full',caption_check:{revision:5,lines}});
 expect(r).toMatchObject({continuityChecks:{largest:[expect.objectContaining({atMs:24900,deltaMs:1008000}),expect.anything()]},
  captionComparison:[{result:'relisten',atMs:6930,sourceMs:50430}]});
 expect(clips[0].cues[0].text).toBe('썼어요');
 expect(await read({caption_check:{revision:4,lines}})).toMatchObject({status:'conflict'});
});
