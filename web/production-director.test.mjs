import {expect,it} from 'vitest';
import {strategy,composeSkills,relevantLessons} from './production-director.mjs';
import {createProjectTools} from './project-tools.mjs';

const lessons=[{rule:'[genre:streamer] 채팅 고정'},{rule:'[genre:all] 원음 보존'},
 {rule:'광고에선 제품을 먼저'},{rule:'가독성 확보'}];
const tools=createProjectTools({readProjects:async()=>({sessions:[{sessionId:'p1',projectName:'광고'}]}),
 stores:{edits:()=>({read:async()=>({revision:1,data:{heading:'',version:1,clips:[
  {id:'c',path:'uploads/a.mp4',startMs:0,durationMs:5000,cues:[]}]}})}),
 pdMemory:()=>({recall:async()=>lessons})}});
const call=(name,args)=>tools.call(name,{project_id:'p1',...args},{scopes:['read'],projects:['p1'],source:'mcp'});
it('composes an evidence-led film and music ad via MCP',async()=>{
 const r=await call('skills_resolve',{intent:'영화 장면과 음악을 매치한 광고'});
 expect(r.strategy.modes).toEqual(['montage','commercial']);
 expect(r.strategy.beats.every(b=>b.plan&&b.check)).toBe(true);
 expect(r.lessons).toEqual(lessons.slice(1));
 const ids=r.skills.map(s=>s.id);
 expect(ids).toEqual(expect.arrayContaining(['sound','layout','screening','planning']));
 expect(new Set(ids).size).toBe(ids.length);
});
it('lets a read-only agent override inferred modes, without overriding explicit skill IDs',async()=>{
 const r=await call('project_read',{intent:'광고',production_modes:['streamer']});
 expect(r.brief.strategy.modes).toEqual(['streamer']);
 expect(r.brief.skills.slice(0,3).map(s=>s.id)).toEqual(['analysis','channel','planning']);
 expect(r.brief.lessons).not.toContainEqual(lessons[2]);
 const b=await call('skills_resolve',{intent:'생성형 영화',ids:['camera']});
 expect(b.skills.map(s=>s.id)).toEqual(['camera']);
 expect(b.strategy.modes).toEqual(['film']);
});
it('keeps role boundaries and disabled skills, including mixed briefs',()=>{
 const plan=strategy('스트리머 예능 쇼츠');
 expect(plan.modes).toEqual(['streamer','entertainment','short']);
 const skills=composeSkills({project:{rules:{reaction:{enabled:false}}}},{role:'editor',intent:'스트리머'},plan);
 expect(skills.every(s=>s.role==='editor'&&s.id!=='reaction')).toBe(true);
 expect(skills.map(s=>s.id)).toContain('dialogue');
 expect(strategy('검수',undefined,'다큐멘터리').modes).toEqual(['documentary']);
 expect(strategy('make a short change').modes).toEqual([]);
 expect(strategy('광고 말고 다큐로',undefined,'광고').modes).toEqual(['documentary']);
 expect(strategy('광고 제외',undefined,'광고').modes).toEqual([]);
 expect(strategy('음악에 맞춘 뮤직비디오',[]).modes).toEqual([]);
 expect(relevantLessons(lessons,strategy('검수'))).toEqual([lessons[1],lessons[3]]);
});
