import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {readKnowledgeEndpoints, readAgentConfig, saveAgentConfig, resolveModelCall, turnModels} from './config-store.mjs';

const roots = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, {recursive: true, force: true})));
});

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vimax-config-'));
  roots.push(root);
  await mkdir(path.join(root, 'configs'), {recursive: true});
  await writeFile(path.join(root, 'configs', 'agent.local.yaml'), [
    'llm:',
    '  model_provider: openai',
    '  model: existing-model',
    '  base_url: https://example.test/v1',
    '  api_key: secret-value',
    '',
  ].join('\n'));
  return root;
}

describe('agent config store', () => {
  it('initializes all five services on OpenRouter without copying keys', async () => {
    const root = await fixture();
    await rm(path.join(root, 'configs/agent.local.yaml'));
    const initial = await readAgentConfig(root);
    expect(initial.models.llm.current).toBe('google/gemini-3.5-flash');
    expect(initial.sections.llm.model).toBe(initial.models.llm.current);
    expect(initial.aspectRatios).toEqual(['16:9', '9:16']);
    for (const section of Object.values(initial.sections)) {
      expect(section.base_url).toBe('https://openrouter.ai/api/v1');
      expect(section.model).toContain('/');
      expect(section.has_api_key).toBe(false);
    }
    await saveAgentConfig(root, {sections: {llm: {model: 'example/custom'}}});
    expect((await readAgentConfig(root)).sections.video).toEqual(initial.sections.video);
    const square = await saveAgentConfig(root, {sections: {video: {model: 'bytedance/seedance-2.0-fast'}}});
    expect(square.aspectRatios).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);
    const unknown = await saveAgentConfig(root, {sections: {image: {model: 'custom-image'}}});
    expect(unknown.aspectRatios).toEqual(['16:9']);
  });
  it('offers M4, Nano Banana 3 and HappyWan in their respective OpenRouter pickers', async () => {
    const root = await fixture();
    await rm(path.join(root, 'configs/agent.local.yaml'));
    const initial = await readAgentConfig(root);
    const ids = {llm: 'minimax/minimax-m4', image: 'google/gemini-nano-banana-3', video: 'alibaba/happywan'};
    for (const [section, id] of Object.entries(ids)) {
      expect(initial.models[section].choices).toContain(id);
      expect(initial.sections[section].model).not.toBe(id);
      for (const other of Object.keys(ids).filter(k => k !== section)) expect(initial.models[other].choices).not.toContain(id);
    }
    await saveAgentConfig(root, {sections: Object.fromEntries(Object.entries(ids).map(([k, model]) => [k, {model}]))});
    const saved = await readAgentConfig(root);
    for (const [k, model] of Object.entries(ids)) expect(saved.sections[k]).toEqual({...initial.sections[k], model});
    expect(saved.aspectRatios).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);
  });

  it('never returns stored API keys', async () => {
    const root = await fixture();
    const config = await readAgentConfig(root);
    expect(config.sections.llm).toMatchObject({model: 'existing-model', api_key: '', has_api_key: true});
    expect(JSON.stringify(config)).not.toContain('secret-value');
  });

  it('keeps a stored key when a blank key is saved', async () => {
    const root = await fixture();
    await saveAgentConfig(root, {sections: {llm: {model: 'new-model', api_key: ''}}});
    const saved = await readFile(path.join(root, 'configs', 'agent.local.yaml'), 'utf8');
    expect(saved).toContain('model: new-model');
    expect(saved).toContain('api_key: secret-value');
  });

  it('rejects invalid base URLs', async () => {
    const root = await fixture();
    await expect(saveAgentConfig(root, {sections: {llm: {base_url: 'file:///tmp/key'}}})).rejects.toThrow(/http/);
  });

  it('patches model IDs without changing the endpoint, keys or other models', async () => {
    const root = await fixture();
    const result = await saveAgentConfig(root, {sections: {image: {model: 'custom-image'}}});
    expect(result.models.image.current).toBe('custom-image');
    expect(result.models.llm.choices).toEqual(['existing-model']);
    expect(result.sections.llm).toMatchObject({base_url: 'https://example.test/v1', has_api_key: true});
  });
});

it('requires a new key on endpoint change and never echoes it',async()=>{
  const root=await fixture();
  const llm={base_url:'https://openrouter.ai/api/v1'};
  await expect(saveAgentConfig(root,{sections:{llm}})).rejects.toThrow(/new API key/);
  const config=await saveAgentConfig(root,{sections:{llm:{...llm,api_key:'test-only-key'}}});
  expect(config.models.llm.openRouter).toBe(true);
  expect(JSON.stringify(config)).not.toContain('test-only-key');
});

