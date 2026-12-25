import {it,expect} from 'vitest';
import {addDialogue} from './dialogueImport';
import {captionMotion} from './Typography';
import {formatCaptions} from '../timeline.mjs';
import type {Draft} from './manualModel';

const base:Draft={version:1,heading:'',clips:['a','b'].map(id=>({id,name:id,path:'local/video.mp4',startMs:5000,durationMs:2000,fit:true,focusX:.5,cues:[]}))};
const line='1\n00:00:01,400 --> 00:00:02,900\n다시, 한 번 더';
it('splits transcript dialogue at cuts, with no cumulative drift',()=>{
 const d=addDialogue(base,line);
 expect(d.clips.map(c=>c.cues.map(q=>[q.startMs,q.endMs]))).toEqual([[[1400,2000]],[[0,900]]]);
 expect(base.clips[0].cues).toEqual([]);
 expect(()=>addDialogue(d,line)).toThrow();
 expect(()=>addDialogue({...base,tracks:[{id:8,type:'text',role:'captions',name:'CC',locked:true}]},line)).toThrow();
});
it('preserves existing nonoverlapping titles',()=>{
 const d=addDialogue(addDialogue(base,line),'WEBVTT\n\n00:00.100 --> 00:00.900\n제목');
 expect(d.clips[0].cues.map(q=>q.text)).toEqual(['제목','다시, 한 번 더']);
});
it('keeps the marks a whole-cut WebVTT carries',()=>{
 const check={reasons:['low_confidence'],confidence:.4,heard:'한 번',note:'바람 소리'};
 const vtt=formatCaptions({...base,clips:base.clips.map((c,i)=>i?{...c,cues:[{text:'다시',startMs:100,endMs:900,check}]}:c)} as Draft,'vtt').text;
 expect(addDialogue(base,vtt).clips.map(c=>c.cues.map(q=>q.check))).toEqual([[],[check]]);
});
it('holds titles and eases a selected fade without an opacity floor',()=>{
 const s={exit:true,exitMs:400};
 expect(captionMotion(s,500,1000,true).opacity).toBe(1);
 expect(captionMotion(s,800,1000,true).opacity).toBe(.5);
 expect(captionMotion(s,990,1000,true).opacity).toBeLessThan(.01);
 expect(captionMotion({exit:false},990,1000,true).opacity).toBe(1);
});
