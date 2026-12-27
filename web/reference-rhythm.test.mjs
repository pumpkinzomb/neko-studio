import {it,expect} from 'vitest';
import {measureFrames,shortlist,inspectCandidate} from './reference-rhythm.mjs';
import {createPlanningSearch,researchRecord} from './planning-research.mjs';

const frames=levels=>Buffer.concat(levels.map(level=>Buffer.alloc(96*54,level)));
const solid=(level,n)=>Array(n).fill(level);
it('measures cuts and section timing without interpreting a flash as two cuts',()=>{
 const a=measureFrames(frames([...solid(10,8),...solid(180,16),...solid(80,24)]));
 expect(a.cuts).toBe(2);expect(a.firstCuts).toEqual([1,3]);expect(a.medianShotSeconds).toBe(2);
 expect(a.sections.map(s=>s.cuts)).toEqual([1,1,0]);
 expect(measureFrames(frames([...solid(20,9),240,...solid(20,10)])).cuts).toBe(0);
 expect(measureFrames(frames(Array.from({length:64},(_,i)=>i*3))).cuts).toBe(0);
});
const row=(title,n)=>({id:'v'+String(n).padStart(10,'0'),title,channel:'channel'+n,excerpt:''});
it('takes one to three relevant examples without padding, never measures technique videos',async()=>{
 for(const n of [0,1,2,3,7]){
   const calls=[];
   const search=async()=>[200,{items:[row('unrelated',0),...Array.from({length:n},(_,j)=>row('게임 하이라이트',j+1))]}];
   const technique=async()=>[200,{items:[row('게임 하이라이트 설명',90)]}];
   const run=createPlanningSearch(search,Date.now,technique,async id=>{
     calls.push(id);
     if(id.endsWith('2'))throw Error('unavailable');
     return measureFrames(frames(solid(80,24)));
   });
   const result=await run('게임','');
   expect(calls).toHaveLength(Math.min(n,3));expect(calls).not.toContain(row('',90).id);
   expect(result.measured).toBe(Math.min(n,3)-(n>=2?1:0));
   const saved=researchRecord({public_research:result});
   expect(saved.references.filter(r=>r.rhythm)).toHaveLength(Math.min(n,3));
   await run('게임','');expect(calls).toHaveLength(Math.min(n,3));
 }
});
it('ranks title and description evidence, rejects non-video ids before I/O',async()=>{
 const pool=['무관','공포','공포 게임 리액션'].map(title=>({title,purpose:'comparable_search'}));
 expect(shortlist(pool,'공포 게임 리액션')).toEqual([pool[2]]);
 expect((await inspectCandidate('https://example.org')).reason).toBe('invalid_id');
});
