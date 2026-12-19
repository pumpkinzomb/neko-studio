import {describe,expect,it} from 'vitest';
import {boundaryMs,formatTimecode,isTypingTarget,pointerMs,scrubMs,shuttleSpeed,snapTo,stepFrames,stepMs,timelineAction,zoomStep} from './timelineKeys';

const key=(k:string,code='',extra:Partial<KeyboardEvent>={})=>({key:k,code,metaKey:false,ctrlKey:false,altKey:false,shiftKey:false,isComposing:false,defaultPrevented:false,...extra});
// Minimal Element stand-in: matches the selectors a real element of this kind would.
const el=(matches:string[])=>({closest:(sel:string)=>sel.split(',').some(s=>matches.some(m=>s.trim().startsWith(m)))?{}:null});
const input=el(['input']),textarea=el(['textarea']),editable=el(['[contenteditable]']),button=el(['button']),option=el(['[role=option]']),body=el([]);

describe('input focus guard',()=>{
 it('never takes keys from text fields, textareas or contenteditable',()=>{
   for(const t of [input,textarea,editable]){
     expect(isTypingTarget(t)).toBe(true);
     expect(timelineAction(key(' ','Space'),t)).toBeUndefined();
     expect(timelineAction(key('ArrowLeft','ArrowLeft'),t)).toBeUndefined();
     expect(timelineAction(key('s','KeyS'),t)).toBeUndefined();
     expect(timelineAction(key('Backspace','Backspace'),t)).toBeUndefined();
   }
   expect(isTypingTarget(body)).toBe(false);
   expect(isTypingTarget(null)).toBe(false);
 });
 it('leaves Space to a focused button but takes it on clip options',()=>{
   expect(timelineAction(key(' ','Space'),button)).toBeUndefined();
   expect(timelineAction(key(' ','Space'),option)).toEqual({type:'playPause'});
   expect(timelineAction(key(' ','Space'),body)).toEqual({type:'playPause'});
   expect(timelineAction(key('ArrowRight','ArrowRight'),button)).toEqual({type:'step',unit:'frame',dir:1});
 });
 it('ignores IME composition and already handled keys',()=>{
   expect(timelineAction(key('ㄴ','KeyS',{isComposing:true}),body)).toBeUndefined();
   expect(timelineAction({...key('Process','KeyS'),keyCode:229},body)).toBeUndefined();
   expect(timelineAction(key('s','KeyS',{defaultPrevented:true}),body)).toBeUndefined();
 });
});

describe('key map',()=>{
 it('maps NLE keys by physical code so Korean layouts work',()=>{
   expect(timelineAction(key('ㅓ','KeyJ'))).toEqual({type:'shuttle',key:'J'});
   expect(timelineAction(key('ㅏ','KeyK'))).toEqual({type:'shuttle',key:'K'});
   expect(timelineAction(key('ㅣ','KeyL'))).toEqual({type:'shuttle',key:'L'});
   expect(timelineAction(key('ㅑ','KeyI'))).toEqual({type:'markIn'});
   expect(timelineAction(key('ㅐ','KeyO'))).toEqual({type:'markOut'});
   expect(timelineAction(key('ㄴ','KeyS'))).toEqual({type:'split'});
 });
 it('maps arrows, Home/End, Delete, zoom and help',()=>{
   expect(timelineAction(key('ArrowLeft','ArrowLeft',{shiftKey:true}))).toEqual({type:'step',unit:'second',dir:-1});
   expect(timelineAction(key('ArrowUp','ArrowUp'))).toEqual({type:'boundary',dir:-1});
   expect(timelineAction(key('ArrowDown','ArrowDown'))).toEqual({type:'boundary',dir:1});
   expect(timelineAction(key('Home','Home'))).toEqual({type:'start'});
   expect(timelineAction(key('End','End'))).toEqual({type:'end'});
   expect(timelineAction(key('Delete','Delete'))).toEqual({type:'delete'});
   expect(timelineAction(key('Backspace','Backspace'))).toEqual({type:'delete'});
   expect(timelineAction(key('=','Equal'))).toEqual({type:'zoom',dir:1});
   expect(timelineAction(key('+','Equal',{shiftKey:true}))).toEqual({type:'zoom',dir:1});
   expect(timelineAction(key('-','Minus'))).toEqual({type:'zoom',dir:-1});
   expect(timelineAction(key('?','Slash',{shiftKey:true}))).toEqual({type:'help'});
 });
 it('takes only its own modifier shortcuts and leaves browser ones alone',()=>{
   expect(timelineAction(key('b','KeyB',{metaKey:true}))).toEqual({type:'split'});
   expect(timelineAction(key('b','KeyB',{ctrlKey:true}))).toEqual({type:'split'});
   expect(timelineAction(key('z','KeyZ',{metaKey:true}))).toEqual({type:'undo'});
   expect(timelineAction(key('z','KeyZ',{metaKey:true,shiftKey:true}))).toEqual({type:'redo'});
   expect(timelineAction(key('y','KeyY',{ctrlKey:true}))).toEqual({type:'redo'});
   expect(timelineAction(key('=','Equal',{metaKey:true}))).toBeUndefined();
   expect(timelineAction(key('ArrowLeft','ArrowLeft',{metaKey:true}))).toBeUndefined();
   expect(timelineAction(key('ArrowLeft','ArrowLeft',{altKey:true}))).toEqual({type:'moveClip',dir:-1});
   expect(timelineAction(key('ArrowRight','ArrowRight',{altKey:true}))).toEqual({type:'moveClip',dir:1});
   expect(timelineAction(key('ArrowRight','ArrowRight',{altKey:true,shiftKey:true}))).toBeUndefined();
   expect(timelineAction(key('ArrowRight','ArrowRight',{altKey:true}),input)).toBeUndefined();
   expect(timelineAction(key('s','KeyS',{altKey:true}))).toBeUndefined();
   expect(timelineAction(key('s','KeyS',{metaKey:true}))).toBeUndefined();
   expect(timelineAction(key('S','KeyS',{shiftKey:true}))).toBeUndefined();
 });
});

