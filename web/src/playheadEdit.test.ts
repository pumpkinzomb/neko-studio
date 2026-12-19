import {expect,it} from 'vitest';
import {arrangement,type Draft} from './manualModel';
import {canSplitAt,cutBoundaries,splitAtPlayhead,trimAtPlayhead,MAX_CLIPS} from './playheadEdit';

const clip=(id:string,durationMs=4000,startMs=1000)=>({id,name:id,path:'uploads/a.mp4',startMs,durationMs,fit:true,focusX:.5,cues:[]});
const draft:Draft={version:1,heading:'',clips:[clip('a'),clip('b'),clip('c',3000,0)]};

it('lists cut boundaries on output time, including transitions',()=>{
 expect(cutBoundaries(draft)).toEqual([0,4000,8000,11000]);
 const d:Draft={...draft,clips:[{...draft.clips[0],join:{to:'b',type:'dissolve',durationMs:500}},...draft.clips.slice(1)]};
 expect(cutBoundaries(d,12000)).toEqual([0,3500,7500,10500,12000]);
});

it('splits with the Split button rule',()=>{
 expect(canSplitAt(draft,0,50)).toBe(false);
 expect(canSplitAt(draft,0,3950)).toBe(false);
 const next=splitAtPlayhead(draft,0,1500)!;
 expect(next.clips.map(c=>[c.startMs,c.durationMs])).toEqual([[1000,1500],[2500,2500],[1000,4000],[0,3000]]);
 expect(next.clips[0].id).toBe('a');
 expect(arrangement(next.clips).total).toBe(arrangement(draft.clips).total);
 expect(draft.clips).toHaveLength(3); // input untouched
 const d:Draft={...draft,clips:[{...draft.clips[0],join:{to:'b',type:'dissolve',durationMs:600}},...draft.clips.slice(1)]};
 expect(canSplitAt(d,1,1100)).toBe(false); // inside the incoming transition handle
 expect(canSplitAt(d,1,1300)).toBe(true);
 // The timeline cap, shared with MCP clip_split and device renders: past the old 40, stops at MAX_CLIPS.
 expect(canSplitAt({...draft,clips:Array.from({length:41},(_,i)=>clip('x'+i))},0,2000)).toBe(true);
 const full:Draft={...draft,clips:Array.from({length:MAX_CLIPS},(_,i)=>clip('x'+i))};
 expect(MAX_CLIPS).toBe(5000);
 expect(canSplitAt(full,0,2000)).toBe(false);
 expect(splitAtPlayhead(full,0,2000)).toBeUndefined();
});

it('I trims the selected scene start to the playhead and ripples later scenes',()=>{
 const r=trimAtPlayhead(draft,1,'in',5000,30)!;
 expect(r.draft.clips[1]).toMatchObject({id:'b',startMs:2000,durationMs:3000});
 expect(arrangement(r.draft.clips).starts).toEqual([0,4000,7000]);
});

it('O trims the end and respects minimum length and source start',()=>{
 const r=trimAtPlayhead(draft,0,'out',2500,30)!;
 expect(r.draft.clips[0].durationMs).toBe(2500);
 expect(trimAtPlayhead(draft,0,'out',0,30)!.draft.clips[0].durationMs).toBe(100);
 // A scene already at the file start cannot extend earlier; others stop at 0.
 expect(trimAtPlayhead(draft,2,'in',7000,30)).toBeUndefined();
 expect(trimAtPlayhead(draft,1,'in',0,30)!.draft.clips[1].startMs).toBe(0);
 expect(trimAtPlayhead(draft,9,'in',0,30)).toBeUndefined();
});
