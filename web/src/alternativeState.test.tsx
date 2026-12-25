import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {SceneStrip} from './EditAlternatives';
import {scenePlan,sceneTones,type Comparison,type RenderCheck} from './alternativeState';

const check=(over:Partial<RenderCheck>)=>({id:'r',name:'cut-a.mp4',revision:2,verdict:'fail',identity:'unverified',current:true,createdAt:'',channels:{},
 scenes:[{clip:'c',mismatch:['captions'],unverified:[]},{clip:'d',mismatch:[],unverified:['audio']}],...over}) as RenderCheck;
const view=(renders:RenderCheck[]):Comparison=>({revision:2,review_revision:1,pairs:[],viewers:[],intent:null,available:{render_check:true},renders,
 variants:[{id:'v',label:'Tight',revision:1,state:'stale',affected_clips:['a','b'],conflicts:['b']}]});
const ids=['a','b','c','d'];
it('marks only scenes the current evidence speaks about',()=>{
 expect(sceneTones(ids,view([check({})]))).toEqual(['none','none','mismatch','unverified']);
 // An older cut's result must not colour the current one, nor another alternative.
 expect(sceneTones(ids,view([check({current:false})]))).toEqual(['none','none','none','none']);
 expect(sceneTones(ids,view([check({})]),'v')).toEqual(['affected','conflict','none','none']);
 expect(sceneTones(ids,view([check({current:false,variant_id:'v'})]),'v')).toEqual(['affected','conflict','mismatch','unverified']);
});
it('names the state of each scene in text, not colour alone',()=>{
 const clips=ids.map(id=>({id,name:id,path:'uploads/a.mp4',fit:true,focusX:.5,startMs:0,durationMs:1000,cues:[]}));
 const html=renderToStaticMarkup(<SceneStrip clips={clips} view={view([])} chosen="v" index={0} ko pick={()=>{}}/>);
 expect(html).toContain('aria-label="#2 b · 충돌"');
 expect(html).toContain('변경 영향 1');
});
it('locks a quick alternative to its own scene',()=>{
 expect(scenePlan(3,'b','clip_trim',1.25)).toEqual({revision:3,only_clips:['b'],steps:[{id:'edit',operation:'clip_trim',clip_id:'b',duration_ms:1250}]});
});
