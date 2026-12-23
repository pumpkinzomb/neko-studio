import {PlanningBrief} from './PlanningBrief';
import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ProjectOverview,sceneStops,overviewVideo} from './ProjectOverview';
import type {Artifact} from './types';
import type {Draft} from './manualModel';

const draft:Draft={version:1,heading:'',clips:[{id:'one',name:'intro',path:'uploads/a.mp4',startMs:0,durationMs:2000,fit:false,focusX:.5,cues:[]}]};
const file=(path:string,size:number,updatedAt:string):Artifact=>({path,size,updatedAt,name:path,kind:'video',url:'/'+path});
const render=(files:Artifact[],model=draft,brief?:import('./productionReview').Brief)=>renderToStaticMarkup(<ProjectOverview actions={{brief,projectId:'p1',open:()=>{},report:()=>{}}}
 files={files} draft={model} starts={[0]} total={2000} jump={()=>{}} clock={String} pause={()=>{}}
 ready rail={<span>clip rail</span>}><div>live timeline</div></ProjectOverview>);

it('shows the actual edit for an MCP project with no render, never a raw upload',()=>{
 const html=render([file('uploads/source.mp4',10,'2026')]);
 expect(html).toContain('<div><div>live timeline</div></div>');
 expect(html).not.toContain('<video');
 expect(html).toContain('clip rail');
 expect(html).not.toContain('overview-nav');
 expect(render([file('uploads/a.mp4',10,'2025')],{...draft,clips:[]})).toBe('');
});
it('surfaces planned scenes before editing without pretending a source is a cut',()=>{
 const plan={title:'Test plan',goal:'Goal',scenes:[{id:'s1',seconds:10,intent:'Find the exit'}]};
 const html=render([],{...draft,clips:[]},plan);
 expect(html).toContain('Find the exit');
 expect(html).not.toContain('accept="video/*"');
 expect(html).not.toContain('<video');
 expect(render([],draft,plan)).not.toContain('Find the exit');
});
it('uses the same brief for empty artifact views without claiming production files',()=>{
 const plan={title:'Test plan',goal:'Goal',scenes:[{id:'s1',seconds:10,intent:'First scene'},{id:'s2',seconds:12,intent:'Last scene'}]};
 for(const tab of ['story','storyboard','graph','files'] as const){
  const html=renderToStaticMarkup(<PlanningBrief plan={plan} tab={tab}/>);
  expect(html).toContain('Test plan');
  if(tab==='files')expect(html).toContain('download="scene-plan.json"');
  else expect(html).toContain('Goal');
  if(tab==='storyboard'||tab==='graph')expect(html).toMatch(/First scene.*Last scene/);
 }
});
it('never substitutes raw media for an edit',()=>{
 const html=render([file('uploads/raw.mp4',10,'2026')],{...draft,clips:[]},{title:'Plan',goal:'Test',scenes:[{id:'s',seconds:5,intent:'Opening'}]});
 expect(html).toContain('Opening');
 expect(html).not.toMatch(/<video|<select|raw\.mp4/);
});
it('selects the newest nonempty export and keeps the timeline distinct',()=>{
 const files=[file('exports/cut-old.mp4',4,'2024'),file('exports/cut-new.mp4',5,'2025'),file('exports/cut-empty.mp4',0,'2026')];
 expect(overviewVideo(files)).toBe(files[1]);
 expect(render(files,{...draft,clips:[]})).toContain('src="/exports/cut-new.mp4"');
});
it('orders valid markers without changing the edit and falls back to clip order',()=>{
 expect(sceneStops(draft,[0],2000)).toEqual([{at:0,label:'intro'}]);
 const markers=[2010,1200,0].map(at=>({at,id:String(at),label:'chapter',color:0}));
 expect(sceneStops({...draft,markers},[0],2000).map(m=>m.at)).toEqual([0,1200]);
 expect(markers[0].at).toBe(2010);
});
