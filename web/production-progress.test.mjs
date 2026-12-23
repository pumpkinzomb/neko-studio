import {it,expect} from 'vitest';
import {productionProgress as view} from './production-progress.mjs';

it('accepts cover-first, edit-first and plan-only projects independently',()=>{
 const empty={plan:null,files:[],linked:[],edit:{revision:0},cover:{layers:[]}};
 expect(view({...empty,cover:{layers:[{}]}})).toMatchObject({flexible:true,plan:'none',thumbnail:'present',cut:'none'});
 expect(view({...empty,edit:{revision:2,data:{clips:[{}]}}})).toMatchObject({cut:'present',plan:'none',screening:'none'});
 expect(view({...empty,book:{plan:{scenes:[{}]}}})).toMatchObject({scenes:1,cut:'none',sources:'none'});
});
it('reopens historical false positives even beyond the five displayed items',()=>{
 const print={timelineRevision:2,hash:'b',edit:'new'};
 const findings=Array.from({length:7},(_,i)=>({id:String(i),role:'cut',verdict:'revise'}));
 const book={phase:'verified',version:1,print,log:[
  {print:{timelineRevision:1,hash:'a',edit:'old'}},{findings},{print},
  {findings:findings.map((f,i)=>({...f,role:i?'cut':'text',verdict:'pass'})),evidence:true}
 ].map(x=>({...x,version:1}))};
 expect(view({book,edit:{revision:2}}).screening).toBe('pending');
});
it('flags old reviews and covers without invalidating the saved cut or claiming a verified export',()=>{
 const inputs={edit:{revision:3,data:{clips:[{}]}},book:{phase:'verified',print:{timelineRevision:2}},
  linked:['local/ref'],cover:{layers:[{}],timeline_revision:2},files:[{kind:'video',size:10,path:'exports/cut.mp4'}]};
 expect(view(inputs)).toMatchObject({screening:'recheck',thumbnail:'recheck',cut:'present',sources:'registered',export:'present'});
 expect(view({...inputs,edit:{...inputs.edit,revision:2}})).toMatchObject({screening:'verified',thumbnail:'present'});
});
