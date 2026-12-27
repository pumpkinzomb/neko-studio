import {afterEach, expect, it} from 'vitest';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createEditStore} from './edit-store.mjs';
import {createConversationStore} from './conversation-store.mjs';
import {createPdChat, parsePdAnswer} from './pd-chat.mjs';

import {createLocalStores} from './local-stores.mjs';
import {createProjectTools,mediaIdFor} from './project-tools.mjs';
const cleanup = [];
it('only runs public footage lookup on an explicit public search request',async()=>{
 for(const [text,count] of [['유튜브에서 킹스맨 양복점 영상 소스 찾아줘',1],['오프라인으로 킹스맨 영상 소스 찾아줘',0],['내 영상 소스 찾아줘',0]]){
   const home=await project(),stores=createLocalStores(home);
   cleanup.push(()=>stores.close());
   const calls=[];
   const model=scriptedModel([{reply:'',actions:[{tool:'footage_search',arguments:{queries:['Kingsman tailor shop']}}]},{reply:'확인',actions:[]}]);
   const chat=createPdChat({home,stores,services:{footageSearch:async args=>{calls.push(args);return {status:'ok',items:[]}}},loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl});
   await chat.runTurn('p1',text);
   expect(calls.length,text).toBe(count);
 }
});
it('records the creator message and decision on a direction change without copying the chat',async()=>{
 const home=await project(),stores=createLocalStores(home);
 cleanup.push(()=>stores.close());
 const model=scriptedModel([{stage:'decision',reply:'Hold this version',work:{why:'Wrong mood',next:'Try Harry'},actions:[]}]);
 const chat=createPdChat({home,stores,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl});
 const text='이 곡이랑 맞지 않으니 이 버전은 보류하고 다른 배우로 가자';
 await chat.runTurn('p1',text);
 const {history}=await import('./work-history.mjs');
 const decisions=(await history(stores,'p1')).filter(e=>e.stage==='decision');
 expect(decisions).toHaveLength(1);
 expect(decisions[0]).toMatchObject({request:text,why:'Wrong mood',next:'Try Harry'});
 expect(stores.edits('timeline').read('p1').revision).toBe(1);
});
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

const TIMELINE = {version: 1, heading: 'First cut', clips: [
  {id: 'c1', path: 'uploads/a.mp4', startMs: 0, durationMs: 4000, cues: [{text: 'hello', startMs: 0, endMs: 1000}]},
]};
const endpoint = {baseUrl: 'https://llm.example/v1', apiKey: 'sk-test', model: 'test-model'};

it('shares original evidence between MCP and chat after reopen without advancing the cut',async()=>{
  const home=await project();
  const stores=createLocalStores(home);
  const tools=createProjectTools({home,stores});
  try{
    const item={id:'face',kind:'observation',channel:'image',evidence:'frame',
      source_id:mediaIdFor('p1','uploads/a.mp4'),start_ms:8500,end_ms:9800,text:'laugh-after-the-cut'};
    const saved=await tools.call('source_record',{project_id:'p1',revision:0,items:[item]},
      {source:'mcp'});
    expect(saved).toMatchObject({status:'saved',revision:1});
  }finally{stores.close();}
  const reopened=createLocalStores(home);
  cleanup.push(()=>reopened.close());
  const model=scriptedModel([
    {reply:'',actions:[{tool:'source_read',arguments:{query:'laugh'}}]},
    {reply:'웃는 장면을 확인할 후보가 있어요.',actions:[]}
  ]);
  const chat=createPdChat({home,stores:reopened,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl,timeoutMs:5000});
  await chat.runTurn('p1','원본에서 웃는 장면을 찾아줘');
  expect(JSON.stringify(model.requests.at(-1).body.messages)).toContain('laugh-after-the-cut');
  expect(reopened.edits('timeline').read('p1').revision).toBe(1);
  expect(reopened.edits('snapshot').read('p1').revision).toBe(0);
});

