import {expect,it} from 'vitest';
import {renderLookProblem} from '../render-look.mjs';
// @ts-expect-error untyped server module; the job must also pass the route's timing and path rules.
import {validateCut} from '../cut-route.mjs';
import {makeJob,platforms,type Draft,type Target} from './manualModel';

// The account server refuses PC render jobs with render-look.mjs; every job the editor builds must pass.
const clip=(id:string,extra={})=>({id,name:id,path:'uploads/'+id+'.mp4',startMs:0,durationMs:3000,fit:true,focusX:.5,
 cues:[{text:'안녕',startMs:0,endMs:1200,direction:{look:'emphasis' as const,placement:'middle' as const},typography:{face:'serif' as const}}],...extra});
const base:Draft={version:1,heading:'제목\n둘째 줄',headingPoint:{x:.5,y:.2},clips:[
 clip('a',{rate:.25,pan:{x:.3,y:.6},fx:[{kind:'badge',label:'NEW',at:0,duration:800,position:'top'},{kind:'image',path:'uploads/s.png',at:100,duration:500,position:'center'},{kind:'pop',at:0,duration:100}]}),
 clip('b',{credit:'작가',join:{type:'dissolve',durationMs:400,to:'c'}}),clip('c')],
 overlays:[{lane:2,path:'uploads/song.m4a',at:0,duration:2000,sourceMs:0,opacity:100,size:100,x:50,y:50}]};
const wire=(v:unknown)=>JSON.parse(JSON.stringify(v));
it('accepts every editor job, for every template and story layout',()=>{
 for(const storyLayout of [undefined,'mint','comic'] as const)
  for(const target of Object.keys(platforms) as Target[]){
   const job=wire(makeJob('p1',{...base,storyLayout,endingTitle:storyLayout?'끝':undefined},target,undefined,16/9));
   expect(validateCut(job,'mixed')).toBe(true);
   expect(renderLookProblem(job)).toBeNull();
  }
});
it('passes crop and frame on to the renderer, and names a broken one',()=>{
 const look={crop:{x:10,y:0,w:50,h:80},frame:{width:3,color:'#ffffff'}};
 const job=wire(makeJob('p1',{...base,overlays:[...base.overlays!,{lane:3,path:'uploads/s.png',at:0,duration:900,sourceMs:0,opacity:100,size:40,x:50,y:50,...look}]},'shorts'));
 const layer=job.look.layers.find((v:{kind:string})=>v.kind==='picture');
 expect(layer).toMatchObject(look);
 expect(renderLookProblem(job)).toBeNull();
 layer.crop.w=95;
 expect(renderLookProblem(job)).toBe('look.layers.crop');
});
it('names the field the PC renderer could not read',()=>{
 const job=wire(makeJob('p1',base,'shorts'));
 delete job.look.safe;
 expect(renderLookProblem(job)).toBe('look.safe');
});
