import {describe,expect,it} from 'vitest';
import {DRAG_THRESHOLD_PX,TOUCH_SLOP_PX,autoScrollSpeed,dragState,gapAt,gapPosition,isNoop,moveItem,targetIndex} from './reorder';

// Three clips on a timeline lane: [0,100] [100,250] [250,300].
const items=[{start:0,end:100},{start:100,end:250},{start:250,end:300}];
// ManualEditor.move, verbatim, as the reference for commit semantics.
const editorMove=<T,>(list:T[],a:number,b:number)=>{const x=list.slice();x.splice(b,0,...x.splice(a,1));return x};

describe('drop gap and target',()=>{
 it('drops before an item until the pointer passes its midpoint',()=>{
   expect(gapAt(-20,items)).toBe(0);
   expect(gapAt(49,items)).toBe(0);
   expect(gapAt(51,items)).toBe(1);
   expect(gapAt(176,items)).toBe(2);
   expect(gapAt(290,items)).toBe(3);
   expect(gapAt(900,items)).toBe(3);
 });
 it('maps gaps to final indices, with the gaps around the source as no-ops',()=>{
   expect(targetIndex(0,3)).toBe(2);
   expect(targetIndex(2,0)).toBe(0);
   expect(targetIndex(1,3)).toBe(2);
   expect(isNoop(1,1)).toBe(true);
   expect(isNoop(1,2)).toBe(true);
   expect(isNoop(1,0)).toBe(false);
   expect(isNoop(1,3)).toBe(false);
 });
 it('commits exactly like ManualEditor.move (the clip_move semantics) for every drag',()=>{
   const clips=['a','b','c','d'];
   for(let from=0;from<clips.length;from++)for(let gap=0;gap<=clips.length;gap++){
     const to=targetIndex(from,gap);
     expect(moveItem(clips,from,to)).toEqual(editorMove(clips,from,to));
   }
   expect(moveItem(clips,0,3)).toEqual(['b','c','d','a']);
   expect(moveItem(clips,3,0)).toEqual(['d','a','b','c']);
   expect(moveItem(clips,1,1)).toEqual(clips);
   expect(clips).toEqual(['a','b','c','d']);
 });
 it('draws the drop line at the edges and between neighbours',()=>{
   expect(gapPosition(0,items)).toBe(0);
   expect(gapPosition(1,items)).toBe(100);
   expect(gapPosition(3,items)).toBe(300);
   expect(gapPosition(1,[{start:0,end:90},{start:110,end:200}])).toBe(100);
   expect(gapPosition(0,[])).toBe(0);
 });
});

describe('click vs drag',()=>{
 it('mouse, trackpad and pen drag only past the threshold, so a click still selects',()=>{
   expect(dragState('mouse',DRAG_THRESHOLD_PX-1,0,false)).toBe('wait');
   expect(dragState('mouse',DRAG_THRESHOLD_PX,0,false)).toBe('drag');
   expect(dragState('pen',0,3,false)).toBe('wait');
   expect(dragState('pen',3,3,false)).toBe('drag');
 });
 it('touch waits for the long press; moving first is a scroll',()=>{
   expect(dragState('touch',30,0,false)).toBe('cancel');
   expect(dragState('touch',TOUCH_SLOP_PX-1,0,false)).toBe('wait');
   expect(dragState('touch',0,0,true)).toBe('drag');
   expect(dragState('touch',60,0,true)).toBe('drag');
 });
});

describe('auto-scroll',()=>{
 it('scrolls toward the near edge, faster closer to it, and not in the middle',()=>{
   expect(autoScrollSpeed(500,0,1000)).toBe(0);
   expect(autoScrollSpeed(30,0,1000)).toBeLessThan(0);
   expect(autoScrollSpeed(0,0,1000)).toBe(-18);
   expect(autoScrollSpeed(-50,0,1000)).toBe(-18);
   expect(autoScrollSpeed(990,0,1000)).toBeGreaterThan(autoScrollSpeed(970,0,1000));
   expect(autoScrollSpeed(1000,0,1000)).toBe(18);
 });
 it('shrinks the edge zone on a narrow scroller so the middle still holds',()=>{
   expect(autoScrollSpeed(50,0,100)).toBe(0);
   expect(autoScrollSpeed(2,0,100)).toBeLessThan(0);
 });
});
