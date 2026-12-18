import {it,expect} from 'vitest';
import {directionBrief,initialDirection,recommend,reviewRule} from './creativeDirection';
import {shortIdea} from './shortFocus';
import {plannedHook} from './shortStrategy';
it.each([
 ['리센느 With 안무 비교','original'],['리센느 챌린지에 내레이션 추가','intro'],
 ['런닝맨 예능 반응','bridge'],['블랙홀의 원리','lead'],['공포 단편','original'],
 ['블랙홀 해설 없이','original'],['comedy without narration','original'],
 ['무대사 과학 다큐','original'],['science with intro only narration','intro'],
 ['예능 내레이션 중심','lead'],
])('%s',(idea,voice)=>expect(recommend(idea,'','ko').voice).toBe(voice));
it('does not treat news mentions as a user instruction',()=>{
 expect(recommend('과학 다큐\n기획 후보: 예능','', 'ko').voice).toBe('lead');
});
it('preserves explicit choice, hook and reference across languages',()=>{
 const brief=directionBrief('안무','beauty',{mode:'partner',voice:'bridge',notes:'원본'},'en');
 const saved=shortIdea('안무\n'+brief,'beauty','en');
 expect(brief).toContain('원본');expect(plannedHook(saved)).toBe('beauty');
 expect(reviewRule(saved,'ko')).toContain('대사');
});
it('keeps blank input empty and manual and auto distinct',()=>{
 expect(directionBrief(' ','',initialDirection,'en')).toBe('');
 expect(directionBrief('show','',{mode:'manual',voice:'intro',notes:''},'en')).toContain('manual:intro');
 expect(directionBrief('show','',{mode:'manual',voice:'',notes:''},'en')).toContain('manual:manual');
 expect(directionBrief('show','',{mode:'auto',voice:'intro',notes:''},'en')).toContain('auto:auto');
});
