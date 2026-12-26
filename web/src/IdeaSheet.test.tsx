import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {isValidElement,type ReactElement,type ReactNode} from 'react';
import {Ask,Box,IdeaSheet,Row,sheetSentence,type Beat,type Draft,type Mark,type Sheet} from './IdeaSheet';
import {PdChatStream,type PdChat,type PdMessage} from './PdChat';
import {PlanningBrief} from './PlanningBrief';
import {LocaleProvider} from './LocaleContext';

const beats:Beat[]=[{id:'b1',state:'observed',situation:'문 앞에 선다',source:{source_id:'a',start_ms:724_000,end_ms:740_000},viewer:'문이 이미 열려 있었다',devices:[{kind:'replay',line:'아까 그 문'}]},
 {id:'b2',state:'observed',situation:'의자가 움직인다',source:{source_id:'a',start_ms:800_000,end_ms:804_000}},{id:'b3',state:'planned',situation:'제목 카드'}];
const sheet=(more:Partial<Sheet>={},design:Partial<Sheet['design']>={}):Sheet=>({revision:3,link:[],not_in_cut:[],...more,design:{promise:'문 뒤에 뭐가 있나',runtime_s:90,captions:{policy:'where_needed'},opening:{kind:'cold_open',note:'비명'},ending:{note:'문이 닫힌다'},
 left_out:[{what:'설정 화면',why:'기다림뿐'}],asks:[{id:'q1',q:'얼굴을 가릴까요?',options:['예','아니오']}],beats,...design}});
const ko=(node:ReactNode)=>renderToStaticMarkup(<LocaleProvider initial="ko">{node}</LocaleProvider>);
const card=(s:Sheet)=>ko(<IdeaSheet id="p1" sheet={s}/>);

// Presses what is really on the page: walks what a component returned and calls the handlers found there.
function all(node:ReactNode):ReactElement<any>[]{
 if(Array.isArray(node))return node.flatMap(all);
 if(!isValidElement(node))return [];
 const e=node as ReactElement<any>;
 return [e,...(typeof e.type==='function'?all((e.type as (p:unknown)=>ReactNode)(e.props)):all(e.props.children))];
}
const text=(node:ReactNode):string=>typeof node==='string'||typeof node==='number'?String(node):Array.isArray(node)?node.map(text).join(''):isValidElement(node)?text((node as ReactElement<any>).props.children):'';
function hold(render:(hands:Parameters<typeof Row>[0]['hands'])=>ReactNode){
 const state={draft:null as Draft,marks:[] as Mark[],sought:[] as string[]};
 const now=()=>all(render({ko:true,draft:state.draft,write:d=>{state.draft=d},mark:m=>state.marks.push(m),seek:b=>state.sought.push(b.id)}));
 const button=(name:string)=>now().find(e=>e.type==='button'&&text(e.props.children)===name);
 return {state,now,button,press:(name:string)=>button(name)!.props.onClick(),type:(value:string)=>now().find(e=>e.type==='textarea')!.props.onChange({target:{value}}),
  key:(key:string,isComposing=false)=>now().find(e=>e.props.className==='sheet-box')!.props.onKeyDown({key,nativeEvent:{isComposing},stopPropagation(){},preventDefault(){}})};
}
const row=(b:Beat,more={})=>hold(hands=><Row beat={b} source="" missing={false} linked={false} hands={hands} {...more}/>);

