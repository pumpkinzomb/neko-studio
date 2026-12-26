// Memories: experiences with the same diagnosis under one sentence, what stands beside the sentence, a few of them per
// role, looking back, and how they go when the creator removes something. On PostgreSQL, with the pure parts first.
import {expect,it} from 'vitest';
import {createCompactor} from '../compactor.mjs';
import {EXPERIENCE_CHARS} from '../experience.mjs';
import {leadOf,MERGE,MERGE_ASK,MERGE_READ,memoryLine,planMerge,sentence} from '../memory-merge.mjs';
import {HAND,may,NOTHING,OWN,restsOn,standingOf,survivor,TOLD,WORDS} from '../memory-standing.mjs';
import {wordPrint} from '../memory-core.mjs';
import {acceptUnits} from '../compaction.mjs';
import {createGone} from './gone.mjs';
import {rulerOf,rulerSlowly,RULER_PAIRS} from '../memory-weight.mjs';
import {draft,studioTest as db} from '../test/memory-studio.mjs';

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

it('lets code say which way the creator went, whatever a writer says',()=>{
 const m=memory({text:'정적을 짧게 정리한다',acts:[{subject:LONG}]}),longer=[one({video:'p1'}),one({video:'p2'}),one({video:'p3'})],shorter=one({video:'p4',acts:[{subject:SHORT,n:1}]}),unmeasured=one({video:'p5',acts:[],backing:'words'});
 const answer={links:[...longer,shorter,unmeasured].map((e,i)=>({unit:'e'+(i+1),memory:'k1',side:i===4?'against':'for'}))};
 const plan=planMerge(answer,{experiences:[...longer,shorter,unmeasured],memories:[m]});
 expect(plan.links.map(l=>[l.side,l.by_code])).toEqual([['for',true],['for',true],['for',true],['against',true],['against',false]]);
 // An agent's word stands for a telling only: the creator's hand or words with nothing measured are unclear.
 const told=one({video:'p6',acts:[],backing:'told',told:'길게 두라고 했다'});
 expect(planMerge({links:[{unit:'e1',memory:'k1',side:'for'},{unit:'e2',memory:'k1',side:'for'},{unit:'e3',memory:'k1',side:'against'}]},{experiences:[shorter,unmeasured,told],memories:[m],byAgent:true}).links.map(l=>l.side)).toEqual(['against','unclear','against']);
});
it('makes a new memory only from something read, never from opposite ways, and never with a number, a quote or a rule in it',()=>{
 const a=one({video:'p1'}),b=one({video:'p2'}),c=one({video:'p3',acts:[{subject:SHORT,n:1}]});
 const make=(text,more={})=>planMerge({links:[{unit:'e1',memory:'new1',side:'for'},{unit:'e2',memory:'new1',side:'for'},{unit:'e3',memory:'new1',side:'for'}],texts:[{memory:'new1',text}]},{experiences:[a,b,c],memories:[],...more});
 const plan=make('공포 방송에서 놀란 뒤 바로 넘기면 공포가 남을 틈이 없어, 제작자는 그 뒤의 정적을 길게 두었다');
 expect(plan.created).toMatchObject([{key:'new1',acts:[{subject:LONG}],writer:'provider'}]);
 // The one that went the other way stays unmerged.
 expect(plan.links.map(l=>l.experience)).toEqual([a.id,b.id]);
 for(const bad of ['정적은 4초 넘게 둔다','제작자는 "여긴 길어야 해"라고 했다','놀란 뒤에는 항상 정적을 길게 둔다','어느 영상이든 정적을 반드시 둔다'])expect(make(bad).created[0].text).toBe(OFF);
 expect(make('좋은 문장이다',{refused:new Set(['new1'])}).created[0].text).toBe(OFF);
 // What the creator removed is not written again, by its print.
 const print=t=>wordPrint(t,'alice'),gone=[print('놀란 뒤의 정적은 길게 둔다.')];
 expect(sentence('놀란 뒤의 정적은 길게 둔다',{prints:gone,print})).toBe('');
 // Nothing read and no tallies from two videos: no memory.
 expect(planMerge({links:[{unit:'e1',memory:'new1',side:'for'}],texts:[{memory:'new1',text:'자막을 고친다'}]},{experiences:[one({off_text:'',tally:true})],memories:[]}).created).toEqual([]);
 expect(planMerge({links:[{unit:'e1',memory:'new1'},{unit:'e2',memory:'new1'}],texts:[{memory:'new1',text:'자막 시간을 손으로 맞춘다'}]},{experiences:[one({off_text:'',tally:true}),one({video:'p2',off_text:'',tally:true})],memories:[]}).created).toHaveLength(1);
 // A label an agent wrote into its sentence does not stay in it.
 expect(make('좋다 · 제작자가 직접: 길게',{byAgent:true}).created[0]).toMatchObject({text:'좋다, 길게',writer:'agent'});
});
it('keeps the creator\'s own sentence, and lets an agent rewrite only what an agent wrote',()=>{
 const pinned=memory({pinned:true,writer:'creator'}),mine=memory({writer:'agent'}),theirs=memory();
 const texts=[{memory:'k1',text:'새 문장 하나'},{memory:'k2',text:'새 문장 둘'},{memory:'k3',text:'새 문장 셋'}];
 const experiences=[one(),one(),one()],links=[1,2,3].map(i=>({unit:'e'+i,memory:'k'+i,side:'for'}));
 expect(planMerge({links,texts},{experiences,memories:[pinned,mine,theirs]}).texts.map(t=>t.memory)).toEqual([mine.id,theirs.id]);
 expect(planMerge({links,texts},{experiences,memories:[pinned,mine,theirs],byAgent:true}).texts).toEqual([{memory:mine.id,text:'새 문장 둘',lead:'',writer:'agent'}]);
 // A sentence changes only with something new under it, or when it has to be written again: never for nothing.
 expect(planMerge({links:[],texts},{memories:[pinned,mine,theirs]}).texts).toEqual([]);
 expect(planMerge({links:[],texts},{memories:[pinned,{...mine,stale:true},{...theirs,stale:true}]}).texts.map(t=>t.memory)).toEqual([mine.id,theirs.id]);
});
it('looks back: joins what is the same, settles an exception only on recorded words, and replaces only on evidence',()=>{
 const rule=memory({links:[link('for',{video:'p1'}),link('for',{video:'p2'})]}),twin=memory({created_at:new Date('2026-11-10'),links:[link('for',{video:'p3'})]}),other=memory({acts:[{subject:SHORT}]}),bare=memory({acts:[]});
 const pairs=(a,b,is,quote='')=>({links:[],pairs:[{a,b,is,quote}]});
 // Same: the newer goes into the older; the creator's own stays; opposite ways are never one.
 expect(planMerge(pairs('k1','k2','same'),{memories:[rule,twin]}).joins).toEqual([{from:twin.id,into:rule.id}]);
 expect(planMerge(pairs('k1','k2','same'),{memories:[rule,{...twin,pinned:true}]}).joins).toEqual([{from:rule.id,into:twin.id}]);
 expect(planMerge(pairs('k1','k2','same'),{memories:[{...rule,pinned:true},{...twin,pinned:true}]}).joins).toEqual([]);
 expect(planMerge(pairs('k1','k2','same'),{memories:[rule,other]}).joins).toEqual([]);
 // An agent joins only what the creator's acts show to be the same.
 expect(planMerge(pairs('k1','k2','same'),{memories:[rule,bare],byAgent:true}).joins).toEqual([]);
 expect(planMerge(pairs('k1','k2','same'),{memories:[rule,twin],byAgent:true}).joins).toHaveLength(1);
 // Exception: the quote has to be in a message Studio recorded, or failing that in a counting telling.
 const said=memory({acts:[{subject:SHORT}],links:[link('for',{video:'p4',acts:[{subject:SHORT,n:1}],backing:'words',said:['여긴 바로 웃겨야 되는 데라 짧게 가자']})]});
 const told=memory({acts:[{subject:SHORT}],links:[link('for',{video:'p4',acts:[{subject:SHORT,n:1}],backing:'told',told:'바로 웃겨야 되는 데라 짧게 가자고 했다'})]});
 const loose=memory({acts:[{subject:SHORT}],links:[link('for',{video:'p4',acts:[{subject:SHORT,n:1}],backing:'none',told:'바로 웃겨야 되는 데라 짧게 가자고 했다'})]});
 const ex=(m,quote)=>planMerge(pairs('k1','k2','exception',quote),{memories:[rule,m]}).excepts;
 expect(ex(said,'여긴 바로 웃겨야 되는 데라 짧게 가자')).toEqual([{memory:said.id,rule:rule.id,settled_by:'creator'}]);
 // A few characters found somewhere in a message say nothing: it has to be a whole sentence of theirs.
 expect(ex(said,'바로 웃겨야 되는 데라')).toEqual([{memory:said.id,rule:rule.id,settled_by:''}]);
 expect(ex(said,'여기는 분위기가 다르다')).toEqual([{memory:said.id,rule:rule.id,settled_by:''}]);
 expect(ex(said,'')).toEqual([{memory:said.id,rule:rule.id,settled_by:''}]);
 expect(ex(told,'바로 웃겨야 되는 데라 짧게 가자고 했다')).toEqual([{memory:told.id,rule:rule.id,settled_by:'told'}]);
 expect(ex(loose,'바로 웃겨야 되는 데라 짧게 가자고 했다')).toEqual([{memory:loose.id,rule:rule.id,settled_by:''}]);
 // The creator's hand against an exception a telling had settled opens it again.
 expect(planMerge({links:[{unit:'e1',memory:'k1',side:'for'}]},{experiences:[one({video:'p9'})],memories:[{...told,settled_by:'told'}]}).unsettle).toEqual([told.id]);
 // Replaced: one contrary video and no recorded words is not enough; two videos are, and so are the creator's words. Never the creator's own sentence.
 const against=n=>({...rule,links:[...rule.links,...Array.from({length:n},(_,i)=>link('against',{video:'x'+i,acts:[{subject:SHORT,n:1}]}))]});
 expect(planMerge(pairs('k1','k2','replaced'),{memories:[against(1),other]}).replaced).toEqual([]);
 expect(planMerge(pairs('k1','k2','replaced'),{memories:[against(2),other]}).replaced).toEqual([{rule:rule.id,into:other.id}]);
 expect(planMerge(pairs('k1','k2','replaced','여긴 바로 웃겨야 되는 데라 짧게 가자'),{memories:[against(1),said]}).replaced).toHaveLength(1);
 expect(planMerge(pairs('k1','k2','replaced','바로 웃겨야'),{memories:[against(1),said]}).replaced).toEqual([]);
 expect(planMerge(pairs('k1','k2','replaced'),{memories:[{...against(3),pinned:true},other]}).replaced).toEqual([]);
});

