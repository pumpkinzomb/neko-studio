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
