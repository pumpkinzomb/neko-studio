import {it,expect} from 'vitest';
import {collaboration} from './pd-collaboration.mjs';
import {createPdChat} from './pd-chat.mjs';
import {createProjectTools} from './project-tools.mjs';

function fixture(answers=[]){
 const log=[],prompts=[];
 let rev=1;
 const db={read:async()=>({revision:rev,data:{version:1,heading:'',clips:[
 {id:'c',path:'uploads/a.mp4',startMs:0,durationMs:5000,cues:[{text:'hi',startMs:0,endMs:1000}]}]}})};
 const convo={recent:async()=>log.slice(),summary:async()=>({text:''}),
  append:async(_,m)=>{const saved={...m,id:log.length+1};log.push(saved);return saved}};
 const opts={stores:{edits:()=>db,conversations:()=>convo},readProjects:async()=>({sessions:[{sessionId:'p1'}]})};
 const api=createProjectTools(opts);
 const chat=createPdChat({...opts,loadEndpoint:async()=>({baseUrl:'https://example.test/v1',apiKey:'fake',model:'test'}),
  fetchImpl:async(_,init)=>{
   prompts.push(JSON.parse(init.body).messages);
   const content=JSON.stringify(answers.shift());
   return new Response(JSON.stringify({choices:[{message:{content}}]}),{status:200});
  }});
 const call=(name,args)=>api.call(name,{project_id:'p1',...args},{source:'mcp',author:'Agent',projects:['p1'],scopes:['read','edit']});
 return {call,chat,log,prompts,bump:()=>rev++};
}
it('discusses missing content without writes, then carries a proposal from chat into MCP',async()=>{
 const f=fixture([{reply:'어떤 분위기인가요?',stage:'clarify'},
  {collaboration_intent:'discuss',actions:[{tool:'conversation_append',arguments:{text:'not a decision'}}]},
  {reply:'질문으로 시작하고 반전으로 닫아요',stage:'proposal'}]);
 await f.chat.runTurn('p1','예능 영상 만들어줘');
 await f.chat.runTurn('p1','친구끼리 가볍게');
 expect(f.log).toHaveLength(4);
 expect(f.prompts[2].at(-1).content).toContain('not_applied');
 const args={intent:'좋아, 그렇게 해줘'};
 expect((await f.call('skills_resolve',args)).collaboration.phase).toBe('interpret');
 const r=await f.call('skills_resolve',{...args,collaboration_intent:'implement'});
 expect(r.collaboration).toMatchObject({phase:'implement',proposal:{id:4,baseRevision:1}});
 f.bump();
 expect((await f.call('skills_resolve',{...args,collaboration_intent:'implement'})).collaboration.phase).toBe('reconfirm');
});
it('allows MCP proposals without a separate approval tool',async()=>{
 const f=fixture([{collaboration_intent:'implement',reply:'이 안으로 편집합니다'}]);
 const note={kind:'proposal',text:'오프닝과 결말'};
 expect((await f.call('conversation_append',{...note,revision:0})).status).toBe('conflict');
 expect((await f.call('conversation_append',{...note,revision:1})).status).toBe('saved');
 await f.chat.runTurn('p1','오케이 가자');
 expect(f.log.at(-1).meta.collaborationPhase).toBe('implement');
 expect(f.prompts[0][0].content).toContain('- timeline_edit(');
 expect(f.prompts[0][1].content).toContain(note.text);
});
it('does not use the wording to authorize an operation',async()=>{
 for(const intent of ['discuss','review',undefined,'bogus','implement']){
  const write={tool:'conversation_append',arguments:{text:'should not persist'}};
  const f=fixture([{collaboration_intent:intent,actions:[write]},
    {collaboration_intent:'direct',actions:[write]},{reply:'확인할게요'}]);
  await f.chat.runTurn('p1','좋아, 그렇게 해줘');
  expect(f.log.map(m=>m.role)).toEqual(['user','assistant']);
 }
 expect(collaboration([],1,'implement').phase).toBe('clarify');
});
it('honors different contextual decisions for identical replies',async()=>{
 for(const intent of ['implement','discuss']){
  const f=fixture([{collaboration_intent:intent,reply:'확인'}]);
  await f.call('conversation_append',{kind:'proposal',revision:1,text:intent==='implement'?'이 안으로 편집할까요?':'다른 결말도 제안할까요?'});
  await f.chat.runTurn('p1','좋아');
  expect(f.log.at(-1).meta.collaborationPhase).toBe(intent);
 }
});
