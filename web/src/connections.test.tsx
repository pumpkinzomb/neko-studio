import {describe, expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {choiceProblem, compatible, connectionLabel, canRun, freeName, overrides, serviceOf, suggestedModels} from './connections';
import {ConnectionSettings} from './ConnectionSettings';
import {LocaleProvider} from './LocaleContext';
import type {AgentConfig, AIConnection} from './types';

const link = (id: string, name: string, base_url: string, roles: AIConnection['roles'], more: Partial<AIConnection> = {}): AIConnection => ({id, name, base_url, roles, has_api_key: true, ...more});
const router = 'https://openrouter.ai/api/v1';
const model = {current: 'old', choices: ['old'], locked: false, host: 'yunwu.ai', keySource: 'missing' as const};
const config = {
  connectionRevision: 'r1',
  connections: [
    link('work', '업무용', router, ['llm', 'image', 'video']),
    link('home', '개인 OpenRouter', router + '/', ['llm', 'image', 'video']),
    link('google', 'Gemini', 'https://generativelanguage.googleapis.com/v1beta', ['image', 'video'], {models: {image: ['gemini-2.5-flash-image']}}),
    link('empty', 'No key', 'https://api.openai.com/v1', ['llm'], {has_api_key: false}),
  ],
  defaults: {llm: {connectionId: 'work', model: 'a/b'}, image: {connectionId: 'google', model: 'gemini-2.5-flash-image'}},
  models: {llm: model, image: model, video: model},
} as unknown as AgentConfig;

describe('connections', () => {
  it('keeps several keys of one service apart by name', () => {
    expect(freeName('OpenRouter', [])).toBe('OpenRouter');
    expect(freeName('OpenRouter', [link('1', 'openrouter ', router, ['llm']), link('2', 'OpenRouter 2', router, ['llm'])])).toBe('OpenRouter 3');
    expect(connectionLabel(config.connections![0], config.connections)).toBe('업무용 · OpenRouter');
    expect(connectionLabel(config.connections![1], config.connections)).toBe('개인 OpenRouter');
    expect(serviceOf('https://openrouter.ai.evil.test/api/v1')).toBe('custom');
  });
  it('names a service alone while it has one key, and keeps the saved alias', () => {
    const [work, home, google] = config.connections!;
    expect(connectionLabel(google, config.connections)).toBe('Google Gemini');
    const left = config.connections!.filter((c) => c !== home);
    expect(connectionLabel(work, left)).toBe('OpenRouter');
    expect(work.name).toBe('업무용');
    expect(connectionLabel(work, [...left, home])).toBe('업무용 · OpenRouter');
    const relay = link('r', '중계', 'https://relay.example/v1', ['llm']);
    expect(connectionLabel(relay, [relay, link('q', '다른 곳', 'https://other.example/v1', ['llm'])])).toBe('relay.example');
  });
  it('offers only compatible connections, and only OpenRouter for keyframes', () => {
    expect(compatible(config, 'llm').map((c) => c.id)).toEqual(['work', 'home', 'empty']);
    expect(compatible(config, 'image', true).map((c) => c.id)).toEqual(['work', 'home']);
    expect(suggestedModels(config, 'image', config.connections![2])).toEqual(['gemini-2.5-flash-image']);
    expect(suggestedModels(config, 'image', config.connections![0])).toEqual([]);
  });
});

it('offers only what the runtime has an adapter for', () => {
  const google = 'https://generativelanguage.googleapis.com/v1beta';
  expect(canRun('https://api.x.ai/v1', 'llm')).toBe(true);
  expect(canRun('https://api.x.ai/v1', 'video')).toBe(false);
  expect(canRun('https://api.anthropic.com/v1/', 'image')).toBe(false);
  expect(canRun(google, 'llm')).toBe(true);
  expect(canRun(google, 'video', 'veo-3.1')).toBe(true);
  expect(canRun(google, 'video', 'imagen-9')).toBe(false);
  expect(canRun('https://yunwu.ai/v1', 'video')).toBe(true);
  expect(canRun('https://yunwu.ai.evil.test/v1', 'video')).toBe(false);
  expect(canRun('https://relay.example/v1', 'llm')).toBe(true);
  expect(canRun('https://relay.example/v1', 'video')).toBe(false);
  expect(canRun('https://relay.example/v1', 'image')).toBe(false);
  expect(canRun('https://yunwu.ai', 'image')).toBe(true);
  expect(canRun('https://openrouter.ai/api/v1', 'image')).toBe(true);
  expect(canRun(google, 'image', 'gemini-2.5-flash-image')).toBe(true);
  expect(canRun(google, 'image', 'imagen-4')).toBe(false);
  expect(choiceProblem({...config, connections: [link('g', 'G', google, ['video'])]}, 'video', {connectionId: 'g', model: 'imagen-9'})).toBe('unsupported');
});

describe('one request', () => {
  it('sends nothing for the defaults and only roles the request has', () => {
    expect(overrides(config, {}, ['llm'])).toBeUndefined();
    expect(overrides(config, {llm: {connectionId: 'work', model: ' a/b '}}, ['llm'])).toBeUndefined();
    const chosen = {llm: {connectionId: 'home', model: ' a/b '}, video: {connectionId: 'home', model: 'v/1'}};
    expect(overrides(config, chosen, ['llm', 'image'])).toEqual({llm: {connectionId: 'home', model: 'a/b'}});
  });
  it('refuses a choice that no longer works instead of using another connection', () => {
    const check = (connectionId: string, name = 'm', only = false) => choiceProblem(config, 'image', {connectionId, model: name}, only);
    expect(check('deleted')).toBe('gone');
    expect(check('empty')).toBe('role');
    expect(check('google', 'm', true)).toBe('role');
    expect(check('work', ' ')).toBe('model');
    expect(check('work')).toBeUndefined();
    expect(choiceProblem(config, 'llm', {connectionId: 'empty', model: 'm'})).toBe('key');
  });
});

it('keeps and shows a saved image default at an address it can no longer offer', () => {
  const relay = link('relay', '예전 중계', 'https://relay.example/v1', ['llm', 'image']);
  const saved = {...config, connections: [relay], defaults: {image: {connectionId: 'relay', model: 'my-image'}}};
  expect(compatible(saved, 'image')).toEqual([]);
  expect(overrides(saved, {}, ['image'])).toBeUndefined();
  expect(choiceProblem(saved, 'image', {connectionId: 'relay', model: 'other'})).toBe('unsupported');
  const page = (connections: AIConnection[]) => renderToStaticMarkup(<LocaleProvider initial="ko"><ConnectionSettings config={{...saved, connections}} onConfig={() => {}}/></LocaleProvider>);
  for (const html of [page([relay]), page([relay, config.connections![0]])]) {
    expect(html).toContain('my-image');
    expect(html).toContain('저장된 값은 그대로');
  }
});

it('takes a model ID as long as the server does', () => {
  const check = (length: number) => choiceProblem(config, 'llm', {connectionId: 'work', model: 'm'.repeat(length)});
  expect([check(256), check(257)]).toEqual([undefined, 'long']);
});

it('lists connections without showing or filling a key', () => {
  const html = renderToStaticMarkup(<LocaleProvider initial="ko"><ConnectionSettings config={config} onConfig={() => {}}/></LocaleProvider>);
  expect(html).toContain('개인 OpenRouter');
  expect(html).toContain('키 없음');
  expect(html).not.toContain('type="password"');
});

it('keeps five aligned model and provider selects before the first key',()=>{
  const empty={...config,connections:[],defaults:{}};
  const html=renderToStaticMarkup(<LocaleProvider initial="en"><ConnectionSettings config={empty} onConfig={()=>{}}/></LocaleProvider>);
  expect(html.match(/<select\b/g)).toHaveLength(10);
  expect(html.match(/Choose a model/g)).toHaveLength(5);
  expect(html.match(/Connect a provider/g)).toHaveLength(5);
  expect(html).toContain('add:google');
});
