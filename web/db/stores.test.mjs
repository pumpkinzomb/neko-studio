import {afterEach, describe, expect, it} from 'vitest';
import {EventEmitter} from 'node:events';
import {migrate, migrationStatus} from './database.mjs';
import {freshDatabase, testDatabaseUrl} from '../test/pg.mjs';
import {createWorkerStores, serveWorkerStores} from '../worker-stores.mjs';

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });
async function database(options) {
  const pg = await freshDatabase(options);
  cleanup.push(() => pg.drop());
  return pg;
}

describe.skipIf(!testDatabaseUrl)('PostgreSQL stores', () => {
  it('migrates once, is idempotent and records versions', async () => {
    const {db} = await database({migrated: false});
    expect((await migrationStatus(db)).pending).toContain('001_core.sql');
    expect(await migrate(db)).toContain('001_core.sql');
    expect(await migrate(db)).toEqual([]);
    expect((await migrationStatus(db)).pending).toEqual([]);
  });

  it('keeps append-only edit revisions per account, scope and project', async () => {
    const {stores, db} = await database();
    await stores.accounts.ensure('alice');
    await stores.accounts.ensure('bobby');
    const a = stores.forAccount('alice'), b = stores.forAccount('bobby');
    const snap = a.edits('snapshot'), line = a.edits('timeline');
    await a.edits('source').save('source-project',0,{items:[{id:'take'}]});
    expect((await a.edits('source').read('source-project')).data.items[0].id).toBe('take');
    expect((await b.edits('source').read('source-project')).revision).toBe(0);
    expect((await line.read('source-project')).revision).toBe(0);
    expect(await snap.read('p1')).toEqual({revision: 0, data: {}});
    expect(await snap.save('p1', 0, {b: 1, a: [2]})).toEqual({revision: 1, data: {b: 1, a: [2]}});
    // json, not jsonb: key order and text round-trip unchanged.
    expect(JSON.stringify((await snap.read('p1')).data)).toBe('{"b":1,"a":[2]}');
    await expect(snap.save('p1', 0, {x: 1})).rejects.toMatchObject({statusCode: 409, currentRevision: 1});
    expect((await line.read('p1')).revision).toBe(0);
    expect((await b.edits('snapshot').read('p1')).revision).toBe(0);
    // Concurrent saves at the same revision: exactly one wins.
    const results = await Promise.allSettled([snap.save('p1', 1, {n: 1}), snap.save('p1', 1, {n: 2}), snap.save('p1', 1, {n: 3})]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await snap.readRevision('p1', 1)).data).toEqual({b: 1, a: [2]});
    await expect(db.query("UPDATE edit_revisions SET data = '{}'")).rejects.toThrow(/append-only/);
    await expect(db.query('DELETE FROM edit_revisions')).rejects.toThrow(/append-only/);
    // History listing: newest first, paged with before, labels from the stored timeline.
    await line.save('p1', 0, {version: 1, heading: 'One', clips: [{}, {}]});
    await line.save('p1', 1, {version: 1, heading: 'Two', clips: []});
    await line.save('p1', 2, {weird: true});
    expect((await line.list('p1')).map((r) => [r.revision, r.heading, r.clips, typeof r.createdAt])).toEqual([[3, null, null, 'string'], [2, 'Two', 0, 'string'], [1, 'One', 2, 'string']]);
    expect((await line.list('p1', {before: 3, limit: 1})).map((r) => r.revision)).toEqual([2]);
    expect(await line.list('p9')).toEqual([]);
    expect(await b.edits('timeline').list('p1')).toEqual([]);
    await expect(line.list('../x')).rejects.toMatchObject({statusCode: 400});
    await expect(snap.save('../x', 0, {})).rejects.toMatchObject({statusCode: 400});
    await expect(snap.save('p2', 0, [])).rejects.toMatchObject({statusCode: 400});
  });

  it('stores conversations, summaries and usage per account', async () => {
    const {stores} = await database();
    await stores.accounts.ensure('alice');
    await stores.accounts.ensure('bobby');
    const c = stores.forAccount('alice').conversations();
    for (let i = 0; i < 5; i++) await c.append('p1', {role: 'user', author: 'Studio', text: 'm' + i, meta: {i}});
    expect((await c.recent('p1', 2)).map((m) => m.text)).toEqual(['m3', 'm4']);
    expect((await c.recent('p1', 1))[0].meta).toEqual({i: 4});
    const first = (await c.recent('p1', 5))[0];
    expect((await c.range('p1', first.id, 2)).map((m) => m.text)).toEqual(['m1', 'm2']);
    expect(await c.get('p1', first.id)).toMatchObject({text: 'm0'});
    expect(await stores.forAccount('bobby').conversations().get('p1', first.id)).toBeNull();
    await c.setSummary('p1', 'likes short titles', 5);
    expect(await c.summary('p1')).toMatchObject({text: 'likes short titles', uptoId: 5});
    await expect(c.append('p1', {role: 'tool', author: 'x', text: 'y'})).rejects.toThrow();
    const usage = stores.forAccount('alice').usage();
    const endpoint = {baseUrl: 'https://openrouter.ai/api/v1', model: 'm'};
    await usage.record('p1', 'chat', endpoint, {usage: {prompt_tokens: 10, completion_tokens: 2, cost: 0.5}}, 'ok');
    await usage.record('p1', 'chat', endpoint, undefined, 'failed');
    expect(await usage.summary('p1')).toEqual(expect.arrayContaining([expect.objectContaining({kind: 'chat', calls: 1, input: 10, output: 2, usd: 0.5, failed: 0}),
      expect.objectContaining({calls: 1, input: null, usd: null, incomplete: 1, failed: 1})]));
    expect(await stores.forAccount('bobby').usage().summary('p1')).toEqual([]);
  });

  it('serves a worker only its own account over IPC, without keys', async () => {
    const {stores} = await database();
    await stores.accounts.ensure('alice');
    const parent = new EventEmitter(), child = new EventEmitter();
    const seen = [];
    parent.connected = true;
    parent.send = (msg, cb) => { setImmediate(() => child.emit('message', msg)); cb?.(); };
    child.send = (msg, cb) => { seen.push(msg); setImmediate(() => parent.emit('message', msg)); cb?.(); };
    serveWorkerStores(parent, stores.forAccount('alice'));
    const remote = createWorkerStores(child);
    expect(await remote.edits('timeline').save('p1', 0, {v: 1})).toEqual({revision: 1, data: {v: 1}});
    await expect(remote.edits('timeline').save('p1', 0, {v: 2})).rejects.toMatchObject({statusCode: 409, currentRevision: 1});
    expect((await stores.forAccount('alice').edits('timeline').read('p1')).revision).toBe(1);
    expect((await remote.edits('timeline').list('p1')).map((r) => r.revision)).toEqual([1]);
    await remote.usage().record('p1', 'chat', {baseUrl: 'https://api.openai.com/v1', model: 'x', apiKey: 'sk-secret'},
      {usage: {prompt_tokens: 1}, messages: ['private prompt']}, 'ok');
    expect(JSON.stringify(seen)).not.toMatch(/sk-secret|private prompt/);
    await remote.conversations().append('p1', {role: 'user', author: 'Studio', text: 'hi'});
    expect((await remote.conversations().recent('p1')).map((m) => m.text)).toEqual(['hi']);
    const refused = new Promise((resolve) => child.on('message', (m) => { if (m.id === 99) resolve(m); }));
    child.send({type: 'store', id: 99, store: 'accounts', method: 'get', args: ['bobby']});
    expect(await refused).toMatchObject({ok: false, error: {statusCode: 400}});
  });
});