it('uses only public visual facets, passes previews to vision, degrades on rejected images',async()=>{
  const home=await project();
  const preview='https://thumb.wikimedia.org/wikipedia/commons/thumb/a/aa/Photo.jpg/500px-Photo.jpg';
  const queries=[];
  const publicImageFetch=async(url,opts)=>{
    queries.push(url.href);
    expect(opts.redirect).toBe('error');
    return Response.json({query:{pages:[preview+'?utm_source=commons.wikimedia.org','https://example.org/a.jpg',preview].map((thumburl,i)=>({
      pageid:i+1,title:'File:Photo',imageinfo:[{mime:'image/jpeg',thumburl}]
    }))}});
  };
  const tools=createProjectTools({home,services:{publicImageFetch}});
  const ctx={source:'mcp'};
  const call=args=>tools.call('visual_search',args,ctx);
  expect((await call({project_id:'p2',subject:'radio'})).status).toBe('not_found');
  expect((await call({project_id:'p1',subject:'secret brief'})).status).toBe('invalid');
  expect(queries).toHaveLength(0);
  const result=await call({project_id:'p1',subject:'radio'});
  expect(result.items).toHaveLength(1);
  expect(result.comparison).toBe('not_checked');
  const model=scriptedModel([{reply:'',actions:[{tool:'visual_search',arguments:{subject:'laundromat',detail:'night'}}]},
    {reply:'unverified',actions:[]}]);
  let attached;
  const chat=createPdChat({home,loadEndpoint:async()=>endpoint,services:{publicImageFetch},fetchImpl:async(url,init)=>{
    const content=JSON.parse(init.body).messages.at(-1).content;
    if(Array.isArray(content)){
      attached=content;
      return new Response('',{status:415});
    }
    return model.fetchImpl(url,init);
  }});
  await chat.runTurn('p1','secret brief 광고');
  expect(queries).toHaveLength(2);
  expect(queries[1]).not.toContain('secret');
  expect(attached.at(-1)).toEqual({type:'image_url',image_url:{url:preview}});
  expect(model.requests.at(-1).body.messages.at(-1).content).toContain('Metadata only');
});

async function project() {
  const home = await mkdtemp(path.join(tmpdir(), 'pd-chat-'));
  cleanup.push(() => rm(home, {recursive: true, force: true}));
  await mkdir(path.join(home, '.vimax'));
  await writeFile(path.join(home, '.vimax', 'sessions.json'), JSON.stringify({sessions: {p1: {session_id: 'p1', project_name: 'One'}}}));
  const db = createEditStore(home, 'timeline');
  db.save('p1', 0, TIMELINE);
  db.close();
  return home;
}

it('isolates writer and sound memories and allows the PD to synthesize but never edit in team review',async()=>{
  const home=await project();
  const stores=createLocalStores(home);
  cleanup.push(()=>stores.close());
  const lessons=['text','cut','sound','direction'].map(role=>({role,id:role,source:'p1',scene:'s1',seconds:1,rule:role+'-only'}));
  stores.pdMemory=()=>({recall:async()=>lessons});
  const bad={tool:'timeline_edit',arguments:{revision:1,operation:'caption',clip_id:'c1',cue_index:0,text:'wrong'}};
  const model=scriptedModel([
    {reply:'',actions:[{tool:'consult',arguments:{roles:['writer','sound','writer','invented']}},bad]},
    {reply:'edit feedback',used:['text','sound','fake'],actions:[bad]},
    {reply:'design feedback',used:['text','sound'],actions:[bad]},
    {reply:'decision',used_skills:['invented'],actions:[]}
  ]);
  const usage=[],progress=[];
  const chat=createPdChat({home,stores,onReview:(_,roles)=>progress.push(roles),loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl,usageStore:{record:(...a)=>usage.push(a)}});
  expect(await chat.runTurn('p1','review',{revision:9})).toMatchObject({code:'timeline_changed'});
  const turn=await chat.runTurn('p1','review',{revision:1});
  expect(turn.revision).toBe(1);
  expect(usage).toHaveLength(4);
  expect(progress[0]).toEqual(['writer','sound']);expect(progress.at(-1)).toEqual([]);
  const [,edit,design,pd]=model.requests.map(r=>JSON.stringify(r.body));
  expect(edit).toContain('text-only');
  expect(edit).not.toContain('sound-only');
  expect(design).toContain('sound-only');
  expect(design).toContain('reaction tails');
  expect(pd).toContain('not_checked');
  expect(design).not.toContain('text-only');
  expect(design).not.toContain('edit feedback');
  expect(pd).toContain('edit feedback');
  expect(pd).toContain('design feedback');
  expect(turn.messages[1].meta.reviews.map(r=>r.used)).toEqual([['text'],['sound']]);
  expect(turn.messages[1].text).toBe('decision');
  expect(turn.messages[1].meta.skillTrace).toMatchObject({revision:1,reported:[]});
});

