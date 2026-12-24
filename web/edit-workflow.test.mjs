import {it,expect} from 'vitest';
import {editWorkflow,impactedCuts,rewireCuts,reviewCuts} from './edit-workflow.mjs';
const clip=(id,path)=>({id,path,startMs:0,durationMs:2500});
const versions=[
 {kind:'frame',shot:'s',file:'still',status:'ready',references:[{path:'hero'}]},
 {kind:'video',shot:'s',frame:'still',file:'take',status:'ready'},
 {kind:'video',file:'unused',status:'failed',references:[{path:'hero'}]}
];
it('traces reused footage without traversing unrelated playback edges',()=>{
 const clips=[clip('a','take'),clip('b','raw'),clip('c','take')];
 const graph=editWorkflow(clips,versions);
 expect(impactedCuts(graph,'asset:hero').map(c=>c.at)).toEqual([0,5000]);
 expect(impactedCuts(graph,'asset:raw').map(c=>c.clipId)).toEqual(['b']);
 expect(graph.nodes.some(n=>n.mediaId==='unused')).toBe(false);
 expect(graph.edges.filter(e=>e.role==='next')).toHaveLength(2);
 expect(impactedCuts(editWorkflow(clips.slice(1),versions),'asset:hero')[0].at).toBe(2500);
});
it('includes inserts once and redacts paths for agent reads',()=>{
 const graph=editWorkflow([{...clip('a','take'),inserts:[{path:'hero'},{path:'hero'}]}],versions,p=>'m'+['take','hero','still'].indexOf(p));
 expect(JSON.stringify(graph)).not.toContain('hero');
 expect(impactedCuts(graph,'asset:m1')).toHaveLength(1);
 expect(graph.edges.filter(e=>e.role==='layer')).toHaveLength(1);
});
it('exposes the saved workflow through timeline_read without disclosing media paths or compromising blind mode',async()=>{
 const {createProjectTools}=await import('./project-tools.mjs');
 const data={version:1,heading:'Test',clips:[{...clip('c','uploads/private.mp4'),name:'A',fit:true,focusX:0.5,cues:[]}]};
 const tools=createProjectTools({home:process.cwd(),stores:{edits:()=>({read:async()=>({revision:1,data})})},readProjects:async()=>({sessions:[{sessionId:'p1'}]})});
 const read=args=>tools.call('timeline_read',{project_id:'p1',workflow:true,...args},{projects:['p1'],scopes:['read'],source:'mcp'});
 const view=await read({});
 expect(view.status).toBe('ok');
 expect(view.workflow.nodes).toHaveLength(2);
 expect(JSON.stringify(view.workflow)).not.toContain('private.mp4');
 const workflow_media_id=view.workflow.nodes.find(n=>n.kind==='source').mediaId;
 const scoped=await read({workflow:false,workflow_media_id});
 expect(scoped.review.rows.map(r=>r.id)).toEqual(['c']);
 expect(scoped.workflow).toBeUndefined();
 expect((await read({workflow:false,workflow_media_id,blind_viewer:true})).status).toBe('invalid');
 expect((await read({blind_viewer:true})).status).toBe('invalid');
});
it('rewires selected uses atomically with source offset and speed checks',()=>{
 const clips=['a','b','c'].map(id=>({...clip(id,'uploads/a.mp4'),name:id,fit:true,focusX:.5,cues:[]}));
 clips[1].rate=2;clips[1].startMs=100;
 const d={clips,version:1,heading:''};
 const apply=(ids,end)=>rewireCuts(d,ids,'uploads/a.mp4','uploads/b.mp4',end);
 expect(()=>apply(['a','b'],5099)).toThrow('short');
 expect(()=>apply(['a','x'],9999)).toThrow('stale');
 const next=apply(['a','b'],5100);
 expect(next.clips[1]).toEqual({...clips[1],path:'uploads/b.mp4'});
 expect(next.clips[2]).toBe(clips[2]);
 expect(clips[0].path).toBe('uploads/a.mp4');
});
it('reviews real neighbors without fabricating joins across skipped footage',()=>{
 const clips=['a','b','c','d','e'].map(id=>({...clip(id,'uploads/a.mp4'),cues:[]}));
 clips[1].cues=[{startMs:0,endMs:900,text:'hello'}];
 const result=reviewCuts(clips,['a','e']);
 expect(result.joins.map(j=>[j.before,j.after])).toEqual([['a','b'],['d','e']]);
 expect(result.joins[0].flags).toContain('entry');
 expect(result.rows[1].at).toBe(10000);
 expect(result.audio).toBe('not_checked');
});
it('previews dependency closures privately and commits only the exact revision once',async()=>{
 const {createProjectTools}=await import('./project-tools.mjs');
 const data={version:1,heading:'Test',clips:['a','b','c'].map(id=>({...clip(id,'uploads/private.mp4'),name:id,fit:true,focusX:.5,cues:[]}))};
 const writes=[];
 const db={read:async()=>({revision:1,data}),save:async(...args)=>{writes.push(args);return {revision:2}}};
 const tools=createProjectTools({home:process.cwd(),stores:{edits:()=>db},readProjects:async()=>({sessions:[{sessionId:'p1'}]})});
 const call=(name,args,scopes=['read','edit'])=>tools.call(name,{project_id:'p1',...args},{projects:['p1'],scopes,source:'mcp'});
 const preview=edit_plan=>call('timeline_read',{edit_plan});
 const move={id:'move',clip_id:'c',operation:'clip_move',index:0};
 const zoom={id:'frame',after:['move'],clip_id:'c',operation:'zoom',zoom:1.2};
 const skip={id:'skip',operation:'speed',clip_id:'a',rate:2};
 const plan={revision:1,steps:[zoom,move,skip],targets:['frame']};
 const result=await preview(plan);
 expect(result.status,result.reason).toBe('planned');
 expect(result.changes.map(x=>x.id)).toEqual(['move','frame']);
 expect(result.skipped).toEqual(['skip']);
 expect(result.after.audio).toBe('not_checked');
 expect(JSON.stringify(result)).not.toContain('private.mp4');
 expect((await preview({...plan,revision:2})).status).toBe('conflict');
 for(const steps of [[zoom],[move,move],[move,{...zoom,clip_id:'missing'}],[move,{...skip,after:['skip']}],[{...move,gain:30}]]){
   expect((await preview({revision:1,steps})).status).toBe('invalid');
 }
 const args={operation:'workflow',revision:1,edit_plan:plan,plan_id:result.plan_id};
 expect((await call('timeline_edit',args,['read'])).status).toBe('forbidden');
 expect((await call('timeline_edit',{...args,edit_plan:{...plan,targets:['skip']}})).status).toBe('conflict');
 const same={revision:1,steps:[{...move,index:2}]};
 const noop=await preview(same);
 expect((await call('timeline_edit',{...args,edit_plan:same,plan_id:noop.plan_id})).status).toBe('unchanged');
 expect(writes).toHaveLength(0);
 expect((await call('timeline_edit',args)).status).toBe('saved');
 expect(writes).toHaveLength(1);
 expect(writes[0][2].clips[0]).toMatchObject({id:'c',zoom:1.2});
 expect(data.clips.map(c=>c.id)).toEqual(['a','b','c']);
});
it('has no speculative links for an empty timeline',()=>{
 expect(editWorkflow([],versions).nodes).toEqual([]);
});