it('shows the top lines, the rows and one line that says it is optional',()=>{
 const html=card(sheet());
 for(const x of ['<dt>약속</dt><dd>문 뒤에 뭐가 있나</dd>','<dt>길이</dt><dd>1분 30초</dd>','<dt>자막</dt><dd>필요한 곳만</dd>','<dt>오프닝</dt><dd>뒤의 장면을 먼저 · 비명</dd>','<dt>엔딩</dt><dd>문이 닫힌다</dd>','설정 화면<small> 기다림뿐</small>',
  '12:04–12:20','문 앞에 선다','시청자에게 필요한 것</small>문이 이미 열려 있었다','다시 보기 · 아까 그 문','새로 만들 장면','시트는 선택이에요. 그냥 편집해도 돼요.'])expect(html).toContain(x);
 expect(html).not.toMatch(/편집본에 없음|disabled|role="alert"|undefined|승인|확정|필수|revision|cold_open|where_needed/);
 // Only what somebody wrote has a line, and one row is a whole sheet.
 const bare=card({revision:1,link:[],not_in_cut:[],design:{beats:[beats[2]]}});
 expect(bare).not.toMatch(/<dt>|sheet-ask/);expect(bare).toContain('제목 카드');
 // Long ones fold; nothing is dropped.
 const long=card(sheet({},{beats:Array.from({length:14},(_,i)=>({id:'n'+i,state:'planned' as const,situation:'장면'+i})),left_out:Array.from({length:5},(_,i)=>({what:'뺌'+i,why:'이유'}))}));
 expect(long.match(/2개 더 보기/g)).toHaveLength(2);expect(long).toContain('장면13');expect(long).toContain('뺌4');
});
it('takes a row out and puts it back with one tap each, asking nothing',()=>{
 const r=row(beats[0]);r.press('빼기');
 expect(r.state.marks).toEqual([{beat:'b1',what:'drop'}]);expect(r.state.draft).toBeNull();
 const out=row({...beats[0],reaction:{what:'drop'}});
 expect(out.button('빼기')).toBeUndefined();out.press('다시 넣기');
 expect(out.state.marks).toEqual([{beat:'b1',what:'keep'}]);
 const html=card(sheet({},{beats:[{...beats[0],reaction:{what:'drop'}}]}));
 expect(html).toContain('data-dropped="true"');expect(html).toContain('뺐어요');
});
it('opens a box in the row: save sends the words, cancel and Escape send nothing',()=>{
 const r=row(beats[0]);r.press('고치기');
 expect(r.state.draft).toEqual({at:'beat:b1',text:''});expect(r.button('저장')!.props.disabled).toBe(true);expect(r.button('빼기')).toBeUndefined();
 r.type('  더 짧게 ');r.press('저장');
 expect(r.state.marks).toEqual([{beat:'b1',what:'change',text:'더 짧게'}]);
 const c=row(beats[0]);c.press('고치기');c.type('아니다');c.press('취소');expect(c.state).toMatchObject({draft:null,marks:[]});
 // Escape while a Korean syllable is being put together belongs to the keyboard.
 c.press('고치기');c.key('Escape',true);expect(c.state.draft).not.toBeNull();c.key('Escape');expect(c.state).toMatchObject({draft:null,marks:[]});
 const again=row({...beats[0],reaction:{what:'change',text:'더 짧게'}});
 expect(again.now().some(e=>e.props.className==='sheet-note')).toBe(true);
 again.press('고치기');expect(again.state.draft!.text).toBe('더 짧게');expect(again.button('저장')!.props.disabled).toBe(true);
 // A box open elsewhere is not this row's.
 expect(all(<Row beat={beats[1]} source="" missing={false} linked={false} hands={{ko:true,draft:{at:'beat:b1',text:''},write(){},mark(){},seek(){}}}/>).some(e=>e.type===Box)).toBe(false);
});
it('takes an answer by tap or in words, and keeps every choice open afterwards',()=>{
 const ask=sheet().design.asks![0],q=(answer?:string)=>hold(hands=><Ask ask={ask} answer={answer} hands={hands}/>);
 const a=q();a.press('아니오');expect(a.state.marks).toEqual([{ask:'q1',text:'아니오'}]);
 a.press('직접 쓰기');a.type('반만');a.press('저장');expect(a.state.marks[1]).toEqual({ask:'q1',text:'반만'});
 const done=q('예');expect(done.button('예')!.props['aria-pressed']).toBe(true);done.press('예');expect(done.state.marks).toEqual([]);done.press('아니오');expect(done.state.marks).toHaveLength(1);
 const own=q('반만');expect(own.now().some(e=>text(e.props.children)==='반만')).toBe(true);own.press('고쳐 쓰기');expect(own.state.draft!.text).toBe('반만');
});
it('once there is a cut, a row leads to its place and one that is not in it says so',()=>{
 const cut=sheet({link:[{beat:'b1',in_cut:[{clip_id:'c1',out_ms:0}]},{beat:'b2',in_cut:[]}],not_in_cut:['b2'],captions:{cues:189}}),html=card(cut);
 expect(html.match(/<button type="button" class="sheet-beat"/g)).toHaveLength(1);
 expect(html).toContain('<li data-beat="b2" data-missing="true">');expect(html.match(/편집본에 없음/g)).toHaveLength(1);
 const r=row(beats[0],{linked:true});r.now().find(e=>e.props.className==='sheet-beat')!.props.onClick();expect(r.state.sought).toEqual(['b1']);
 expect(sheetSentence(cut,true)).toBe('시트 장면 3개 · 편집본에 없는 장면 1개 · 자막 필요한 곳만, 지금 189개');
 expect(sheetSentence(sheet(),true)).toBe('시트 장면 3개 · 자막 필요한 곳만');
});
it('leaves the chat as it was without a sheet, and shows a mark as one short line',()=>{
 const message=(m:Partial<PdMessage>):PdMessage=>({id:1,role:'note',author:'Claude',text:'이렇게 가요',createdAt:'',...m});
 const stream=(...messages:PdMessage[])=>ko(<PdChatStream chat={{projectId:'p1',messages,reviewing:[]} as unknown as PdChat}/>);
 const plain=stream(message({meta:{stage:'proposal',source:'mcp'}}));
 expect(plain).toContain('구성 제안');expect(plain).not.toContain('sheet');
 // Nothing read yet, or nothing there: the same note.
 expect(stream(message({meta:{stage:'proposal',source:'mcp',sheet:2}}))).toBe(plain);
 expect(stream(message({role:'user',text:'시트 b3 뺌',meta:{sheet:{revision:4,beat:'b3',what:'drop'}}}))).toBe('<div class="message-row role-user sheet-said"><p title="시트 b3 뺌">시트 b3 뺌</p></div>');
});
it('is part of the plan in the library when there is one',()=>{
 const plan={title:'기획',goal:'목표',scenes:[{id:'s',intent:'첫 장면',seconds:3}]} as unknown as Parameters<typeof PlanningBrief>[0]['plan'];
 expect(ko(<PlanningBrief plan={plan} tab="story"/>)).not.toContain('idea-sheet');
 expect(ko(<PlanningBrief sheet={sheet()} projectId="p1" tab="story"/>)).toContain('class="idea-sheet"');
});