it('isolates role memories and allows the PD to synthesize but never edit in team review',async()=>{
  const home=await project();
  const stores=createLocalStores(home);
  cleanup.push(()=>stores.close());
  const lessons=['text','cut','sound','direction'].map(role=>({role,id:role,source:'p1',scene:'s1',seconds:1,rule:role+'-only'}));
  stores.pdMemory=()=>({recall:async()=>lessons});
  const bad={tool:'timeline_edit',arguments:{revision:1,operation:'caption',clip_id:'c1',cue_index:0,text:'wrong'}};
  const model=scriptedModel([
    {reply:'',actions:[{tool:'consult',arguments:{roles:['editor','designer','editor','invented']}},bad]},
    {reply:'edit feedback',used:['cut','text','fake'],actions:[bad]},
    {reply:'design feedback',used:['text','sound'],actions:[bad]},
    {reply:'decision',used_skills:['invented'],actions:[]}
  ]);
  const usage=[],progress=[];
  const chat=createPdChat({home,stores,onReview:(_,roles)=>progress.push(roles),loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl,usageStore:{record:(...a)=>usage.push(a)}});
  expect(await chat.runTurn('p1','review',{revision:9})).toMatchObject({code:'timeline_changed'});
  const turn=await chat.runTurn('p1','review',{revision:1});
  expect(turn.revision).toBe(1);
  expect(usage).toHaveLength(4);
  expect(progress[0]).toEqual(['editor','designer']);expect(progress.at(-1)).toEqual([]);
  const [,edit,design,pd]=model.requests.map(r=>JSON.stringify(r.body));
  expect(edit).toContain('cut-only');
  expect(edit).not.toContain('text-only');
  expect(design).toContain('text-only');
  expect(design).toContain('Compare actual output and reference');
  expect(pd).toContain('not_checked');
  expect(design).not.toContain('sound-only');
  expect(design).not.toContain('edit feedback');
  expect(pd).toContain('edit feedback');
  expect(pd).toContain('design feedback');
  expect(turn.messages[1].meta.reviews.map(r=>r.used)).toEqual([['cut'],['text']]);
  expect(turn.messages[1].text).toBe('decision');
  expect(turn.messages[1].meta.skillTrace).toMatchObject({revision:1,reported:[]});
  expect(turn.messages[1].meta.skillTrace.selected.length).toBeGreaterThan(0);
  expect(pd).toContain('timeline_only');
  expect((await stores.conversations().summary('p1')).text).not.toContain('unauthorized');
});

/** Fake OpenAI-compatible endpoint answering from a script. Records request bodies. */
it('passes the same production strategy and filtered evidence to the PD and optional editor',async()=>{
 const home=await project(),stores=createLocalStores(home);
 cleanup.push(()=>stores.close());
 stores.pdMemory=()=>({recall:async()=>[
  {id:'a',role:'cut',rule:'[genre:commercial] show-brand-only'},
  {id:'b',role:'cut',rule:'[genre:streamer] keep-chat-beat'}
 ]});
 const model=scriptedModel([{reply:'',actions:[{tool:'consult',arguments:{roles:['editor']}}]},
  {reply:'ok',used:['b']},{reply:'done',actions:[]}]);
 const chat=createPdChat({home,stores,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl});
 await chat.runTurn('p1','스트리머 편집 검수',{revision:1});
 expect(model.requests).toHaveLength(3);
 for(const r of model.requests.slice(0,2)){
  const context=r.body.messages[1].content;
  expect(context).toContain('keep-chat-beat');
  expect(context).not.toContain('show-brand-only');
  expect(context).toContain('rule change');
  expect(context).toContain('streamerReview');
  expect(context).toContain('not ASR alone');
  expect(context).toContain('listenFirst');
 }
});

