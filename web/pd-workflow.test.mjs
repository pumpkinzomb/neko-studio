// Turns that go on past one edit: research, draft, review, repair, check. Real chat turns, real
// stores and the real MCP endpoint; only the model, the public search and the login are stand-ins.
import {afterAll,afterEach,expect,it,vi} from 'vitest';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {canDecode,cut,dropFilms,endpoint,imagesIn,scripted,studio} from './test/core-fixture.mjs';
import {createPdChat,trimImages} from './pd-chat.mjs';
import {createLoop,createRepairs,fitMeta,LIMITS} from './pd-loop.mjs';
import {createStudioMcp} from './studio-mcp.mjs';
import {discover,pick} from './visual-research.mjs';

vi.setConfig({testTimeout:60_000});
afterAll(dropFilms);
const open=[];
const setup=async options=>{const s=await studio(options);open.push(s);return s};
afterEach(async()=>{for(const s of open.splice(0))await s.done()});
const chatFor=(s,model,extra={})=>createPdChat({home:s.home,stores:s.stores,services:s.services,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl,timeoutMs:20_000,...extra});
const act=(intent,...actions)=>({collaboration_intent:intent,reply:'',actions});
const say=(intent,reply='끝')=>({collaboration_intent:intent,reply,actions:[]});
const trim=(revision,clip_id,duration_ms,fixes)=>({tool:'timeline_edit',arguments:{operation:'clip_trim',revision,clip_id,duration_ms},...(fixes?{fixes}:{})});
const review=(...roles)=>({tool:'consult',arguments:{roles:roles.length?roles:['editor']}});
const saw=(...findings)=>({reply:'봤어요',used:[],findings});
const last=body=>JSON.stringify(body.messages.at(-1));
const noteId=body=>/f-[0-9a-f]{12}/.exec(JSON.stringify(body))[0];
const trail=(s,who)=>s.call('work_trace',{},who);
const cutOf=s=>s.stores.edits('timeline').read('p1');
const talk=(s)=>s.stores.conversations().recent('p1',20);

// ---------------------------------------------------------------- fast path and permissions

it('keeps a small edit at one edit and one answer, with nothing researched, reviewed or shown',async()=>{
 const s=await setup(),model=scripted(act('adjust',trim(1,'c1',3000)),say('adjust','줄였어요'));
 const turn=await chatFor(s,model).runTurn('p1','첫 컷 3초로 줄여줘');
 expect(model.requests).toHaveLength(2);
 expect(turn.revision).toBe(2);
 expect(turn.messages[1].meta).toMatchObject({stage:'review',revisionBefore:1,revisionAfter:2,tools:['timeline_edit']});
 expect(turn.messages[1].meta.trace).toBeUndefined();
 expect(s.stores.edits('review').read('p1').revision).toBe(0);
});
it('writes nothing while discussing, and only review notes while reviewing, however the model asks',async()=>{
 for(const intent of ['discuss','review']){
  const s=await setup(),model=scripted(act(intent,trim(1,'c1',2000)),act(intent,review()),saw({issue:'첫 컷이 길다',clip_id:'c1'}),
   act('direct',trim(1,'c1',2000)),act(intent,{tool:'edit_review',arguments:{action:'finding_save',review_revision:0,revision:1,basis:'timeline_static',role:'creator',findings:[{issue:'x'}]}}),say(intent));
  const turn=await chatFor(s,model).runTurn('p1','어떤지만 말해줘');
  expect(turn.revision).toBe(1);
  expect((await trail(s)).findings.map(f=>f.issue)).toEqual(intent==='review'?['첫 컷이 길다']:[]);
  expect(turn.messages[1].meta.trace.notes).toEqual({open:1});
  expect(last(model.requests[1])).toContain('not_applied');
 }
});

// ---------------------------------------------------------------- draft, review, repair, check

