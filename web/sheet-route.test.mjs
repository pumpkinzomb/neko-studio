// The sheet on the Studio page: the same read and save as every client, and the creator's own line in the chat.
import {afterEach,expect,it} from 'vitest';
import {studio,scripted,endpoint} from './test/core-fixture.mjs';
import {createSheetRoute,sheetLine} from './sheet-route.mjs';
import {createPdChat} from './pd-chat.mjs';
import {collaboration} from './pd-collaboration.mjs';

const origin='http://studio.localhost',A='local/'+'a'.repeat(64)+'.mp4',open=[];
afterEach(async()=>{for(const s of open.splice(0))await s.done()});
const design={starting_point:'footage',promise:'문 뒤에 뭐가 있나',asks:[{id:'q1',q:'얼굴을 가릴까요?',options:['예','아니오']}],
 beats:[{id:'b1',state:'observed',situation:'문',source:{source_id:A,start_ms:0,end_ms:2000,evidence:'watched'}},{id:'b2',state:'observed',situation:'의자',source:{source_id:A,start_ms:50_000,end_ms:52_000,evidence:'watched'}},{id:'b3',state:'planned',situation:'제목'}]};
async function setup(){
 const s=await studio({timeline:false});open.push(s);s.stores.sources={list:async()=>[A],register:()=>false};
 const route=createSheetRoute({tools:s.tools,readBody:async r=>Buffer.from(r.body),send:(res,status,data)=>Object.assign(res,{status,data})});
 const ask=async(method,body,headers={})=>{const res={setHeader(){}};
  await route({method,headers:{origin,'content-type':'application/json',...headers},body:typeof body==='string'?body:JSON.stringify(body)},res,new URL('/api/sheet?session=p1',origin));return res};
 return {...s,ask,mark:(revision,m)=>ask('POST',{session:'p1',revision,...m}),chat:()=>s.stores.conversations().recent('p1',50)};
}
it('has nothing to show without a sheet, and only for a project that is there',async()=>{
 const s=await setup();
 expect(await s.ask('GET')).toMatchObject({status:200,data:{revision:0,design:null}});
 expect((await s.ask('POST',{session:'nope',revision:0,beat:'b1',what:'drop'})).status).toBe(404);
 expect((await s.ask('PUT')).status).toBe(405);
});
it('keeps a mark as the creator\'s own and leaves one short line of theirs, with no provider involved',async()=>{
 const s=await setup();await s.call('design_save',{revision:0,design,say:'이렇게 가요'});
 const out=await s.mark(1,{beat:'b3',what:'drop'});
 expect(out).toMatchObject({status:200,data:{status:'saved',revision:2,message:{role:'user',text:'시트에서 "제목" 장면을 뺌',meta:{sheet:{revision:2,beat:'b3',what:'drop'}}}}});
 expect(out.data.design.beats[2].reaction).toMatchObject({what:'drop',by:'creator'});
 await s.mark(2,{beat:'b1',what:'change',text:' 더 짧게 '});await s.mark(3,{beat:'b3',what:'keep'});
 expect(s.chat().map(m=>[m.role,m.text])).toEqual([['note','이렇게 가요'],['user','시트에서 "제목" 장면을 뺌'],['user','시트 "문" 장면 고칠 점: 더 짧게'],['user','시트에 "제목" 장면을 다시 넣음']]);
 // The connected agent reads the same thing.
 expect((await s.call('design_read')).design.beats[0].reaction).toMatchObject({what:'change',text:'더 짧게',by:'creator'});
 expect(sheetLine({beat:'b3',what:'drop'},true)).toBe('Sheet: left out scene b3');
});
it('keeps an answer on the sheet',async()=>{
 const s=await setup();await s.call('design_save',{revision:0,design});
 const out=await s.mark(1,{ask:'q1',text:'예'});
 expect(out.data.design.answers).toEqual([{ask:'q1',text:'예',by:'creator',at:expect.any(String)}]);expect(out.data.message).toBeUndefined();expect(s.chat()).toEqual([]);
});
it('shows an answer heard by an agent on the next read of the card, and an answer from the card to the agent once',async()=>{
 const s=await setup();await s.call('design_save',{revision:0,design:{...design,asks:[...design.asks,{id:'q2',q:'욕설은?'}]}});
 await s.call('design_save',{revision:1,patch:{top:{answers:[{ask:'q2',text:'삐 처리'}]}}});
 expect((await s.ask('GET')).data.design.answers).toEqual([{ask:'q2',text:'삐 처리',by:'told',at:expect.any(String)}]);
 await s.mark(2,{ask:'q1',text:'예'});
 expect((await s.call('design_read')).answered).toEqual(['q1 얼굴을 가릴까요? = 예']);
 expect(await s.call('design_read')).not.toHaveProperty('answered');
});
it('the chat of Studio asks what is open on the sheet, and an answer typed there is kept on it',async()=>{
 const s=await setup(),direct=(reply,...actions)=>({collaboration_intent:'direct',reply,actions});
 const model=scripted(direct('',{tool:'design_save',arguments:{revision:0,design}}),direct('얼굴을 가릴까요? 예 / 아니오'),
  {collaboration_intent:'adjust',reply:'',actions:[{tool:'design_save',arguments:{revision:1,patch:{top:{answers:[{ask:'q1',text:'예, 가려요'}]}}}}]},{collaboration_intent:'adjust',reply:'적어 뒀어요',actions:[]});
 const chat=createPdChat({home:s.home,stores:s.stores,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl,timeoutMs:5000}),sent=i=>JSON.stringify(model.requests[i].messages);
 const first=await chat.runTurn('p1','구성 잡아줘');
 // The rule is in the prompt, and the reply to its own save brings the questions back before it answers.
 expect(model.requests[0].messages[0].content).toContain('your reply asks the same questions');
 expect(model.requests[1].messages.at(-1).content).toContain('"ask_creator":{"questions":[{"id":"q1","q":"얼굴을 가릴까요?","options":["예","아니오"]}]');
 expect(first.messages.at(-1).text).toContain('얼굴을 가릴까요?');
 await chat.runTurn('p1','응 가려줘');
 // The next turn starts with what is open and where to write the answer.
 expect(sent(2)).toContain('q1 얼굴을 가릴까요? (예 / 아니오)');expect(sent(2)).toContain('design_save revision 1 patch.top.answers');
 expect((await s.ask('GET')).data.design.answers).toMatchObject([{ask:'q1',text:'예, 가려요',by:'told'}]);
});
it('says where the rows are in the cut',async()=>{
 const s=await setup();await s.call('design_save',{revision:0,design});
 await s.call('timeline_import',{revision:0,timeline:{clips:[{id:'c1',contentId:A,startMs:0,durationMs:3000,cues:[]}]}});
 const {data}=await s.ask('GET');
 expect(data.not_in_cut).toEqual(['b2']);expect(data.link[0]).toMatchObject({beat:'b1',in_cut:[{clip_id:'c1',out_ms:0}]});
});
it('writes nothing for an old revision, another site or something that is no mark',async()=>{
 const s=await setup();await s.call('design_save',{revision:0,design});
 expect(await s.mark(0,{beat:'b1',what:'drop'})).toMatchObject({status:409,data:{status:'conflict',revision:1}});
 for(const headers of [{origin:'https://evil.example'},{origin:undefined},{'content-type':'text/plain'}])expect((await s.ask('POST',{session:'p1',revision:1,beat:'b1',what:'drop'},headers)).status).toBe(403);
 for(const bad of ['{','null',{session:'p1',revision:1},{session:'p1',revision:1,beat:'b1',what:'change',text:' '},{session:'p1',revision:1,beat:'gone',what:'drop'},{session:'p1',revision:1,design}])expect((await s.ask('POST',bad)).status).toBe(400);
 expect(await s.ask('GET')).toMatchObject({data:{revision:1}});expect(s.chat()).toEqual([]);
});
it('a mark does not take the place of the proposal it is about; words do',async()=>{
 const s=await setup();await s.call('design_save',{revision:0,design,say:'이렇게 가요'});await s.mark(1,{beat:'b3',what:'drop'});
 expect(collaboration(s.chat(),0,'implement')).toMatchObject({phase:'implement',proposal:{text:'이렇게 가요'}});
 s.stores.conversations().append('p1',{role:'user',author:'Studio',text:'다른 걸로'});
 expect(collaboration(s.chat(),0,'implement').phase).toBe('clarify');
});
it('the next request carries the mark to the PD, and a sheet it posts comes back with the turn',async()=>{
 const s=await setup();await s.call('design_save',{revision:0,design,say:'이렇게 가요'});await s.mark(1,{beat:'b3',what:'drop'});
 const model=scripted({collaboration_intent:'direct',reply:'',actions:[{tool:'design_save',arguments:{revision:2,patch:{remove:['b3']},say:'다시 짰어요'}}]},{collaboration_intent:'direct',reply:'고쳤어요',actions:[]});
 const chat=createPdChat({home:s.home,stores:s.stores,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl,timeoutMs:5000});
 const {messages}=await chat.runTurn('p1','시트대로 정리해줘');
 expect(JSON.stringify(model.requests[0].messages)).toContain('장면을 뺌');
 expect(messages.map(m=>[m.role,m.meta?.sheet])).toEqual([['user',undefined],['note',3],['assistant',undefined]]);
});

it('sends the page every clip of the cut in edit order',async()=>{
 const s=await setup();await s.call('design_save',{revision:0,design});
 expect((await s.ask('GET')).data).not.toHaveProperty('board');
 await s.call('timeline_import',{revision:0,timeline:{heading:'',clips:[{id:'c1',contentId:A,startMs:50_000,durationMs:2000,cues:[]},{id:'c2',contentId:A,startMs:90_000,durationMs:3000,cues:[]}]}});
 const {data}=await s.ask('GET');
 expect(data.board).toMatchObject({total_ms:5000,totals:{clips:2,unlinked:{clips:1,ms:3000}},segments:[{clip_id:'c1',out_ms:0,state:'linked',source:{path:A,start_ms:50_000,end_ms:52_000},beats:[{beat:'b2'}]},{clip_id:'c2',out_ms:2000,state:'unlinked'}]});
 // A mark comes back with it, so the page never shows an older cut.
 expect((await s.mark(1,{beat:'b3',what:'drop'})).data.board.segments).toHaveLength(2);
});