it('keeps a proposal read-only, applies the accepted cut and then edits a referenced cue',async()=>{
 const home=await project();
 const set=(revision,text)=>({tool:'timeline_edit',arguments:{operation:'caption',clip_id:'c1',cue_index:0,revision,text}});
 const model=scriptedModel([
  {collaboration_intent:'discuss',actions:[set(1,'premature')]},
  {stage:'proposal',reply:'첫 장면에 인사 자막을 넣고 반응으로 마무리해요.'},
  {collaboration_intent:'implement',actions:[set(1,'안녕')]},{reply:'첫 자막 적용'},
  {collaboration_intent:'adjust',actions:[set(2,'안녕하세요')]},{reply:'수정 완료'}
 ]);
 const chat=createPdChat({home,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl});
 expect((await chat.runTurn('p1','새 영상 만들어줘')).revision).toBe(1);
 const applied=await chat.runTurn('p1','좋아, 그렇게 해보자');
 expect(applied.revision).toBe(2);
 expect(applied.messages[1].meta.stage).toBe('review');
 expect((await chat.runTurn('p1','[1 · 인사 · 0:00.300] 여기 자막만 고쳐줘')).revision).toBe(3);
 const store=createEditStore(home,'timeline');
 try{expect(store.read('p1').data.clips[0].cues[0].text).toBe('안녕하세요')}finally{store.close()}
});

function scriptedModel(answers) {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({url, body: JSON.parse(init.body), auth: init.headers.Authorization});
    const content = answers.shift();
    return new Response(JSON.stringify({choices: [{message: {content: typeof content === 'string' ? content : JSON.stringify(content)}}],
      usage: {prompt_tokens: 10, completion_tokens: 5}}), {status: 200});
  };
  return {fetchImpl, requests};
}

it('binds workflow execution to an earlier authorized preview in this turn',async()=>{
 for(const intent of ['adjust','discuss','unplanned']){
  const home=await project();
  const edit_plan={revision:1,steps:[{id:'line',operation:'caption',clip_id:'c1',cue_index:0,text:'Hi'},
    {id:'frame',operation:'zoom',clip_id:'c1',zoom:1.2,after:['line']}]};
  const model=scriptedModel([
   {collaboration_intent:intent==='discuss'?'discuss':'adjust',reply:'',actions:[{tool:'timeline_read',arguments:intent==='unplanned'?{}:{edit_plan}}]},
   {collaboration_intent:'adjust',reply:'',actions:[{tool:'timeline_edit',arguments:{operation:'workflow',revision:1}},
    {tool:'timeline_edit',arguments:{operation:'focus',clip_id:'c1',focus_x:0.1,revision:intent==='adjust'?2:1}}]},
   {reply:'Done',actions:[]}
  ]);
  const chat=createPdChat({home,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl});
  const turn=await chat.runTurn('p1',intent==='discuss'?'계획만 보여줘':'첫 자막과 구도를 수정해줘');
  expect(turn.revision).toBe(intent==='adjust'?2:1);
  if(intent==='adjust'){
    const db=createEditStore(home,'timeline');
    try{expect(db.read('p1').data.clips[0]).toMatchObject({zoom:1.2,cues:[{text:'Hi'}]});}finally{db.close();}
  }
 }
});
it('runs a chat turn that edits through the shared tools, bumps the revision, persists history and restores', async () => {
  const home = await project();
  const usage = [];
  const model = scriptedModel([
    {collaboration_intent:'adjust',reply: '', actions: [{tool: 'timeline_edit', arguments: {revision: 1, operation: 'caption', clip_id: 'c1', cue_index: 0, text: '안녕하세요'}},
      {tool: 'projects_list', arguments: {}}], memory: ''},
    {reply: '첫 자막을 바꿨어요.', actions: [], memory: '사용자는 한국어 자막을 선호'},
  ]);
  const chat = createPdChat({home, loadEndpoint: async () => endpoint, fetchImpl: model.fetchImpl, timeoutMs: 5000,
    usageStore: {record: (...args) => usage.push(args)}});
  const turn = await chat.runTurn('p1', '첫 자막을 한국어 인사로 바꿔줘');
  expect(turn.revision).toBe(2);
  expect(turn.messages[0]).toMatchObject({role: 'user', text: '첫 자막을 한국어 인사로 바꿔줘'});
  expect(turn.messages[1]).toMatchObject({role: 'assistant', author: 'AI PD', text: '첫 자막을 바꿨어요.',
    meta: {revisionBefore: 1, revisionAfter: 2, edits: [{operation: 'caption', revisionBefore: 1, revision: 2}]}});
  expect(model.requests).toHaveLength(2);
  expect(model.requests[0].auth).toBe('Bearer sk-test');
  expect(model.requests[0].body.messages[1].content).toContain('<DATA current timeline>');
  expect(model.requests[0].body.messages[1].content).not.toContain('uploads/');
  // projects_list is MCP-only; the chat reports it as unknown instead of listing other projects.
  expect(model.requests[1].body.messages.at(-1).content).toContain('unknown_tool');
  expect(usage.map((u) => u[1])).toEqual(['chat', 'chat']);

  const store = createEditStore(home, 'timeline');
  expect(store.read('p1').data.clips[0].cues[0].text).toBe('안녕하세요');
  store.close();
  const log = createConversationStore(home);
  expect(log.recent('p1').map((m) => m.role)).toEqual(['user', 'assistant']);
  expect(log.summary('p1').text).toBe('사용자는 한국어 자막을 선호');
  log.close();

  // The next turn sends only the summary and recent turns, not a full replay.
  const next = scriptedModel([{reply: '네', actions: []}]);
  const chat2 = createPdChat({home, loadEndpoint: async () => endpoint, fetchImpl: next.fetchImpl, timeoutMs: 5000});
  await chat2.runTurn('p1', '고마워');
  const sent = next.requests[0].body.messages;
  expect(sent[1].content).toContain('사용자는 한국어 자막을 선호');
  expect(sent.slice(2).map((m) => m.role)).toEqual(['user', 'assistant', 'user']);

  const restored = await chat2.restore('p1', turn.messages[1].id);
  expect(restored).toMatchObject({status: 'saved', restoredFrom: 1, revisionBefore: 2, revision: 3,
    message: {role: 'note', meta: {kind: 'restore', revisionAfter: 3}}});
  const after = createEditStore(home, 'timeline');
  expect(after.read('p1')).toMatchObject({revision: 3, data: {clips: [{cues: [{text: 'hello'}]}]}});
  after.close();
  expect(await chat2.restore('p1', turn.messages[0].id)).toEqual({status: 'not_found'});
});