// ---------------------------------------------------------------- what stands above what (memory-standing.mjs)
const told=(video,more={})=>one({video,backing:'told',reading:'told',told:'짧게 하라고 했다',acts:[{subject:SHORT,n:1}],...more});
it('ranks the creator\'s own sentence above their hand, their hand above their words, and those above a telling',()=>{
 const own=memory({pinned:true,writer:'creator'}),hand=memory({links:[link('for')]}),words=memory({links:[link('for',{backing:'words',acts:[]})]}),tell=memory({links:[{side:'for',...told('p1')}]}),none=memory();
 expect([own,hand,words,tell,none].map(m=>standingOf(m))).toEqual([OWN,HAND,WORDS,TOLD,NOTHING]);
 // One hand unit among any number of tellings is the hand's.
 expect(standingOf(memory({links:[link('for'),...['a','b','c'].map(v=>({side:'for',...told(v)}))]}))).toBe(HAND);
 // What went against it, or happened once, is not what it rests on.
 expect(standingOf(memory({links:[link('against'),link('for',{once:true})]}))).toBe(NOTHING);
});
it('lets nobody but the creator do anything to the creator\'s own sentence, and no telling do anything to what the hand made',()=>{
 const own=memory({pinned:true,writer:'creator',links:[link('before')]}),hand=memory({links:['p1','p2','p3'].map(video=>link('for',{video}))}),words=memory({links:[link('for',{backing:'words',acts:[]})]}),tell=memory({acts:[],links:[{side:'for',...told('p1')}]});
 const tellings=['x1','x2','x3'].map(v=>({side:'against',...told(v)})),hands=['x1','x2'].map(video=>link('against',{video,acts:[{subject:SHORT,n:1}]})),said=['x1','x2'].map(video=>link('against',{video,backing:'words',acts:[]}));
 // Every change, by either writer, with every kind of evidence: the creator's sentence stays as it is.
 for(const what of ['text','except','away','replace','turn'])for(const by of ['provider','agent'])
  expect([what,by,may(what,own,{by,against:[...hands,...said,...tellings],said:true,into:hand,from:one()})]).toEqual([what,by,false]);
 // Tellings, however many, end nothing. The hand in two videos ends what the hand made; recorded words do not, unless they say so in a whole sentence.
 for(const m of [hand,words,tell])expect(may('replace',m,{against:tellings})).toBe(false);
 expect(may('replace',hand,{against:hands})).toBe(true);expect(may('replace',hand,{against:hands.slice(0,1)})).toBe(false);
 expect(may('replace',hand,{against:said})).toBe(false);expect(may('replace',words,{against:said})).toBe(true);expect(may('replace',hand,{said:true})).toBe(true);
 // An agent's answer ends nothing the hand made, whatever it brings.
 expect(may('replace',hand,{by:'agent',against:hands,said:true})).toBe(false);expect(may('replace',tell,{by:'agent',against:hands})).toBe(true);
 // A sentence goes into another only when that one stands at least as high.
 expect([may('away',hand,{into:tell}),may('away',tell,{into:hand}),may('away',hand,{into:own}),may('away',words,{into:hand})]).toEqual([false,true,true,true]);
 expect(survivor(tell,hand)[0]).toBe(hand);expect(survivor(hand,own)[0]).toBe(own);
 // The measured way is the hand's: a telling says it only while nothing else does, and never turns what the hand set.
 expect([may('turn',hand,{from:told('x')}),may('turn',tell,{from:told('x')}),may('turn',tell,{from:one()}),may('turn',hand,{from:one()})]).toEqual([false,true,true,false]);
 // An agent rewrites only what an agent wrote, or what has to be written again.
 expect([may('text',hand,{by:'agent'}),may('text',{...hand,writer:'agent'},{by:'agent'}),may('text',{...hand,stale:true},{by:'agent'}),may('text',hand)]).toEqual([false,true,true,true]);
});
it('says who a memory rests on, and "by hand" only for what the hand did',()=>{
 const tellings=memory({writer:'agent',acts:[{subject:SHORT}],links:['p1','p2','p3'].map(v=>({side:'for',...told(v)}))});
 expect(restsOn(tellings)).toMatchObject({label:'연결한 AI가 정리함',did:'AI가 한 편집: 컷 길이를 더 짧게',hand:false,byHand:''});
 expect(restsOn({...tellings,writer:'provider'})).toMatchObject({label:'연결한 AI가 전한 말',did:'AI가 한 편집: 컷 길이를 더 짧게'});
 // The hand moved one thing, an agent's own edits another: each is said to be whose it is.
 const both=memory({acts:[{subject:LONG},{subject:'framing.zoom:+'}],links:[link('for'),{side:'for',...told('p2',{acts:[{subject:'framing.zoom:+',n:1}]})}]});
 expect(restsOn(both).did).toMatch(/^제작자가 직접: 컷 길이를 더 길게 · AI가 한 편집: [^·]+$/);
 // An agent's sentence never stands under the creator's name; a reading does only where no telling stands beside it.
 const said=link('for',{backing:'words',reading:'creator',acts:[]});
 expect(restsOn(memory({acts:[],links:[said]})).label).toBe('나눈 이야기에서');
 // One reading from their words among readings that are a model's own: the sentence over them is a reading.
 expect(restsOn(memory({links:[said,link('for',{video:'p2'}),link('for',{video:'p3'})]})).label).toBe('PD가 이해한 것');
 expect(restsOn(memory({acts:[],links:[said,link('for',{video:'p2',off_text:''})]})).label).toBe('나눈 이야기에서');
 expect(restsOn(memory({acts:[],writer:'agent',links:[said]})).label).toBe('연결한 AI가 정리함');
 expect(restsOn(memory({acts:[],links:[said,...['a','b'].map(v=>({side:'for',...told(v,{acts:[]})}))]})).label).toBe('PD가 이해한 것');
 expect(restsOn(memory({pinned:true,writer:'creator',links:[link('before')]}))).toMatchObject({label:'제작자가 씀',did:'제작자가 직접: 컷 길이를 더 길게',hand:true});
 expect(restsOn({...tellings,lang:'en'})).toMatchObject({label:'put together by an agent',did:expect.stringMatching(/^edits an agent made: /)});
 // The same words in the material a writer is given.
 expect(memoryLine(tellings,'k1',tellings.links)).toBe('[k1] 공포 게임 방송 · 놀란 뒤의 정적은 장면의 일부로 둔다 · AI가 한 편집: 컷 길이를 더 짧게, 영상 3편 · (다시 쓸 수 있음)');
});
it('lets tellings neither replace nor join away what the hand made, and takes a quote only as a whole sentence',()=>{
 // The reviewer's case: by hand in three videos, an agent's tellings from two others, and "replaced".
 const rule=memory({links:['p1','p2','p3'].map(video=>link('for',{video}))}),other=memory({acts:[{subject:SHORT}],writer:'agent',links:[]}),t=['x1','x2'].map(v=>told(v));
 const answer={links:[{unit:'e1',memory:'k1',side:'against'},{unit:'e2',memory:'k1',side:'against'}],pairs:[{a:'k1',b:'k2',is:'replaced',quote:''}]};
 for(const byAgent of [true,false])expect(planMerge(answer,{experiences:t,memories:[rule,other],byAgent}).replaced).toEqual([]);
 // Four characters of any message replaced it, and settled an exception as the creator's. What the hand made is not filed inside a telling's memory at all.
 const loose=memory({links:[...['p1','p2','p3'].map(video=>link('for',{video})),link('against',{video:'p9',acts:[],backing:'words',said:['이 부분 자막 색 좀 바꿔줘']})]});
 for(const byAgent of [true,false]){
  expect(planMerge({links:[],pairs:[{a:'k1',b:'k2',is:'replaced',quote:'이 부분'}]},{memories:[loose,other],byAgent}).replaced).toEqual([]);
  expect(planMerge({links:[],pairs:[{a:'k2',b:'k1',is:'exception',quote:'자막 색'}]},{memories:[loose,other],byAgent}).excepts).toEqual([]);
 }
 // The same as "same": the hand's sentence stays, whichever is older, and an agent's goes into it.
 const old=memory({writer:'agent',created_at:new Date('2026-09-01'),acts:[{subject:LONG}],links:['a','b'].map(v=>({side:'for',...told(v,{acts:[{subject:LONG,n:1}]})}))});
 expect(planMerge({links:[],pairs:[{a:'k1',b:'k2',is:'same'}]},{memories:[old,rule]}).joins).toEqual([{from:old.id,into:rule.id}]);
});
it('settles the way a memory stands for before any side, and carries it along when two are joined',()=>{
 // Two hand edits that went opposite ways, both called "for", under a memory without a measured way.
 const m=memory({acts:[],links:[link('for',{backing:'words',acts:[],video:'p0'})]}),a=one({video:'p1'}),b=one({video:'p2',acts:[{subject:SHORT,n:1}],at:new Date('2026-12-02')});
 const plan=planMerge({links:[{unit:'e2',memory:'k1',side:'for'},{unit:'e1',memory:'k1',side:'for'}]},{experiences:[a,b],memories:[m]});
 expect(plan.acts).toEqual([{memory:m.id,acts:[{subject:LONG}]}]);
 expect(plan.links.map(l=>[l.experience,l.side,l.by_code])).toEqual([[b.id,'against',true],[a.id,'for',true]]);
 // A newer memory with a measured way joined into an older one without: the way is kept, so a contrary hand is against by code.
 const old=memory({acts:[],created_at:new Date('2026-10-01'),links:[link('for',{video:'p5'})]}),neu=memory({links:['p1','p2'].map(video=>link('for',{video}))}),short=one({video:'p7',acts:[{subject:SHORT,n:1}]});
 const joined=planMerge({links:[{unit:'e1',memory:'k1',side:'for'}],pairs:[{a:'k1',b:'k2',is:'same'}]},{experiences:[short],memories:[old,neu]});
 expect(joined.joins).toEqual([{from:neu.id,into:old.id}]);expect(joined.acts.at(-1)).toEqual({memory:old.id,acts:[{subject:LONG}]});
});
it('lets a memory be filed as an exception only of one that stands at least as high',()=>{
 const hand=memory({text:'놀란 뒤의 정적은 길게 두었다',links:[link('for',{video:'p1'}),link('for',{video:'p2'})]});
 const told=memory({text:'늘어지면 지루해서 짧게 넘겼다',writer:'agent',acts:[{subject:SHORT}],links:[link('for',{video:'p3',backing:'told',told:'짧게 하라고 했다',acts:[{subject:SHORT,n:1}]})]});
 const ex=(a,b,byAgent)=>planMerge({links:[],pairs:[{a,b,is:'exception',quote:''}]},{experiences:[],memories:[hand,told],byAgent}).excepts;
 // What the hand made is not put inside what an agent passed on, by an agent or by the provider.
 expect(ex('k2','k1',true)).toEqual([]);expect(ex('k2','k1',false)).toEqual([]);
 // The other way round stands: the telling's memory inside the hand's.
 expect(ex('k1','k2',true)).toEqual([{memory:told.id,rule:hand.id,settled_by:''}]);
 expect(may('except',hand,{into:told})).toBe(false);expect(may('except',told,{into:hand})).toBe(true);
});
it('keeps the few words a memory is known by only when they are few, with no number, quote or word that makes a rule of it',()=>{
 expect(leadOf('놀란 뒤의 반응이 잘리는 걸 싫어해요.')).toBe('놀란 뒤의 반응이 잘리는 걸 싫어해요');
 for(const bad of ['컷은 3초보다 길게','항상 길게 둔다','반응은 끝까지 살려야 한다','여운을 남길 것','"여운"을 아낀다','짧게','무엇: 여운','놀란 뒤 스트리머가 긴장을 풀거나 숨을 고르는 반응을 자르면 보는 사람은 놀람만 받는다'])expect(leadOf(bad)).toBe('');
 // They go with the sentence they were written for: where the sentence is refused and a reading stands in, there are none.
 const e=[1,2].map(i=>one({video:'v'+i})),answer={links:e.map((_,i)=>({unit:'e'+(i+1),memory:'new1',side:'for'})),texts:[{memory:'new1',text:'놀란 뒤가 잘리면 여운이 없어서 길게 두었다',lead:'놀란 뒤가 잘리는 걸 싫어해요'}]};
 expect(planMerge(answer,{experiences:e,memories:[]}).created[0]).toMatchObject({text:'놀란 뒤가 잘리면 여운이 없어서 길게 두었다',lead:'놀란 뒤가 잘리는 걸 싫어해요'});
 expect(planMerge(answer,{experiences:e,memories:[],refused:new Set(['new1'])}).created[0]).toMatchObject({lead:''});
 expect(planMerge({...answer,texts:[{...answer.texts[0],lead:'여운은 반드시 남긴다'}]},{experiences:e,memories:[]}).created[0]).toMatchObject({lead:''});
 // The second reader says the few words read otherwise than the sentence: the sentence stays and leads by itself.
 expect(planMerge(answer,{experiences:e,memories:[],noLead:new Set(['new1'])}).created[0]).toMatchObject({text:'놀란 뒤가 잘리면 여운이 없어서 길게 두었다',lead:''});
 // The writer is asked for one spoken sentence with one possible meaning, and for no subject in the sentence: the page is read by the creator.
 expect(MERGE).toContain('text를 읽지 않은 사람도 어느 쪽인지 한 가지로만 알 수 있어야 한다');expect(MERGE).toContain('제작자를 주어로 적지 않는다');expect(MERGE).not.toContain('아끼는지');
 expect(MERGE_ASK).toContain('read alone, it must have only one possible meaning');
});
it('never makes the creator\'s own sentence an exception, and keeps exceptions one level deep',()=>{
 const rule=memory({links:[link('for')]}),own=memory({pinned:true,writer:'creator',acts:[],links:[link('before',{backing:'words',acts:[]})]}),third=memory({acts:[{subject:SHORT}],links:[link('for',{acts:[{subject:SHORT,n:1}]})]});
 const ex=(pairs,memories)=>planMerge({links:[],pairs},{memories}).excepts.map(x=>[x.memory,x.rule]);
 expect(ex([{a:'k1',b:'k2',is:'exception'}],[rule,own])).toEqual([]);
 // The pinned one may be the rule of another; it is never the one that is put under something.
 expect(ex([{a:'k2',b:'k1',is:'exception'}],[rule,own])).toEqual([[rule.id,own.id]]);
 // Each called an exception of the other: the first stands, the circle does not.
 expect(ex([{a:'k1',b:'k2',is:'exception'},{a:'k2',b:'k1',is:'exception'}],[rule,third])).toEqual([[third.id,rule.id]]);
 // An exception is no rule, and a rule no exception.
 const under={...third,except_of:rule.id},fourth=memory({acts:[],links:[link('for',{backing:'words',acts:[]})]});
 expect(ex([{a:'k2',b:'k3',is:'exception'}],[rule,under,fourth])).toEqual([]);expect(ex([{a:'k3',b:'k1',is:'exception'}],[rule,under,fourth])).toEqual([]);
 // A new memory named as an exception of an exception stands by itself.
 expect(planMerge({links:[{unit:'e1',memory:'new1',side:'for'}],texts:[{memory:'new1',text:'웃기는 대목은 바로 넘겼다',except_of:'k2'}]},{experiences:[one({video:'p8'})],memories:[rule,under]})).toMatchObject({created:[{except_of:null}],excepts:[]});
});

