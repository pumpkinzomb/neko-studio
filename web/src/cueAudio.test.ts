import {expect,it,vi} from 'vitest';
import {cuePlayer} from './cueAudio';

function fixture(){
 const oscillator=()=>({frequency:{value:0},connect:(g:unknown)=>g,start:vi.fn(),stop:vi.fn()});
 const gain=()=>({gain:{value:0,setValueAtTime:vi.fn(),linearRampToValueAtTime:vi.fn()},connect:vi.fn(),disconnect:vi.fn()});
 const ctx={currentTime:1,state:'running',createOscillator:vi.fn(oscillator),createGain:vi.fn(gain)};
 const player=cuePlayer([{kind:'pop',at:0,duration:350},{kind:'bell',at:500,duration:350}],ctx as unknown as AudioContext);
 return {ctx,...player};
}
it('matches render tones, fade and duration once per crossing and stops on pause',()=>{
 const {ctx,tick,stop}=fixture();
 tick(0,.5,1);tick(10,.5,1);
 expect(ctx.createOscillator).toHaveBeenCalledTimes(1);
 const pop=ctx.createOscillator.mock.results[0].value;
 expect(pop.frequency.value).toBe(480);
 expect(pop.stop).toHaveBeenCalledWith(1.105);
 expect(ctx.createGain.mock.results[1].value.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0,1.105);
 tick(500,.5,1);
 const bell=ctx.createOscillator.mock.results[1].value;
 expect(bell.frequency.value).toBe(1318);
 expect(bell.stop).toHaveBeenCalledWith(1.35);
 tick(510,0,1);
 expect(ctx.createGain.mock.results[0].value.gain.value).toBe(0);
 stop();expect(bell.stop).toHaveBeenLastCalledWith();
});
it('skips stale and muted cues, replays on rewind, and shortens late starts at shuttle speed',()=>{
 const {ctx,tick}=fixture();
 tick(200,1,1);tick(500,0,1);tick(501,1,1);
 expect(ctx.createOscillator).not.toHaveBeenCalled();
 tick(0,1,1);tick(550,1,2);
 expect(ctx.createOscillator).toHaveBeenCalledTimes(2);
 expect(ctx.createOscillator.mock.results[1].value.stop).toHaveBeenCalledWith(1.15);
});
