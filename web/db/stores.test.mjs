import {afterEach, describe, expect, it} from 'vitest';
import {EventEmitter} from 'node:events';
import {migrate, migrationFiles, migrationStatus} from './database.mjs';
import {dropOutdated, freshDatabase, testDatabaseUrl} from '../test/pg.mjs';
import pg from 'pg';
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

  it('clears test databases that ran a migration as it read before, and no others', async () => {
    const current = await database(), name = 'neko_test_sweep' + process.pid, other = 'neko_sweep' + process.pid;
    const c = new pg.Client({connectionString: testDatabaseUrl});
    await c.connect();
    try {
      for (const x of [name, other]) await c.query('CREATE DATABASE ' + x);
      const there = async (x) => (await c.query('SELECT 1 FROM pg_database WHERE datname=$1', [x])).rowCount;
      expect(await dropOutdated({like: name})).toEqual([]); // younger than an hour: another checkout may be about to use it
      expect(await dropOutdated({like: name, minutes: 0})).toEqual([name]);
      expect(await dropOutdated({like: other, minutes: 0})).toEqual([]);
      expect([await there(name), await there(other)]).toEqual([0, 1]);
      expect(await dropOutdated({like: new URL(current.url).pathname.slice(1), minutes: 0})).toEqual([]);
    } finally {
      for (const x of [name, other]) await c.query('DROP DATABASE IF EXISTS ' + x);
      await c.end();
    }
  });
  it('lets the previous server start again after a migration that only added something', async () => {
    const {db} = await database();
    const versions = async (table) => (await db.query(`SELECT version FROM ${table} ORDER BY version`)).rows.map((r) => r.version);
    // An older server compares schema_migrations with its own newest file, 012, and knows no other table.
    expect(Math.max(...await versions('schema_migrations'))).toBe(12);
    expect(await versions('schema_additions')).toEqual([13,14,15,16,17,18,19,20]);
    expect((await migrationStatus(db)).applied.map((r) => r.version)).toEqual(migrationFiles().map((f) => f.version));
    // Back and forward again changes nothing, also where 013 was recorded the old way.
    expect(await migrate(db)).toEqual([]);
    await db.query('INSERT INTO schema_migrations (version, name) SELECT version, name FROM schema_additions');
    await db.query('DROP TABLE schema_additions');
    expect(await migrate(db)).toEqual([]);
    // A change an older server could damage is still refused.
    await db.query("INSERT INTO schema_migrations (version, name) VALUES (999, '999_later.sql')");
    await expect(migrate(db)).rejects.toThrow(/newer Studio version/);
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

  it('announces a saved idea sheet once it is committed, apart from the timeline', async () => {
    const {stores, db} = await database();
    await stores.accounts.ensure('alice');
    const sheet = [], timeline = [];
    const {createPgEditStore} = await import('./stores.mjs');
    const edits = scope => createPgEditStore(db, 'alice', scope, (a, p, r) => timeline.push([a, p, r]), (a, p) => sheet.push([a, p]));
    await edits('design').save('p1', 0, {beats: []});
    expect(sheet).toEqual([['alice', 'p1']]);
    expect(timeline).toEqual([]);
    await expect(edits('design').save('p1', 0, {beats: []})).rejects.toThrow();
    expect(sheet).toHaveLength(1);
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

  it('saves an edit with its companion together, or neither of them', async () => {
    const {stores} = await database();
    await stores.accounts.ensure('alice');
    const edits = (scope) => stores.forAccount('alice').edits(scope);
    await edits('timeline').save('p', 0, {v: 1});
    await edits('review').save('p', 0, {r: 1});
    expect(await edits('timeline').saveWith('p', 1, {v: 2}, {scope: 'review', revision: 1, data: {r: 2}}))
      .toMatchObject({revision: 2, data: {v: 2}});
    // The companion moved on: the edit itself must not be written either.
    await expect(edits('timeline').saveWith('p', 2, {v: 3}, {scope: 'review', revision: 1, data: {r: 3}}))
      .rejects.toMatchObject({statusCode: 409, code: 'EDIT_COMPANION_CONFLICT', currentRevision: 2});
    await expect(edits('timeline').saveWith('p', 1, {v: 3}, {scope: 'review', revision: 2, data: {r: 3}}))
      .rejects.toMatchObject({statusCode: 409, currentRevision: 2});
    expect(await edits('timeline').read('p')).toMatchObject({revision: 2, data: {v: 2}});
    expect(await edits('review').read('p')).toMatchObject({revision: 2, data: {r: 2}});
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
