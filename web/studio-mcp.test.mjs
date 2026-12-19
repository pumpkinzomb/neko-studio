import {afterEach, describe, expect, it} from 'vitest';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createConnectionStore, hashToken} from './mcp-connections.mjs';
import {createConversationStore} from './conversation-store.mjs';
import {createEditStore} from './edit-store.mjs';
import {createProjectTools} from './project-tools.mjs';
import {createStudioMcp} from './studio-mcp.mjs';

const cleanup = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

export const TIMELINE = {version: 1, heading: 'First cut', clips: [
  {id: 'c1', path: 'uploads/a.mp4', startMs: 0, durationMs: 4000, cues: [{text: 'hello', startMs: 0, endMs: 1000}]},
  {id: 'c2', path: 'uploads/b.mp4', startMs: 4000, durationMs: 3000, cues: []},
]};

export async function fakeAccount(projects = ['p1', 'p2']) {
  const base = await mkdtemp(path.join(tmpdir(), 'studio-mcp-'));
  cleanup.push(() => rm(base, {recursive: true, force: true}));
  const work = path.join(base, 'alice', 'work');
  await mkdir(path.join(work, '.vimax'), {recursive: true});
  const sessions = Object.fromEntries(projects.map((id, i) => [id, {session_id: id, project_name: 'Project ' + id,
    updated_at: '2026-12-0' + (i + 1), created_at: '2026-12-01'}]));
  await writeFile(path.join(work, '.vimax', 'sessions.json'), JSON.stringify({sessions}));
  const db = createEditStore(work, 'timeline');
  db.save('p1', 0, TIMELINE);
  db.close();
  return {base, work, accountDir: path.join(base, 'alice')};
}

describe('connection store', () => {
  it('stores only a token hash, persists across reopen, and refuses revoked tokens', async () => {
    const {accountDir} = await fakeAccount();
    let t = 1000;
    const first = createConnectionStore(accountDir, {now: () => t});
    const {connection, token} = first.issue({name: 'Claude Desktop', scopes: ['read', 'edit'], projects: null});
    expect(token).toMatch(/^nks_[a-f0-9]{64}$/);
    expect(connection).toMatchObject({name: 'Claude Desktop', scopes: ['read', 'edit'], projects: null, createdAt: 1000, lastUsedAt: null});
    first.close();
    const raw = new DatabaseSync(path.join(accountDir, 'mcp.sqlite3'), {readOnly: true});
    const rows = raw.prepare('SELECT * FROM connections').all();
    raw.close();
    expect(JSON.stringify(rows)).not.toContain(token.slice(4));
    expect(rows[0].token_hash).toBe(hashToken(token));
    expect(((await import('node:fs')).statSync(path.join(accountDir, 'mcp.sqlite3')).mode & 0o077)).toBe(0);

    t = 5000;
    const second = createConnectionStore(accountDir, {now: () => t});
    cleanup.push(() => second.close());
    expect(second.verify(token)).toMatchObject({id: connection.id, lastUsedAt: 5000});
    expect(second.verify(token.slice(0, -1) + (token.endsWith('0') ? '1' : '0'))).toBeNull();
    expect(second.verify('Bearer ' + token)).toBeNull();
    expect(second.revoke(connection.id)).toBe(true);
    expect(second.revoke(connection.id)).toBe(false);
    expect(second.verify(token)).toBeNull();
    expect(second.list()[0].revokedAt).toBe(5000);
  });

  it('validates names, scopes and project lists, and does not create files for unknown accounts', async () => {
    const {base, accountDir} = await fakeAccount();
    const store = createConnectionStore(accountDir);
    cleanup.push(() => store.close());
    for (const bad of [{name: '', scopes: ['read']}, {name: 'x', scopes: ['edit']}, {name: 'x', scopes: ['admin']},
      {name: 'x', scopes: ['read'], projects: ['../etc']}, {name: 'x', scopes: ['read'], projects: []}, {name: 'x', scopes: ['read'], extra: 1}])
      expect(() => store.issue(bad)).toThrow();
    expect(store.issue({name: 'Codex', scopes: ['read', 'render'], projects: ['p1', 'p1']}).connection)
      .toMatchObject({scopes: ['read', 'render'], projects: ['p1']});
    expect(createConnectionStore(path.join(base, 'nobody'), {create: false})).toBeNull();
  });
});

