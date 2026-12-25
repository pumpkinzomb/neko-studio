import {it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {recipes,recipeOf,styleCue} from '../cueDirection.mjs';
import {makeJob,type Clip} from './manualModel';
import {captionFacts,openChecks} from '../caption-state.mjs';
import {Layers} from './TrackStack';
import {richText} from './TextSelection';

const line={startMs:0,endMs:1800,text:'정말 그래?',typography:{marks:{text:'정말 그래?',runs:[{from:0,to:2,scale:130,ink:'#ffc800'}]}}};
const clip:Clip={id:'c',name:'Example',path:'uploads/test.mp4',startMs:0,durationMs:2000,fit:true,focusX:.5,cues:[line]};
it('shows directed cues, manual styles and frame navigation in the inspector',()=>{
 const cue=styleCue(line,'beat');
 const markup=renderToStaticMarkup(<Layers effects={{value:undefined,copy:()=>{}}} c={{...clip,cues:[cue]}} time={500} ko={true} assets={[]} previewCue={()=>{}} update={()=>{}}/>);
 expect(markup).toContain('장면 보기');
 expect(markup).toContain('가운데 한마디');
 expect(markup).toContain('data-current="true"');
 expect(renderToStaticMarkup(<>{richText(cue.text,cue.typography)}</>)).toContain('font-size:130%');
 expect(recipeOf({...cue,typography:{...cue.typography,face:'jua'}})).toBe('');
});
it('preserves directed placement and marked words in original and story outputs',()=>{
 for(const profile of Object.keys(recipes)){
  const cue=styleCue({...line,point:{x:.4,y:.7}},profile);
  expect(recipeOf(cue)).toBe(profile);
  expect(cue.point).toBeUndefined();
  for(const storyLayout of ['mint','comic'] as const)for(const target of ['none','shorts'] as const){
   const job=makeJob('p',{version:1,heading:'',storyLayout,clips:[{...clip,cues:[cue]}]},target);
   const actual=job.shots[0].cues[0];
   expect(actual.typography?.marks).toEqual(line.typography.marks);
   if(profile==='beat'||profile==='aside')expect(actual.point).toBeUndefined();
  }
 }
 expect(()=>styleCue({...line,styleLocked:true},'beat')).toThrow();
});
it('shows why a caption needs a look, and nothing extra on the others',()=>{
 const line=(text:string,startMs:number,check?:Clip['cues'][number]['check'])=>({text,startMs,endMs:startMs+900,...(check?{check}:{})});
 const show=(cues:Clip['cues'],count:number)=>renderToStaticMarkup(<Layers effects={{value:undefined,copy:()=>{}}} c={{...clip,cues}} time={0} ko={true} assets={[]} update={()=>{}} checks={{count,next:()=>undefined}}/>);
 const marked=show([line('좋아',0),line('저거 봤어?',1000,{reasons:['low_confidence','overlapping_sound']})],3);
 expect(marked).toContain('살펴볼 자막 3개 · 다음 보기');expect(marked).toMatch(/<button[^>]*class="cue-next"/);
 expect(marked.match(/data-state="recheck"/g)).toHaveLength(1);
 expect(marked).toContain('<span data-state="recheck">잘 안 들림 · 다른 소리와 겹침</span>');expect(marked.match(/이대로 쓰기/g)).toHaveLength(1);
 expect(marked).not.toMatch(/확인 필요/);
 expect(show([line('좋아',0)],0)).not.toMatch(/살펴볼|이대로 쓰기|cue-next/);
 // Reasons first and in their own colour, then what somebody noted and heard. All of it in the title.
 const noted=show([line('좋아',0,{reasons:['guessed_name','timing_unverified','not_listened'],note:'바람 소리',heard:'조아'})],1);
 expect(noted).toContain('이름·숫자 추정 · 시간 추정 · 아직 안 들어봄</span> · 바람 소리 · 들린 말: 조아</small>');
 expect(noted).toContain('title="이름·숫자 추정 · 시간 추정 · 아직 안 들어봄 · 바람 소리 · 들린 말: 조아"');
});
it('counts the captions to look at the same way everywhere',()=>{
 const q=(startMs:number,check?:Clip['cues'][number]['check'])=>({text:'가',startMs,endMs:startMs+500,...(check?{check}:{})});
 const clips=[{...clip,cues:[q(0,{reasons:['low_confidence']}),q(600,{reasons:['low_confidence'],note:'다시 들어도 모르겠다'}),q(1200)]}];
 const facts=captionFacts(clips);
 expect(openChecks(clips)).toHaveLength(1);expect(facts.needs_check-(facts.noted??0)).toBe(1);
});