it('drafts, has the saved cut reviewed, repairs one note, has it checked, and never closes a note itself',async()=>{
 const s=await setup();
 let id;
 const model=scripted(
  act('direct',trim(1,'c1',3500)),
  act('direct',review()),
  body=>{expect(JSON.stringify(body)).toContain('\\"durationMs\\":3500');return saw({issue:'두 번째 컷 반응이 짧다',change:'0.5초 늘리기',clip_id:'c2',at_ms:4000},{issue:'제목이 길다',clip_id:'gone',at_ms:900_000})},
  body=>{id=noteId(body);return act('direct',{tool:'edit_review',arguments:{action:'finding_check',review_revision:1,revision:2,basis:'timeline_static',checks:[{id,result:'resolved'}]}},trim(2,'c2',2500,[id]))},
  body=>{expect(last(body)).toContain('forbidden');return act('direct',review())},
  body=>{expect(JSON.stringify(body)).toContain(id);return {reply:'나아졌다',used:[],checks:[{id,result:'resolved',note:'충분히 길다'},{id:'f-000000000000',result:'resolved'}]}},
  say('direct','고쳤어요'));
 const turn=await chatFor(s,model).runTurn('p1','알아서 다듬고 검수까지 해줘');
 expect(turn.revision).toBe(3);
 const {trace,reviews,reviewRevision}=turn.messages[1].meta;
 expect(reviews.map(r=>[r.revision,r.basis])).toEqual([[2,'timeline_static'],[3,'timeline_static']]);
 expect(reviewRevision).toBe(3);
 expect(trace).toMatchObject({render:'none',notes:{resolved:1,recheck:1}});
 expect(trace.stopped).toBeUndefined();
 const {findings,render}=await trail(s);
 expect(render.state).toBe('none');
 expect(findings.find(f=>f.id===id)).toMatchObject({state:'resolved',found:{revision:2,isolation:'separate_context'},checked:{revision:3,basis:'timeline_static'}});
 // A clip or time the cut does not have is not kept as a location.
 const loose=findings.find(f=>f.issue==='제목이 길다');
 expect([loose.clip_id,loose.at_ms]).toEqual([undefined,undefined]);
});
it('ties an answer to the part it looked at: another change there reopens it, a change elsewhere does not',async()=>{
 const s=await setup({timeline:cut('h',4000,2000,2000,2000)});
 const save=(args)=>trail(s).then(({review_revision})=>s.call('edit_review',{review_revision,basis:'timeline_static',...args}));
 const {ids:[id]}=await save({action:'finding_save',revision:1,findings:[{issue:'길다',clip_id:'c1'}]});
 expect((await save({action:'finding_check',revision:1,checks:[{id,result:'resolved'}]})).reason).toContain('not changed');
 const edit=(revision,clip_id,duration_ms)=>s.call('timeline_edit',{operation:'clip_trim',revision,clip_id,duration_ms});
 await edit(1,'c1',3000);
 expect((await trail(s)).findings[0].state).toBe('recheck');
 expect((await save({action:'finding_check',revision:1,checks:[{id,result:'resolved'}]})).status).toBe('conflict');
 expect((await save({action:'finding_check',revision:2,checks:[{id,result:'resolved'}]})).status).toBe('saved');
 await edit(2,'c4',1500);
 expect((await trail(s)).findings[0].state).toBe('resolved');
 await edit(3,'c1',2000);
 expect((await trail(s)).findings[0]).toMatchObject({state:'recheck',checked:{revision:2}});
 // The same cut saved again is no new revision, so it cannot age a review.
 expect((await edit(4,'c1',2000)).status).toBe('unchanged');
});
it('offers a note outside a focused request instead of repairing it',async()=>{
 const s=await setup();
 const model=scripted(act('adjust',trim(1,'c1',3500)),act('adjust',review()),saw({issue:'다른 컷도 길다',clip_id:'c2'},{issue:'아직 길다',clip_id:'c1'}),
  body=>act('adjust',trim(2,'c2',1000),trim(2,'c1',3000)),say('adjust'));
 const turn=await chatFor(s,model).runTurn('p1','첫 컷만 다듬고 확인해줘');
 expect(cutOf(s).data.clips.map(c=>c.durationMs)).toEqual([3000,2000]);
 expect(last(model.requests[4])).toContain('outside it');
 expect(turn.messages[1].meta.trace.notes).toEqual({recheck:2}); // neighbours share a join
});

// ---------------------------------------------------------------- limits, conflicts, breaks

