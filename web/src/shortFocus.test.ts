import {it,expect} from 'vitest';
import {hooks,shortIdea,type Hook} from './shortFocus';
it('keeps ordinary planning and blank input unchanged',()=>{
  expect(shortIdea('original','','ko')).toBe('original');
  expect(shortIdea('','beauty','en')).toBe('');
});
it('uses a distinct 9:16 direction per topic and keeps the author text',()=>{
  for(const locale of ['ko','en'] as const){
    const briefs=(Object.keys(hooks) as Hook[]).map(k=>shortIdea('장면',k,locale));
    expect(new Set(briefs).size).toBe(4);
    expect(briefs.every(b=>b.startsWith('장면\n')&&b.includes('9:16'))).toBe(true);
  }
});

import {plannedHook,preflight} from './shortStrategy';
it('recovers the same intent from either language without guessing from the subject',()=>{
  for(const k of Object.keys(hooks) as Hook[])for(const locale of ['ko','en'] as const)
    expect(plannedHook(shortIdea('Music',k,locale))).toBe(k);
  expect(plannedHook('Music')).toBe('');
  expect(plannedHook('[short:constructor]')).toBe('');
});
it('flags overlap only after the transition, missing media and flashes',()=>{
  const rows=[{id:'1',durationMs:2000,source:{},cues:[{text:'a',startMs:1000,endMs:2000}]},
    {id:'2',durationMs:2000,cues:[{text:'b',startMs:100,endMs:400}]}];
  expect(preflight(rows,[0],'en').issues).toHaveLength(2);
  const result=preflight(rows,[300],'ko');
  expect(result.durationMs).toBe(3700);
  expect(result.issues).toContain('#2 · 전환 반영 후 자막 겹침');
});
