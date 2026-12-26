import {expect,it} from 'vitest';
import {ViewLog,type Span} from './viewLog';

const kit=()=>{let clock=0;const sent:Span[][]=[],log=new ViewLog(s=>sent.push(s),()=>clock);
 return {log,sent,play:(revision:number,from:number,to:number)=>{for(let ms=from;ms<=to;ms+=250){log.at(revision,ms);clock+=250}},wait:(ms:number)=>{clock+=ms}}};
it('keeps what was played as stretches, and starts a new one at a jump',()=>{
 const {log,sent,play}=kit();
 play(3,0,2000);play(3,9000,10000);play(3,500,1500);log.stop();log.flush();
 expect(sent).toEqual([[{revision:3,from_ms:0,to_ms:2000},{revision:3,from_ms:9000,to_ms:10000},{revision:3,from_ms:500,to_ms:1500}]]);
 log.flush();expect(sent).toHaveLength(1);
});
it('goes on from where the last note ended, also when the page reported late',()=>{
 const {log,sent,play,wait}=kit();
 play(3,0,1000);log.flush();play(3,1250,2000);wait(5000);play(3,7000,7500);log.flush();
 expect(sent).toEqual([[{revision:3,from_ms:0,to_ms:1000}],[{revision:3,from_ms:1000,to_ms:7500}]]);
});
it('says nothing about a frame that only stood there, keeps revisions apart and sends at most fifty at once',()=>{
 const {log,sent,play}=kit();
 log.at(3,4000);log.stop();log.flush();expect(sent).toEqual([]);
 play(3,0,500);play(4,750,1250);log.stop();for(let i=0;i<60;i++){log.at(5,i%2?0:90000);log.at(5,(i%2?0:90000)+500);log.stop()}
 log.flush();expect(sent.map(s=>s.length)).toEqual([50,12]);expect(sent[0].slice(0,2).map(s=>s.revision)).toEqual([3,4]);
});
