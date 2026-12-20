import {it,expect} from 'vitest'
import {mainAccents,wavePath,checkCues,analyze,near,mixLevel,addCue,type Cue} from './musicMap'
it('returns no tempo for silence',()=>expect(analyze(new Float32Array(160000),16000).bpm).toBeNull())
it('finds transients and a steady pulse without shifting edit points',()=>{
 const a=new Float32Array(16000*16)
 for(let t=1600;t<a.length;t+=8000)for(let j=0;j<350;j++)a[t+j]=Math.sin(j*.1)*Math.exp(-j/70)
 const m=analyze(a,16000)
 expect(m.bpm).toBeCloseTo(120,0);expect(near(m,2.09)?.time).toBeCloseTo(2.1,1);expect(near(m,2.35,.05)).toBeUndefined()
})
it('ducks only the selected dialogue intervals and fades at the boundaries',()=>{
 const q:Cue[]=[{time:1,kind:'in'},{time:3,kind:'talk'},{time:4,kind:'resume'},{time:7,kind:'out'}]
 expect([0,2,3.5,5,8].map(x=>mixLevel(x,q,10))).toEqual([0,1,.24,1,0])
 expect(mixLevel(2.9,q,10)).toBeLessThan(1);expect(mixLevel(4.2,q,10)).toBeGreaterThan(.24)
 expect(addCue(q,{time:2,kind:'in'})).toHaveLength(4)
})
it('keeps separate hits, replaces duplicate markers and sorts chronologically',()=>{
 const q=addCue([{time:3,kind:'hit'},{time:1,kind:'hit'}],{time:1.01,kind:'hit'})
 expect(q.map(c=>c.time)).toEqual([1.01,3])
})
it('places silence before a delayed track and preserves positive and negative peaks',()=>{
 const wave=new Float32Array(200);wave[0]=-.5;wave[1]=1
 expect(wavePath(wave,-1,2,2)).toBe('M1 3.0V46.5')
})
it('keeps a sparse set of strong accents',()=>{
 const m=analyze(new Float32Array(16000),16000)
 m.hits=[{time:.1,power:.25},{time:.3,power:.7},{time:2,power:.08}]
 expect(mainAccents(m)).toEqual([{time:.3,power:.7}])
})
it('flags reversed intervals and unpaired dialogue',()=>{
 expect(checkCues([{kind:'out',time:1},{kind:'in',time:2}])).toBe('range')
 expect(checkCues([{kind:'resume',time:2}])).toBe('order')
 expect(checkCues([{kind:'talk',time:2}])).toBe('open')
})
it('agrees with the Rust tempo search on a 120 BPM sample',async()=>{
 const {readFileSync}=await import('node:fs');
 const {rustTempo}=await import('./tempo');
 const engine=await rustTempo(new Uint8Array(readFileSync('src/tempo.wasm')).buffer);
 const samples=new Float32Array(16000*16);
 for(let t=1600;t<samples.length;t+=8000)for(let j=0;j<350;j++)samples[t+j]=Math.sin(j*.1)*Math.exp(-j/70);
 const ref=analyze(samples,16000),actual=analyze(samples,16000,engine);
 expect(actual.bpm).toBe(ref.bpm);
 expect(actual.confidence).toBeCloseTo(ref.confidence,10);
});