it('serves the chat over HTTP with origin, funding and busy checks', async () => {
  const home = await project();
  let release,prompt;
  const gate = new Promise((r) => { release = r; });
  const fetchImpl = async (_,init) => {
    prompt=JSON.stringify(JSON.parse(init.body).messages);
    await gate;
    return new Response(JSON.stringify({choices: [{message: {content: '{"reply":"ok","actions":[]}'}}]}));
  };
  const chat = createPdChat({home, loadEndpoint: async () => endpoint, fetchImpl, timeoutMs: 5000,
    checkFunding: (req) => { if (req.headers['x-neko-billing'] !== 'byok') throw Error('funding'); }});
  const server = createServer((req, res) => void chat.handle(req, res, new URL(req.url, 'http://alice.localhost')));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (route, body, headers = {}) => fetch(base + route, {method: 'POST', body: JSON.stringify(body),
    headers: {'content-type': 'application/json', origin: 'http://alice.localhost', 'x-neko-billing': 'byok', ...headers}});

  expect((await fetch(base + '/api/pd-chat?session=nope')).status).toBe(404);
  expect(await (await fetch(base + '/api/pd-chat?session=p1')).json()).toEqual({messages: [], summary: '', revision: 1});
  const stale=await post('/api/pd-chat', {session:'p1',text:'stale',revision:0});
  expect(stale.status).toBe(409);
  expect((await stale.json()).code).toBe('timeline_changed');
  expect((await (await fetch(base+'/api/pd-chat?session=p1')).json()).messages).toEqual([]);
  expect((await post('/api/pd-chat', {session: 'p1', text: 'hi'}, {origin: 'http://evil.localhost'})).status).toBe(403);
  expect((await post('/api/pd-chat', {session: 'p1', text: 'hi'}, {'x-neko-billing': ''})).status).toBe(409);
  expect((await post('/api/pd-chat', {session: 'p1', text: ''})).status).toBe(400);
  const text='샷 타이밍과 시간별 동작을 보여줘';
  const invalid=await post('/api/pd-chat',{session:'p1',text,starting_point:'unknown'});
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({error:'starting_point'});
  const first = post('/api/pd-chat', {session: 'p1', text, starting_point:'script'});
  await new Promise((r) => setTimeout(r, 50));
  expect((await post('/api/pd-chat', {session: 'p1', text: 'again'})).status).toBe(409);
  release();
  const done = await (await first).json();
  expect(done.messages.map((m) => m.text)).toEqual([text, 'ok']);
  expect(prompt).toContain('새 샷의 시간 구간마다');
  expect((await (await fetch(base + '/api/pd-chat?session=p1')).json()).messages).toHaveLength(2);
});