it('stops when a repair settles nothing, and does not review an unchanged cut again',async()=>{
 const s=await setup();
 const model=scripted(act('direct',trim(1,'c1',3500)),act('direct',review()),saw({issue:'길다',clip_id:'c1'}),
  act('direct',review()),
  body=>{expect(last(body)).toContain('already reviewed');return act('direct',trim(2,'c1',3400))},
  act('direct',review()),body=>({reply:'그대로',used:[],checks:[{id:noteId(body),result:'open'}]}),
  body=>{expect(last(body)).toContain('last round');return act('direct',trim(3,'c1',3300))});
 const turn=await chatFor(s,model).runTurn('p1','계속 고쳐');
 expect(model.requests).toHaveLength(8);
 expect(turn.revision).toBe(3);
 expect(turn.messages[1].meta.trace).toMatchObject({stopped:'no_progress',notes:{open:1}});
});
it('cannot loop: repeated questions are not run again, and an endless model meets the limit',async()=>{
 const s=await setup(),same=act('direct',{tool:'timeline_history',arguments:{}});
 const stuck={requests:[],fetchImpl:async(u,i)=>{stuck.requests.push(JSON.parse(i.body));return Response.json({choices:[{message:{content:JSON.stringify(same)}}]})}};
 const turn=await chatFor(s,stuck).runTurn('p1','봐줘');
 expect(stuck.requests).toHaveLength(4);
 expect(last(stuck.requests[2])).toContain('repeated');
 expect(turn.messages[1]).toMatchObject({text:'여기까지 확인하고 멈췄어요. 이어서 진행하려면 말해 주세요.',meta:{trace:{stopped:'no_progress'}}});
 // New work every round still ends.
 let n=0;
 const busy={fetchImpl:async()=>{const revision=1+n++;return Response.json({choices:[{message:{content:JSON.stringify(act('direct',trim(revision,'c1',4000-revision*100)))}}]})}};
 const other=await setup();
 const long=await chatFor(other,busy).runTurn('p1','계속');
 expect(n).toBe(LIMITS.rounds);
 expect(long.messages[1].meta.trace).toMatchObject({stopped:'limit',rounds:LIMITS.rounds});
 expect(long.revision).toBe(LIMITS.rounds);
});
it('never writes over somebody else who saved in the middle of a turn',async()=>{
 const s=await setup();
 const model=scripted(act('direct',trim(1,'c1',3500)),
  ()=>{s.stores.edits('timeline').save('p1',2,cut('theirs',1000,1000));return act('direct',trim(2,'c2',1500))},
  ()=>act('direct',trim(3,'c1',900)));
 const turn=await chatFor(s,model).runTurn('p1','다듬어줘');
 expect(cutOf(s)).toMatchObject({revision:3,data:{heading:'theirs'}});
 expect(turn.messages[1].meta).toMatchObject({revisionAfter:2,trace:{stopped:'conflict'}});
 // The same while a reviewer was about to look.
 const model2=scripted(act('direct',trim(3,'c1',900)),()=>{s.stores.edits('timeline').save('p1',4,cut('again',1000,1000));return act('direct',review())},say('direct'));
 const second=await chatFor(s,model2).runTurn('p1','검수해줘');
 expect(model2.requests).toHaveLength(3);
 expect(second.messages[1].meta.trace.stopped).toBe('conflict');
 expect(second.messages[1].meta.reviews).toBeUndefined();
});
it('keeps what was saved visible and undoable when a turn is stopped or breaks off',async()=>{
 const s=await setup(),stop=new AbortController();
 const model=scripted(act('direct',trim(1,'c1',3500)),()=>{stop.abort();return act('direct',trim(2,'c1',3000))});
 const chat=chatFor(s,model);
 await expect(chat.runTurn('p1','다듬어줘',{signal:stop.signal})).rejects.toThrow();
 expect(cutOf(s).revision).toBe(2);
 const [,note]=talk(s);
 expect(note).toMatchObject({role:'assistant',meta:{interrupted:true,revisionBefore:1,revisionAfter:2,trace:{stopped:'cancelled'}}});
 expect(await chat.restore('p1',note.id)).toMatchObject({status:'saved',revision:3});
 const broken=scripted(act('direct',trim(3,'c1',3300)),()=>new Response('',{status:500}));
 await expect(chatFor(s,broken).runTurn('p1','다시')).rejects.toThrow();
 expect(talk(s).at(-1).meta).toMatchObject({revisionAfter:4,trace:{stopped:'failed'}});
 // Nothing happened, nothing to report.
 const before=talk(s).length;
 await expect(chatFor(s,scripted(()=>new Response('',{status:500}))).runTurn('p1','또')).rejects.toThrow();
 expect(talk(s).slice(before).map(m=>m.role)).toEqual(['user']);
});
it('counts calls, tokens, time and attempts',()=>{
 let at=0;
 const make=limits=>createLoop({limits:{...LIMITS,...limits},now:()=>at});
 const tokens=make({tokens:100});tokens.round();tokens.spent({total_tokens:60});expect(tokens.last()).toBe(false);tokens.spent({prompt_tokens:15,completion_tokens:10});expect(tokens.last()).toBe(true);expect(tokens.reserve()).toBe(true);tokens.spent({total_tokens:900});expect([tokens.exhausted,tokens.reserve()]).toEqual([true,false]);
 const slow=make({ms:1000});at=999;expect(slow.reserve()).toBe(true);at=1000;expect(slow.reserve()).toBe(false);expect(slow.last()).toBe(true);expect(slow.stopped).toBe('limit');
 const calls=make({calls:4});expect(calls.reserve()).toBe(true);expect(calls.reviewers(['editor','designer','x'],1).reason).toBeTruthy();expect(calls.reviewers(['editor','designer'],1).roles).toHaveLength(2);
 expect(calls.reviewers(['editor'],1).reason).toContain('already');
 const busy=make({});busy.answered('t',{a:1,b:2},'busy');expect(busy.repeated('t',{b:2,a:1})).toBe(false);
 busy.answered('t',{a:1,b:2},'ok');expect(busy.repeated('t',{b:2,a:1})).toBe(true);
 busy.answered('timeline_edit',{},'conflict');expect(busy.repeated('t',{a:1,b:2})).toBe(false);
 const r=createRepairs();r.found([{id:'f-1',clip_id:'c1'}]);
 r.saved(['f-1'],['c1']);expect(r.issue('direct',[],['c1'])).toBe('');r.saved([],['c1']);expect(r.issue('direct',[],['c1'])).toContain('Tried');
 expect(JSON.stringify(fitMeta({edits:[1],reviews:Array(6).fill({role:'editor',reply:'가'.repeat(1700),coverage:{focus:{windows:Array(24).fill({why:['x'.repeat(40)]})}}}),trace:{looked:Array(16).fill({ref:'r'.repeat(300)})}})).length).toBeLessThan(16_384);
});
it('lets only the newest pictures ride along in a long turn',()=>{
 const pics=n=>({role:'user',content:[{type:'text',text:'t'},...Array(n).fill({type:'image_url'})]}),messages=[pics(12),pics(12),pics(12)];
 trimImages(messages,24);
 expect(messages.map(m=>Array.isArray(m.content))).toEqual([false,true,true]);
});

