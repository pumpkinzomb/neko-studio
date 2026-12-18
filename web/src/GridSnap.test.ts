import {it,expect} from 'vitest';
import {snapAxis} from './GridSnap';
it('only catches nearby guides and releases on bypass',()=>{
 expect(snapAxis(.509,400,true)).toBe(.5);
 expect(snapAxis(.208,300,true)).toBe(.208);
 expect(snapAxis(.216,300,true)).toBe(.216);
 expect(snapAxis(.509,400,false)).toBe(.509);
});
it('uses only nearby lower layer centers, preferring the closest',()=>{
 expect(snapAxis(.352,400,true,[.35,.36])).toBe(.35);
 expect(snapAxis(.356,400,true,[.35,.36])).toBe(.36);
 expect(snapAxis(.352,400,false,[.35])).toBe(.352);
 expect(snapAxis(.365,400,true,[.35])).toBe(.365);
});