it('offers the parity edit tools without forcing confirmation, and only host-provided capabilities', async () => {
  const home = await project();
  const model = scriptedModel([
    {collaboration_intent:'adjust',reply: '', actions: [{tool: 'timeline_edit', arguments: {revision: 1, operation: 'speed', clip_id: 'c1', rate: 2}},
      {tool: 'settings_read', arguments: {}}, {tool: 'media_link', arguments: {media_id: 'm_' + '0'.repeat(24)}}]},
    {collaboration_intent:'adjust',reply: '되돌릴게요', actions: [{tool: 'timeline_restore', arguments: {revision: 1}}]},
    {reply: '빠르게 했다가 되돌렸어요.', actions: []},
  ]);
  const chat = createPdChat({home, loadEndpoint: async () => endpoint, fetchImpl: model.fetchImpl, timeoutMs: 5000,
    services: {readSettings: async () => ({sections: {llm: {model: 'm', base_url: 'https://h.example/v1', api_key: 'sk-hidden', has_api_key: true}}})}});
  const turn = await chat.runTurn('p1', '두 배속으로 해보고 다시 원래대로');
  const prompt = model.requests[0].body.messages[0].content;
  expect(prompt).toContain('layer_speed');
  expect(prompt).toContain('keys:[{ms,x,y,size,opacity,curve,ease}]');
  expect(prompt).toContain('- timeline_restore(');
  expect(prompt).toContain('- settings_read(');
  for (const hidden of ['projects_list', 'media_link', 'export_review', 'render_jobs_list', 'publish_status', 'confirmed']) expect(prompt).not.toContain(hidden + '(');
  const results = model.requests[1].body.messages.at(-1).content;
  expect(results).toContain('"status":"saved"');
  expect(results).toContain('"hasApiKey":true');
  expect(results).not.toContain('sk-hidden');
  expect(results).toContain('unknown_tool');
  expect(turn.messages[1].meta.edits).toEqual([{operation: 'speed', revisionBefore: 1, revision: 2}, {operation: 'restore', revisionBefore: 2, revision: 3}]);
  expect(turn.revision).toBe(3);
});

it('parses model answers defensively', () => {
  expect(parsePdAnswer('plain words')).toEqual({reply: 'plain words', actions: [], memory: undefined});
  expect(parsePdAnswer('```json\n{"reply":"a","actions":[{"tool":"x","arguments":[]},{"tool":"y"}]}\n```').actions).toEqual([{tool: 'y'}]);
});

it('gives the PD and only the relevant informed reviewer criteria for the current cut',async()=>{
 const home=await project();
 const model=scriptedModel([
   {reply:'',actions:[{tool:'consult',arguments:{roles:['editor','sound']}}]},
   {reply:'Check the join',used:[]},{reply:'No sound finding',used:[]},{reply:'done',actions:[]}
 ]);
 const chat=createPdChat({home,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl});
 const turn=await chat.runTurn('p1','기존 편집의 단일 결함 수정과 장면 연속성 재검증',{revision:1});
 const [pd,editor,sound]=model.requests.map(r=>JSON.stringify(r.body.messages));
 expect(pd).toContain('실패·채택 근거');
 for(const prompt of [pd,editor]){
  expect(prompt).toContain('손·소품·시선·빛·소리');
  expect(prompt).not.toMatch(/Higgsfield|Keep a ledger/);
 }
 expect(sound).not.toContain('winners-cut');
 expect(turn.revision).toBe(1);
});

