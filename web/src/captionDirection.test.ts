import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {expect,it} from 'vitest';
import {cueSize,lookSize,styleCue} from '../cueDirection.mjs';
import {captionStyle,direct,defaultDirection,type Caption} from './captionDirection';
import {richText,wholeWords} from './TextSelection';
import {splitClip,makeJob,type Clip} from './manualModel';
const q:Caption={startMs:0,endMs:2000,text:'연출'};
const d={look:'emphasis',placement:'picture'} as const;
it('allows PD restyling after a human edit by default',()=>{
 const human=direct(q,d,'user');
 expect(human.styleLocked).toBeFalsy();
 expect(direct(human,defaultDirection,'pd').direction).toEqual(defaultDirection);
 expect(human.direction).toEqual(d);
});
it('only explicit locks block PD changes; the owner can still style a locked cue',()=>{
 const locked={...q,styleLocked:true};
 expect(direct(locked,d,'pd')).toBe(locked);
 expect(direct(locked,d,'user').direction).toEqual(d);
});
it('keeps explicit locks and direction on both sides of a cut for all three outputs',()=>{
 const clip:Clip={name:'clip',id:'a',path:'uploads/a.mp4',startMs:0,durationMs:2000,fit:true,focusX:.5,cues:[{...q,direction:d,styleLocked:true}]};
 const clips=splitClip(clip,1000);
 for(const p of ['shorts','reels','tiktok'] as const){
 const job=makeJob('x',{version:1,heading:'',clips},p);
 for(const s of job.shots)expect(s.cues[0]).toMatchObject({styleLocked:true,direction:d});
 }
});
const at={left:.04,right:.04,bottom:.05};
it('shows a caption nobody styled at the size of its recipe, here and in the renderer',()=>{
 const python=readFileSync(new URL('../../agent_runtime/social_frame.py',import.meta.url),'utf8');
 for(const [look,recipe] of [['dialogue','dialogue'],['emphasis','beat'],['aside','aside']] as const){
  const plain:Caption={...q,direction:{look,placement:'lower'}},size=cueSize(styleCue(q,recipe));
  expect(cueSize(plain)).toBe(size);
  expect(captionStyle(plain,at).fontSize).toBe('calc(var(--frame-width,180px)*'+size/1000+')');
  expect(python).toMatch(new RegExp('LOOKS = .*"'+look+'": \\('+size+','));
 }
 expect(cueSize(q)).toBe(38);
 expect(lookSize.emphasis).toBeGreaterThan(lookSize.dialogue);
 expect(lookSize.dialogue).toBeGreaterThan(lookSize.aside);
 expect(captionStyle(q,at).bottom).toBe(captionStyle(styleCue(q,'dialogue'),at).bottom);
});
it('gives captions the width the renderer has, and keeps words whole',()=>{
 expect(captionStyle(q,at).maxWidth).toBe('89.6%');
 expect(captionStyle(q,{left:.05,right:.16,bottom:.26}).maxWidth).toBe('65.6%');
 const css=readFileSync(new URL('./stageTools.css',import.meta.url),'utf8');
 expect(css).toMatch(/\.stage-word\{[^}]*word-break:keep-all;overflow-wrap:anywhere/);
});
it('joins signs to their word for showing, and leaves ordinary text alone',()=>{
 const J='\u2060';
 expect(wholeWords('임산부, 심신 약자, 쫄보는 안 돼!?\n진짜?')).toBe('임산부, 심신 약자, 쫄보는 안 돼!?\n진짜?');
 expect(wholeWords('해줘~ 100%라고')).toBe('해줘'+J+'~ 100%'+J+'라고');
 expect(wholeWords('今日は、良い')).toBe('今日は、良い');
 expect(wholeWords('👩‍👩‍👧😀❤️')).toBe('👩‍👩‍👧😀❤️');
 const marked=renderToStaticMarkup(createElement('p',null,richText('해줘~',{marks:{text:'해줘~',runs:[{from:0,to:2,ink:'#ffc800'}]}},true)));
 expect(marked).toBe('<p><span style="color:#ffc800">해줘</span>'+J+'~</p>');
});