// ---------------------------------------------------------------- the hard limit on provider calls

const conditions={brief:'60s cut of the raw take',source_ids:['m_'+'a'.repeat(24)],agent:'model A',effort:'3 rounds',skills:'v1'};
const PAIR=[{role:'before',name:'cut-old.mp4',conditions},{role:'after',name:'cut-new.mp4',conditions:{...conditions,skills:'v2'}}];
/** Counts every request that really leaves, with its usage record. */
const counted=(s,answer,limits)=>{
 const sent=[],usage=[];
 const chat=chatFor(s,{fetchImpl:async(u,i)=>{const body=JSON.parse(i.body);sent.push(body);const a=await answer(body,sent.length);
  return a instanceof Response?a:Response.json({choices:[{message:{content:JSON.stringify(a)}}],usage:{total_tokens:10}})}},
  {usageStore:{record:(...a)=>usage.push(a[4])},...(limits?{limits:{...LIMITS,...limits}}:{})});
 return {sent,usage,chat};
};
const isReviewer=body=>/^You are the (editor|designer)/.test(body.messages[0].content);
it('hands out the last slots one by one, however many ask at once',()=>{
 const loop=createLoop();
 for(let i=0;i<10;i++)loop.reserve();
 expect([1,2,3].map(()=>loop.reserve(1))).toEqual([true,false,false]);
 expect([loop.reserve(),loop.reserve(),loop.used.calls]).toEqual([true,false,LIMITS.calls]);
 const early=createLoop({limits:{...LIMITS,calls:1}});
 early.reserve();early.release();expect(early.reserve()).toBe(true);
});
it('leaves a small edit untouched by the limits, even when exactly two calls are allowed',async()=>{
 for(const limits of [undefined,{calls:2}]){
  const s=await setup(),{sent,usage,chat}=counted(s,(_,n)=>n===1?act('adjust',trim(1,'c1',3000)):say('adjust','줄였어요'),limits);
  const turn=await chat.runTurn('p1','첫 컷 3초로');
  expect([sent.length,usage.length,turn.revision,turn.messages[1].text]).toEqual([2,2,2,'줄였어요']);
 }
});
it.skipIf(!canDecode)('never sends a thirteenth request, with parallel reviewers and a model that refuses every picture',async()=>{
 const draft=cut('h',4000,2000),s=await setup({timeline:draft});
 await s.exported('cut-a.mp4',['red','blue','green'],3,draft);
 let pd=0;
 const {sent,usage,chat}=counted(s,async body=>{
  await new Promise(r=>setTimeout(r,2));
  if(imagesIn(body).length)return new Response('',{status:415});
  if(isReviewer(body))return saw({issue:'x'+sent.length,clip_id:'c1'});
  const {revision}=cutOf(s);
  return pd++%2?act('direct',trim(revision,'c2',2000-revision*50)):act('direct',review('editor','designer'));
 });
 const turn=await chat.runTurn('p1','계속 다듬어',{frames:true});
 expect(sent.length).toBeLessThanOrEqual(12);
 expect(sent.length).toBeGreaterThan(9);
 expect(usage).toHaveLength(sent.length);
 // The refusal is paid once per reviewer already on its way, then pictures stay off.
 expect(sent.filter(b=>imagesIn(b).length)).toHaveLength(2);
 expect(turn.messages[1].meta.trace).toMatchObject({calls:sent.length,stopped:'limit'});
 expect(turn.messages[1].meta.revisionAfter).toBe(cutOf(s).revision);
 expect((await trail(s)).findings.length).toBeGreaterThan(1);
});
it.skipIf(!canDecode)('gives parallel retries what is left, keeps the finished review and one call for the answer',async()=>{
 const draft=cut('h',4000,2000),s=await setup({timeline:draft});
 await s.exported('cut-a.mp4',['red','blue','green'],3,draft);
 // PD, two refused reviewers, one retry, answer.
 const {sent,usage,chat}=counted(s,body=>imagesIn(body).length?new Response('',{status:415}):isReviewer(body)?saw({issue:'kept',clip_id:'c1'}):sent.length===1?act('review',review('editor','designer')):say('review','정리'),{calls:5});
 const turn=await chat.runTurn('p1','검수',{frames:true});
 expect([sent.length,usage.length,turn.messages[1].text]).toEqual([5,5,'정리']);
 const {reviews,trace}=turn.messages[1].meta;
 expect(reviews.filter(r=>r.unavailable)).toMatchObject([{reason:'limit'}]);
 expect(trace).toMatchObject({calls:5,stopped:'limit',notes:{open:1}});
 expect((await trail(s)).findings.map(f=>f.issue)).toEqual(['kept']);
});
it('closes from the record when the answer itself is refused and no call is left',async()=>{
 const s=await setup({services:{publicImageFetch:async()=>Response.json({batchcomplete:true,query:{pages:[page(1,'Cafe.jpg')]}})}});
 const {sent,usage,chat}=counted(s,body=>imagesIn(body).length?new Response('',{status:415}):act('direct',{tool:'visual_search',arguments:{subject:'cafe'}},trim(1,'c1',3000)),{calls:2});
 const turn=await chat.runTurn('p1','카페 느낌으로 줄여줘'),[,reply]=turn.messages;
 expect([sent.length,usage]).toEqual([2,['ok','failed']]);
 expect(reply.text).toContain('v2까지의 편집은 저장돼 있어요');
 expect(reply.meta).toMatchObject({revisionBefore:1,revisionAfter:2,trace:{stopped:'limit',calls:2,looked:[{kind:'public_image',basis:'listing'}]}});
 expect(reply.meta.interrupted).toBeUndefined();
 expect(await chat.restore('p1',reply.id)).toMatchObject({status:'saved',revision:3});
});
it.skipIf(!canDecode)('counts a benchmark judge too, and does not send one that would take the last call',async()=>{
 for(const calls of [2,3]){
  const draft=cut('h',4000,2000),s=await setup({timeline:draft});
  await s.exported('cut-old.mp4',['gray','gray','gray'],undefined,cut('Weak',6000));
  await s.exported('cut-new.mp4',['red','blue','green'],3,draft);
  const made=await s.call('benchmark_record',{action:'create',revision:0,entries:PAIR,varied:'skills'});
  expect(made,made.reason).toMatchObject({status:'saved'});
  const {sent,chat}=counted(s,(body,n)=>n===1?act('review',{tool:'consult',arguments:{benchmark_id:made.run_id}}):imagesIn(body).length?{votes:[{criterion:'sound',choice:'cannot_tell'}]}:say('review'),{calls});
  await chat.runTurn('p1','비교',{frames:true});
  expect(sent).toHaveLength(calls);
  expect(sent.filter(b=>imagesIn(b).length)).toHaveLength(calls-2);
  expect(s.stores.edits('benchmark').read('p1').data.runs[0].judgments).toHaveLength(calls-2);
 }
});
it('sends nothing more once reported tokens or time are used up, not even an embedding',async()=>{
 for(const limits of [{tokens:10},{ms:150}]){
  const s=await setup();let searches=0;
  const knowledge={search:async()=>{searches++;return {mode:'vector',results:[]}},list:async()=>[],indexConversation:async()=>{searches++}};
  const sent=[];
  const chat=chatFor(s,{fetchImpl:async(u,i)=>{sent.push(i.body);if(limits.ms)await new Promise(r=>setTimeout(r,200));
   return Response.json({choices:[{message:{content:JSON.stringify(act('direct',trim(1,'c1',3000),{tool:'knowledge_search',arguments:{query:'x'}}))}}],usage:{total_tokens:50}})}},{knowledge,limits:{...LIMITS,...limits}});
  const turn=await chat.runTurn('p1','다듬어');
  expect([sent.length,searches,turn.revision]).toEqual([1,0,2]);
  expect(turn.messages[1]).toMatchObject({text:expect.stringContaining('한도'),meta:{revisionAfter:2,trace:{stopped:'limit'}}});
 }
});

