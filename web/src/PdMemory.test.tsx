import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFileSync} from 'node:fs';
import {after,canSave,dayOf,draftOf,LearnedView,Switches,type Happened,type Learned,type Point,type Remembered} from './PdMemory';

const point=(id:string,more:Partial<Point>={}):Point=>({id,line:['자막을 화면에 더 오래','captions stay on screen longer'],quoted:false,shared:true,scope:'creator',counts:['영상 5편 중 3편, 2편은 다르게','3 of 5 videos, 2 went the other way'],kinds:[['스트리머 긴장','Streamer, tense']],
 reactions:[{at:'2026-12-03',video:'겨울 밤 방송',act:['직접 고침','you changed'],thing:['자막을 화면에 더 오래, 7곳','captions stay on screen longer, 7 places']}],...more});
const show=(learned:Partial<Learned>,ko=true)=>renderToStaticMarkup(<LearnedView ko={ko} learned={{weighed:[],noticed:[],total:0,...learned}}/>);
const memory=(id:string,more:Partial<Remembered>={}):Remembered=>({id,text:'놀란 뒤 바로 넘기면 공포가 남을 틈이 없어, 그 뒤의 정적을 길게 두었다',lead:'놀란 뒤의 반응이 잘리는 걸 싫어해요',pinned:false,writer:'provider',stale:false,basis:'reading',here:true,kind:'공포 게임 방송',
 hand:{what:'컷 길이를 더 길게',videos:3,once:false},agent:null,told:0,of:null,exceptions:[],...more});
const happened=(id:string,more:Partial<Happened>={}):Happened=>({id,here:true,at:'2026-12-25',craft:'공포 게임 방송 하이라이트',situation:'놀라는 장면 바로 뒤',gist:'에이전트: 컷 길이를 더 짧게. 제작자가 직접: 컷 길이를 더 길게',
 fact:'에이전트: 클립 6.0초→1.2초. 제작자가 직접: 클립 1.2초→4.1초',acts:['컷 길이를 더 길게'],backing:'hand',basis:'words',reading:'놀란 직후에 바로 넘기면 공포가 남을 틈이 없다',told:'',brought:'',tally:false,once:false,...more});
const ACTIONS='<p class="point-actions"><button>고쳐 쓰기</button><button>지우기</button></p>',NO=/승인|확정|적용|확인됨|항상|늘 |선호|해야|반대|제작자|에이전트|seeded/;