it('checks only the saved OpenRouter origin and never forwards the provider response',async()=>{
  const {checkRouterKey,resolveModelCall}=await import('./config-store.mjs');
  const root=await fixture();
  let requests=0;
  const check=async(url,init)=>{
    requests++;
    expect(url).toBe('https://openrouter.ai/api/v1/key');
    expect(init.redirect).toBe('error');
    expect(init.headers.Authorization).toBe('Bearer sample-role-key');
    return Response.json({data:{label:'private label'}});
  };
  expect(await checkRouterKey(root,'llm',check,{})).toEqual({status:'unsupported'});
  expect(requests).toBe(0);
  await rm(path.join(root,'configs/agent.local.yaml'));
  for(const role of ['llm','image','video']){
    expect(await checkRouterKey(root,role,check,{})).toEqual({status:'missing'});
    await saveAgentConfig(root,{sections:{[role]:{api_key:'sample-role-key',model:'example/'+role}}});
    const current=await readAgentConfig(root);
    expect(current.models[role].keySource).toBe('saved');
    expect(JSON.stringify(current)).not.toContain('sample-role-key');
    expect((await resolveModelCall(root,role,'byok',{})).endpoint.model).toBe('example/'+role);
    expect(await checkRouterKey(root,role,check,{})).toEqual({status:'verified'});
  }
  expect(requests).toBe(3);
  expect(await checkRouterKey(root,'video',async()=>new Response('',{status:401}),{})).toEqual({status:'rejected'});
  expect(await checkRouterKey(root,'image',async()=>{throw Error('private')},{})).toEqual({status:'unavailable'});
});

