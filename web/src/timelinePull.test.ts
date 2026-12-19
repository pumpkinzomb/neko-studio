import {it,expect} from 'vitest';
import {canPull} from './timelinePull';
it('only replaces a confirmed, unchanged draft with a newer edit',()=>{
 expect(canPull(1,2,'a','a','a')).toBe(true);
 for(const rev of [undefined,0,2,3])expect(canPull(rev,2,'a','a','a')).toBe(false);
 expect(canPull(1,2,'a','b','a')).toBe(false);
 expect(canPull(1,2,'a','a','b')).toBe(false);
 expect(canPull(1,2,'a','a',null)).toBe(false);
});
