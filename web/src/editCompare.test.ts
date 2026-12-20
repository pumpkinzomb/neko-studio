import {it,expect} from 'vitest';
import {compareEdits,combineEdits,stable} from './editCompare';
import type {Draft} from './manualModel';
const draft=():Draft=>({version:1,heading:'',clips:['a','b'].map(id=>({id,name:id,path:'uploads/a.mp4',startMs:0,durationMs:1000,fit:true,focusX:.5,cues:[{text:'line',startMs:0,endMs:700,point:{x:.5,y:.8}}]}))});
it('pairs by clip ID and auto-selects only independent changes',()=>{
 const a=draft(),b=draft();
 a.clips[0].cues[0].point!.y=.77;b.clips[0].cues[0].text='new';b.clips.reverse();
 const diff=compareEdits(a,b,draft());
 expect(diff).toHaveLength(3);
 expect(combineEdits(a,b,diff,{}).clips[1].cues[0]).toMatchObject({text:'new',point:{y:.77}});
 expect(a.clips[0].cues[0].text).toBe('line');
});
it('does not guess when baseline is missing or both sides changed',()=>{
 const a=draft(),b=draft();a.clips[0].cues[0].point!.y=.778;b.clips[0].cues[0].point!.y=.79583;
 for(const base of [undefined,draft()]){
  const changes=compareEdits(a,b,base);
  expect(changes).toHaveLength(1);
  expect(changes[0]).toMatchObject({clip:'a',cue:0,field:'point',kind:'conflict'});
  expect(()=>combineEdits(a,b,changes,{})).toThrow();
  expect(combineEdits(a,b,changes,{[changes[0].id]:'remote'})).toEqual(b);
 }
});
it('preserves inserts and detects delete versus edit conflicts',()=>{
 const a=draft(),b=draft();a.clips.splice(1,0,{...a.clips[0],id:'new'});b.clips.shift();
 expect(combineEdits(a,b,compareEdits(a,b,draft()),{}).clips.map(c=>c.id)).toEqual(['new','b']);
 a.clips[0].name='revised';
 expect(()=>combineEdits(a,b,compareEdits(a,b,draft()),{})).toThrow();
 expect(stable({a:1,b:2})).toBe(stable({b:2,a:1}));
});
