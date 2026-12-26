// The engine without a database. The numbers are the tables the design was agreed on: monthly videos, ageing 0.5
// a year, a creator who says something about 30% of the results. They describe the function, not real creators.
import {expect,it} from 'vitest';
import {countVideos,foldVideos,healthOf,inseparable,keepSources,ONE_VIDEO,sharedCredit,sideOf,strongest,talkShare,tuneRate,weightOf} from '../memory-engine.mjs';

const MONTH=365.25*86_400_000/12,T0=Date.UTC(2025,0,1),at=m=>new Date(T0+m*MONTH).toISOString();
const horror=['streamer','tension'],comedy=['streamer','comedy'];
/** One video in month m: for 1, against -1, or followed without a word 0. */
const v=(m,d,[genre,tone]=horror,share=1,way=1)=>({key:m+genre+tone+d,project:'v'+m+genre+tone,at:at(m),genre,tone,...(d?{kind:'edited',for:d,...(share<1?{share}:{})}:{kind:'followed',way})});
const run=(n,d,from=0,kind,share,way)=>Array.from({length:n},(_,i)=>v(from+i,d,kind,share,way));
const w=(list,m,[genre,tone]=horror,opt={})=>weightOf(foldVideos(list),genre===undefined?null:{genre,tone},{now:T0+m*MONTH,rate:.5,talk:.3,...opt});
const table=rows=>{for(const [got,want,name] of rows)expect(got,name).toBeCloseTo(want,2)};

