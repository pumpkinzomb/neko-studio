import {expect,it} from 'vitest';
import {defaultOutput,parseOutput} from './outputSettings';
import {makeJob} from './manualModel';
it('uses the source short edge until a project has an explicit export preference',()=>{
 for(const [edge,res] of [[540,720],[720,720],[960,720],[1080,1080],[1440,1440],[2160,2160],[3000,2160]])
  expect(parseOutput(null,edge).resolution).toBe(res);
 expect(parseOutput('bad',720).resolution).toBe(720);
 expect(parseOutput(JSON.stringify(defaultOutput),720)).toEqual(defaultOutput);
});
it('falls back safely and sends the selected profile to the renderer',()=>{
 for(const raw of [null,'bad','{}','{"resolution":720,"fps":999,"quality":"high"}'])expect(parseOutput(raw)).toEqual(defaultOutput);
 const output=parseOutput('{"resolution":720,"fps":60,"quality":"high"}');
 const job=makeJob('p',{version:1,heading:'',clips:[{name:'A',id:'1',durationMs:1000,startMs:0,path:'uploads/a.mp4',fit:true,focusX:.5,cues:[]}]},'reels',output);
 expect(job.look.output).toEqual({resolution:720,fps:60,quality:'high'});
});