// ---------------------------------------------------------------- render evidence and blindness

it.skipIf(!canDecode)('goes on after a render: an old static answer is checked on the pictures of exactly this cut, only when shown',async()=>{
 const draft=cut('Secret heading',4000,2000),s=await setup({timeline:draft});
 const first=scripted(act('review',review()),saw({issue:'화면이 어둡다',clip_id:'c1',at_ms:100}),say('review'));
 await chatFor(s,first).runTurn('p1','검수해줘',{frames:true});
 expect(imagesIn(first.requests[1])).toHaveLength(0);
 await s.exported('cut-now.mp4',['red','blue','green'],3,draft);
 expect((await trail(s)).render).toEqual({state:'current',name:'cut-now.mp4'});
 const check=body=>({reply:'보임',used:[],checks:[{id:noteId(body),result:'open'}]});
 const off=scripted(act('review',review()),check,say('review'));
 const hidden=await chatFor(s,off).runTurn('p1','이어서 봐줘');
 expect(JSON.stringify(off.requests)).not.toContain('data:image');
 expect(hidden.messages[1].meta.reviews[0]).toMatchObject({basis:'timeline_static',degraded:'frames_not_shared'});
 const on=scripted(act('review',review()),check,say('review'));
 const turn=await chatFor(s,on).runTurn('p1','이어서 봐줘',{frames:true});
 expect(JSON.stringify(on.requests[0].messages[1])).toContain('render_of_this_cut');
 expect(imagesIn(on.requests[1]).length).toBeGreaterThan(5);
 expect(turn.messages[1].meta).toMatchObject({reviews:[{revision:1,basis:'sampled_media'}],trace:{render:'current'}});
 expect((await trail(s)).findings[0]).toMatchObject({state:'open',checked:{basis:'sampled_media'}});
 // A model without vision falls back to the edit data and says so.
 const blindModel=scripted(act('review',review()),()=>new Response('',{status:415}),check,say('review'));
 expect((await chatFor(s,blindModel).runTurn('p1','다시',{frames:true})).messages[1].meta.reviews[0]).toMatchObject({basis:'timeline_static',degraded:'model_takes_no_images'});
});
it('tells a blind viewer nothing of the notes, the research or the first viewer, before and after an edit',async()=>{
 const s=await setup({timeline:{...cut('Secret heading',4000,2000)}});
 await s.call('edit_review',{action:'finding_save',review_revision:0,revision:1,basis:'timeline_static',findings:[{issue:'hidden-note',clip_id:'c1'}]});
 await s.call('edit_review',{action:'research_save',review_revision:1,sources:[{kind:'web',ref:'https://example.org/hidden-source',basis:'read'}]});
 const blind={tool:'consult',arguments:{roles:['editor'],blind_viewer:true}},view={reply:'first-viewer-words',observations:[{id:'o1',start_ms:0,end_ms:400,kind:'understood',text:'x'}]};
 const model=scripted(act('direct',blind),view,act('direct',trim(1,'c1',3000)),act('direct',blind),view,say('direct'));
 const turn=await chatFor(s,model).runTurn('p1','secret-brief 새 눈으로 두 번 봐줘');
 for(const i of [1,4])expect(JSON.stringify(model.requests[i])).not.toMatch(/hidden|secret|Secret|first-viewer|f-[0-9a-f]{12}/);
 expect(turn.messages[1].meta.reviews.map(r=>r.revision)).toEqual([1,2]);
});

