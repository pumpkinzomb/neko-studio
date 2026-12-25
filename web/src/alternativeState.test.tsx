import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {KeptCuts,SceneStrip} from './EditAlternatives';
import {versionLabel} from './CompareCuts';
import {cutName,scenePlan,sceneTones,type Comparison,type RenderCheck,type CutComparison,type KeptCut} from './alternativeState';

const check=(over:Partial<RenderCheck>)=>({id:'r',name:'cut-a.mp4',revision:2,verdict:'fail',identity:'unverified',current:true,createdAt:'',channels:{},
 scenes:[{clip:'c',mismatch:['captions'],unverified:[]},{clip:'d',mismatch:[],unverified:['audio']}],...over}) as RenderCheck;
const view=(renders:RenderCheck[]):Comparison=>({cuts:[],revision:2,review_revision:1,pairs:[],viewers:[],intent:null,available:{render_check:true},renders,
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
it('shows a kept cut with what differs, and a state only on the open one',()=>{
 const side=(totalMs:number,clips:number,cues:number,needs_check:number,noted?:number)=>({totalMs,clips,captions:{cues,needs_check,...(noted?{noted}:{})},beats:[]});
 const numbers={a:side(390_000,10,190,37,1),b:side(186_000,6,0,0),footage:{shared_ms:186_000,only_a_ms:0,only_b_ms:0}} as unknown as CutComparison;
 const cuts=[{id:'k-1',label:'추격 먼저 버전',revision:1},{id:'k-2',label:'Open one',revision:4,current:true}] as KeptCut[];
 const show=(ko:boolean,more={})=>renderToStaticMarkup(<KeptCuts cuts={cuts} kept={{id:'k-1',numbers}} ko={ko} busy={false} open={()=>{}} send={()=>{}} {...more}/>);
 const ko=show(true);
 expect(ko).toContain('<dd>6:30 → 3:06</dd>');expect(ko).toContain('살펴볼 자막</dt><dd>36 → 0');
 expect(ko).toContain('겹치는 장면 186.0s');expect(ko).not.toMatch(/여기에만|0\.0s|따로 보관|컷/);
 expect(ko.match(/지금 편집 중/g)).toHaveLength(1);expect(ko).toContain('이 편집본 열기');
 expect(show(false)).toMatch(/Unsure<.*Shared footage 186\.0s.*Open this cut/);
 // Also without anything on the timeline to compare it with.
 expect(show(true,{kept:{id:'k-1'}})).toContain('이 편집본 열기');
});
it('names a version before its time',()=>{
 expect(versionLabel(2,'2026-12-25T01:00:00Z','추격 먼저 버전',true)).toMatch(/^v2 · 추격 먼저 버전 · 2026/);
 expect(versionLabel(1,'2026-12-25T01:00:00Z',undefined,true)).toMatch(/^v1 · 2026/);
});
it('names the edit somebody had before opening another cut in their language, and leaves given names alone',()=>{
 expect([cutName('Cut at r5',true),cutName('Cut at r5',false),cutName('Cut at r5 2',true)]).toEqual(['편집하던 편집본 · r5','Earlier edit · r5','편집하던 편집본 · r5 2']);
 for(const own of ['Cut at r5 final','My Cut at r5','추격 먼저 버전'])expect(cutName(own,true)).toBe(own);
 const card=renderToStaticMarkup(<KeptCuts cuts={[{id:'k-1',label:'Cut at r5',revision:1}] as KeptCut[]} ko busy={false} open={()=>{}} send={()=>{}}/>);
 expect(card).toContain('편집하던 편집본 · r5');expect(card).not.toContain('Cut at');
});