it.each([
 [undefined,'샷 타이밍과 시간별 동작·카메라·대사를 검토해 줘','현재 컷의 출력 시간으로','새 샷의 시간 구간마다'],
 [undefined,'새 샷 생성용 영상 프롬프트의 샷 타이밍과 시간별 동작·카메라·대사','새 샷의 시간 구간마다','현재 컷의 출력 시간으로'],
 ['partial_edit','영상 프롬프트의 샷 타이밍과 시간별 동작·카메라·대사','현재 컷의 출력 시간으로','새 샷의 시간 구간마다'],
 ['script','샷 타이밍과 시간별 동작·카메라·대사를 검토해 줘','새 샷의 시간 구간마다','현재 컷의 출력 시간으로']
])('shares the timing mode with the director at starting point %s for %s',async(startingPoint,intent,want,exclude)=>{
 const home=await project();
 const model=scriptedModel([
   {reply:'',actions:[{tool:'consult',arguments:{roles:['director']}}]},
   {reply:'샷 시간표를 확인했습니다.',used:[]},{reply:'샷 시간표를 제안할게요.',actions:[]}
 ]);
 const chat=createPdChat({home,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl});
 const turn=await chat.runTurn('p1',intent,{revision:1,startingPoint});
 for(const request of model.requests.slice(0,2)){
  const prompt=JSON.stringify(request.body.messages);
  expect(prompt).toContain(want);
  expect(prompt).not.toContain(exclude);
 }
 expect(model.requests).toHaveLength(3);
 expect(turn.revision).toBe(1);
});