describe('step math',()=>{
 it('steps one frame on the 30 fps grid',()=>{
   expect(stepFrames(0,1,30,10000)).toBe(33);
   expect(stepFrames(33,1,30,10000)).toBe(67);
   expect(stepFrames(1000,-1,30,10000)).toBe(967);
   expect(stepMs(1000,'frame',1,30,10000)).toBe(1033);
 });
 it('steps one frame on the 24 fps grid and snaps off-grid times first',()=>{
   expect(stepFrames(0,1,24,10000)).toBe(42);
   expect(stepFrames(42,1,24,10000)).toBe(83);
   expect(stepFrames(50,1,24,10000)).toBe(83); // 50 ms rounds to frame 1, next is frame 2
   expect(stepMs(1000,'frame',-1,24,10000)).toBe(958);
 });
 it('Shift steps one second at either rate and clamps to the timeline',()=>{
   expect(stepMs(500,'second',1,24,10000)).toBe(1500);
   expect(stepMs(500,'second',1,30,10000)).toBe(1500);
   expect(stepMs(400,'second',-1,30,10000)).toBe(0);
   expect(stepMs(9800,'second',1,24,10000)).toBe(10000);
 });
});

describe('cut boundary navigation',()=>{
 const cuts=[0,2000,4500,4500,8000];
 it('walks to the next and previous cut',()=>{
   expect(boundaryMs(0,cuts,1)).toBe(2000);
   expect(boundaryMs(2000,cuts,1)).toBe(4500);
   expect(boundaryMs(3000,cuts,-1)).toBe(2000);
   expect(boundaryMs(4500,cuts,-1)).toBe(2000);
 });
 it('treats a point within half a frame as here and stays put at the ends',()=>{
   expect(boundaryMs(1990,cuts,1,30)).toBe(4500);
   expect(boundaryMs(2010,cuts,-1,30)).toBe(0);
   expect(boundaryMs(8000,cuts,1)).toBe(8000);
   expect(boundaryMs(0,cuts,-1)).toBe(0);
 });
});

describe('scrub math',()=>{
 const box={left:100,width:1000};
 it('maps pointer x to time and clamps outside the track',()=>{
   expect(pointerMs(600,100,1000,10000)).toBe(5000);
   expect(pointerMs(50,100,1000,10000)).toBe(0);
   expect(pointerMs(2000,100,1000,10000)).toBe(10000);
   expect(pointerMs(600,100,0,10000)).toBe(0);
 });
 it('snaps to a cut within 8 px and frame-aligns otherwise',()=>{
   // 1 px = 10 ms, so 8 px = 80 ms.
   expect(scrubMs(305,box,10000,[2000])).toEqual({ms:2000,snapped:true});
   expect(scrubMs(310,box,10000,[2000])).toEqual({ms:2100,snapped:false});
   expect(scrubMs(305,box,10000,[2000],{bypass:true})).toEqual({ms:2067,snapped:false});
   expect(scrubMs(305,box,10000,[2000],{bypass:true,fps:24})).toEqual({ms:2042,snapped:false});
 });
 it('picks the nearest of several points',()=>{
   expect(snapTo(1000,[960,1030],50)).toEqual({ms:1030,snapped:true});
   expect(snapTo(1000,[900],50)).toEqual({ms:1000,snapped:false});
 });
});

describe('shuttle, zoom and timecode',()=>{
 it('repeated L or J doubles to 8×, K stops, reversing restarts at 1×',()=>{
   expect(shuttleSpeed(0,'L')).toBe(1);
   expect(shuttleSpeed(1,'L')).toBe(2);
   expect(shuttleSpeed(4,'L')).toBe(8);
   expect(shuttleSpeed(8,'L')).toBe(8);
   expect(shuttleSpeed(4,'J')).toBe(-1);
   expect(shuttleSpeed(-1,'J')).toBe(-2);
   expect(shuttleSpeed(-8,'J')).toBe(-8);
   expect(shuttleSpeed(-2,'K')).toBe(0);
 });
 it('zooms in powers of two within 1..64',()=>{
   expect(zoomStep(1,1)).toBe(2);
   expect(zoomStep(1,-1)).toBe(1);
   expect(zoomStep(64,1)).toBe(64);
 });
 it('formats m:ss:ff',()=>{
   expect(formatTimecode(61500,24)).toBe('1:01:12');
   expect(formatTimecode(1033,30)).toBe('0:01:01');
 });
});
