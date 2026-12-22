import {it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {recipes,recipeOf,styleCue} from '../cueDirection.mjs';
import {makeJob,type Clip} from './manualModel';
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