// ---------------------------------------------------------------- on PostgreSQL
const TEXT='공포 방송에서 놀란 뒤 바로 넘기면 공포가 남을 틈이 없어, 제작자는 그 뒤의 정적을 길게 두었다';
const kit=({pg,m,stores})=>{
 const q=(sql,p)=>pg.db.query(sql,p);
 let n=0;
 /** One experience straight into the store, as a compression left it. Later ones are newer. */
 const happen=async(more={})=>{
  const e={video:'p1',craft:HORROR,craft_name:'공포 게임 방송',stage:'editor',situation:'놀라는 장면 바로 뒤',gist:'에이전트: 컷 길이를 더 짧게. 제작자가 직접: 컷 길이를 더 길게',acts:[LONG],off:OFF,told:'',backing:'hand',reading:'model',tally:false,records:[],writer:'provider',...more};
  await q("INSERT INTO pd_reviews(account_id,project_id) VALUES('alice',$1) ON CONFLICT DO NOTHING",[e.video]);
  await q("INSERT INTO pd_characters(account_id,project_id,text,craft) VALUES('alice',$1,$2,$3) ON CONFLICT DO NOTHING",[e.video,'무엇: '+e.craft_name,e.craft]);
  return (await q(`INSERT INTO pd_experiences(account_id,project_id,video,at,craft,craft_name,stage,situation,fact,gist,acts,off_text,told,reading,tally,records,writer,backing)
    VALUES('alice',$1,$1,now()-interval '10 days'+$2*interval '1 minute',$3,$4,$5,$6,$7,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,[e.video,n++,e.craft,e.craft_name,e.stage,e.situation,e.gist,JSON.stringify(e.acts.map(subject=>({subject,n:1}))),e.off,e.told,e.reading,e.tally,JSON.stringify(e.records),e.writer,e.backing])).rows[0].id;
 };
 /** The creator's own model, answering what the test says. */
 const provider=(answers,seen=[])=>createCompactor({stores:{pdMemory:()=>m},loadEndpoint:async()=>({baseUrl:'https://llm.example/v1',apiKey:'k',model:'studio-model'}),usageStore:{record:async()=>{}},
  fetchImpl:async(_,init)=>{seen.push(JSON.parse(init.body).messages.map(x=>x.content).join('\n\n'));const a=answers.shift();return a===undefined?new Response('no',{status:500}):Response.json({choices:[{message:{content:JSON.stringify(a)}}]})}});
 const memories=async()=>(await q(`SELECT m.*,coalesce((SELECT json_agg(json_build_object('side',l.side,'by_code',l.by_code,'video',e.video,'final',l.final) ORDER BY e.at) FROM pd_memory_links l JOIN pd_experiences e ON e.id=l.experience_id
   WHERE l.memory_id=m.id AND l.ended_at IS NULL),'[]') AS links FROM pd_memories m WHERE m.account_id='alice' ORDER BY m.created_at,m.id`)).rows;
 const all=(k,memory='new1',side='for')=>Array.from({length:k},(_,i)=>({unit:'e'+(i+1),memory,side}));
 const act=async(p,a)=>m.change(p,{...a,revision:(await m.read(p)).revision});
 /** A new horror video an agent starts work on. */
 const open=async(p,craft=HORROR,name='공포 게임 방송')=>{await stores.edits('timeline').save(p,0,draft());await q("INSERT INTO pd_characters(account_id,project_id,text,craft) VALUES('alice',$1,$2,$3) ON CONFLICT DO NOTHING",[p,'무엇: '+name,craft])};
 const month=new Date(Date.now()-10*864e5+6e5).toISOString().slice(0,7);
 return {q,happen,provider,memories,all,act,open,month};
};
/** Three videos in which the creator made the quiet after a scare long again, six experiences in all. */
const three=async k=>{const ids=[];for(const video of ['p1','p1','p2','p2','p3','p3'])ids.push(await k.happen({video}));return ids};
const ask=(s,p='u1',more={})=>s.as('Gemini CLI',p,'g9')('skills_resolve',{intent:'놀라는 장면 뒤 길이를 어떻게 할까',situation:'놀라는 장면 바로 뒤',...more});

db('merges when six have piled up, and shows the sentence with what the creator did beside it',async s=>{
 const k=kit(s),{m}=s,seen=[];
 for(const video of ['p1','p1','p2','p2','p3'])await k.happen({video});
 // Five wait.
 expect(await k.provider([],seen).merge('p1')).toBe('nothing_due');expect(seen).toEqual([]);
 await k.happen({video:'p3'});
 // The writer words it the wrong way round; what the creator did stands beside it all the same.
 expect(await k.provider([{links:k.all(6),texts:[{memory:'new1',text:'놀란 뒤의 정적을 짧게 정리한다'}]},{wrong:[]}],seen).merge('p1')).toEqual({merged:6});
 expect(seen[0]).toContain('[e1] 공포 게임 방송 · editor · ');expect(seen[1]).toContain('[new1] 놀란 뒤의 정적을 짧게 정리한다');
 expect(await k.memories()).toMatchObject([{text:'놀란 뒤의 정적을 짧게 정리한다',acts:[{subject:LONG}],writer:'provider',state:'live',links:Array(6).fill({side:'for',by_code:true})}]);
 await k.open('u1');
 const {here}=(await ask(s)).experience;
 expect(here).toEqual([`공포 게임 방송 · PD가 이해한 것: 놀란 뒤의 정적을 짧게 정리한다 · 제작자가 직접: 컷 길이를 더 길게, 영상 3편에서 직접, 마지막 ${k.month}`]);
 // A video of the same matched genre that nobody has described yet is taken to be of that kind; one of another genre is not.
 // The genre is the main one of what was matched, wherever a tone stands beside it.
 await k.q("UPDATE pd_reviews SET genres='{tension,streamer}' WHERE project_id IN ('p1','p2','p3')");
 for(const p of ['q5','q23'])await s.stores.edits('timeline').save(p,0,draft());
 expect((await ask(s,'q5',{production_modes:['streamer']})).experience.here).toEqual(here);
 expect((await ask(s,'q23',{production_modes:['vlog']})).experience.here).toEqual(['공포 게임 방송 · PD가 이해한 것: 놀란 뒤의 정적을 짧게 정리한다 · 제작자가 직접: 컷 길이를 더 길게, 공포 게임 방송 3편에서. 이런 영상에서는 아직 없음']);
 // A plain fix with no reading and nothing measured stays in its own video.
 await k.happen({video:'p4',acts:[],off:'',gist:'제작자가 직접: 자막 바꿈',situation:'놀라는 장면 바로 뒤의 자막'});
 const fixes=async p=>JSON.stringify((await ask(s,p,{intent:'놀라는 장면 바로 뒤의 자막을 어떻게 할까',situation:'놀라는 장면 바로 뒤의 자막'})).experience?.here??[]);
 await s.stores.edits('timeline').save('p4',0,draft());
 expect(await fixes('p4')).toContain('제작자가 직접: 자막 바꿈');expect(await fixes('u1')).not.toContain('자막 바꿈');
 await k.q("DELETE FROM pd_experiences WHERE video='p4'");
 // No number of the weight is in a reply.
 expect(JSON.stringify(here)).not.toMatch(/0\.\d|weight/);
 // Nothing waits again until six more have piled up; then an edit that went the other way is against, whatever the writer says.
 expect(await k.provider([]).merge('p1')).toBe('nothing_due');
 for(let i=0;i<5;i++)await k.happen({video:'p4',acts:[],situation:'썸네일 글자',gist:'제작자가 말함',off:'글자가 얼굴을 가린다',backing:'words',stage:'designer'});
 await k.happen({video:'q4',acts:[SHORT],gist:'제작자가 직접: 컷 길이를 더 짧게'});
 expect(await k.provider([{links:[{unit:'e6',memory:'k1',side:'for'}]}],seen).merge('p1')).toEqual({merged:1});
 expect(seen.at(-1)).toMatch(/\[k1\] 공포 게임 방송 · 놀란 뒤의 정적을 짧게 정리한다 · 제작자가 직접: 컷 길이를 더 길게, 영상 3편/);
 expect((await k.memories())[0].links.at(-1)).toEqual({side:'against',by_code:true,video:'q4',final:false});
 // Everything that was given is merged, linked or not.
 expect((await k.q('SELECT count(*)::int AS n FROM pd_experiences WHERE merged_at IS NULL')).rows[0].n).toBe(0);
});
db('never cuts off what the creator did: a long sentence gives way to what stands beside it',async s=>{
 const k=kit(s),long='공포 게임 방송의 하이라이트에서 놀란 뒤의 침묵과 가쁜 숨과 헛웃음 같은 반응이 잘려 곧장 다음으로 넘어가면 긴장이 풀리는 과정이 사라져 놀라는 순간까지 덜 무섭게 느껴졌고 보는 사람은 그 반응까지 보러 오기 때문에 제작자는 덜어낸 구간을 되살렸다';
 // Videos of one kind, each described in its own words: one name stands for the kind.
 for(const [i,video] of ['p1','p1','p2','p2','p3','p3'].entries())await k.happen({video,craft_name:i<4?'공포 게임 방송을 짧게 추린 것 '+video:'공포 게임을 하는 스트리머의 방송에서 놀라는 순간을 뽑아 엮은 짧은 하이라이트',acts:i%2?[LONG]:['clips.count:+']});
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:long}]},{wrong:[]}]).merge('p1');
 // Everything the hand moved in the videos under it is what it stands for.
 expect((await k.memories())[0].acts).toEqual([{subject:'clips.count:+'},{subject:LONG}]);
 await k.open('u1');
 const [line]=(await ask(s)).experience.here;
 expect([...line].length).toBeLessThanOrEqual(240);
 expect(line.startsWith('공포 게임을 하는 스트리머의 방송에서 놀라는 순간을 … · PD가 이해한 것: 공포 게임 방송의 하이라이트에서 ')).toBe(true);
 expect(line.endsWith(` · 제작자가 직접: 컷 수를 더 많이, 컷 길이를 더 길게, 영상 3편에서 직접, 마지막 ${k.month}`)).toBe(true);
});
db('refuses a sentence a second reading names, keeps what failed for the next run, and makes four merges a day at most',async s=>{
 const k=kit(s);
 await three(k);
 // The call fails: nothing is merged and nothing is lost.
 expect(await k.provider([]).merge('p1')).toBe('failed');
 expect((await k.q('SELECT count(*)::int AS n FROM pd_experiences WHERE merged_at IS NULL')).rows[0].n).toBe(6);
 // The second reader names the sentence: the reading underneath stands in for it.
 expect(await k.provider([{links:k.all(6),texts:[{memory:'new1',text:'제작자는 정적이 길어야 한다고 말했다'}]},{wrong:['new1']}]).merge('p1')).toEqual({merged:6});
 expect((await k.memories())[0].text).toBe(OFF);
 // The same remark under two diagnoses is two memories.
 for(const video of ['p1','p2','p3'])await k.happen({video,off:'후렴의 긴 음이 끝나기 전에 화면이 넘어가 감정이 끊긴다',craft:TALK,craft_name:'뮤직비디오',situation:'후렴 최고음'});
 for(const video of ['p1','p2','p3'])await k.happen({video,off:'결말 앞의 뜸이 잘려 웃음이 터질 자리가 없다',situation:'실수담의 결말'});
 expect(await k.provider([{links:[...k.all(3),...k.all(6,'new2').slice(3)],texts:[{memory:'new1',text:'뮤직비디오에서 긴 음이 끝나기 전에 넘기면 감정이 끊긴다'},{memory:'new2',text:'토크에서 결말 앞의 뜸을 자르면 웃음이 터질 자리가 없다'}]},{wrong:[]}]).merge('p1')).toEqual({merged:6});
 expect((await k.memories()).map(x=>x.links.length)).toEqual([6,3,3]);
 // Two more runs today, done or failed, and the day is used up.
 await k.q("INSERT INTO pd_compactions(account_id,project_id,what,status,holder) VALUES('alice','','merge','failed','provider')");
 await three(k);
 expect(await k.provider([{links:[]}]).merge('p1')).toBe('nothing_due');
 await k.q("UPDATE pd_compactions SET at=at-interval '25 hours' WHERE what='merge'");
 expect(await k.provider([{links:[]}]).merge('p1')).toEqual({merged:0});
});
db('lets a connected agent merge when no provider is there: a pointer on a brief, the material when it asks, and stricter rules',async s=>{
 const k=kit(s),{m,as,stores}=s,agent=as('Claude Code','p1','g1');
 await stores.edits('timeline').save('p1',0,draft());
 // Tellings from three videos, and one thing the hand did the other way.
 for(const video of ['p2','p3','p4'])for(let i=0;i<2;i++)await k.happen({video,backing:'told',told:'제작자가 놀란 뒤에는 여운을 남기라고 했다',reading:'told',writer:'agent',gist:'에이전트: 컷 길이를 더 길게'});
 // With neither provider nor an agent's answer everything stays as it is.
 await m.prepareNote('p1','g1');
 const note=(await agent('skills_resolve',{intent:'놀라는 장면을 정리해줘'})).memory_note;
 expect(note).toEqual({merge:{id:expect.stringMatching(/^g\d+$/),read:'project_read memory=merge'}});
 // The material comes only when it is asked for, within its bound, in words.
 expect((await agent('project_read',{})).memory_merge).toBeUndefined();
 expect((await as('Claude Code','p1','other')('project_read',{memory:'merge'})).memory_merge).toBeUndefined();
 expect((await agent('project_read',{memory:'merge',blind_source:true})).memory_merge).toBeUndefined();
 const given=(await agent('project_read',{memory:'merge'})).memory_merge;
 expect(given).toMatchObject({id:note.merge.id,experiences:expect.any(Array),memories:[],pairs:[]});expect(given.experiences).toHaveLength(6);
 expect(JSON.stringify(given).length).toBeLessThanOrEqual(MERGE_READ);expect(given.experiences.join('\n')).not.toMatch(/\d초|→/);
 // A malformed answer leaves the edit saved and stores nothing.
 expect((await agent('timeline_edit',{operation:'zoom',clip_id:'c1',zoom:1.1,revision:1,work:{memory:{merge:note.merge.id,links:'everything'}}})).status).toBe('saved');
 expect(await k.memories()).toEqual([]);
 // A sentence with a word that makes a rule of it is refused: the telling's own reading stands in.
 expect((await agent('timeline_edit',{operation:'zoom',clip_id:'c1',zoom:1.2,revision:2,work:{memory:{merge:note.merge.id,links:k.all(6),texts:[{memory:'new1',text:'놀란 뒤에는 항상 여운을 남긴다'}]}}})).status).toBe('saved');
 await expect.poll(async()=>(await k.memories()).length,{timeout:15000}).toBe(1);
 expect((await k.memories())[0]).toMatchObject({text:OFF,writer:'agent',acts:[{subject:LONG}],links:Array(6).fill({side:'for'})});
 await k.open('u1');
 // Tellings alone, put together by an agent: the line says so in front, and the edits are the agent's own, not the creator's hand.
 expect((await ask(s)).experience.here[0]).toBe(`공포 게임 방송 · 연결한 AI가 정리함: ${OFF} · AI가 한 편집: 컷 길이를 더 길게, 연결한 AI가 전한 말, 영상 3편`);
 // The next one: the hand that went the other way is against by code, and the creator's unmeasured words are unclear, whatever the agent says.
 await k.happen({video:'q4',acts:[SHORT],gist:'제작자가 직접: 컷 길이를 더 짧게'});await k.happen({video:'q5',acts:[],backing:'words',gist:'제작자가 말함',off:'놀란 뒤가 길면 지루하다'});
 for(let i=0;i<4;i++)await k.happen({video:'q23',acts:[],backing:'told',told:'자막을 크게 하라고 했다',gist:'에이전트: 자막 바꿈',off:'자막이 작아 읽히지 않는다',situation:'말이 많은 구간'});
 await k.q("UPDATE pd_compactions SET offered_at=offered_at-interval '7 hours' WHERE holder='g1'");
 // The first sentence may be written again, so the edit before may already have prepared a merge for that alone, in the background. This one is to hold what came since.
 await k.q("UPDATE pd_compactions SET status='dropped' WHERE account_id='alice' AND what='merge' AND status='claimed'");
 await m.prepareNote('p1','g1');
 const next=(await agent('skills_resolve',{intent:'다음 장면'})).memory_note.merge,read=(await agent('project_read',{memory:'merge'})).memory_merge;
 expect(read.memories).toHaveLength(1);expect(read.memories[0]).toMatch(/^\[k1\] 공포 게임 방송 · .+ · AI가 한 편집: 컷 길이를 더 길게, 영상 3편 · \(다시 쓸 수 있음\)$/);
 // An agent's sentence for the creator's own is ignored, and so is a join of memories whose measured ways are not the same.
 await agent('timeline_edit',{operation:'zoom',clip_id:'c1',zoom:1.3,revision:3,work:{memory:{merge:next.id,links:[{unit:'e1',memory:'k1',side:'for'},{unit:'e2',memory:'k1',side:'for'},...k.all(6,'new1').slice(2)],texts:[{memory:'new1',text:'말이 많은 구간에서 자막이 작으면 읽히지 않는다'}],pairs:[{a:'k1',b:'new1',is:'same'}]}}});
 await expect.poll(async()=>(await k.memories()).length,{timeout:15000}).toBe(2);
 const [first,second]=await k.memories();
 expect(first.links.slice(-2)).toMatchObject([{side:'against',by_code:true,video:'q4'},{side:'unclear',by_code:false,video:'q5'}]);
 expect(second).toMatchObject({writer:'agent',state:'live',acts:[]});expect(first.state).toBe('live');
 // An answer to a claim somebody else has since done the work of stores nothing.
 for(let i=0;i<6;i++)await k.happen({video:'q23',situation:'엔딩',off:'끝이 갑자기 잘린다',gist:'제작자가 직접: 컷 길이를 더 길게'});
 await k.q("UPDATE pd_compactions SET offered_at=offered_at-interval '7 hours' WHERE holder='g1'");
 await m.prepareNote('p1','g1');
 const late=(await agent('skills_resolve',{intent:'엔딩'})).memory_note.merge;
 await k.q("UPDATE pd_compactions SET expires_at=now()-interval '1 minute' WHERE status='claimed'");
 expect(await k.provider([{links:[]}]).merge('p1')).toEqual({merged:0});
 expect(await m.answerNote('g1',{merge:late.id,links:k.all(6),texts:[{memory:'new1',text:'엔딩이 갑자기 잘리면 여운이 없다'}]})).toBe(0);
 expect(await k.memories()).toHaveLength(2);
});
db('keeps a few sentences per role, word for word while nothing changes, and gives them to an agent that takes the role over',async s=>{
 const k=kit(s),{m,pg}=s;
 await three(k);
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:TEXT}]},{wrong:[]}]).merge('p1');
 const pages=async()=>(await k.q('SELECT role,lines,updated_at FROM pd_pages ORDER BY role')).rows,[before]=await pages(),[{id}]=await k.memories();
 expect(before).toMatchObject({role:'editor',lines:[{memory:id,crafts:[HORROR],text:TEXT,from:'공포 게임 방송 3편에서 직접 · 제작자가 직접: 컷 길이를 더 길게'}]});
 // Built again with nothing changed: the same line, untouched.
 await m.sweep();
 expect(await pages()).toEqual([before]);
 // An agent that names the role reads the page, within the block; a call that names none, and a blind one, do not.
 await k.open('u1');
 const block=(await ask(s,'u1',{role:'editor'})).experience;
 expect(block.role_page??block.here).toHaveLength(1);expect(JSON.stringify(block)).toContain(TEXT);expect(JSON.stringify(block).length).toBeLessThanOrEqual(EXPERIENCE_CHARS+200);
 // A call that names no role works as pd. There is no page for pd yet, so it reads none.
 expect((await ask(s,'u1')).experience.role_page).toBeUndefined();
 expect((await ask(s,'u1',{role:'editor',blind_source:true})).experience).toBeUndefined();
 // With nothing asked about the moment, the page is what the role reads.
 const plain=(await s.as('Gemini CLI','u1','g9')('skills_resolve',{intent:'썸네일 색을 정리해줘',role:'editor'})).experience;
 expect(plain.role_page).toEqual(['PD가 이해한 것: '+TEXT+' · 공포 게임 방송 3편에서 직접 · 제작자가 직접: 컷 길이를 더 길게']);
 // Most work is recorded as pd. What was made there is pd's page, and a call that names no role, or pd, reads it.
 for(const video of ['p1','p1','p2','p2','p3','p3'])await k.happen({video,stage:'pd',acts:[SHORT],gist:'제작자가 직접: 컷 길이를 더 짧게',off:'도입이 길면 본론 전에 나간다',situation:'도입부'});
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:'도입이 길면 본론 전에 나가서, 도입을 짧게 두었다'}]},{wrong:[]}]).merge('p1');
 expect((await pages()).map(p=>p.role)).toEqual(['editor','pd']);
 const bare=s.as('Gemini CLI','u1','g9');
 for(const more of [{},{role:'pd'}]){
  const {experience:x}=await bare('skills_resolve',{intent:'썸네일 색을 정리해줘',...more});
  expect(x.role_page).toEqual(['PD가 이해한 것: 도입이 길면 본론 전에 나가서, 도입을 짧게 두었다 · 공포 게임 방송 3편에서 직접 · 제작자가 직접: 컷 길이를 더 짧게']);expect(JSON.stringify(x)).not.toContain(TEXT);
 }
 // Asked about a moment, it reads the line for the moment once, and the page beside it without that line again.
 const moment=(await bare('skills_resolve',{intent:'도입부 길이를 어떻게 할까',situation:'도입부'})).experience;
 expect(moment.here).toHaveLength(1);expect(moment.here[0]).toContain('도입을 짧게 두었다');expect(JSON.stringify(moment.role_page??[])).not.toContain('도입을 짧게 두었다');
 // A role that has no page of its own reads pd's; one that has, reads its own.
 expect((await bare('skills_resolve',{intent:'썸네일 색을 정리해줘',role:'designer'})).experience.role_page).toEqual([expect.stringContaining('도입을 짧게 두었다')]);
 expect((await bare('skills_resolve',{intent:'썸네일 색을 정리해줘',role:'editor'})).experience.role_page).toEqual([expect.stringContaining(TEXT)]);
 // The short form of a cold read keeps how the last job ended before any page line.
 expect(JSON.stringify((await bare('project_read')).experience??{}).length).toBeLessThanOrEqual(300);
 // A paused video is not counted.
 await pg.db.query("UPDATE pd_reviews SET paused=true WHERE project_id='p3'");await m.sweep();
 expect((await pages())[0].lines[0].from).toBe('공포 게임 방송 2편에서 직접 · 제작자가 직접: 컷 길이를 더 길게');
 await pg.db.query("UPDATE pd_reviews SET paused=false WHERE project_id='p3'");
 // The creator's own sentence is its line, and no writer changes it.
 await k.act('u1',{type:'rewrite_memory',id,text:'놀란 뒤에는 숨 돌릴 틈을 준다'});
 expect((await pages())[0].lines[0].text).toBe('놀란 뒤에는 숨 돌릴 틈을 준다');
 expect((await k.memories())[0]).toMatchObject({pinned:true,writer:'creator',text:'놀란 뒤에는 숨 돌릴 틈을 준다',history:[{text:TEXT}]});
 await three(k);
 await k.provider([{links:k.all(6,'k1'),texts:[{memory:'k1',text:'다른 문장으로 바꾼다'}]},{wrong:[]}]).merge('p1');
 expect((await k.memories())[0].text).toBe('놀란 뒤에는 숨 돌릴 틈을 준다');
 expect((await ask(s,'u1')).experience.here[0]).toMatch(/^공포 게임 방송 · 제작자가 씀: 놀란 뒤에는 숨 돌릴 틈을 준다 · 제작자가 직접: 컷 길이를 더 길게, 영상 \d편에서 직접/);
 // Removed: its line goes at once.
 await k.act('u1',{type:'remove_memory',id});
 expect((await pages()).map(p=>p.role)).toEqual(['pd']);expect(JSON.stringify(await pages())).not.toContain(id);
});
db('removes with the creator: an experience, a memory, a video, each as far as it reaches and no further',async s=>{
 const k=kit(s),{m,pg}=s,ids=await three(k);
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:TEXT}]},{wrong:[]}]).merge('p1');
 await k.open('u1');
 const shown=async()=>(await k.q("SELECT project_id,ids FROM pd_shown")).rows,line=async()=>(await ask(s)).experience?.here?.[0]??'',[{id}]=await k.memories(),log=async()=>(await k.q('SELECT count(*)::int AS n FROM pd_edit_log')).rows[0].n,rows=await log();
 const first=await line();
 expect(first).toContain(TEXT);expect((await shown())[0].ids).toEqual(expect.arrayContaining([id]));
 // A video is deleted: what happened in it stays under the memory, which reads the same, and its side is final.
 await m.clear('p3');
 expect(await line()).toBe(first);
 expect((await k.memories())[0].links.map(l=>[l.video,l.final])).toEqual([['p1',false],['p1',false],['p2',false],['p2',false],['p3',true],['p3',true]]);
 // One experience is removed: the block that carried the sentence it stood under is gone from the other video, and the sentence is held back until it is written again.
 await k.act('p1',{type:'remove_experience',id:ids[0]});
 expect(await shown()).toEqual([]);
 expect((await k.memories())[0]).toMatchObject({stale:true,history:[]});
 expect(await line()).not.toContain(TEXT);
 // That alone makes a merge due. Left unwritten, the reading underneath stands in; written, the new sentence is it.
 expect(await k.provider([{links:[],texts:[{memory:'k1',text:'놀란 뒤 바로 넘기면 공포가 남지 않아 정적을 길게 두었다'}]},{wrong:[]}]).merge('p1')).toEqual({merged:1});
 expect((await k.memories())[0]).toMatchObject({stale:false,text:'놀란 뒤 바로 넘기면 공포가 남지 않아 정적을 길게 두었다'});
 expect(await line()).toContain('정적을 길게 두었다 · 제작자가 직접: 컷 길이를 더 길게, 영상 3편에서 직접');
 // The memory is removed: its words and those under it go, in every table and every block; the records of edits stay.
 await k.act('u1',{type:'remove_memory',id});
 expect(await k.memories()).toMatchObject([{state:'removed',text:'',history:[],links:[]}]);
 expect((await k.q("SELECT count(*)::int AS n FROM pd_experiences WHERE state<>'removed'")).rows[0].n).toBe(0);
 expect(await shown()).toEqual([]);expect(await line()).toBe('');expect(await log()).toBe(rows);
 expect(JSON.stringify((await k.q("SELECT text,history FROM pd_memories UNION ALL SELECT off_text,'[]' FROM pd_experiences")).rows)).not.toMatch(/정적|공포/);
 // The same sentence is not written again, by whoever.
 await three(k);
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:'놀란 뒤 바로 넘기면 공포가 남지 않아 정적을 길게 두었다.'}]},{wrong:[]}]).merge('p1');
 // Nor does the reading that stood under it come back as one.
 expect((await k.memories()).filter(x=>x.state==='live')).toEqual([]);
 // After the sweep no block holds an id that is nowhere.
 expect(await line()).not.toBe('');await k.q("DELETE FROM pd_experiences");await m.sweep();
 expect(await shown()).toEqual([]);
});
db('looks back inside the merge: an exception is settled by words on record, and until then wears its rule from its second video',async s=>{
 const k=kit(s),{stores}=s;
 await three(k);
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:TEXT}]},{wrong:[]}]).merge('p1');
 await k.open('u1');
 const line=async()=>(await ask(s)).experience.here[0],EX='바로 웃겨야 하는 대목에서는 놀란 뒤를 짧게 넘겼다';
 // Contrary cases in two videos, put under an exception. The writer quotes words nobody recorded: it stays open.
 const short={acts:[SHORT],gist:'제작자가 직접: 컷 길이를 더 짧게',off:'웃겨야 하는 데서 정적이 길면 김이 빠진다',situation:'놀란 뒤 바로 웃기는 대목'};
 for(const video of ['p4','p4','p4','q4','q4','q4'])await k.happen({video,...short});
 const answer=quote=>[{links:k.all(6,'new1'),texts:[{memory:'new1',text:EX,except_of:'k1'}],pairs:[{a:'k1',b:'new1',is:'exception',quote}]},{wrong:[]}];
 await k.provider(answer('여긴 바로 웃겨야 되는 데라')).merge('p1');
 const [rule,ex]=await k.memories();
 expect(ex).toMatchObject({text:EX,except_of:rule.id,settled:false,settled_by:'',acts:[{subject:SHORT}]});
 // From its second video the exception counts against the rule: it reads as one video's worth, with what was done otherwise beside it.
 expect(await line()).toBe(`공포 게임 방송 · PD가 이해한 것: ${TEXT} · 제작자가 직접: 컷 길이를 더 길게, 영상 3편에서 직접, 마지막 ${k.month} · 다르게 한 적: ${EX}`);
 // Asked about the other moment, the exception is what is read, and what it differs from stands beside it.
 const there=async()=>(await ask(s,'u1',{intent:'웃기는 대목 길이',situation:'놀란 뒤 바로 웃기는 대목'})).experience.here[0];
 expect(await there()).toBe(`공포 게임 방송 · PD가 이해한 것: ${EX} · 제작자가 직접: 컷 길이를 더 짧게, 영상 2편에서 직접, 마지막 ${k.month} · 다음과 다르게 한 적: ${TEXT}`);
 // The creator says the condition in the chat, and the next merge quotes it: settled, and the rule stands as it stood.
 const said=await stores.conversations().append('q5',{role:'user',author:'creator',text:'여긴 바로 웃겨야 되는 데라 짧게 가자'});
 for(let i=0;i<6;i++)await k.happen({video:'q5',...short,backing:i?'hand':'words',records:i?[]:[{id:'m'+said.id,message:Number(String(said.id).replace(/\D/g,''))}]});
 // The writer names memories by the keys it was given them under.
 const reader=createCompactor({stores:{pdMemory:()=>s.m},loadEndpoint:async()=>({baseUrl:'https://llm.example/v1',apiKey:'k',model:'studio-model'}),usageStore:{record:async()=>{}},fetchImpl:async(_,init)=>{
  const text=JSON.parse(init.body).messages[1].content,key=t=>/\[(k\d)\][^\n]*/g[Symbol.matchAll](text).find(x=>x[0].includes(t))[1],[r,e]=[key(TEXT),key(EX)];
  expect(text).toContain(`${r} ← ${e} (예외일 수 있음)`);
  return Response.json({choices:[{message:{content:JSON.stringify({links:k.all(6,e),pairs:[{a:r,b:e,is:'exception',quote:'여긴 바로 웃겨야 되는 데라 짧게 가자'}]})}}]})}});
 expect(await reader.merge('p1')).toEqual({merged:7});
 expect((await k.memories())[1]).toMatchObject({settled:true,settled_by:'creator'});
 expect(await line()).toMatch(new RegExp(`영상 3편에서 직접, 마지막 ${k.month} · 예외: ${EX}$`));
 expect(await there()).toContain(' · 다음의 예외: ');
});
db('shows the second reader the few words under their sentence, and stores none where it says they read otherwise',async s=>{
 const k=kit(s),seen=[],unit={acts:[SHORT],gist:'제작자가 직접: 컷 길이를 더 짧게',off:'도입이 길면 본론 전에 나간다',situation:'도입부'};
 for(const video of ['p1','p1','p2','p2','p3','p3'])await k.happen({video,...unit});
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:'도입이 길면 본론 전에 나가서, 도입을 짧게 두었다',lead:'도입을 아낀다'}]},{wrong:[],lead:['new1']}],seen).merge('p1');
 expect(seen[1]).toContain('[new1] 도입이 길면 본론 전에 나가서, 도입을 짧게 두었다\n  → 도입을 아낀다\n');
 expect((await k.memories()).map(m=>[m.text,m.lead])).toEqual([['도입이 길면 본론 전에 나가서, 도입을 짧게 두었다','']]);
});
db('always lists the creator\'s own sentence on their page, however many newer memories there are, and says how many are not listed',async s=>{
 const k=kit(s);await s.start('p1');
 await k.q("INSERT INTO pd_memories(account_id,text,writer,pinned,created_at) VALUES('alice','제가 직접 쓴 문장이에요','creator',true,now()-interval '30 days')");
 await k.q("INSERT INTO pd_memories(account_id,text) SELECT 'alice','모델이 쓴 기억 '||chr(44100+g*37) FROM generate_series(1,45) g");
 await k.q("INSERT INTO pd_experiences(account_id,project_id,video,at,fact,gist,off_text,reading,records,writer,backing,merged_at) SELECT 'alice','p1','p1',now(),'x','x','읽은 것 '||g,'model','[]','provider','hand',now() FROM generate_series(1,46) g");
 await k.q("INSERT INTO pd_memory_links(account_id,experience_id,memory_id,side) SELECT 'alice',e.id,m.id,'for' FROM (SELECT id,row_number() OVER () n FROM pd_experiences) e JOIN (SELECT id,row_number() OVER () n FROM pd_memories) m USING(n)");
 const page=await s.m.learned('p1');
 expect(page.memories).toHaveLength(40);expect(page.memories[0]).toMatchObject({text:'제가 직접 쓴 문장이에요',pinned:true,basis:'own'});expect(page.more).toBe(6);
});
db('removes with a memory the point made from the same words: it is in no reply and on no page afterwards',async s=>{
 const k=kit(s);
 // The creator's own worker is running, so the agent's edit below prepares no merge of its own behind the test's.
 await s.m.workerSeen();await s.start('p1','u1');const SAID='놀란 뒤에는 숨 돌릴 틈을 남겨 주세요';
 await s.stores.conversations().append('p1',{role:'user',author:'creator',text:SAID});
 await s.as('A','p1','g1')('timeline_edit',{operation:'zoom',clip_id:'c1',zoom:1.3,revision:1,work:{said:[{quote:SAID}]}});await s.settle('p1');
 expect((await k.q("SELECT rule,state FROM pd_lessons WHERE valid_to IS NULL")).rows).toEqual([{rule:SAID,state:'formed'}]);
 const mid=(await k.q('SELECT id FROM conversation_messages LIMIT 1')).rows[0].id;
 for(let i=0;i<6;i++)await k.happen({video:'p1',backing:'words',reading:'creator',acts:[],off:'놀란 뒤 숨 돌릴 틈이 없어 무섭지 않다',records:i?[]:[{id:'m'+mid,message:Number(mid)}]});
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:'놀란 뒤 숨 돌릴 틈이 없으면 무섭지 않아, 그 틈을 남겨 두었다'}]},{wrong:[]}]).merge('p1');
 const [m0]=await k.memories();await k.act('u1',{type:'remove_memory',id:m0.id});
 // The point is removed the way the creator removes one: its words gone, a print left.
 expect((await k.q("SELECT rule,state,(evidence ? 'gone') AS print FROM pd_lessons")).rows).toEqual([{rule:SAID,state:'rejected',print:true}].map(r=>({...r,rule:expect.any(String)})));
 expect((await k.q("SELECT count(*)::int AS n FROM pd_lessons WHERE valid_to IS NULL")).rows[0].n).toBe(0);
 for(const p of ['p1','u1']){
  // (The conversation itself still holds what the creator wrote: that is their message, not memory.)
  const {lessons,experience}=await s.as('B',p,'g2')('skills_resolve',{intent:'놀란 뒤 숨 돌릴 틈'}),view=await s.m.learned(p);
  expect(JSON.stringify([lessons??[],experience??{}])).not.toContain('숨 돌릴 틈');expect(JSON.stringify(view)).not.toContain('숨 돌릴 틈');expect([...view.weighed,...view.noticed]).toEqual([]);
 }
});
const points=async k=>(await k.q("SELECT rule,state,scope FROM pd_lessons WHERE valid_to IS NULL ORDER BY created_at,rule")).rows.map(r=>[r.rule,r.state,r.scope].join('|'));
db('keeps a rule the creator approved when a memory about something else is removed, though both rest on one call',async s=>{
 const k=kit(s);
 // The creator's own worker is running, so the agent's edit below prepares no merge of its own behind the test's.
 await s.m.workerSeen();await s.start('p1','u1');const Y='자막 색은 노란색으로 통일해 주세요';
 await s.stores.conversations().append('p1',{role:'user',author:'creator',text:Y});
 // The agent trims a clip, and the same call passes the wish about captions on. The creator makes a rule of it.
 await s.as('A','p1','g1')('timeline_edit',{operation:'clip_trim',clip_id:'c2',duration_ms:1200,revision:1,work:{said:[{quote:Y}]}});await s.settle('p1');
 const l=(await k.q('SELECT id,sources FROM pd_lessons')).rows[0],trace=l.sources[0].trace;
 await k.act('p1',{type:'approve',id:l.id,rule:'자막은 언제나 노란색',scope:'creator'});
 // A memory about cut length rests on that trim, and so does one experience about captions.
 for(const video of ['p1','p1','p2','p2','p3','p3'])await k.happen({video,records:video==='p1'?[{id:'t2',revision:2,trace},{id:'h3',first:3,last:3}]:[]});
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:TEXT}]},{wrong:[]}]).merge('p1');
 const other=await k.happen({video:'p1',acts:[],off:'자막이 배경에 묻혀 읽히지 않는다',records:[{id:'t2',revision:2,trace}]});
 const [m0]=await k.memories();await k.act('u1',{type:'remove_memory',id:m0.id});
 expect(await points(k)).toEqual(['자막은 언제나 노란색|approved|creator']);
 expect((await k.q('SELECT state,off_text FROM pd_experiences WHERE id=$1',[other])).rows).toEqual([{state:'live',off_text:'자막이 배경에 묻혀 읽히지 않는다'}]);
 expect((await s.as('B','u1','g2')('skills_resolve',{intent:'자막 색'})).lessons.map(x=>x.rule)).toEqual(['자막은 언제나 노란색']);
});
db('removes with a memory the one wish of a chat message it is about, and keeps the other wish of that message',async s=>{
 const k=kit(s);
 // The creator's own worker is running, so the agent's edit below prepares no merge of its own behind the test's.
 await s.m.workerSeen();await s.start('p1','u1');const X='놀란 뒤에는 숨 돌릴 틈을 남겨 주세요',Y='자막 색은 노란색으로 통일해 주세요';
 await s.stores.conversations().append('p1',{role:'user',author:'creator',text:X+'. '+Y});
 const mid=Number((await k.q('SELECT id FROM conversation_messages LIMIT 1')).rows[0].id);
 await s.as('A','p1','g1')('timeline_edit',{operation:'zoom',clip_id:'c1',zoom:1.3,revision:1,work:{said:[{quote:X},{quote:Y}]}});
 // As when the creator said it to the PD: both points rest on the one message.
 await k.q("UPDATE pd_traces SET source='pd',message_id=$1 WHERE notes ? 'said'",[mid]);await s.settle('p1');
 expect((await points(k)).sort()).toEqual([X+'|formed|project',Y+'|formed|project'].sort());
 for(let i=0;i<6;i++)await k.happen({video:'p1',backing:'words',reading:'creator',acts:[],off:'놀란 뒤 숨 돌릴 틈이 없어 무섭지 않다',records:i?[]:[{id:'m'+mid,message:mid}]});
 // An experience about the other wish, under the same message.
 const other=await k.happen({video:'p1',backing:'words',reading:'creator',acts:[],off:'자막 색이 제각각이라 어수선하다',records:[{id:'m'+mid,message:mid}]});
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:'놀란 뒤 숨 돌릴 틈이 없으면 무섭지 않아, 그 틈을 남겨 두었다'}]},{wrong:[]}]).merge('p1');
 const [m0]=await k.memories();await k.act('u1',{type:'remove_memory',id:m0.id});
 expect((await k.q("SELECT rule,state FROM pd_lessons WHERE valid_to IS NULL")).rows).toEqual([{rule:Y,state:'formed'}]);
 expect((await k.q("SELECT count(*)::int AS n FROM pd_lessons WHERE state='rejected'")).rows[0].n).toBe(1);
 expect((await k.q('SELECT state,off_text FROM pd_experiences WHERE id=$1',[other])).rows).toEqual([{state:'live',off_text:'자막 색이 제각각이라 어수선하다'}]);
});
db('keeps another living memory whole when one resting on the same call is removed, with or without a point that goes with it',async s=>{
 const k=kit(s);await s.start('p1','u1');const Z='놀란 뒤의 정적은 길게 남겨 주세요';
 await s.stores.conversations().append('p1',{role:'user',author:'creator',text:Z});
 await s.as('A','p1','g1')('timeline_edit',{operation:'clip_trim',clip_id:'c2',duration_ms:1200,revision:1,work:{said:[{quote:Z}]}});await s.settle('p1');
 const trace=(await k.q('SELECT sources FROM pd_lessons')).rows[0].sources[0].trace,rec=[{id:'t2',revision:2,trace}];
 // Two memories rest on that one call: what the agent passed on about the quiet, and what the creator's hand did to captions.
 for(const video of ['p1','p1','p2','p2','p3','p3'])await k.happen({video,backing:'told',reading:'told',acts:[],off:'',told:Z,records:video==='p1'?rec:[]});
 for(let i=0;i<6;i++)await k.happen({video:'p1',acts:['clips.captionSize:+'],gist:'제작자가 직접: 자막을 더 크게',off:'자막이 배경에 묻혀 읽히지 않는다',records:rec});
 const make=async(text,where)=>{const id=(await k.q("INSERT INTO pd_memories(account_id,text) VALUES('alice',$1) RETURNING id",[text])).rows[0].id;await k.q(`INSERT INTO pd_memory_links(account_id,experience_id,memory_id,side) SELECT 'alice',id,$1,'for' FROM pd_experiences WHERE ${where}`,[id]);return id};
 const quiet=await make('놀란 뒤의 정적을 길게 남겨 달라고 했다',"told<>''"),captions=await make('자막이 배경에 묻히면 읽히지 않아 크게 두었다',"off_text<>''");await k.q('UPDATE pd_experiences SET merged_at=now()');
 await k.act('u1',{type:'remove_memory',id:quiet});
 // The point that says the same went with it ...
 expect((await k.q("SELECT state,rule FROM pd_lessons")).rows).toEqual([{state:'rejected',rule:expect.any(String)}]);
 // ... and nothing of the other memory did, though all of it is under the call that point rested on.
 expect((await k.memories()).map(m=>[m.id,m.state,m.text,m.links.length])).toEqual(expect.arrayContaining([[quiet,'removed','',0],[captions,'live','자막이 배경에 묻히면 읽히지 않아 크게 두었다',6]]));
 expect((await k.q("SELECT state,count(*)::int AS n FROM pd_experiences GROUP BY 1 ORDER BY 1")).rows).toEqual([{state:'live',n:6},{state:'removed',n:6}]);
 // Later too: what is tidied when the page is read next spends nothing more.
 await s.m.learned('p1');await s.as('B','p1','g2')('skills_resolve',{intent:'자막 크기'});
 expect((await k.q("SELECT count(*)::int AS n FROM pd_experiences WHERE state='live' AND off_text='자막이 배경에 묻혀 읽히지 않는다'")).rows[0].n).toBe(6);
});
db('keeps the rule the creator approved since, saying the opposite, when the outdated memory is removed with tellings of that rule standing against it',async s=>{
 const k=kit(s);
 // The creator's own worker is running, so the agent's edit below prepares no merge of its own behind the test's.
 await s.m.workerSeen();await s.start('p1','u1');const Z='놀란 뒤의 정적은 짧게 줄여 주세요';
 await s.stores.conversations().append('p1',{role:'user',author:'creator',text:Z});
 await s.as('A','p1','g1')('timeline_edit',{operation:'zoom',clip_id:'c1',zoom:1.3,revision:1,work:{said:[{quote:Z}]}});await s.settle('p1');
 const l=(await k.q('SELECT id FROM pd_lessons')).rows[0];await k.act('p1',{type:'approve',id:l.id,rule:'놀란 뒤의 정적은 짧게 줄인다',scope:'creator'});
 // The memory from before: the quiet was kept long. Agents' tellings of the new wish stand against it.
 await three(k);await k.provider([{links:k.all(6),texts:[{memory:'new1',text:TEXT}]},{wrong:[]}]).merge('p1');
 for(let i=0;i<6;i++)await k.happen({video:'q'+i%3,backing:'told',told:Z,reading:'told',writer:'agent',gist:'에이전트: 컷 길이를 더 짧게',acts:[SHORT],off:''});
 await k.provider([{links:k.all(6,'k1','against'),texts:[]},{wrong:[]}]).merge('q1');
 const m=(await k.memories()).find(m=>m.text===TEXT);expect(m.links.map(x=>x.side).sort()).toEqual([...Array(6).fill('against'),...Array(6).fill('for')]);
 await k.act('u1',{type:'remove_memory',id:m.id});
 expect(await points(k)).toEqual(['놀란 뒤의 정적은 짧게 줄인다|approved|creator']);
 expect((await s.as('B','u1','g2')('skills_resolve',{intent:'놀란 뒤의 정적'})).lessons.map(x=>x.rule)).toEqual(['놀란 뒤의 정적은 짧게 줄인다']);
});
db('does not take a point that says not to do what the removed memory said to do',async s=>{
 const k=kit(s);await s.start('p1','u1');const YES='자막은 노란색으로 한다',NOT='자막은 노란색으로 하지 않는다';
 // To the print the two are one sentence.
 const p=t=>wordPrint(t,'alice');expect(p(YES).filter((x,i)=>x===p(NOT)[i]).length).toBeGreaterThanOrEqual(24);
 await s.stores.conversations().append('p1',{role:'user',author:'creator',text:NOT});
 await s.as('A','p1','g1')('timeline_edit',{operation:'zoom',clip_id:'c1',zoom:1.3,revision:1,work:{said:[{quote:NOT}]}});await s.settle('p1');
 expect(await points(k)).toEqual([NOT+'|formed|project']);
 for(let i=0;i<6;i++)await k.happen({video:'p'+(1+i%3),backing:'told',reading:'told',acts:[],off:'',told:YES});
 const id=(await k.q("INSERT INTO pd_memories(account_id,text) VALUES('alice',$1) RETURNING id",[YES])).rows[0].id;
 await k.q("INSERT INTO pd_memory_links(account_id,experience_id,memory_id,side) SELECT 'alice',id,$1,'for' FROM pd_experiences",[id]);await k.q('UPDATE pd_experiences SET merged_at=now()');
 await k.act('u1',{type:'remove_memory',id});
 expect((await k.memories()).map(m=>m.state)).toEqual(['removed']);
 expect(await points(k)).toEqual([NOT+'|formed|project']);
});
db('lets a memory keep its few words after another memory with words written alike is removed',async s=>{
 const k=kit(s),A='공포 영상에서 놀란 뒤 숨 고르는 정적이 남는 걸 좋아해요',B='공포 영상에서 놀란 뒤 돌아보는 반응이 남는 걸 좋아해요';
 // The two read alike to the print, as lines written the same way do.
 const p=t=>wordPrint(t,'alice');expect(p(A).filter((x,i)=>x===p(B)[i]).length).toBeGreaterThanOrEqual(24);
 await three(k);
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:TEXT,lead:A}]},{wrong:[]}]).merge('p1');
 const [m0]=await k.memories();expect(m0.lead).toBe(A);await k.act('p1',{type:'remove_memory',id:m0.id});
 for(let i=0;i<6;i++)await k.happen({video:'p'+(1+i%3),off:'놀란 뒤 돌아보는 얼굴이 잘리면 무엇에 놀랐는지 남지 않는다'});
 const SECOND='놀란 뒤 돌아보는 얼굴이 잘리면 무엇에 놀랐는지 남지 않아, 돌아보는 데까지 두었다';
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:SECOND,lead:B}]},{wrong:[]}]).merge('p1');
 expect((await k.memories()).filter(m=>m.state==='live').map(m=>[m.text,m.lead])).toEqual([[SECOND,B]]);
 // The removed one's own few words do not come back with its sentence.
 expect(leadOf(A,{prints:(await k.q("SELECT gone FROM pd_memories WHERE gone IS NOT NULL")).rows.flatMap(r=>r.gone),print:p,of:TEXT})).toBe('');
});
db('takes no sentence the creator removed as the place of a unit or as a line of what kind of video it is',async s=>{
 const k=kit(s),GONE='놀란 뒤 바로 넘기면 공포가 남지 않는다';await three(k);
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:GONE}]},{wrong:[]}]).merge('p1');await k.open('u1');
 const [m0]=await k.memories();await k.act('u1',{type:'remove_memory',id:m0.id});
 await s.stores.edits('timeline').save('q5',0,draft());await s.as('A','q5','g1')('timeline_edit',{operation:'clip_trim',clip_id:'c2',duration_ms:1200,revision:1});
 await s.byHand('q5',d=>{d.clips[1].durationMs=3900;return d});await s.settle('q5');await new Promise(r=>setTimeout(r,400));
 await k.q("UPDATE pd_edit_log SET at=at-interval '40 minutes',last_at=last_at-interval '40 minutes',closed_at=closed_at-interval '40 minutes'");await s.m.sweep({open:true});
 const st=await s.m.takeStretch('q5');
 await s.m.storeUnits(st.claim,{units:[{from:st.ids,situation:GONE,off:''}],character:{text:'무엇: '+GONE+'\n리듬: 조용히 쌓는다\n재료: 게임 화면'}});
 expect((await k.q("SELECT situation FROM pd_experiences WHERE video='q5'")).rows).toEqual([{situation:''}]);
 expect(JSON.stringify((await k.q("SELECT text FROM pd_characters WHERE project_id='q5'")).rows)).not.toContain('공포가 남지');
 expect(JSON.stringify(await ask(s))).not.toContain('공포가 남지');
});
db('clears every sentence that was joined into a memory when it is removed, however long the chain',async s=>{
 const k=kit(s);await s.start('u1');
 const add=async(text,state,into)=>(await k.q("INSERT INTO pd_memories(account_id,text,state,into_id) VALUES('alice',$1,$2,$3) RETURNING id",[text,state,into])).rows[0].id;
 const c=await add('셋째 문장은 자막이 화면을 가려 보이지 않았다','live',null),b=await add('둘째 문장은 장면이 길어 지루했다','joined',c),a=await add('첫째 문장은 음악이 대사를 덮어 들리지 않았다','joined',b);
 await k.act('u1',{type:'remove_memory',id:c});
 expect((await k.q("SELECT text,state FROM pd_memories ORDER BY created_at,id")).rows.map(r=>r.text)).toEqual(['','','']);
 // A print of each stays: none of the three is written again.
 expect((await k.q('SELECT jsonb_array_length(gone) AS n FROM pd_memories WHERE id=$1',[c])).rows[0].n).toBe(3);
 void a;void b;
});
db('says nowhere that an agent went the same way after a memory was shown, and gives the page what the memory rests on',async s=>{
 const k=kit(s),{m,as}=s,short={acts:[SHORT],gist:'제작자가 직접: 컷 길이를 더 짧게',off:'도입이 길면 본론 전에 나간다',situation:'도입부'};
 for(const video of ['p1','p1','p2','p2','p3','p3'])await k.happen({video,...short});
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:'도입이 길면 본론 전에 나가서, 도입을 짧게 두었다',lead:'도입이 늘어지는 걸 싫어해요'}]},{wrong:[]}]).merge('p1');
 const brief=p=>as('Claude Code',p,'g-'+p)('skills_resolve',{intent:'도입부 길이를 어떻게 할까',situation:'도입부'});
 // Shown in two new videos. In one the agent then makes a cut shorter and the video is rendered.
 for(const p of ['u1','q23']){await k.open(p);expect((await brief(p)).experience.here[0]).toContain('도입을 짧게 두었다')}
 // The blocks that went out are kept as sent, through the tidying that every later call does.
 await m.consolidate('u1');await m.sweep();
 expect((await k.q('SELECT count(*)::int AS n FROM pd_shown')).rows[0].n).toBe(2);
 await as('Claude Code','u1','g-u1')('timeline_edit',{operation:'clip_trim',clip_id:'c2',duration_ms:1500,revision:1});
 for(const p of ['u1'])await m.consolidate(p);
 await m.rendered('u1',2);
 // Neither the agent's line nor the creator's page counts who followed: a memory is not confirmed by an agent that was shown it.
 expect(JSON.stringify(await brief('u1'))).not.toMatch(/보여 준 뒤|같은 쪽으로|after it was shown/);
 const [page]=(await m.learned('u1')).memories;
 expect(JSON.stringify(page)).not.toMatch(/followed|보여 준 뒤/);
 // The page gets it in parts and says them in its own words: the few words it is known by, what it rests on, what the hand did and in how many videos.
 expect(page).toMatchObject({lead:'도입이 늘어지는 걸 싫어해요',text:'도입이 길면 본론 전에 나가서, 도입을 짧게 두었다',basis:'reading',here:true,kind:'공포 게임 방송',hand:{what:'컷 길이를 더 짧게',videos:3,once:false},agent:null,exceptions:[],of:null});
});

// ---------------------------------------------------------------- the review's cases, on the two things the creator can count on
const pageOf=async(s,p='u1')=>(await s.m.learned(p)).memories;
const roleOf=async(s,more={})=>(await s.as('Gemini CLI','u1','g9')('skills_resolve',{intent:'썸네일 색을 정리해줘',...more})).experience?.role_page;
/** An agent answers the merge it was offered. */
const agentMerge=async(s,k,answer,project='p1')=>{
 await s.m.prepareNote(project,'g1');
 const {rows:[c]}=await k.q("SELECT id FROM pd_compactions WHERE what='merge' AND status='claimed' ORDER BY id DESC LIMIT 1");
 return s.m.answerNote('g1',{merge:'g'+c.id,...answer});
};
/** A rule made by the hand in three videos and another memory from the creator's words, from one merge. */
const two=async k=>{
 for(const video of ['p1','p2','p3'])await k.happen({video});
 for(const video of ['p1','p2','p3'])await k.happen({video,acts:[],backing:'words',off:'말이 많은 구간에서 자막이 작아 읽히지 않는다',situation:'말이 많은 구간',gist:'제작자가 말함'});
 await k.provider([{links:[...k.all(3),...k.all(6,'new2').slice(3)],texts:[{memory:'new1',text:TEXT},{memory:'new2',text:'말이 많은 구간에서 자막이 작으면 읽히지 않았다'}]},{wrong:[]}]).merge('p1');
 const all=await k.memories();
 return [all.find(x=>x.text===TEXT),all.find(x=>x.text!==TEXT)];
};
/** One more merge, by a writer that names memories by the keys it was given them under. */
const again=async(s,k,make)=>{
 await k.q("UPDATE pd_compactions SET at=at-interval '2 days'");
 for(let i=0;i<6;i++)await k.happen({video:'q4',backing:'words',acts:[],off:'썸네일 글자가 얼굴을 가린다',situation:'썸네일',gist:'제작자가 말함',stage:'designer'});
 return createCompactor({stores:{pdMemory:()=>s.m},loadEndpoint:async()=>({baseUrl:'https://llm.example/v1',apiKey:'k',model:'x'}),usageStore:{record:async()=>{}},fetchImpl:async(_,init)=>{
  const text=JSON.parse(init.body).messages[1].content,key=t=>[...text.matchAll(/\[(k\d+)\][^\n]*/g)].find(x=>x[0].includes(t))?.[1];
  return Response.json({choices:[{message:{content:JSON.stringify(make(key))}}]})}}).merge('p1');
};
db('says of a memory made from an agent\'s tellings alone that it is the agent\'s, on every line that shows it',async s=>{
 const k=kit(s);
 for(const video of ['p1','p2','p3'])for(let i=0;i<2;i++)await k.happen({video,stage:i?'pd':'editor',backing:'told',told:'컷을 짧게 치라고 했다',reading:'told',writer:'agent',gist:'에이전트: 컷 길이를 더 짧게',acts:[SHORT],off:'늘어지면 지루하다'});
 expect(await agentMerge(s,k,{links:k.all(6),texts:[{memory:'new1',text:'이 제작자의 영상은 빠를수록 좋았다'}]})).toBe(6);
 await k.open('u1');
 const brief=(await ask(s)).experience.here[0],lines=[brief,...await roleOf(s,{role:'editor'}),...await roleOf(s),...await roleOf(s,{role:'pd'})];
 expect(brief).toBe('공포 게임 방송 · 연결한 AI가 정리함: 이 제작자의 영상은 빠를수록 좋았다 · AI가 한 편집: 컷 길이를 더 짧게, 연결한 AI가 전한 말, 영상 3편');
 expect(lines).toHaveLength(4);
 // The creator did nothing by hand here: no line says they did, and every line says in front whose sentence it is.
 for(const line of lines){expect(line).not.toMatch(/직접|제작자의 말/);expect(line).toMatch(/연결한 AI가 정리함: 이 제작자의 영상은 빠를수록 좋았다 · /);expect(line).toContain('AI가 한 편집: 컷 길이를 더 짧게')}
 expect((await roleOf(s))[0]).toBe('연결한 AI가 정리함: 이 제작자의 영상은 빠를수록 좋았다 · 공포 게임 방송 3편에서 · AI가 한 편집: 컷 길이를 더 짧게');
 expect(await pageOf(s)).toEqual([expect.objectContaining({basis:'agent',hand:null,agent:{what:'컷 길이를 더 짧게'},told:3,writer:'agent'})]);
 // The material the next writer is given says the same.
 for(let i=0;i<6;i++)await k.happen({video:'q5',situation:'엔딩',off:'끝이 갑자기 잘린다'});
 await k.q("UPDATE pd_compactions SET at=at-interval '2 days'");
 const seen=[];await k.provider([{links:[]}],seen).merge('p1');
 expect(seen[0]).toMatch(/\[k1\] 공포 게임 방송 · 이 제작자의 영상은 빠를수록 좋았다 · AI가 한 편집: 컷 길이를 더 짧게, 영상 3편 · \(다시 쓸 수 있음\)/);
 // Every video behind the sentence is paused: no page gives it to anybody, whichever role is named.
 for(const p of ['p1','p2','p3'])await k.act(p,{type:'settings',channel:'',paused:true});
 for(const more of [{},{role:'pd'},{role:'editor'}])expect(await roleOf(s,more)).toBeUndefined();
});
db('never puts an agent\'s sentence under the creator\'s name, and says "by hand" for as many videos as the hand was in',async s=>{
 const k=kit(s);
 await k.happen({video:'p1',reading:'creator'});
 for(const video of ['p2','p3','p4','q4','q5'])await k.happen({video,backing:'told',told:'길게 두라고 했다',reading:'told',writer:'agent',gist:'에이전트: 컷 길이를 더 길게'});
 expect(await agentMerge(s,k,{links:k.all(6),texts:[{memory:'new1',text:'모든 장면을 느리게 두고 음악을 크게 깔기를 바랐다'}]})).toBe(6);
 await k.open('u1');
 const brief=(await ask(s)).experience.here[0],[page]=await roleOf(s,{role:'editor'});
 expect(brief).toMatch(/^공포 게임 방송 · 연결한 AI가 정리함: 모든 장면을 느리게 두고 음악을 크게 깔기를 바랐다 · 제작자가 직접: 컷 길이를 더 길게, 직접 1편 · 연결한 AI가 전한 말 5편$/);
 expect(page).toBe('연결한 AI가 정리함: 모든 장면을 느리게 두고 음악을 크게 깔기를 바랐다 · 공포 게임 방송 6편에서, 그중 직접 1편 · 제작자가 직접: 컷 길이를 더 길게');
 for(const line of [brief,page])expect(line).not.toMatch(/나눈 이야기에서|6편에서 직접/);
 // The provider's own sentence over the same mix is a reading, not the creator's words: tellings stand beside the one thing they said.
 await k.q("UPDATE pd_memories SET writer='provider'");
 expect((await ask(s)).experience.here[0]).toMatch(/^공포 게임 방송 · PD가 이해한 것: /);
});
db('lets an agent\'s tellings from other videos end nothing the creator\'s hand made',async s=>{
 const k=kit(s);
 await three(k);await k.provider([{links:k.all(6),texts:[{memory:'new1',text:TEXT}]},{wrong:[]}]).merge('p1');
 await k.open('u1');
 const before=(await ask(s)).experience.here[0];
 expect(before).toContain('제작자가 직접: 컷 길이를 더 길게, 영상 3편에서 직접');
 for(let i=0;i<6;i++)await k.happen({video:i%2?'q4':'q5',backing:'told',told:'짧게 하라고 했다',reading:'told',writer:'agent',gist:'에이전트: 컷 길이를 더 짧게',acts:[SHORT],off:'늘어지면 지루하다'});
 await k.q("UPDATE pd_compactions SET at=at-interval '2 days'");
 await agentMerge(s,k,{links:[...k.all(3,'k1','against'),...k.all(6,'new1').slice(3)],texts:[{memory:'new1',text:'늘어지면 지루해서 짧게 넘겼다'}],pairs:[{a:'k1',b:'new1',is:'replaced',quote:''},{a:'k1',b:'new1',is:'same'}]},'q4');
 const rows=await k.memories();
 expect(rows.map(x=>[x.text,x.state]).sort()).toEqual([[TEXT,'live'],['늘어지면 지루해서 짧게 넘겼다','live']].sort());
 // What the hand made reads as it read, by hand in three videos; the tellings weigh nothing against it.
 expect((await ask(s)).experience.here[0]).toBe(before);
 expect(JSON.stringify(await pageOf(s))).not.toContain('제작자가 직접: 컷 길이를 더 짧게');
 // The provider with the same answer: no more than the agent.
 for(let i=0;i<6;i++)await k.happen({video:i%2?'q4':'q5',backing:'told',told:'짧게 하라고 했다',reading:'told',writer:'agent',gist:'에이전트: 컷 길이를 더 짧게',acts:[SHORT],off:'늘어지면 지루하다'});
 await k.q("UPDATE pd_compactions SET at=at-interval '2 days'");
 await k.provider([{links:k.all(6,'k1','against'),pairs:[{a:'k1',b:'k2',is:'replaced',quote:''}]}]).merge('p1');
 expect((await k.memories()).map(x=>x.state)).toEqual(['live','live']);expect((await ask(s)).experience.here[0]).toContain('컷 길이를 더 길게');
});
db('keeps the creator\'s own sentence on their page with its own buttons, whatever a writer calls it',async s=>{
 const k=kit(s),MINE='자막은 말이 많을 때 크게 해 주세요',THIRD='썸네일 글자가 얼굴을 가려 누군지 보이지 않았다';
 const [rule,other]=await two(k);
 await k.act('u1',{type:'rewrite_memory',id:other.id,text:MINE});
 const mine=async()=>(await pageOf(s)).filter(m=>m.text===MINE),rows=async()=>(await k.memories()).filter(m=>m.id===other.id)[0];
 const stands=async()=>{expect(await mine()).toEqual([expect.objectContaining({id:other.id,pinned:true,writer:'creator',basis:'own',of:null})]);expect(await rows()).toMatchObject({state:'live',pinned:true,text:MINE,except_of:null})};
 await stands();
 // Called an exception of the rule.
 await again(s,k,key=>({links:[],pairs:[{a:key(TEXT),b:key(MINE),is:'exception',quote:''}]}));await stands();
 // Called the same as the rule: the creator's sentence is the one that stays, and it is nobody's exception.
 await again(s,k,key=>({links:[],pairs:[{a:key(TEXT),b:key(MINE),is:'same'}]}));await stands();
 // Called replaced, with the hand against it in two videos, and given a new sentence.
 for(const video of ['x1','x2'])await k.happen({video,acts:[SHORT],gist:'제작자가 직접: 컷 길이를 더 짧게'});
 await again(s,k,key=>({links:[{unit:'e1',memory:key(MINE),side:'against'},{unit:'e2',memory:key(MINE),side:'against'},{unit:'e3',memory:'new1',side:'for'}],
  texts:[{memory:'new1',text:THIRD},{memory:key(MINE),text:'다른 문장으로 바꾼다'}],pairs:[{a:key(MINE),b:'new1',is:'replaced',quote:''}]}));await stands();
 expect((await k.memories()).filter(m=>m.state==='live').every(m=>m.id===other.id||!m.pinned)).toBe(true);
});
db('shows every living memory as its own card: an exception too, and one whose rule has gone',async s=>{
 const k=kit(s),[rule,other]=await two(k),cards=async()=>(await pageOf(s)).map(m=>[m.text,m.of?.text??null]),live=async()=>(await k.memories()).filter(m=>m.state==='live').length;
 // Each named an exception of the other: one stands, there is no circle, and both are still there to be seen and removed.
 await again(s,k,key=>({links:[],pairs:[{a:key(TEXT),b:key('말이 많은'),is:'exception'},{a:key('말이 많은'),b:key(TEXT),is:'exception'}]}));
 expect(await cards()).toEqual([[TEXT,null],[other.text,TEXT]]);expect(await live()).toBe(2);
 // The exception is rewritten by the creator, then the two are called the same: the creator's stays, and points at nothing that is gone.
 const MINE='자막은 말이 많을 때 크게 해 주세요';await k.act('u1',{type:'rewrite_memory',id:other.id,text:MINE});
 await again(s,k,key=>({links:[],pairs:[{a:key(TEXT),b:key(MINE),is:'same'}]}));
 expect(await cards()).toEqual([[MINE,null]]);
 expect((await k.memories()).map(m=>[m.id===other.id,m.state,m.pinned,m.except_of]).sort((a,b)=>a[0]-b[0])).toEqual([[false,'joined',false,null],[true,'live',true,null]]);
 // And a rule that is removed frees its exception.
 for(const video of ['x1','x2','x3'])await k.happen({video,acts:[SHORT],situation:'웃기는 대목',off:'웃기는 대목이 길면 김이 빠진다',gist:'제작자가 직접: 컷 길이를 더 짧게'});
 await again(s,k,key=>({links:k.all(3),texts:[{memory:'new1',text:'웃기는 대목이 길면 김이 빠져 바로 넘겼다',except_of:key(MINE)}]}));
 const ex=(await k.memories()).find(m=>m.text.startsWith('웃기는'));expect(ex.except_of).toBe(other.id);
 await k.act('u1',{type:'remove_memory',id:other.id});
 expect(await cards()).toEqual([[ex.text,null]]);
});
db('takes no sentence the creator removed again: as a unit, a telling, what an agent brought, a memory or the reading a memory falls back on',async s=>{
 const k=kit(s),{m,stores,as,byHand,pg}=s,[rule,other]=await two(k),SAME='공포 방송에서 놀란 뒤 바로 넘기면 공포가 남을 틈이 없어 그 뒤의 정적을 길게 두었다';
 // Joined first, so that what went into it is removed with it.
 await again(s,k,key=>({links:[],pairs:[{a:key(TEXT),b:key('말이 많은'),is:'same'}]}));
 expect((await k.memories()).map(x=>x.state).sort()).toEqual(['joined','live']);
 await k.act('u1',{type:'remove_memory',id:rule.id});
 // No word of either sentence is left in the tables.
 expect((await k.memories()).map(x=>[x.text,x.history,x.state])).toEqual(expect.arrayContaining([['',[],'removed'],['',[],'joined']]));
 expect(JSON.stringify((await pg.db.query('SELECT text,history FROM pd_memories')).rows)).not.toMatch(/정적을 길게|자막이 작으면/);
 // 1. The reading of a later stretch, word for word and nearly so.
 await stores.edits('timeline').save('q5',0,draft());await as('A','q5','g1')('timeline_edit',{operation:'clip_trim',clip_id:'c2',duration_ms:1200,revision:1});await byHand('q5',d=>{d.clips[1].durationMs=3900;return d});await s.settle('q5');
 await stores.conversations().append('q5',{role:'user',author:'creator',text:'놀란 뒤가 너무 짧아'});
 await k.q("UPDATE pd_edit_log SET at=at-interval '40 minutes',last_at=last_at-interval '40 minutes',closed_at=closed_at-interval '40 minutes'");
 await k.q(`UPDATE conversation_messages SET created_at=to_char((created_at::timestamptz-interval '40 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);
 await m.sweep({open:true});await m.workerSeen();
 const st=await m.takeStretch('q5');
 expect(await m.storeUnits(st.claim,{units:[{from:st.ids,situation:'놀라는 장면 바로 뒤',off:SAME}],named:[0]})).toBe(1);
 expect((await k.q("SELECT off_text,reading FROM pd_experiences WHERE video='q5'")).rows).toEqual([{off_text:'',reading:'none'}]);
 // 2. A telling and what an agent brought, through the same gate (the prints are the account's, whichever table they are in).
 const print=t=>wordPrint(t,'alice'),prints=await createGone('alice',print).prints(pg.db);
 const kept=acceptUnits([{from:['t2'],told:SAME,off:'말이 많은 구간에서 자막이 작으면 읽히지 않았다',brought:TEXT}],{records:[{id:'t2',kind:'t',at:1,grant:'g',facts:[{subject:LONG}],revision:2}],context:[]},{writer:'agent',grant:'g',media:true,prints,print});
 expect(kept.map(u=>[u.told,u.off_text,u.brought])).toEqual([['','','']]);
 // 3. A point an agent passes on in the same words.
 await stores.edits('timeline').save('u1',0,draft());
 await as('A','u1','g7')('timeline_edit',{operation:'zoom',clip_id:'c1',zoom:1.2,revision:1,work:{said:[{quote:TEXT,reported:true}]}});await s.settle('u1');
 expect((await pg.db.query("SELECT rule FROM pd_lessons WHERE valid_to IS NULL")).rows.map(r=>r.rule).join()).not.toContain('정적을 길게');
 // Nothing that is shown holds either sentence: the page, a brief, a role page.
 expect(JSON.stringify([await m.learned('u1'),(await ask(s)).experience??null,await roleOf(s),await roleOf(s,{role:'editor'})])).not.toMatch(/정적을 길게|자막이 작으면/);
 // 4. A memory's sentence from a writer, and 5. the reading a new memory would fall back on. (Such units cannot be written any more; they are put into the table by hand here.)
 for(const video of ['x1','x2','x3'])for(let i=0;i<2;i++)await k.happen({video,off:SAME});
 await k.q("UPDATE pd_compactions SET at=at-interval '2 days'");
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:TEXT}]},{wrong:[]}]).merge('p1');
 expect((await k.memories()).filter(x=>x.state==='live')).toEqual([]);
});
db('writes a sentence again only from what stands for it',async s=>{
 const k=kit(s),ids=[];
 for(const video of ['p1','p2'])ids.push(await k.happen({video,off:video==='p1'?OFF:''}));
 for(const video of ['p3','p4','q4','q5'])await k.happen({video,off:''});
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:TEXT}]},{wrong:[]}]).merge('p1');
 for(let i=0;i<6;i++)await k.happen({video:'u1',acts:[SHORT],off:'정적이 길면 지루해서 나간다',gist:'제작자가 직접: 컷 길이를 더 짧게'});
 await k.q("UPDATE pd_compactions SET at=at-interval '2 days'");
 await k.provider([{links:k.all(6,'k1','against')}]).merge('p1');
 expect((await k.memories())[0].links.filter(l=>l.side==='against')).toHaveLength(6);
 // The one reading that stood for it is removed, and nobody writes the sentence again.
 await k.act('p1',{type:'remove_experience',id:ids[0]});
 await k.q("UPDATE pd_compactions SET at=at-interval '2 days'");
 await k.provider([{links:[]}]).merge('p1');
 // It ends, and what stood under it waits for the next merge. It never says what went against it.
 expect((await k.memories()).map(x=>[x.state,x.text])).toEqual([['ended',TEXT]]);
 expect(JSON.stringify(await pageOf(s))).not.toContain('지루해서 나간다');
});
db('gives nothing of a paused video on a role page, and its agent nothing of a merge',async s=>{
 const k=kit(s),{m,as,stores}=s;
 for(let i=0;i<6;i++)await k.happen({video:'p1'});
 await k.provider([{links:k.all(6),texts:[{memory:'new1',text:TEXT}]},{wrong:[]}]).merge('p1');await k.open('u1');
 expect(await roleOf(s,{role:'editor'})).toEqual([expect.stringContaining(TEXT)]);
 await k.act('p1',{type:'settings',channel:'',paused:true});
 // The page was rewritten when the pause was set, and a page read later checks again.
 expect((await k.q('SELECT count(*)::int AS n FROM pd_pages')).rows[0].n).toBe(0);
 expect(await roleOf(s,{role:'editor'})).toBeUndefined();expect(await roleOf(s)).toBeUndefined();
 await k.q(`INSERT INTO pd_pages(account_id,role,lines) VALUES('alice','editor',$1)`,[JSON.stringify([{memory:(await k.memories())[0].id,crafts:[HORROR],label:'PD가 이해한 것',text:TEXT,from:'x',videos:['p1']}])]);
 expect(await roleOf(s,{role:'editor'})).toBeUndefined();
 // The agent of the paused video is offered no merge and reads none of the other videos' readings.
 for(let i=0;i<6;i++)await k.happen({video:'p2'});
 await k.q("UPDATE pd_compactions SET at=at-interval '2 days'");
 await stores.edits('timeline').save('p1',0,draft());await m.prepareNote('p1','g1');
 const agent=as('Claude Code','p1','g1');
 expect((await agent('skills_resolve',{intent:'정리해줘'})).memory_note).toBeUndefined();
 expect((await agent('project_read',{memory:'merge'})).memory_merge).toBeUndefined();
 // Back on, it is all there again.
 await k.act('p1',{type:'settings',channel:'',paused:false});
 expect(await roleOf(s,{role:'editor'})).toEqual([expect.stringContaining(TEXT)]);
});
db('works out the scale of likeness after a merge is stored, outside its lock, a little at a time',async s=>{
 const k=kit(s),{pg}=s;
 await pg.db.query(`INSERT INTO pd_experiences(account_id,project_id,video,at,craft,craft_name,stage,situation,fact,gist,records,writer,backing,merged_at)
   SELECT 'alice','p'||(n%40),'p'||(n%40),now()-n*interval '1 hour',$1,'공포 게임 방송','editor','놀라는 장면 바로 뒤에 스트리머가 숨을 고르며 웃는 순간 '||n||' 이어지는 정적의 자리','x','x','[]','code','hand',now() FROM generate_series(1,400) n`,[HORROR]);
 await three(k);
 // While the answer is being stored, other work gets its turn: the longest the one thread was held is a fraction of working the scale out in one go.
 const rows=(await pg.db.query("SELECT video,stage,situation,generic FROM pd_experiences ORDER BY at DESC LIMIT 300")).rows;
 let turns=0,going=true;const tick=()=>{turns++;if(going)setImmediate(tick)};setImmediate(tick);
 const slow=await rulerSlowly(rows);going=false;
 expect(turns).toBeGreaterThan(10);expect(slow).toEqual(rulerOf(rows));expect(slow.q).toHaveLength(21);
 // No more than a few thousand pairs are compared, however much has happened.
 let pairs=0;const counted=rows.map(r=>({...r,get situation(){pairs++;return r.situation}}));rulerOf(counted);
 expect(pairs/2).toBeLessThanOrEqual(RULER_PAIRS);expect(pairs/2).toBeGreaterThan(RULER_PAIRS/3);
 // The store itself writes no scale; it comes a moment later, and the stored merge does not wait for it.
 await pg.db.query("UPDATE pd_reviews SET engine=coalesce(engine,'{}')-'ruler' WHERE project_id=''");
 const merge=k.provider([{links:k.all(6),texts:[{memory:'new1',text:TEXT}]},{wrong:[]}]).merge('p1');
 expect(await merge).toEqual({merged:6});
 await expect.poll(async()=>(await pg.db.query("SELECT engine->'ruler'->'videos' AS v FROM pd_reviews WHERE project_id=''")).rows[0]?.v,{timeout:15000}).toBeGreaterThan(3);
});