it('keeps first impressions isolated from the prompt, project, source IDs and lesson memory',async()=>{
 const home=await project();
 const model=scriptedModel([{reply:'',actions:[{tool:'consult',arguments:{roles:['viewer']}}]},
   {reply:'0ms: opening unclear',used:['invented']},{reply:'done',actions:[]}]);
 const chat=createPdChat({home,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl});
 const turn=await chat.runTurn('p1','secret pitch: 장면 연속성',{revision:1});
 expect(JSON.stringify(model.requests[0].body.messages)).toContain('winners-cut');
 const sent=JSON.stringify(model.requests[1].body.messages);
 expect(sent).toContain('hello');
 for(const needle of ['First cut','secret pitch','uploads/a.mp4','production strategy','approved lessons','c1','winners-cut'])
   expect(sent).not.toContain(needle);
 expect(turn.messages[1].meta.reviews[0]).toMatchObject({role:'viewer',used:[]});
 expect(turn.revision).toBe(1);
});
it('freezes the blind viewer before the intent enters the turn',async()=>{
 const home=await project();
 const stores=createLocalStores(home);
 stores.pdMemory=()=>({recall:async()=>[],read:async()=>({book:{log:[],plan:{title:'T',goal:'secret goal',scenes:[{id:'s1',seconds:2,intent:'secret joke'}]}}})});
 const observations=[{id:'o1',start_ms:0,end_ms:400,kind:'expectation',text:'a greeting'}];
 const model=scriptedModel([{collaboration_intent:'review',reply:'',actions:[{tool:'consult',arguments:{roles:['editor'],blind_viewer:true}}]},
   {reply:'0ms: greeting',used:[],observations},{collaboration_intent:'review',reply:'done',actions:[]}]);
 const chat=createPdChat({home,stores,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl});
 try{
  const turn=await chat.runTurn('p1','첫인상만 봐줘',{revision:1});
  expect(JSON.stringify(model.requests[1].body.messages)).not.toContain('secret');
  expect(JSON.stringify(model.requests[2].body.messages.at(-1))).toContain('secret joke');
  expect(stores.edits('review').read('p1').data.viewers).toMatchObject([{basis:'caption_timing',isolation:'separate_context',observations}]);
  expect(turn.messages[1].meta.reviews).toEqual([{role:'editor',reply:'0ms: greeting',used:[],revision:1,basis:'blind_caption_timing',degraded:'no_media_access'}]);
  expect(turn.revision).toBe(1);
 }finally{stores.close()}
});
it('consults one requested specialist once and never dispatches their actions',async()=>{
  const home=await project();
  const consult={reply:'',actions:[{tool:'consult',arguments:{roles:['designer','designer']}}]};
  const model=scriptedModel([consult,{reply:'layout',used:['invented'],actions:[{tool:'timeline_edit'}]},consult,{reply:'result',actions:[]}]);
  const chat=createPdChat({home,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl});
  const turn=await chat.runTurn('p1','review typography',{revision:1});
  expect(turn.messages[1].meta.reviews).toEqual([{role:'designer',reply:'layout',used:[],revision:1,basis:'timeline_static',degraded:'no_media_access'}]);
  expect(model.requests).toHaveLength(4);
  expect(turn.revision).toBe(1);
});
it('keeps with a message what the creator had in front of them, and nothing else about it',async()=>{
  const home=await project(),model=scriptedModel(Array(9).fill({reply:'ok',actions:[]}));
  const chat=createPdChat({home,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl,timeoutMs:5000});
  const server=createServer((req,res)=>void chat.handle(req,res,new URL(req.url,'http://alice.localhost')));
  server.listen(0,'127.0.0.1');await once(server,'listening');cleanup.push(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port+'/api/pd-chat';
  const say=async seen=>{
    const r=await fetch(base,{method:'POST',body:JSON.stringify({session:'p1',text:'여기 더 짧게',revision:1,...(seen===undefined?{}:{seen})}),headers:{'content-type':'application/json',origin:'http://alice.localhost'}});
    expect(r.status).toBe(200);
    const said=(await (await fetch(base+'?session=p1')).json()).messages.findLast(m=>m.role==='user');
    expect(said.text).toBe('여기 더 짧게');
    return said.meta;
  };
  expect(await say({clip_id:'c1',at_ms:1234.6,text:'hello'})).toEqual({seen:{revision:1,clip_id:'c1',at_ms:1235}});
  // An older page sends nothing. What does not belong to this cut is left out, and the message is kept.
  for(const bad of [undefined,null,'c1',{},{clip_id:'hello',at_ms:0},{clip_id:'c1',at_ms:-1},{clip_id:'c1',at_ms:'5'},{clip_id:'c1',at_ms:4001}])expect(await say(bad)).toBeUndefined();
  // The model is not told by itself, and it is not part of what tools hand out.
  expect(JSON.stringify(model.requests.map(r=>r.body))).not.toMatch(/at_ms\\*":1235|"seen"/);
});

it('checks prior titles for a new work without exposing other cuts or giving chat a list tool',async()=>{
  const home=await project();
  for(const [text,show] of [['다른 공포게임 추천해줘',true],['새 프로젝트 만들어줘',true],['이전 작업 목록 보여줘',true],['다음 영상 추천해줘 블라인드로',false],['첫 자막만 고쳐줘',false]]){
    const model=scriptedModel([{reply:'알겠어요',actions:[]}]);
    const readProjects=async()=>({sessions:[{sessionId:'p1',projectName:'One'},{sessionId:'private-id',projectName:'8번 출구'}]});
    const chat=createPdChat({home,readProjects,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl});
    await chat.runTurn('p1',text);
    const prompt=JSON.stringify(model.requests[0].body.messages);
    expect(prompt.includes('8번 출구')).toBe(show);
    expect(prompt).not.toContain('private-id');
    expect(prompt).not.toContain('projects_list(');
  }
});

it('keeps recalled observations separate from production instructions',async()=>{
  const home=await project(),stores=createLocalStores(home);
  const model=scriptedModel([{reply:'좋아요',actions:[]}]);
  const layers={learned:[{key:'cuts',id:'mem1',text:'previous-cut-evidence'}]};
  const chat=createPdChat({home,stores:{...stores,skills:()=>({read:async()=>layers})},loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl});
  try{
    await chat.runTurn('p1','컷 편집 호흡을 정리해줘');
    const prompt=model.requests[0].body.messages.map(m=>m.content).join('\n');
    expect(prompt.match(/<DATA production skills[^>]*>([^<]*)<\/DATA>/)?.[1]).not.toContain('previous-cut-evidence');
    expect(prompt).toMatch(/<DATA editing memory by skill[^>]*>[^<]*previous-cut-evidence/);
  }finally{await stores.close?.()}
});

it('sends a one-time selection to the PD only for that request',async()=>{
  const home=await project();
  const model=scriptedModel([{reply:'first',actions:[]},{reply:'second',actions:[]}]);
  const seen=[];
  const chat=createPdChat({home,loadEndpoint:async choice=>{
    seen.push(choice);
    return {...endpoint,model:choice?.model??endpoint.model};
  },fetchImpl:model.fetchImpl});
  const llm={connectionId:'personal',model:'one-off'};
  await chat.runTurn('p1','첫 질문',{modelSelections:{llm}});
  await chat.runTurn('p1','두 번째 질문');
  expect(seen).toEqual([llm,undefined]);
  expect(model.requests[0].body.model).toBe('one-off');
  expect(model.requests.at(-1).body.model).toBe(endpoint.model);
  await expect(chat.runTurn('p1','no',{modelSelections:{video:llm}})).rejects.toMatchObject({code:'invalid_selection'});
});