it('moves with time and repetition as agreed',()=>{
 const liked=run(12,1);
 expect(w(run(12,0),11)).toBe(0); // a habit nobody ever reacted to
 table([
  [w(run(1,-1),0),-.33,'corrected once'],[w(run(3,-1),2),-.59,'in three videos'],[w(run(6,-1),5),-.73,'in six'],
  [w(run(1,-1),12),-.23,'once, a year later'],[w(run(1,-1),24),-.155,'once, two years later'],
  [w([...run(6,-1),...run(12,0,6,horror,1,-1)],17),-.66,'six, then right in twelve silent videos'],[w(run(6,-1),17),-.62,'six, then a year without it'],
  [w(liked,11),.83,'wanted in twelve'],[w([...liked,v(12,-1)],12),.67,'one lone objection'],[w([...liked,v(12,-1),v(13,1)],13),.695,'wanted again'],[w([...liked,v(12,-1),...run(3,1,13)],15),.73,'and again'],
 ]);
 table([1,2,3,4,6].map((n,i)=>[w([...liked,...run(n,-1,12)],11+n),[.67,.54,.42,.32,.14][i],'reversal '+n]));
 const turns=(rate)=>{let n=1;while(w([...liked,...run(n,-1,12)],11+n,horror,{rate})>=0)n++;return n};
 expect([turns(.5),turns(.14),turns(2)]).toEqual([8,11,4]);
});
it('reads another kind of video from this one only as far as nothing else is known',()=>{
 const both=[...run(5,1),...run(4,-1,.5,comedy)],only=run(5,1);
 table([[w(both,4),.62,'horror'],[w(both,4,comedy),-.56,'comedy'],[w(both,4,['streamer','info']),.01,'a new tone'],
  [w(only,4,comedy),.26,'only horror so far'],[w(only,4,['vlog','emotion']),.11,'another genre']]);
});
it('shares the credit of a choice nobody explained',()=>{
 const chosen=D=>[1,3,10].map(n=>w(run(n,1,0,horror,sharedCredit(D)),n-1));
 table([...chosen(1).map((x,i)=>[x,[.20,.42,.68][i],'one difference']),...chosen(8).map((x,i)=>[x,[.05,.14,.32][i],'eight']),[w(run(1,1),0),.33,'a stated reason'],[w(run(3,1),2),.59,'three times']]);
 const pick=(p,share)=>({key:'k'+p+share,event:'pick:'+p,kind:'chose',project:p,for:1,share,at:at(1)});
 const item=(id,...sources)=>({id,sources});
 expect(inseparable([item('a',pick('p',.25),pick('q',.5)),item('b',pick('p',.25),pick('q',.5)),item('c',pick('p',.25)),item('d',v(1,1))]).map(l=>l.map(i=>i.id))).toEqual([['a','b']]);
});
it('says little after five videos',()=>{
 table([[w([v(0,1),v(1,0),v(2,1),v(3,0),v(4,1)],5),.57,'three of five'],[w([v(1,1),v(2,0),v(3,0),v(4,0)],5),.31,'said once, followed since'],
  [w([v(1,1),v(3,-1)],5),-.02,'both ways'],[w([v(4,1,horror,sharedCredit(6))],5),.06,'one choice, six differences'],[w(run(5,0),5),0,'never']]);
});
it('never lets one video pass a third, and never swings on one event',()=>{
 for(let n=1;n<20;n++){
  const many=Array.from({length:n},(_,i)=>({...v(1,1),key:'k'+i,share:i%3?1:.4}));
  expect(w(many,1)).toBeLessThanOrEqual(ONE_VIDEO+1e-12);
  const list=run(n,1),next=w([...list,v(n,-1)],n);
  expect(w(list,n)-next).toBeLessThan(.34); // about a third is the most one reaction ever moves
  expect(next).toBeGreaterThan(-ONE_VIDEO);
 }
 expect(weightOf(foldVideos(run(9,1)),null,{now:T0+9*MONTH})).toBeLessThanOrEqual(ONE_VIDEO); // nor one kind, for all videos
 // More of the same never makes it less.
 expect(w([{...v(1,1),share:.2}],1)).toBeLessThan(w([{...v(1,1),share:.2},{...v(1,1),key:'said'}],1));
});
it('does not depend on the order things arrive in, and turns around with the sides',()=>{
 let seed=7;const rnd=()=>(seed=(seed*1664525+1013904223)>>>0)/2**32;
 for(let k=0;k<60;k++){
  const list=Array.from({length:14},()=>v(Math.floor(rnd()*6),Math.floor(rnd()*3)-1,rnd()<.5?horror:comedy)).map((s,i)=>({...s,key:'k'+i}));
  const mixed=list.map(s=>[rnd(),s]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]),turned=list.map(s=>s.for?{...s,for:-s.for}:{...s,way:-s.way});
  for(const kind of [horror,comedy,['vlog',''],[]]){
   expect(w(mixed,7,kind)).toBe(w(list,7,kind));
   expect(w(turned,7,kind)).toBeCloseTo(-w(list,7,kind),12);
  }
 }
});
it('learns how fast this creator changes and how much a silence says',()=>{
 const of=f=>foldVideos(Array.from({length:12},(_,i)=>v(i,f(i))));
 table([[tuneRate([]),.5,'no data'],[tuneRate(Array(8).fill(of(()=>1))),.14,'steady'],[tuneRate(Array(8).fill(of(i=>Math.floor(i/4)%2?-1:1))),3.59,'flips every four']]);
 expect([talkShare(0,0),talkShare(3,8)]).toEqual([.5,.4]);
 // Followed in silence slows the fading. Done the other way round in silence, it says nothing.
 const once=[v(0,1)],fades=w(once,8);
 expect(w([...once,v(6,0)],8)).toBeGreaterThan(fades);
 expect(w([...once,v(6,0,horror,1,-1)],8)).toBe(fades);
});
it('takes the side of the creator only, also in rows from before',()=>{
 const side=(kind,more)=>sideOf({kind,...more});
 expect([side('taught'),side('statement'),side('reported'),side('pair',{signed:true})]).toEqual([1,1,0,1]);
 for(const s of [side('finding',{basis:'watched'}),side('pair',{proof:true}),side('choice'),side('reversal'),side('dismissed'),side('conflict'),side('statement',{void:true}),side('contradicted',{key:'conflict:a:b'}),side('contradicted',{key:'against:finding:p:f'})])expect(s).toBe(0);
 expect([side('contradicted',{key:'against:12:0',by:'AI PD'}),side('contradicted',{key:'against:said:12:0',seen:'chat',for:-1})]).toEqual([0,0]);
});
it('counts videos, and lets what the creator said outlast everything else',()=>{
 expect(countVideos(foldVideos([v(0,1),v(1,1),v(2,-1),v(3,0),{...v(4,1),key:'x'},{...v(4,-1),project:v(4,1).project}]))).toEqual({for:2,against:1,both:1,quiet:1});
 const own={key:'own',kind:'statement',project:'a',at:at(0)},relayed=Array.from({length:40},(_,i)=>({key:'r'+i,kind:'reported',project:'p'+i,at:at(i+1)})),record=[{key:'f',kind:'finding',project:'z',at:at(90)}];
 const kept=keepSources([own,...relayed,...record]);
 expect(kept).toHaveLength(40);expect(kept[0]).toBe(own);
 expect(kept.map(s=>s.key)).not.toContain('r0');
});
it('notices when the weights foresee nothing',()=>{
 let video=0;
 const row=(before,d)=>({kind:'edited',for:d,before,project:'p'+video++,at:at(1)}),many=(n,...x)=>Array.from({length:n},()=>row(...x));
 expect(healthOf([...many(12,.8,1),...many(3,.8,-1),...many(5,.2,1),...many(5,.2,-1)]).state).toBe('rises');
 expect(healthOf([...many(6,.8,1),...many(6,.8,-1),...many(6,.2,1),...many(6,.2,-1)]).state).toBe('flat');
 expect(healthOf([...many(5,.8,-1),...many(5,.2,1)]).state).toBe('too_few');
 expect(healthOf(many(25,.6,1)).state).toBe('rises');
 // Agreement is with what was expected, not with the item: against, where against was expected, agrees.
 expect(healthOf(many(3,-.5,-1))).toMatchObject({videos:3,agreed:3});
 expect(strongest(foldVideos(run(6,-1)),{now:T0+5*MONTH,rate:.5,talk:.3})).toBeCloseTo(-.73,2);
});