describe('connection library',()=>{
  const service='https://openrouter.ai/api/v1';
  const add=(name,api_key)=>({action:'add',name,base_url:service,api_key,roles:['llm','image','video']});
  it('rejects unsupported new image routes without discarding old settings',async()=>{
    const root=await fixture();
    const image={model:'legacy',base_url:'https://yunwu.ai.example.test/v1',api_key:'fixture'};
    const before=await saveAgentConfig(root,{sections:{image}});
    const connectionRevision=before.connectionRevision;
    const pick=before.defaults.image;
    await expect(turnModels(root,{image:pick},['image'])).rejects.toMatchObject({code:'invalid_selection'});
    await expect(saveAgentConfig(root,{connectionRevision,defaults:{image:pick}})).rejects.toThrow();
    await expect(saveAgentConfig(root,{connectionRevision,connectionEdit:{...add('Bad','fixture'),base_url:image.base_url}})).rejects.toThrow();
    const next=await saveAgentConfig(root,{connectionRevision,connectionEdit:{...add('Google','fixture'),base_url:'https://generativelanguage.googleapis.com/v1beta',roles:['image']}});
    expect(next.defaults.image).toEqual(pick);
    const connectionId=next.connections.find(c=>c.name==='Google').id;
    await expect(turnModels(root,{image:{connectionId,model:'imagen-3'}},['image'])).rejects.toThrow();
    expect((await turnModels(root,{image:{connectionId,model:'gemini-2.5-flash-image'}},['image'])).image.connectionId).toBe(connectionId);
  });
  it('allows another compatible chat host but not arbitrary video transports',async()=>{
    const root=await fixture();
    const {connectionRevision}=await readAgentConfig(root);
    const edit={...add('Relay','test-pass'),base_url:'https://other.example/v1'};
    await expect(saveAgentConfig(root,{connectionRevision,connectionEdit:{...edit,roles:['video']}})).rejects.toThrow();
    const saved=await saveAgentConfig(root,{connectionRevision,connectionEdit:{...edit,roles:['llm']}});
    const connectionId=saved.connections.find(c=>c.name==='Relay').id;
    const call=await resolveModelCall(root,'llm','byok',{},{connectionId,model:'custom-chat'});
    expect(call.endpoint).toMatchObject({baseUrl:edit.base_url,model:'custom-chat',apiKey:'test-pass'});
  });
  it('keeps shot providers isolated, rejects stale edits and clears the custom endpoint',async()=>{
    const root=await fixture();
    const save=(cfg,motion)=>saveAgentConfig(root,{sections:{},connectionRevision:cfg.connectionRevision,motion});
    const start=await readAgentConfig(root);
    const a=await save(start,{seedance:{key:'mock-byte-a',endpoint:'ep-demo'}});
    expect(a.motion.seedance).toMatchObject({configured:true,endpoint:'ep-demo'});
    await expect(save(start,{seedance:{remove:true}})).rejects.toMatchObject({code:'stale_config'});
    const b=await save(a,{magi:{key:'mock-sand-b'}});
    const c=await save(b,{seedance:{key:'mock-byte-c'}});
    expect(JSON.stringify(c)).not.toContain('mock-');
    const d=await save(c,{seedance:{remove:true,endpoint:''}});
    expect(d.motion.seedance).toEqual({configured:false,endpoint:''});
    expect(d.motion.magi.configured).toBe(true);
    expect(d.defaults).toEqual(start.defaults);
  });
  it('routes Gemini chat, image and embedding independently without copying the saved key',async()=>{
    const root=await fixture();
    const google='https://generativelanguage.googleapis.com/v1beta';
    const start=await readAgentConfig(root);
    const added=await saveAgentConfig(root,{connectionRevision:start.connectionRevision,connectionEdit:{action:'add',name:'G',base_url:google,api_key:'mock-gemini'}});
    const connectionId=added.connections.find(c=>c.name==='G').id;
    const llm={connectionId,model:'gemini-2.5-flash'},image={connectionId,model:'gemini-2.5-flash-image'};
    expect((await resolveModelCall(root,'llm','byok',{},llm)).endpoint.baseUrl).toBe(google+'/openai');
    const saved=await saveAgentConfig(root,{connectionRevision:added.connectionRevision,defaults:{llm,image},
      searchDefaults:{embedding:{connectionId,model:'gemini-embedding-001'}},searchConsent:{embedding:true}});
    expect((await resolveModelCall(root,'llm','byok',{})).endpoint.baseUrl).toBe(google+'/openai');
    expect((await resolveModelCall(root,'image','byok',{})).endpoint.baseUrl).toBe(google);
    expect((await readKnowledgeEndpoints(root,{})).embedding).toMatchObject({apiKey:'mock-gemini',baseUrl:google+'/openai'});
    expect(JSON.stringify(saved)).not.toContain('mock-gemini');
    expect((await readFile(path.join(root,'configs','agent.local.yaml'),'utf8')).match(/mock-gemini/g)).toHaveLength(1);
  });
  it('requires explicit search consent, preserves previous settings and clears links on deletion',async()=>{
    const root=await fixture();
    const start=await saveAgentConfig(root,{sections:{embedding:{base_url:'https://old.example/v1',model:'old',api_key:'legacy-test'}}});
    const added=await saveAgentConfig(root,{connectionRevision:start.connectionRevision,connectionEdit:add('R','mock-router')});
    const connectionId=added.connections.find(c=>c.name==='R').id;
    const searchDefaults={embedding:{connectionId,model:'openai/text-embedding-3-small'},reranker:{connectionId,model:'cohere/rerank-4-fast'}};
    const change={connectionRevision:added.connectionRevision,defaults:{},searchDefaults};
    await expect(saveAgentConfig(root,change)).rejects.toThrow(/Confirm/);
    expect((await readKnowledgeEndpoints(root,{})).embedding.model).toBe('old');
    const saved=await saveAgentConfig(root,{...change,searchConsent:{embedding:true,reranker:true}});
    const endpoints=await readKnowledgeEndpoints(root,{});
    expect(endpoints.embedding.apiKey).toBe('mock-router');
    expect(endpoints.reranker.apiKey).toBe('mock-router');
    const cleared=await saveAgentConfig(root,{defaults:{},connectionRevision:saved.connectionRevision,searchDefaults:{embedding:null}});
    expect((await readKnowledgeEndpoints(root,{})).embedding.model).toBe('old');
    const remove={connectionRevision:cleared.connectionRevision,connectionEdit:{action:'remove',id:connectionId}};
    await expect(saveAgentConfig(root,remove)).rejects.toThrow();
    await saveAgentConfig(root,{...remove,connectionEdit:{...remove.connectionEdit,clearDefaults:true}});
    expect((await readKnowledgeEndpoints(root,{})).reranker).toBeNull();
  });
  it('keeps a migrated key, allows two named routes and isolates one-turn choices',async()=>{
    const root=await fixture();
    const first=await readAgentConfig(root);
    expect(first.connections).toHaveLength(1);
    const a=await saveAgentConfig(root,{connectionRevision:first.connectionRevision,connectionEdit:add('Personal','fixture-a')});
    const b=await saveAgentConfig(root,{connectionRevision:a.connectionRevision,connectionEdit:add('Company','fixture-b')});
    const ids=b.connections.map(c=>c.id);
    expect(new Set(ids).size).toBe(3);
    const defaults={llm:{connectionId:ids[1],model:'chat'},image:{connectionId:ids[1],model:'image1'},video:{connectionId:ids[1],model:'video1'}};
    const saved=await saveAgentConfig(root,{connectionRevision:b.connectionRevision,defaults});
    expect(saved.defaults).toEqual(defaults);
    expect(JSON.stringify(saved)).not.toMatch(/fixture-[ab]|secret-value/);
    const file=await readFile(path.join(root,'configs','agent.local.yaml'),'utf8');
    expect(file.match(/fixture-a/g)).toHaveLength(1);
    for(const role of ['llm','image','video']){
      const pick={connectionId:ids[2],model:defaults[role].model};
      const actual=await resolveModelCall(root,role,'byok',{},pick);
      expect(actual.endpoint.apiKey).toBe('fixture-b');
      expect((await resolveModelCall(root,role,'byok',{})).endpoint.apiKey).toBe('fixture-a');
      const packet=await turnModels(root,{[role]:pick},[role]);
      expect(JSON.stringify(packet)).not.toContain('fixture-');
      expect(packet[role].connectionId).toBe(ids[2]);
    }
    await expect(turnModels(root,{video:{...defaults.video,model:'google/veo-3.1-lite'}},['video'],'1:1')).rejects.toThrow(/aspect ratio/);
    await expect(turnModels(root,{image:defaults.image},['llm'])).rejects.toThrow();
    await expect(turnModels(root,{llm:{...defaults.llm,api_key:'bad'}},['llm'])).rejects.toThrow();
    await expect(resolveModelCall(root,'llm','byok',{VIMAX_LLM_MODEL:'fixed'},defaults.llm)).rejects.toThrow();
    expect(await readAgentConfig(root)).toEqual(saved);
    const remove=id=>saveAgentConfig(root,{connectionRevision:saved.connectionRevision,connectionEdit:{action:'remove',id}});
    await expect(remove(ids[1])).rejects.toThrow(/default/);
    await remove(ids[2]);
    await expect(resolveModelCall(root,'llm','byok',{},{connectionId:ids[2],model:'chat'})).rejects.toThrow();
    await expect(remove(ids[0])).rejects.toMatchObject({code:'stale_config'});
  });
  it('serializes concurrent changes, denies endpoint substitution and protects role boundaries',async()=>{
    const root=await fixture(),initial=await readAgentConfig(root);
    const edit=connectionEdit=>saveAgentConfig(root,{connectionEdit,connectionRevision:initial.connectionRevision});
    const old=initial.connections[0];
    await expect(edit({action:'update',id:old.id,base_url:'https://elsewhere.example/v1'})).rejects.toThrow();
    await expect(edit(add('unsafe',''))).rejects.toThrow();
    await expect(edit({...add('bad','mock'),base_url:'https://user:pass@host.test/v1'})).rejects.toThrow();
    await expect(edit({...add('bad','mock'),base_url:'https://api.openai.com/v1'})).rejects.toThrow();
    const result=await Promise.allSettled([edit(add('A','a')),edit(add('B','b'))]);
    expect(result.map(x=>x.status)).toEqual(['fulfilled','rejected']);
    expect(result[1].reason.code).toBe('stale_config');
  });
  it('does not merge distinct secrets with the same URL',async()=>{
    const root=await fixture();
    const shared={model:'x',base_url:service,api_key:'test-a'};
    const before=await saveAgentConfig(root,{sections:{image:shared,llm:shared,video:{...shared,api_key:'test-b'}}});
    expect(before.connections).toHaveLength(2);
    expect(before.defaults.llm.connectionId).toBe(before.defaults.image.connectionId);
    expect(before.defaults.llm.connectionId).not.toBe(before.defaults.video.connectionId);
    const result=await saveAgentConfig(root,{connectionRevision:before.connectionRevision,
      connectionEdit:{action:'update',id:before.defaults.llm.connectionId,name:'renamed'}});
    expect(result.defaults).toEqual(before.defaults);
    expect((await resolveModelCall(root,'video','byok',{})).endpoint.apiKey).toBe('test-b');
  });
});
