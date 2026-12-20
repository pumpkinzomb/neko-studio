import {expect,it} from 'vitest';
import {peakWave} from './musicMap';
import {makeJob,type Draft} from './manualModel';

it('draws red tips outside the waveform only on the overloaded side',()=>{
 const w=Float32Array.from([-.2,1.1,-1.25,.2,-1,1]);
 const {tips,body}=peakWave(w,0,.03,3,100,false);
 expect(tips).toBe('M0 10V3.5M1 56V65.0');
 expect(body).toContain('M0 10.0V');
 expect(peakWave(w,0,.03,3,70,false).tips).toBe('');
 expect(peakWave(w,0,.03,3,150,true).tips).toBe('');
 expect(peakWave(w,.02,.01,1,100,false).tips).toBe('');
 expect(peakWave(w,.02,.01,1,110,false).tips).toContain('M0 56V');
});
it('keeps normalization opt-in, independent of loudness and non-destructive',()=>{
 const d:Draft={version:1,heading:'',clips:[{name:'v',path:'uploads/v.mp4',id:'c',startMs:0,durationMs:1000,fit:true,focusX:.5,cues:[],gain:78}]};
 expect(makeJob('p',d,'none').look.peakNormalize).toBeUndefined();
 const job=makeJob('p',{...d,peakNormalize:true},'none');
 expect(job.look.peakNormalize).toBe(true);
 expect(job.normalize).toBe(false);
 expect(job.shots[0].gain).toBe(78);
});