it('leads a memory with what it means in a few words; the sentence, what it rests on and what was done are inside',()=>{
 const html=show({memories:[memory('k1')]});
 expect(html).toContain('<details data-memory="k1"><summary><span>놀란 뒤의 반응이 잘리는 걸 싫어해요</span><small>영상 3편</small></summary><p>놀란 뒤 바로 넘기면 공포가 남을 틈이 없어, 그 뒤의 정적을 길게 두었다</p>'+
  '<small>PD가 이렇게 이해했어요</small><small>영상 3편에서 컷 길이를 더 길게 고쳤어요</small>'+ACTIONS+'</details>');
 // The kind of video is said once, by the group, and is on no card.
 expect(html).toContain('<strong data-group="true">이런 영상에서 알게 된 것</strong>');expect(html).not.toContain('공포 게임 방송');
 // With no such words the sentence itself leads, once, and nothing shortens it here.
 const plain=show({memories:[memory('k1',{lead:''})]});
 expect(plain).toContain('<summary><span>놀란 뒤 바로 넘기면 공포가 남을 틈이 없어, 그 뒤의 정적을 길게 두었다</span>');expect(plain.split('놀란 뒤 바로 넘기면')).toHaveLength(2);
 // What the creator wrote leads as written and says only that it is theirs.
 expect(show({memories:[memory('k1',{lead:'',text:'놀란 뒤 웃는 건 끝까지 살려 주세요',pinned:true,writer:'creator',basis:'own',hand:null})]})).toContain('<summary><span>놀란 뒤 웃는 건 끝까지 살려 주세요</span><small>직접 쓴 기억</small></summary>'+ACTIONS);
 expect(html).not.toMatch(NO);expect(html).not.toMatch(/0\.\d|2026/);
});
it('still says what rests on the creator\'s hand, on their words, on what an AI passed on, and what is the PD\'s reading',()=>{
 const of=(more:Partial<Remembered>)=>show({memories:[memory('k1',more)]});
 expect(of({basis:'words'})).toContain('<small>나눈 이야기에서 알게 됐어요</small>');
 expect(of({basis:'both'})).toContain('<small>나눈 이야기와 영상을 보고 알게 됐어요</small>');
 expect(of({hand:{what:'컷 길이를 더 짧게',videos:1,once:true}})).toContain('<small>한 번 컷 길이를 더 짧게 고쳤어요</small>');
 // What only an AI's own edits did is never said as something the creator changed.
 const agent=of({basis:'agent',writer:'agent',hand:null,agent:{what:'컷 길이를 더 짧게'},told:3});
 expect(agent).toContain('<small>연결한 AI가 정리했어요</small><small>AI가 컷 길이를 더 짧게 편집했어요</small>');expect(agent).not.toContain('고쳤어요');
 expect(of({basis:'told',hand:null})).toContain('<small>연결한 AI가 전해 준 이야기예요</small>');
 expect(of({stale:true})).toContain('<small>바탕이 된 작업이 지워져 잠시 쓰지 않고 있어요.</small></summary>');
 const en=show({memories:[memory('k1',{basis:'agent',hand:null,agent:{what:'shorter cuts'}}),memory('k2')]},false);
 for(const x of ['From videos like this one','Put together by a connected AI','An AI edited it: shorter cuts','How the PD understood it','You changed it in 3 videos','Rewrite</button><button>Remove'])expect(en).toContain(x);
 expect(en).not.toMatch(/approve|confirm|apply|the creator|agent/i);
});
it('puts what is known from videos like this one first, three of them, and folds the rest under the kind they are from',()=>{
 const html=show({memories:[...[1,2,3,4,5].map(i=>memory('h'+i)),memory('a1',{here:false,kind:'토크쇼 클립'}),memory('a2',{here:false,kind:'토크쇼 클립'}),memory('a3',{here:false,kind:'브이로그'})]});
 expect(html.indexOf('data-memory="h3"')).toBeLessThan(html.indexOf('<details><summary>2개 더 보기</summary>'));expect(html.indexOf('2개 더 보기')).toBeLessThan(html.indexOf('data-memory="h4"'));
 expect(html).toContain('<details data-group="true"><summary>다른 영상에서 알게 된 것 · 3</summary><section><small>토크쇼 클립</small><details data-memory="a1">');
 expect(html.match(/<small>토크쇼 클립<\/small>/g)).toHaveLength(1);expect(html).toContain('<section><small>브이로그</small><details data-memory="a3">');
 // Nothing of this kind yet: one line says so, and no card says it again.
 const none=show({memories:[memory('a1',{here:false,kind:'토크쇼 클립'})]});
 expect(none).toContain('<strong data-group="true">이런 영상에서 알게 된 것</strong><small>이런 영상은 아직 알아가는 중이에요.</small>');expect(none).not.toContain('아직 없음');
});
it('shows when it goes otherwise once, inside what it is an exception of, with its own two ways to change it',()=>{
 const other={id:'k3',text:'놀란 뒤 곧바로 농담이 이어지면 정적을 짧게 줄였다',settled:true,settled_by:'creator' as const};
 const html=show({memories:[memory('k1',{exceptions:[other]}),memory('k3',{text:other.text,lead:'',of:{id:'k1',text:memory('k1').text,settled:true}})]});
 expect(html).toContain('<small>영상 3편 · 예외 1개</small></summary>');
 // The memory's own two ways come before it, so what is asked there is about the memory; the exception asks about itself.
 expect(html).toContain('<small>영상 3편에서 컷 길이를 더 길게 고쳤어요</small>'+ACTIONS+'<section data-exceptions="true"><strong>이럴 땐 달라요</strong><div data-memory="k3"><p>놀란 뒤 곧바로 농담이 이어지면 정적을 짧게 줄였다</p>'+ACTIONS+'</div></section></details>');
 const source=readFileSync(new URL('./PdMemory.tsx',import.meta.url),'utf8');
 expect(source).toContain("'이 예외를 지울까요? ");
 // An old point asks in its row too, the way a memory does: no window of the browser.
 expect(source).not.toMatch(/\bconfirm\(/);expect(source).toContain("const REMOVE_POINT:Words=['이 기록을 지울까요? ");expect(source).toContain('<p>{REMOVE_POINT[k]}</p>');expect(source).toContain('<button onClick={()=>asked(true)}>');expect(source).toContain('hands(x.id,x.text,REMOVE_OTHER)');
 // Neither sentence is on the page twice, and the exception has no card of its own beside its rule.
 expect(html.split(other.text)).toHaveLength(2);expect(html.split(memory('k1').text)).toHaveLength(2);expect(html).not.toContain('<details data-memory="k3">');
 expect(show({memories:[memory('k1',{exceptions:[{...other,settled_by:'told'}]})]})).toContain('줄였다</p><small>연결한 AI가 전해 준 이야기예요</small>');
 // Where its rule is not shown it stays a card of its own: what cannot be seen cannot be removed.
 const alone=show({memories:[memory('k3',{text:other.text,lead:'',of:{id:'k1',text:'놀란 뒤의 정적은 길게 두었다',settled:true}})]});
 expect(alone).toContain('<details data-memory="k3">');expect(alone).toContain('<strong>이럴 땐 달라요</strong><small>원래는: 놀란 뒤의 정적은 길게 두었다</small>'+ACTIONS);
});
it('lists an edit that was made as past work and not as a memory: when and where, what was done, and no record line in the system\'s words',()=>{
 const html=show({weighed:[point('a')],noticed:[point('b',{reactions:undefined,counts:['눈에 띄었고, 아직 반응 없음','noticed, no reaction yet']})],total:2,
  happened:[happened('e1'),happened('e2',{here:false,backing:'told',basis:'none',acts:[],reading:'',told:'놀란 뒤에는 여운을 남기라고 했다',tally:true})]});
 const [above,past]=html.split('<details data-group="true"><summary>지난 작업 · 4</summary>');
 expect(above).not.toMatch(/data-point|data-happened|자막을 화면에 더 오래/);
 const day=dayOf('2026-12-25',true);
 expect(past).toContain(`<details data-happened="e1"><summary><span>${day} · 놀라는 장면 바로 뒤</span><small>컷 길이를 더 길게 고쳤어요</small></summary><p>놀란 직후에 바로 넘기면 공포가 남을 틈이 없다</p><small>나눈 이야기에서 알게 됐어요</small>`+
  '<p class="point-actions"><button>지우기</button></p></details>');
 // The line with the values is written for an agent, in its words. It is not on the creator's page.
 expect(html).not.toMatch(/에이전트:|제작자가 직접|6\.0초/);
 // What an AI passed on is said once, not as a label and again as a line.
 const told=show({happened:[happened('e3',{backing:'told',basis:'told',acts:[],reading:'여운이 없으면 공포가 약해진다',told:'여운을 남기라고 했다'})]});
 expect(told).toContain('<p>여운이 없으면 공포가 약해진다</p><small>연결한 AI가 전해 준 이야기: 여운을 남기라고 했다</small>');expect(told).not.toContain('이야기예요');
 // What an AI passed on says so, and never which client it was.
 expect(past).toContain('<small>연결한 AI가 전해 준 이야기 · 자잘한 수정 · 다른 영상에서</small></summary><small>연결한 AI가 전해 준 이야기: 놀란 뒤에는 여운을 남기라고 했다</small>');
 // The old points follow, each with its two ways to change it, opened by one word, and without the kind of video as a code.
 expect(past).toContain('<article data-point="a"><strong>자막을 화면에 더 오래</strong><small>영상 5편 중 3편, 2편은 다르게</small><details><summary>자세히</summary>');
 expect(past).toContain(`<small>${dayOf('2026-12-03',true)} · 겨울 밤 방송<br/>직접 고침: 자막을 화면에 더 오래, 7곳</small>`+ACTIONS+'</details></article>');
 expect(html).not.toContain('스트리머 긴장');expect(html.replace(/직접 고침/g,'')).not.toMatch(/승인|확정|적용|확인됨|항상|늘 |선호|해야|반대|seeded|Claude/);
 // Before it is opened a piece of past work has no number in it but its day.
 expect(past.split('</summary>')[0].replace(day,'').replace(/data-happened="e\d"/,'')).not.toMatch(/\d/);
 const en=show({happened:[happened('e1',{tally:true}),happened('e2',{backing:'told',acts:[],told:'x'})],weighed:[point('a')],total:1},false);
 for(const x of ['Past work · 3','You changed it: ','Small fixes','Passed on by a connected AI','Learned from what we talked about','<summary>Details</summary>'])expect(en).toContain(x);
});
it('tells a point the creator wrote by its day, with what came before apart from what came after',()=>{
 const old={at:'2026-11-03',video:'첫 방송',act:['직접 고침','you changed'],old:true} as const,mine={quoted:true,written:'2026-12-25',counts:['',''] as [string,string],kinds:[],line:['무서운 장면만 길게','무서운 장면만 길게'] as [string,string]};
 const first=show({weighed:[point('a',{...mine,reactions:[{...old,act:[...old.act]}]})],total:1});
 expect(first).toContain(`“무서운 장면만 길게”</strong><small>직접 쓴 문장 · ${dayOf('2026-12-25',true)}</small>`);
 const later=show({weighed:[point('a',{...mine,counts:['영상 1편은 다르게','1 video went the other way'],reactions:[...point('x').reactions!,{...old,act:[...old.act]}]})],total:1});
 expect(later).toContain(`직접 쓴 문장 · ${dayOf('2026-12-25',true)} · 영상 1편은 다르게`);expect(later.indexOf('겨울 밤 방송')).toBeLessThan(later.indexOf('<strong>고치기 전의 반응 · 1'));
});
it('says a day as people do, with the year only when it is another one',()=>{
 const now=new Date('2026-12-26');
 expect([dayOf('2026-12-25',true,now),dayOf('2025-12-25',true,now),dayOf('2026-12-25',false,now),dayOf('2025-12-25',false,now),dayOf('',true,now)]).toEqual(['12월 25일','2025년 12월 25일','Dec 25','Dec 25, 2025','']);
});
it('knows what became of a point that somebody else rewrote or removed first',()=>{
 const l:Learned={weighed:[point('c',{before:['a','b']})],noticed:[point('n',{reactions:undefined})],total:2};
 expect(['a','b','c','n','x'].map(id=>after(l,id))).toEqual([{now:'c'},{now:'c'},'changed','changed','gone']);expect(after(undefined,'a')).toBe('gone');
});
it('folds sync and search settings under one quiet line, and leaves what must be seen outside it',()=>{
 const source=readFileSync(new URL('./PdMemory.tsx',import.meta.url),'utf8'),at=(x:string)=>{const i=source.indexOf(x);expect(i,x).toBeGreaterThan(0);return i},fold=at("<details data-settings><summary>{t('기억 설정','Memory settings')}</summary>");
 for(const inside of ["t('서버 기록 다시 확인'","t('채널 이름 (선택)'","<Switches ","t('의미 검색은 설정한 임베딩"])expect(at(inside)).toBeGreaterThan(fold);
 for(const outside of ["{error&&<p role=\"alert\">{error}</p>}","t('검수 기록이 달라 자동 병합하지 않았어요.'","t('검수 기록 불러오기'"])expect(at(outside)).toBeLessThan(fold);
});
it('keeps the settings as quiet as other secondary buttons, and Korean words whole',()=>{
 const html=renderToStaticMarkup(<Switches ko same paused={false} save={()=>{}} pause={()=>{}}/>);
 expect(html.match(/<button class="m-secondary"/g)).toHaveLength(2);expect(html).toContain('기억 사용 중지');
 expect(readFileSync(new URL('./productionReview.css',import.meta.url),'utf8')).toMatch(/html\[lang='ko'\] \.pd-review\{word-break:keep-all;overflow-wrap:anywhere\}/);
});
it('starts a rewrite from the present reach and saves only a change',()=>{
 const from=draftOf(point('a'),true,'');
 expect(from).toEqual({id:'a',text:'자막을 화면에 더 오래',scope:'creator'});
 expect([draftOf(point('a',{scope:'channel'}),true,'').scope,draftOf(point('a',{scope:'channel'}),true,'밤 방송').scope,draftOf(point('a',{scope:'project'}),false,'').scope]).toEqual(['project','channel','project']);
 expect([canSave(from,from),canSave({...from,text:' '},from),canSave({...from,text:from.text+' '},from),canSave({...from,text:'다르게'},from),canSave({...from,scope:'project'},from)]).toEqual([false,false,false,true,true]);
});
it('says what is relayed, came together, gone or left out of the list, and escapes what somebody wrote',()=>{
 const html=show({weighed:[point('a',{quoted:true,line:['<b>말</b>','<b>말</b>'],relayed:true,mixed:true,reactions:[{at:'',video:null,act:['직접 한 말','you said']}]}),...Array.from({length:9},(_,i)=>point('x'+i))],total:215,flat:true});
 expect(html).toContain('“&lt;b&gt;말&lt;/b&gt;”');expect(html).toContain('연결한 AI가 전해 준 이야기예요');expect(html).toContain('다른 변화와 함께 나타났어요');
 expect(html).toContain('지금은 없는 프로젝트<br/>직접 한 말</small>');expect(html).toContain('2개 더 보기');expect(html).toContain('이 밖에 205개가 더 있어요');
});
it('says one line of what kind of video it is, the rest inside, and offers to write it down where nothing is written',()=>{
 const html=show({character:{text:'무엇: 공포 게임 방송 하이라이트\n보러 오는 것: 놀라는 순간\n리듬: 조용히 쌓다가 한 번에 터진다\n재료: 게임 화면\n끌고 가는 것: 다음에 뭐가 나올지',pinned:false}});
 expect(html).toContain('<details data-character="true"><summary aria-label="이 영상의 성격"><span>공포 게임 방송 하이라이트</span></summary><p><small>보는 이유</small>놀라는 순간</p><p><small>호흡</small>조용히 쌓다가 한 번에 터진다</p>'+
  '<p><small>쓰인 재료</small>게임 화면</p><p><small>끝까지 보게 하는 것</small>다음에 뭐가 나올지</p>'+ACTIONS+'</details>');
 expect(html).not.toMatch(/무엇|리듬:|재료:/);
 expect(show({character:{text:'무엇: 내가 쓴 것',pinned:true}})).toContain('<span>내가 쓴 것</span><small>직접 쓴 기억</small></summary>');
 // Nothing written: no empty card to "rewrite", one quiet way to write it.
 expect(show({character:null,memories:[memory('k1')]})).toContain('<div data-character="true"><small>어떤 영상인지 직접 적어 둘 수도 있어요.</small><p class="point-actions"><button>적어 두기</button></p></div>');
 expect(show({})).not.toContain('data-character');
});
it('says that nothing is remembered only when there is nothing at all, and guides in one line',()=>{
 const EMPTY='아직 기억이 없어요. 함께 편집하다 보면 어떤 걸 좋아하는지 조금씩 알아갈게요.';
 expect(show({})).toContain(EMPTY);expect(show({character:null})).toContain(EMPTY);expect(show({})).not.toMatch(/알게 된 것|지난 작업|AI PD에게/);
 // The old points alone, a memory alone, past work alone, or what kind of video it is: none of them is "nothing".
 for(const some of [{weighed:[point('a')],total:1},{memories:[memory('k1')]},{happened:[happened('e1')]},{character:{text:'무엇: 공포',pinned:false}}] as Partial<Learned>[]){
  const html=show(some);expect(html).not.toContain(EMPTY);expect(html).toContain('<small>다르게 하고 싶으면 AI PD에게 말해 주세요.</small>');
 }
 expect(show({memories:[memory('k1')]},false)).toContain('To go another way, tell the AI PD.');
 // No count stands in the title: the number of old points said nothing about what is remembered.
 const source=readFileSync(new URL('./PdMemory.tsx',import.meta.url),'utf8');
 expect(source).toContain("<summary>{t('PD 기억','PD memory')}{remote?.paused?");expect(source).not.toContain('learned.total');
});
it('keeps what is read at the ink\'s weight, the rest readable, and what is pressed tall enough',()=>{
 const css=readFileSync(new URL('./productionReview.css',import.meta.url),'utf8');
 expect(css).toContain('.nle .pd-memory{--pd-soft:color-mix(in srgb,var(--ink) 70%,var(--canvas))}');// It has to outrank the colour .pd-review gives every small, or the secondary text falls back below AA in the light theme.
 expect(css).toContain('.nle .pd-review .pd-memory small{opacity:1;color:var(--pd-soft)}');expect(css).toContain('.nle .pd-review small{color:var(--muted)}');
 expect(css).toMatch(/\.nle \.pd-memory summary>span\{[^}]*font-weight:600;color:var\(--ink\)\}/);
 expect(css).toMatch(/\.point-actions button\{min-height:28px/);expect(css).toMatch(/@media \(max-width:620px\)\{[^}]*\.point-actions button[^}]*\{min-height:44px\}/);
 // Neither of the two ways to change something is louder than what it changes.
 expect(css).not.toMatch(/pd-memory[^{}]*\{[^}]*var\(--blue\)/);
});
