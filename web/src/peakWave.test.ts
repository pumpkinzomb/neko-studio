import {expect,it} from 'vitest';
import {peakWave,sourcePeak,peakGain} from './musicMap';
import {makeJob,type Draft} from './manualModel';

it('draws red tips outside the waveform only on the overloaded side',()=>{
 const w=Float32Array.from([-.2,1.1,-1.25,.2,-1,1]);
 const {tips,body,near}=peakWave(w,0,.03,3,100,false);
 expect(tips).toBe('M0 10V4.5M1 56V65.0');
 expect(body).toContain('M0 16.7V');
 expect(near).toContain('M0 16.7V10.0');
 expect(peakWave(w,0,.03,3,50,false).near).toBe('');
 expect(peakWave(w,0,.03,3,70,false).tips).toBe('');
 expect(peakWave(w,0,.03,3,150,true).tips).toBe('');
 expect(peakWave(w,.02,.01,1,100,false).tips).toBe('');
 expect(peakWave(w,.02,.01,1,110,false).tips).toContain('M0 56V');
});
it('targets the selected window, not the loudest part outside it',()=>{
 const wave=Float32Array.from([-2,.4,-1.25,.8,-.4,.2]);
 const peak=sourcePeak(wave,.01,.01);
 expect(peak).toBe(1.25);
 const gain=peakGain(peak,-1)!;
 expect(gain).toBe(71);
 expect(peak*gain/100).toBeLessThanOrEqual(10**(-1/20));
 expect(peakWave(wave,.01,.01,1,gain,false).tips).toBe('');
 expect(peakGain(0,-1)).toBeNull();
 expect(peakGain(.25,-1)).toBe(100);
});
it('keeps normalization opt-in, independent of loudness and non-destructive',()=>{
 const d:Draft={version:1,heading:'',clips:[{name:'v',path:'uploads/v.mp4',id:'c',startMs:0,durationMs:1000,fit:true,focusX:.5,cues:[],gain:78}]};
 expect(makeJob('p',d,'none').look.peakNormalize).toBeUndefined();
 const job=makeJob('p',{...d,peakNormalize:true},'none');
 expect(job.look.peakNormalize).toBe(true);
 expect(job.normalize).toBe(false);
 expect(job.shots[0].gain).toBe(78);
});