describe('project tools', () => {
  it('enforces scope and project allowlist, checks revisions and restores as a new save', async () => {
    const {work} = await fakeAccount();
    const tools = createProjectTools({home: work});
    const reader = {scopes: ['read'], projects: null, author: 'Reader', source: 'mcp'};
    const limited = {scopes: ['read', 'edit'], projects: ['p2'], author: 'Limited', source: 'mcp'};
    const editor = {scopes: ['read', 'edit'], projects: null, author: 'Editor', source: 'mcp'};

    expect((await tools.call('projects_list', {}, reader)).projects.map((p) => [p.id, p.revision])).toEqual([['p2', 0], ['p1', 1]]);
    expect((await tools.call('projects_list', {}, limited)).projects.map((p) => p.id)).toEqual(['p2']);
    expect(await tools.call('project_read', {project_id: 'p1'}, limited)).toEqual({status: 'not_found'});
    expect(await tools.call('timeline_read', {project_id: 'p2'}, limited)).toEqual({status: 'not_shared', revision: 0});
    const timeline = await tools.call('timeline_read', {project_id: 'p1'}, reader);
    expect(timeline).toMatchObject({status: 'ok', revision: 1, heading: 'First cut'});
    expect(JSON.stringify(timeline)).not.toContain('uploads/');

    const edit = {project_id: 'p1', revision: 1, confirmed: true, operation: 'caption', clip_id: 'c1', cue_index: 0, text: 'hi there'};
    expect(await tools.call('timeline_edit', edit, reader)).toEqual({status: 'forbidden', reason: 'scope'});
    expect(await tools.call('conversation_append', {project_id: 'p1', text: 'x'}, reader)).toEqual({status: 'forbidden', reason: 'scope'});
    expect((await tools.call('timeline_edit', {...edit, extra: 1}, editor)).status).toBe('invalid');
    expect((await tools.call('timeline_edit', {...edit, cue_index: -1}, editor)).status).toBe('invalid');
    expect((await tools.call('timeline_edit', {...edit, confirmed: false}, editor)).status).toBe('confirmation_required');
    expect((await tools.call('timeline_edit', {...edit, clip_id: 'missing'}, editor)).status).toBe('invalid');
    expect(await tools.call('timeline_edit', edit, editor)).toEqual({status: 'saved', revisionBefore: 1, revision: 2});
    expect(await tools.call('timeline_edit', edit, editor)).toEqual({status: 'conflict', revision: 2});
    expect((await tools.call('timeline_read', {project_id: 'p1'}, reader)).clips[0].cues[0].text).toBe('hi there');

    expect(await tools.call('conversation_append', {project_id: 'p1', text: '컷 2는 유지', kind: 'decision'}, editor)).toMatchObject({status: 'saved'});
    const thread = await tools.call('conversation_read', {project_id: 'p1'}, reader);
    expect(thread.messages).toEqual([expect.objectContaining({role: 'note', author: 'Editor', text: '컷 2는 유지'})]);

    expect(await tools.restoreTimeline('p1', 1, reader)).toEqual({status: 'forbidden', reason: 'scope'});
    expect(await tools.restoreTimeline('p1', 1, editor)).toEqual({status: 'saved', restoredFrom: 1, revisionBefore: 2, revision: 3});
    expect((await tools.call('timeline_read', {project_id: 'p1'}, reader)).clips[0].cues[0].text).toBe('hello');
    const db = createEditStore(work, 'timeline');
    expect(db.readRevision('p1', 2).data.clips[0].cues[0].text).toBe('hi there');
    db.close();
  });
});

