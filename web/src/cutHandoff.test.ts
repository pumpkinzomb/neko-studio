import {expect,it,vi} from 'vitest';
import {waitForCutFrame,mediaTick,enterNext} from './cutHandoff';
it('does not carry a 48.07s outgoing timestamp across a 19.04s clip',()=>{
 const end={index:9,time:48070};
 const next=enterNext(end,9);
 expect(next).toEqual({index:10,time:0});
 expect(mediaTick(next,9,48070)).toBe(next);
 expect(enterNext(next,9)).toBe(next);
 expect(mediaTick(next,10,250)).toEqual({index:10,time:250});
 expect(enterNext(mediaTick(end,9,48080),9)).toEqual(next);
});
it('holds across blank frames, wrong position and seeks; commits once',()=>{
 const v=new EventTarget() as HTMLVideoElement,cut=vi.fn(),fail=vi.fn();
 function update(state:object){
   Object.assign(v,state);v.dispatchEvent(new Event('canplay'));
 }
 update({readyState:0,currentTime:0,videoWidth:0});
 waitForCutFrame(v,43.5,cut,fail);
 update({readyState:1,videoWidth:1920});
 update({readyState:4});
 update({currentTime:43.5,seeking:true});
 expect(cut).not.toHaveBeenCalled();
 update({seeking:false});update({});
 expect(cut).toHaveBeenCalledOnce();
 expect(fail).not.toHaveBeenCalled();
});
it('handles ready, cancelled and failed decoders',()=>{
 const v=Object.assign(new EventTarget(),{readyState:4,currentTime:2,videoWidth:1920}) as HTMLVideoElement;
 const cut=vi.fn(),fail=vi.fn();
 waitForCutFrame(v,2,cut,fail);
 expect(cut).toHaveBeenCalledOnce();
 const cancel=waitForCutFrame(v,3,cut,fail);
 cancel();v.currentTime=3;v.dispatchEvent(new Event('seeked'));
 Object.assign(v,{error:{code:3}});
 waitForCutFrame(v,3,cut,fail);
 expect(cut).toHaveBeenCalledOnce();expect(fail).toHaveBeenCalledOnce();
});