// ---------------------------------------------------------------- research

const page=(id,title,extra={})=>({pageid:id,index:id,title:'File:'+title,imageinfo:[{mime:'image/jpeg',thumburl:`https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/${id}.jpg/500px-${id}.jpg`,extmetadata:extra}]});
it('sends only listed words, ranks what the file page names, varies results and widens once',async()=>{
 const urls=[],answer=(...pages)=>async url=>{urls.push(url);return Response.json({batchcomplete:true,query:{pages:pages.shift()??[]}})};
 for(const bad of [{subject:'my secret client'},{subject:'cafe',also:'Kim'},{subject:'cafe',medium:'x'},{subject:'cafe',era:'2031'},{subject:'cafe',page:9}])expect((await discover(bad,answer())).status).toBe('invalid');
 expect(urls).toHaveLength(0);
 const found=await discover({subject:'cafe',detail:'night',era:'1950s'},answer([],[page(1,'Harbour 01.jpg'),page(2,'Harbour 02.jpg'),
  page(3,'Night cafe.jpg',{LicenseShortName:{value:'CC BY 4.0'},Artist:{value:'<a href="x">Ann</a>'}})]));
 expect(urls.map(u=>u.searchParams.get('gsrsearch'))).toEqual(['cafe night 1950s filetype:bitmap','cafe night filetype:bitmap']);
 expect(found).toMatchObject({status:'ok',broadened:true,comparison:'not_checked'});
 expect(found.items.map(i=>[i.title,i.matched])).toEqual([['File:Night cafe.jpg',['cafe','night']],['File:Harbour 01.jpg',[]]]);
 expect(found.items[0]).toMatchObject({license:'CC BY 4.0',credit:'Ann'});
 expect(pick([{pageid:1,title:'x',imageinfo:[{mime:'image/jpeg',thumburl:'https://evil.example/wikipedia/commons/thumb/a.jpg'}]}],[])).toEqual([]);
});
it('researches several terms within a budget, records what was really seen and refuses invented sources',async()=>{
 const s=await setup({services:{publicImageFetch:async url=>{const t=url.searchParams.get('gsrsearch');expect(t).not.toMatch(/비밀|Secret/);return Response.json({batchcomplete:true,query:{pages:[1,2,3,4].map(i=>page(t.length*10+i,t.split(' ')[0]+' '+'abcd'[i-1]+'.jpg'))}})}}});
 const look=(subject,more)=>({tool:'visual_search',arguments:{subject,...more}});
 let ref;
 const model=scripted(act('direct',look('cafe'),look('harbour'),look('cafe')),
  body=>{expect(imagesIn(body)).toHaveLength(6);expect(last(body)).toContain('repeated');ref=/curid=\d+/.exec(last(body))[0];
   return act('direct',{tool:'edit_review',arguments:{action:'research_save',review_revision:0,sources:[{kind:'public_image',ref:'https://commons.wikimedia.org/?'+ref,basis:'seen',observed:'따뜻한 빛'}]}},
    {tool:'edit_review',arguments:{action:'research_save',review_revision:1,sources:[{kind:'web',ref:'https://made.up/film',basis:'seen'}]}})},
  body=>{expect(last(body)).toContain('Not looked up here');return act('direct',look('rain'),look('snow'),look('temple'))},say('direct'));
 const turn=await chatFor(s,model).runTurn('p1','비밀 카페 광고 레퍼런스 찾아서 정리해줘');
 expect(last(model.requests[3])).toContain('"status\\":\\"unavailable');
 const {looked}=turn.messages[1].meta.trace;
 expect(looked.filter(x=>x.basis==='seen').length).toBeGreaterThanOrEqual(6);
 expect(looked.some(x=>x.basis==='listing')).toBe(true);
 expect((await trail(s)).research).toMatchObject([{kind:'public_image',basis:'seen',observed:'따뜻한 빛'}]);
 // Turned off by the creator, the search stays off.
 const off=await setup({services:{publicImageFetch:async()=>{throw Error('called')}}});
 off.stores.skills=()=>({read:async()=>({project:{rules:{visual:{enabled:false}}}})});
 const quiet=scripted(act('direct',look('cafe')),say('direct'));
 await chatFor(off,quiet).runTurn('p1','카페 광고');
 expect(last(quiet.requests[1])).toContain('unavailable');
});

