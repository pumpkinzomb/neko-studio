import {describe, expect, it} from 'vitest';
import {browse, modelGroups, rankModels} from './modelBrowser';
import type {CatalogState} from './connections';
import type {AgentConfig, AIConnection} from './types';

const router = 'https://openrouter.ai/api/v1';
const link = (id: string, name: string, base_url: string, roles: AIConnection['roles'], more: Partial<AIConnection> = {}): AIConnection => ({id, name, base_url, roles, has_api_key: true, ...more});
const role = {current: '', choices: [], locked: false};
const config = {
  connections: [
    link('work', '업무용', router, ['llm', 'image', 'video'], {models: {llm: ['openai/gpt-5.5', 'old/retired']}}),
    link('home', '개인용', router, ['llm', 'image', 'video'], {models: {llm: ['openai/gpt-5.5']}}),
    link('direct', '회사 OpenAI', 'https://api.openai.com/v1', ['llm'], {models: {llm: ['gpt-5.5', 'gpt-4o']}}),
    link('claude', 'Claude', 'https://api.anthropic.com/v1', ['llm'], {models: {llm: []}}),
    link('nokey', '키 없음', 'https://api.x.ai/v1', ['llm'], {has_api_key: false, models: {llm: ['grok']}}),
    link('google', 'Gemini', 'https://generativelanguage.googleapis.com/v1beta', ['image', 'video'], {models: {image: ['gemini-2.5-flash-image'], video: ['veo-3.1', 'other-video']}}),
  ],
  models: {llm: role, image: role, video: role},
} as unknown as AgentConfig;
const read = (state: CatalogState, models: string[] = []) => modelGroups(config, 'llm', {state, models}).groups;
const ids = (view: ReturnType<typeof browse>) => view.items.map((item) => item.kind === 'model' ? item.row.connection.id + ':' + item.row.model : item.kind);

describe('what each connection offers', () => {
  it('tells no key, a fixed list, no list, a failed read and an empty answer apart', () => {
    const status = (state: CatalogState, models?: string[]) => Object.fromEntries(read(state, models).map((g) => [g.connection.id, g.status]));
    expect(status('failed')).toEqual({work: 'failed', home: 'failed', direct: 'suggested', claude: 'unlisted', nokey: 'key'});
    expect(status('empty').work).toBe('empty');
    expect(status('idle').work).toBe('loading');
    expect(status('ready', ['a/b']).work).toBe('ready');
  });
  it('offers nothing without a key and marks what the public list does not have', () => {
    const groups = read('ready', ['openai/gpt-5.5']);
    expect(groups.find((g) => g.connection.id === 'nokey')!.rows).toEqual([]);
    expect(groups[0].rows.map((r) => [r.model, r.unlisted])).toEqual([['openai/gpt-5.5', false], ['old/retired', true]]);
    expect(read('failed')[0].rows.every((r) => !r.unlisted)).toBe(true);
  });
  it('keeps connections that cannot run a role out of its list', () => {
    const video = modelGroups(config, 'video', {state: 'ready', models: ['v/1']});
    expect(video.groups.map((g) => g.connection.id)).toEqual(['work', 'home', 'google']);
    expect(video.groups[2].rows.map((r) => r.model)).toEqual(['veo-3.1']);
    expect(video.unusable.map((c) => c.id)).toEqual(['direct', 'claude', 'nokey']);
    expect(modelGroups(config, 'image', {state: 'ready', models: []}, true).groups.map((g) => g.connection.id)).toEqual(['work', 'home']);
  });
});

describe('browsing', () => {
  it('keeps one model on two keys as two choices', () => {
    const view = browse({config, groups: read('failed'), role: 'llm', query: 'gpt-5.5'});
    expect(ids(view)).toEqual(['direct:gpt-5.5', 'work:openai/gpt-5.5', 'home:openai/gpt-5.5']);
    expect(new Set(view.items.map((i) => i.key)).size).toBe(3);
  });
  it('does not let one long list bury the others', () => {
    const view = browse({config, groups: read('ready', Array.from({length: 300}, (_, i) => 'many/m' + i)), role: 'llm', query: ''});
    expect(ids(view).filter((x) => x.startsWith('work:'))).toHaveLength(5);
    expect(ids(view)).toContain('direct:gpt-4o');
    expect(view.items.find((i) => i.kind === 'more')).toMatchObject({connectionId: 'work', count: 302});
    expect(browse({config, groups: read('ready', Array.from({length: 300}, (_, i) => 'many/m' + i)), role: 'llm', scope: 'work', query: ''}).items).toHaveLength(101);
  });
  it('takes a typed ID only for a known connection, and not one Studio cannot run', () => {
    expect(ids(browse({config, groups: read('ready', ['a/b']), role: 'llm', query: 'claude-new-9'}))).toEqual([]);
    expect(browse({config, groups: read('ready', ['a/b']), role: 'llm', scope: 'claude', query: ' claude-new-9 '}).items).toMatchObject([{kind: 'typed', model: 'claude-new-9', problem: undefined}]);
    expect(browse({config, groups: read('ready', ['a/b']), role: 'llm', scope: 'nokey', query: 'grok-9'}).items).toEqual([]);
    const video = modelGroups(config, 'video', {state: 'ready', models: ['v/1']}).groups;
    expect(browse({config, groups: video, role: 'video', scope: 'google', query: 'imagen-9'}).items).toMatchObject([{kind: 'typed', problem: 'unsupported'}]);
  });
  it('says so when a typed ID is longer than the server takes', () => {
    const typed = (length: number) => browse({config, groups: read('failed'), role: 'llm', scope: 'claude', query: 'm'.repeat(length)}).items;
    expect(typed(256)).toMatchObject([{kind: 'typed', problem: undefined}]);
    expect(typed(257)).toMatchObject([{kind: 'typed', problem: 'long'}]);
  });
  it('ranks the name first, then the ID, then the alias', () => {
    const group = read('ready', ['z/claude', 'a/not-claude', 'claude/x', 'z/claude-opus-5.6', 'q/preclaudepost'])[0];
    expect(rankModels(group.rows, 'claude').map((r) => r.model)).toEqual(['z/claude', 'z/claude-opus-5.6', 'a/not-claude', 'claude/x', 'q/preclaudepost']);
    expect(rankModels(group.rows, 'opus56').map((r) => r.model)).toEqual(['z/claude-opus-5.6']);
    expect(rankModels(group.rows, '업무용 opus').map((r) => r.model)).toEqual(['z/claude-opus-5.6']);
    expect(rankModels(group.rows, 'nothing')).toEqual([]);
  });
});
