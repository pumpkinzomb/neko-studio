import {it,expect} from 'vitest';
import {EditHistory,historyShortcut} from './editHistory';
it('groups pointer moves, restores selection and playhead, then branches',()=>{
 const h=new EditHistory<{x:number;index:number;time:number}>();
 const drag=Symbol(),first={x:1,index:1,time:420},last={x:80,index:2,time:880};
 h.push(first,drag);h.push({...first,x:50},drag);
 expect(h.restore('undo',last,s=>{expect(s).toEqual(first);return true})).toBe(true);
 expect(h.canUndo()).toBe(false);
 expect(h.restore('redo',first,s=>{expect(s).toEqual(last);return true})).toBe(true);
 h.restore('undo',last,()=>true);h.push(first,Symbol());expect(h.canRedo()).toBe(false);
});
it('does not consume edits on failed persistence; bounds history by gesture',()=>{
 const h=new EditHistory<number>(2);
 h.push(1);h.push(2);h.push(3);
 expect(h.restore('undo',4,()=>false)).toBe(false);
 expect(h.canRedo()).toBe(false);
 const seen:number[]=[];
 for(let i=4;i>1;i--)h.restore('undo',i,x=>{seen.push(x);return true});
 expect(seen).toEqual([3,2]);
});
it('supports physical Z in Korean layout, respects IME and native shortcuts',()=>{
 const e={code:'KeyZ',ctrlKey:false,metaKey:true,shiftKey:false,altKey:false,isComposing:false,defaultPrevented:false};
 expect(historyShortcut(e)).toBe('undo');
 expect(historyShortcut({...e,shiftKey:true})).toBe('redo');
 expect(historyShortcut({...e,ctrlKey:true,metaKey:false,code:'KeyY'})).toBe('redo');
 for(const flags of [{isComposing:true},{defaultPrevented:true},{altKey:true},{metaKey:false}])
   expect(historyShortcut({...e,...flags})).toBeUndefined();
});
