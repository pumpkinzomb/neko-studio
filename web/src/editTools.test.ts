import {it,expect} from 'vitest';
import {MAX_CUES} from '../timeline.mjs';
import {splitScene} from './captionSplit';
import {capture,captionStyle,pasteCaption,pasteInsert} from './EffectClipboard';
import type {Insert} from './videoLayers';

const pose={x:10,y:50,size:100,opacity:80};
const v:Insert={...pose,path:'a.mp4',sourceMs:90,duration:1001,at:20,lane:2,
 mask:{shape:'circle',size:50,feather:10},
 keyframes:[{...pose,ms:0,ease:'smooth'},{...pose,x:70,ms:1000}]};
it('retimes the motion and leaves destination media, timing and lane alone',()=>{
 const patch=pasteInsert(capture('visual',v),'visual',{...v,duration:2001});
 expect(patch.keyframes?.map(k=>k.ms)).toEqual([0,2000]);
 expect(patch.keyframes?.[0].ease).toBe('smooth');
 expect(patch.mask).toEqual(v.mask);
 for(const k of ['at','path','duration','lane','sourceMs','label','gain'])expect(patch).not.toHaveProperty(k);
});
it('clips trimmed keys and collapses collisions',()=>{
 const source={...v,keyframes:[-500,-100,500,1200].map(ms=>({...pose,ms}))};
 expect(pasteInsert(capture('visual',source),'visual',{...v,duration:2}).keyframes?.map(k=>k.ms)).toEqual([0,1]);
});
it('only transfers gain to audio and refuses incompatible types',()=>{
 const e=capture('audio',{...v,gain:65});
 expect(pasteInsert(e,'audio',v)).toEqual({gain:65});
 expect(pasteInsert(e,'text',v)).toEqual({});
});
const text='오늘은 여기까지 하고, 내일 다시 처음부터 시작해 보자';
const q={text,startMs:500,endMs:5500,reaction:'!',typography:{keyword:'내일',marks:{text,runs:[{from:13,to:15,scale:125}]}}};
it('keeps destination marks and respects locks',()=>{
 const e=captionStyle({...q,text:'other',typography:{ink:'#ffee00'}});
 expect(pasteCaption(e,q)).toEqual({...q,typography:{...q.typography,ink:'#ffee00'}});
 const locked={...q,styleLocked:true};
 expect(pasteCaption(e,locked)).toBe(locked);
});
it('prefers Korean phrase boundaries, snaps to a nearby source dip and rebases marks',()=>{
 const energy=Array(100).fill(1);energy[36]=.01;
 const {next,pauses}=splitScene([q],1000,energy);
 expect(pauses).toBe(1);
 expect(next.map(x=>[x.startMs,x.endMs])).toEqual([[500,2650],[2650,5500]]);
 expect(next.map(x=>x.text).join(' ')).toBe(text);
 expect(next[1].typography?.marks?.runs).toEqual([{from:0,to:2,scale:125}]);
 expect(next.map(x=>x.reaction)).toEqual(['!',undefined]);
});
it('protects short, locked and bilingual cues and respects the server cap',()=>{
 const keep=[{...q,endMs:2100},{...q,styleLocked:true},{...q,text:text+'\ntranslation'}];
 expect(splitScene(keep).next).toEqual(keep);
 expect(splitScene(Array(MAX_CUES-1).fill(q)).next.length).toBe(MAX_CUES);
});
it('preserves all words and keeps readable contiguous cue lengths without a waveform',()=>{
 const long={...q,text:('🎬 '+text+' ').repeat(4).trim(),endMs:14500};
 const {next,pauses}=splitScene([long]);
 expect(pauses).toBe(0);
 expect(next.length).toBeGreaterThan(2);
 expect(next.map(p=>p.text).join(' ')).toBe(long.text);
 next.forEach((p,i)=>{expect(p.startMs).toBe(i?next[i-1].endMs:500);expect(p.endMs-p.startMs).toBeGreaterThanOrEqual(850)});
 expect(next.at(-1)?.endMs).toBe(14500);
});
