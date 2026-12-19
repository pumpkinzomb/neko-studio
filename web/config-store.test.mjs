import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';
import {readAgentConfig, saveAgentConfig} from './config-store.mjs';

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