describe('MCP endpoint', () => {
  async function serve(base) {
    const mcp = createStudioMcp({accountDir: (n) => path.join(base, n), workHome: (n) => path.join(base, n, 'work')});
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://alice.localhost');
      const route = url.pathname === '/mcp' ? mcp.handle : mcp.manage;
      route(req, res, url, req.headers['x-account'] || 'alice').catch(() => { res.statusCode = 500; res.end(); });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(async () => { mcp.close(); server.close(); });
    const port = server.address().port;
    const call = async (route, {method = 'POST', body, token, headers = {}} = {}) => {
      const res = await fetch('http://127.0.0.1:' + port + route, {method,
        headers: {'content-type': 'application/json', ...(token ? {authorization: 'Bearer ' + token} : {}), ...headers},
        body: body === undefined ? undefined : JSON.stringify(body)});
      const text = await res.text();
      return {status: res.status, json: text ? JSON.parse(text) : undefined, headers: res.headers};
    };
    return call;
  }
  const rpc = (id, method, params) => ({jsonrpc: '2.0', id, method, ...(params ? {params} : {})});

  it('handles initialize, tools/list and tools/call per connection scope, and stops after revoke', async () => {
    const {base} = await fakeAccount();
    const call = await serve(base);
    const origin = {origin: 'http://alice.localhost'};
    expect((await call('/api/mcp-connections', {body: {name: 'x', scopes: ['read']}, headers: {origin: 'http://evil.localhost'}})).status).toBe(403);
    const reader = (await call('/api/mcp-connections', {body: {name: 'Neko Agent', scopes: ['read']}, headers: origin})).json;
    const editor = (await call('/api/mcp-connections', {body: {name: 'Codex', scopes: ['read', 'edit'], projects: ['p1']}, headers: origin})).json;
    expect(reader.endpoint).toBe('http://alice.localhost/mcp');
    const listed = (await call('/api/mcp-connections', {method: 'GET'})).json.connections;
    expect(listed.map((c) => c.name).sort()).toEqual(['Codex', 'Neko Agent']);
    expect(JSON.stringify(listed)).not.toContain(reader.token);

    expect((await call('/mcp', {body: rpc(1, 'initialize')})).status).toBe(401);
    expect((await call('/mcp', {body: rpc(1, 'initialize'), token: reader.token, headers: {'x-account': 'bobby'}})).status).toBe(401);
    expect((await call('/mcp', {body: rpc(1, 'initialize'), token: reader.token, headers: {origin: 'https://evil.example'}})).status).toBe(403);
    expect((await call('/mcp', {method: 'GET', token: reader.token})).status).toBe(405);
    expect((await call('/mcp', {body: rpc(1, 'initialize'), token: reader.token, headers: {'mcp-protocol-version': '1999-01-01'}})).status).toBe(400);

    const init = await call('/mcp', {body: rpc(1, 'initialize', {protocolVersion: '2025-06-18'}), token: reader.token});
    expect(init.json.result).toMatchObject({protocolVersion: '2025-06-18', capabilities: {tools: {}}, serverInfo: {name: 'neko-studio'}});
    expect((await call('/mcp', {body: {jsonrpc: '2.0', method: 'notifications/initialized'}, token: reader.token})).status).toBe(202);
    const readTools = (await call('/mcp', {body: rpc(2, 'tools/list'), token: reader.token})).json.result.tools.map((t) => t.name);
    expect(readTools).toEqual(['projects_list', 'project_read', 'timeline_read', 'conversation_read']);
    const editTools = (await call('/mcp', {body: rpc(2, 'tools/list'), token: editor.token})).json.result.tools.map((t) => t.name);
    expect(editTools).toContain('timeline_edit');
    expect(editTools).toContain('conversation_append');

    const denied = await call('/mcp', {body: rpc(3, 'tools/call', {name: 'timeline_edit', arguments: {}}), token: reader.token});
    expect(denied.json.error.code).toBe(-32602);
    const list = await call('/mcp', {body: rpc(4, 'tools/call', {name: 'projects_list', arguments: {}}), token: editor.token});
    expect(JSON.parse(list.json.result.content[0].text).projects.map((p) => p.id)).toEqual(['p1']);
    const hidden = await call('/mcp', {body: rpc(5, 'tools/call', {name: 'timeline_read', arguments: {project_id: 'p2'}}), token: editor.token});
    expect(hidden.json.result).toMatchObject({isError: true, structuredContent: {status: 'not_found'}});
    const edited = await call('/mcp', {body: rpc(6, 'tools/call', {name: 'timeline_edit', arguments: {project_id: 'p1', revision: 1, confirmed: true, operation: 'title', text: 'New title'}}), token: editor.token});
    expect(edited.json.result).toMatchObject({isError: false, structuredContent: {status: 'saved', revision: 2}});
    const stale = await call('/mcp', {body: rpc(7, 'tools/call', {name: 'timeline_edit', arguments: {project_id: 'p1', revision: 1, confirmed: true, operation: 'title', text: 'Again'}}), token: editor.token});
    expect(stale.json.result.structuredContent).toEqual({status: 'conflict', revision: 2});
    expect((await call('/mcp', {body: rpc(8, 'nope'), token: reader.token})).json.error.code).toBe(-32601);

    expect((await call('/api/mcp-connections?id=' + editor.connection.id, {method: 'DELETE', headers: origin})).json).toEqual({revoked: true});
    expect((await call('/mcp', {body: rpc(9, 'tools/list'), token: editor.token})).status).toBe(401);
    expect((await call('/mcp', {body: rpc(9, 'tools/list'), token: reader.token})).status).toBe(200);
    const after = (await call('/api/mcp-connections', {method: 'GET'})).json.connections;
    expect(after.find((c) => c.name === 'Neko Agent').lastUsedAt).toEqual(expect.any(Number));
    expect(after.find((c) => c.name === 'Codex').revokedAt).toEqual(expect.any(Number));
  });

  it('refuses oversized and non-JSON bodies', async () => {
    const {base} = await fakeAccount();
    const call = await serve(base);
    const {token} = (await call('/api/mcp-connections', {body: {name: 'x', scopes: ['read']}, headers: {origin: 'http://alice.localhost'}})).json;
    expect((await call('/mcp', {body: {jsonrpc: '2.0', id: 1, method: 'ping', pad: 'x'.repeat(70000)}, token})).status).toBe(413);
    expect((await call('/mcp', {body: rpc(1, 'ping'), token, headers: {'content-type': 'text/plain'}})).status).toBe(415);
  });
});

it('keeps the conversation log and summary per project', async () => {
  const {work} = await fakeAccount();
  const store = createConversationStore(work);
  cleanup.push(() => store.close());
  for (let i = 0; i < 5; i++) store.append('p1', {role: 'user', author: 'Studio', text: 'm' + i});
  store.append('p2', {role: 'user', author: 'Studio', text: 'other'});
  expect(store.recent('p1', 2).map((m) => m.text)).toEqual(['m3', 'm4']);
  expect(store.count('p2')).toBe(1);
  store.setSummary('p1', 'likes short titles', 5);
  expect(store.summary('p1')).toMatchObject({text: 'likes short titles', uptoId: 5});
  expect(store.summary('p2').text).toBe('');
  expect(() => store.append('p1', {role: 'tool', author: 'x', text: 'y'})).toThrow();
  expect(() => store.append('../x', {role: 'user', author: 'x', text: 'y'})).toThrow();
  expect(await readFile(path.join(work, '.vimax', 'conversations.sqlite3'))).toBeTruthy();
});
