import {PlanningBrief} from './PlanningBrief';
import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ProjectOverview,sceneStops,overviewVideo} from './ProjectOverview';
import type {Artifact} from './types';
import type {Draft} from './manualModel';

const draft:Draft={version:1,heading:'',clips:[{id:'one',name:'intro',path:'uploads/a.mp4',startMs:0,durationMs:2000,fit:false,focusX:.5,cues:[]}]};
const file=(path:string,size:number,updatedAt:string):Artifact=>({path,size,updatedAt,name:path,kind:'video',url:'/'+path});
const render=(files:Artifact[],model=draft,brief?:import('./productionReview').Brief,sources:Artifact[]=[])=>renderToStaticMarkup(<ProjectOverview sources={sources} actions={{brief,projectId:'p1',open:()=>{},report:()=>{}}}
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
 expect(html).toContain('accept="video/*"');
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
it('previews a single linked local source before any edit, never guessing between multiple files',()=>{
 const source={...file('local/a.mp4',10,'2026'),url:'blob:verified'};
 const empty={...draft,clips:[]};
 expect(render([],empty,undefined,[source])).toContain('src="blob:verified"');
 const many=render([],empty,undefined,[source,file('local/b.mp4',20,'2026')]);
 expect(many).toContain('<select');
 expect(many).not.toContain('<video');
 expect(render([],draft,undefined,[source])).not.toContain('blob:verified');
 expect(render([file('exports/cut.mp4',10,'2026')],empty,undefined,[source])).not.toContain('blob:verified');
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
