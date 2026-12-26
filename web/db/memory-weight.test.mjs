// What stands beside a memory's sentence is chosen by a weight nobody is shown: a video counts once, a telling only
// where the creator's hand and words say nothing, and all of it by how near the work at hand is.
import {expect,it} from 'vitest';
import {ONE_VIDEO} from '../memory-engine.mjs';
import {entriesOf,nearOf,rulerOf,sayWeight,unsettled,weigh} from '../memory-weight.mjs';

const HORROR='11111111-1111-4111-8111-111111111111',TALK='22222222-2222-4222-8222-222222222222';
const LONG='clips.length:+',SHORT='clips.length:-';
const OFF='놀란 뒤에 바로 넘어가면 공포가 가라앉을 틈이 없다';
let seq=0;
/** One experience as the tables hold it. */
const one=(more={})=>({id:'e'+(++seq),video:'p1',craft:HORROR,craft_name:'공포 게임 방송',stage:'editor',situation:'놀라는 장면 바로 뒤',generic:false,gist:'제작자가 직접: 컷 길이를 더 길게',acts:[{subject:LONG,n:1}],off_text:OFF,told:'',
 backing:'hand',reading:'model',once:false,tally:false,at:new Date('2026-12-01'),lang:'ko',said:[],...more});
const link=(side,more)=>({side,...one(more)});
const memory=(more={})=>({id:'m'+(++seq),text:'놀란 뒤의 정적은 장면의 일부로 둔다',acts:[{subject:LONG}],pinned:false,stale:false,writer:'provider',except_of:null,settled_by:'',created_at:new Date('2026-11-01'),links:[],lang:'ko',...more});
const at={craft:HORROR,stage:'editor',text:''},now=+new Date('2026-12-20');

it('weighs a video once, a telling only where the hand and the words say nothing, and reads by where the work is',()=>{
 const w=(links,opt={})=>sayWeight(memory(opt.memory),links,{at,now,...opt});
 // One video never reads above one video, however much happened in it.
 const ten=Array.from({length:10},()=>link('for'));
 expect(w(ten).weight).toBeLessThanOrEqual(ONE_VIDEO);expect(w(ten).weight).toBeCloseTo(w([link('for')]).weight,5);expect(w(ten).words).toBe('한 번');
 // Two videos do, and the words count them.
 const two=[link('for',{video:'p1'}),link('for',{video:'p2'})];
 expect(w(two)).toMatchObject({words:'영상 2편에서 직접, 마지막 2026-12'});expect(w(two).weight).toBeGreaterThan(ONE_VIDEO);
 // In another craft it says nothing of this kind of video, until the hand has been there too.
 expect(w(two,{at:{...at,craft:TALK}})).toMatchObject({elsewhere:true,words:'공포 게임 방송 2편에서. 이런 영상에서는 아직 없음'});
 expect(w([...two,link('for',{video:'p3',craft:TALK,craft_name:'토크 예능'})],{at:{...at,craft:TALK}}).words).toBe('영상 3편에서 직접, 마지막 2026-12');
 // Tellings: ten in one video weigh as one, and are counted apart from what the creator did.
 const tell=(video,more)=>link('for',{video,backing:'told',told:'길게 두라고 했다',...more}),tellings=Array.from({length:10},()=>tell('p1'));
 expect(entriesOf(tellings)).toMatchObject([{for:1,against:0,told:true}]);
 expect(w([tell('p1'),tell('p2'),tell('p3')]).words).toBe('연결한 AI가 전한 말, 영상 3편');
 expect(w([...two,tell('p3'),tell('p4'),tell('p5')]).words).toBe('직접 2편 · 연결한 AI가 전한 말 3편');
 // A telling beside the hand in the same video adds nothing; one where the hand moved the same thing the other way counts nothing.
 expect(entriesOf([link('for'),tell('p1')])).toMatchObject([{told:false,for:1}]);expect(entriesOf([link('for'),tell('p1')])[0].links).toHaveLength(1);
 expect(entriesOf([tell('p7')],{hands:new Map([['p7',new Set([SHORT])]])})).toEqual([]);
 // Tellings against a sentence the creator wrote leave it where it was.
 const contrary=['p4','p5','p6'].map(v=>link('against',{video:v,backing:'told',acts:[{subject:SHORT,n:1}]}));
 expect(w([...two,...contrary],{memory:{pinned:true}}).weight).toBe(w(two,{memory:{pinned:true}}).weight);
 // And the same for what the hand made or the creator said: what an agent passed on never outweighs it.
 expect(w([...two,...contrary]).weight).toBe(w(two).weight);expect(w([...two,...contrary]).words).toBe(w(two).words);
 const spoken=[link('for',{video:'p1',backing:'words',acts:[]})];expect(w([...spoken,...contrary]).weight).toBe(w(spoken).weight);
 // Against what only tellings hold, tellings count.
 const heard=[tell('p1'),tell('p2')];
 expect(w([...heard,...contrary]).weight).toBeLessThan(0);expect(w([...heard,...contrary]).words).toBe('여기서는 다르게 하신 적이 3편');
 // The hand against what the hand made counts as ever.
 expect(w([...two,...['p4','p5','p6'].map(v=>link('against',{video:v,acts:[{subject:SHORT,n:1}]}))]).weight).toBeLessThan(0);
 // An exception nobody settled: its first video takes nothing from the rule, from the second on they count against it.
 const ex=n=>unsettled(entriesOf(Array.from({length:n},(_,i)=>link('for',{video:'x'+i,acts:[{subject:SHORT,n:1}]}))));
 expect(w(two,{exceptions:ex(1)}).weight).toBe(w(two).weight);
 expect(w(two,{exceptions:ex(2)}).weight).toBeLessThan(w(two).weight);
 expect(w(two,{exceptions:ex(4)}).weight).toBeLessThanOrEqual(0);
 // The ruler: how alike moments are, by this creator's own pairs. Without three videos, craft and stage decide.
 expect(nearOf({videos:2,q:[.1]},one(),{...at,text:'놀라는 장면 뒤'})).toBe(1);expect(nearOf(null,one({stage:'sound'}),at)).toBe(0);
 const ruler=rulerOf([one({video:'a',situation:'놀라는 장면 바로 뒤'}),one({video:'b',situation:'놀란 장면 바로 뒤 정적'}),one({video:'c',situation:'게스트 소개 오프닝'}),one({video:'d',situation:'결말 직전의 뜸'})]);
 expect(ruler.videos).toBe(4);expect(ruler.q).toHaveLength(21);
 expect(nearOf(ruler,one(),{...at,text:'놀라는 장면 바로 뒤'})).toBe(1);expect(nearOf(ruler,one(),{...at,text:'썸네일 글자 색'})).toBe(0);
 expect(weigh([{for:1,against:0,at:now,near:1}],{now})).toBeCloseTo(1/3,5);
});