// ---------------------------------------------------------------- MCP

async function mcpFor(s,grants){
 const auth={verifyAccess:async token=>grants[token]?{status:'ok',grant:{id:token,accountId:'a',clientName:token,resource:base+'/mcp',projects:null,...grants[token]}}:{status:'invalid'},setClientInfo:async()=>{}};
 let base='';
 const mcp=createStudioMcp({auth,storesFor:()=>s.stores,workHome:()=>s.home,secretKey:Buffer.alloc(32,1)});
 const server=createServer((q,r)=>void mcp.handlePublic(q,r,new URL(q.url,base)));
 server.listen(0,'127.0.0.1');await once(server,'listening');
 base='http://127.0.0.1:'+server.address().port;
 const done=s.done;s.done=async()=>{server.close();await done()};
 return async(token,name,args={})=>{
  const r=await fetch(base+'/mcp',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:{project_id:'p1',...args}}})});
  return r.status===200?(await r.json()).result:{http:r.status};
 };
}
it('hands a chat review to an MCP client and back, on the same record and the same revision rules',async()=>{
 const s=await setup(),mcp=await mcpFor(s,{writer:{scopes:['read','edit']},reader:{scopes:['read']},guest:{scopes:['read','edit'],projects:['p2']}});
 await chatFor(s,scripted(act('review',review()),saw({issue:'첫 컷이 길다',clip_id:'c1'}),say('review'))).runTurn('p1','검수해줘');
 const seen=(await mcp('reader','work_trace')).structuredContent,[{id}]=seen.findings;
 expect(seen).toMatchObject({revision:1,findings:[{state:'open',found:{basis:'timeline_static'}}],chat:[{reviews:[{role:'editor',revision:1,basis:'timeline_static'}],trace:{render:'none'}}]});
 const check={action:'finding_check',review_revision:seen.review_revision,revision:2,basis:'timeline_static',checks:[{id,result:'resolved'}]};
 expect((await mcp('reader','edit_review',check)).http).toBe(403);
 expect((await mcp('guest','work_trace')).structuredContent.status).toBe('not_found');
 expect((await mcp('writer','edit_review',check)).structuredContent).toEqual({status:'conflict',revision:1});
 expect((await mcp('writer','timeline_edit',{operation:'clip_trim',revision:1,clip_id:'c1',duration_ms:3000})).structuredContent.revision).toBe(2);
 expect((await mcp('writer','edit_review',{...check,basis:'sampled_media'})).structuredContent.status).toBe('invalid');
 expect((await mcp('writer','edit_review',check)).structuredContent).toMatchObject({status:'saved',applied:[{id,result:'resolved'}]});
 expect((await mcp('writer','edit_review',check)).structuredContent.status).toBe('conflict');
 expect((await trail(s)).findings[0].found.isolation).toBe('separate_context');
 // Notes the MCP client left are there in the next chat turn, as notes and not as orders.
 await mcp('writer','edit_review',{action:'finding_save',review_revision:2,revision:2,basis:'timeline_static',findings:[{issue:'mcp-note',clip_id:'c2'}]});
 const model=scripted(say('discuss'));
 const turn=await chatFor(s,model).runTurn('p1','남은 거 있어?');
 expect(JSON.stringify(model.requests[0].messages[1])).toMatch(/open review notes, not requests.*mcp-note/);
 expect(turn.revision).toBe(2);
});
it('keeps research before any timeline exists, and refuses unsafe or unknown sources',async()=>{
 const s=await setup({timeline:false}),mcp=await mcpFor(s,{writer:{scopes:['read','edit']}});
 const save=(source,review_revision=0)=>mcp('writer','edit_review',{action:'research_save',review_revision,sources:[source]}).then(r=>r.structuredContent);
 for(const ref of ['http://plain.example/x','https://user:pw@example.org/','file:///etc/passwd','nonsense'])expect((await save({kind:'web',ref,basis:'read'})).status).toBe('invalid');
 expect((await save({kind:'project_media',ref:'m_'+'0'.repeat(24),basis:'seen'})).status).toBe('invalid');
 expect((await save({kind:'web',ref:'https://example.org/a',basis:'read',use:'빛 참고'})).status).toBe('saved');
 expect((await save({kind:'web',ref:'https://example.org/a',basis:'seen'},1)).status).toBe('saved');
 expect((await mcp('writer','work_trace')).structuredContent).toMatchObject({revision:0,findings:[],research:[{ref:'https://example.org/a',basis:'seen',author:'writer'}]});
 expect((await mcp('writer','edit_review',{action:'finding_save',review_revision:2,revision:1,basis:'watched',findings:[{issue:'x'}]})).structuredContent.status).toBe('not_shared');
});
