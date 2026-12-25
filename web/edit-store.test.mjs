import {link, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {afterEach, describe, expect, it} from 'vitest';
import {createEditStore, EDIT_STORE_MAX_BYTES} from './edit-store.mjs';

const roots = [];
const stores = [];

afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await Promise.all(roots.splice(0).map((root) => rm(root, {recursive: true, force: true})));
});

async function tempRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vimax-edit-store-'));
  roots.push(root);
  return root;
}

function open(root) {
  const store = createEditStore(root);
  stores.push(store);
  return store;
}

function caught(action) {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error('Expected the call to throw.');
}

function historyRows(root) {
  const db = new DatabaseSync(path.join(root, '.vimax/studio.sqlite3'), {readOnly: true});
  try {
    return db.prepare('SELECT project_id, revision, data FROM edit_revisions ORDER BY project_id, revision').all()
      .map((row) => ({project: row.project_id, revision: Number(row.revision), data: JSON.parse(row.data)}));
  } finally {
    db.close();
  }
}

describe('edit store', () => {
  it('reads an absent project as revision 0 and creates a private database', async () => {
    const root = await tempRoot();
    const store = open(root);
    expect(store.read('alpha')).toEqual({revision: 0, data: {}});
    expect(store.version('alpha')).toBe(0);
    expect((await stat(path.join(root, '.vimax'))).mode & 0o777).toBe(0o700);
    expect((await stat(path.join(root, '.vimax/studio.sqlite3'))).mode & 0o777).toBe(0o600);
  });

  it('appends revisions, rejects stale writes with 409 and persists across reopen', async () => {
    const root = await tempRoot();
    const store = open(root);
    expect(store.save('alpha', 0, {cuts: [1]})).toEqual({revision: 1, data: {cuts: [1]}});
    expect(store.save('alpha', 1, {cuts: [1, 2]})).toEqual({revision: 2, data: {cuts: [1, 2]}});
    expect(store.version('alpha')).toBe(2);
    expect(store.save('beta', 0, {title: '편집'})).toEqual({revision: 1, data: {title: '편집'}});

    const conflict = caught(() => store.save('alpha', 1, {cuts: []}));
    expect(conflict.statusCode).toBe(409);
    expect(conflict.code).toBe('EDIT_REVISION_CONFLICT');
    expect(conflict.currentRevision).toBe(2);
    expect(caught(() => store.save('alpha', 5, {})).statusCode).toBe(409);
    expect(caught(() => store.save('gamma', 1, {})).statusCode).toBe(409);

    store.close();
    const reopened = open(root);
    expect(reopened.read('alpha')).toEqual({revision: 2, data: {cuts: [1, 2]}});
    expect(reopened.read('beta')).toEqual({revision: 1, data: {title: '편집'}});
    expect(reopened.read('gamma')).toEqual({revision: 0, data: {}});
    expect(historyRows(root)).toEqual([
      {project: 'alpha', revision: 1, data: {cuts: [1]}},
      {project: 'alpha', revision: 2, data: {cuts: [1, 2]}},
      {project: 'beta', revision: 1, data: {title: '편집'}},
    ]);
  });

  it('lists revisions newest first with labels, paged by before', async () => {
    const root = await tempRoot();
    const store = createEditStore(root, 'timeline');
    stores.push(store);
    store.save('alpha', 0, {version: 1, heading: 'One', clips: [{}]});
    store.save('alpha', 1, {other: 1});
    store.save('alpha', 2, {version: 1, heading: 'Three', clips: [{}, {}, {}]});
    expect(store.list('alpha').map((r) => [r.revision, r.heading, r.clips])).toEqual([[3, 'Three', 3], [2, null, null], [1, 'One', 1]]);
    expect(store.list('alpha', {before: 3, limit: 1}).map((r) => r.revision)).toEqual([2]);
    expect(store.list('alpha', {limit: 999}).length).toBe(3);
    expect(store.list('beta')).toEqual([]);
    expect(createEditStore(root, 'snapshot').list('alpha')).toEqual([]);
    expect(() => store.list('../x')).toThrow();
  });

  it('lets only one of two concurrent writers win the same revision', async () => {
    const root = await tempRoot();
    const first = open(root);
    const second = open(root);
    expect(first.read('alpha').revision).toBe(0);
    expect(second.read('alpha').revision).toBe(0);
    expect(first.save('alpha', 0, {by: 'first'}).revision).toBe(1);
    expect(caught(() => second.save('alpha', 0, {by: 'second'})).statusCode).toBe(409);
    expect(second.read('alpha')).toEqual({revision: 1, data: {by: 'first'}});
  });

  it('keeps history append-only at the database level', async () => {
    const root = await tempRoot();
    open(root).save('alpha', 0, {v: 1});
    const db = new DatabaseSync(path.join(root, '.vimax/studio.sqlite3'));
    try {
      expect(() => db.exec("UPDATE edit_revisions SET data = '{}'")).toThrow(/append-only/);
      expect(() => db.exec('DELETE FROM edit_revisions')).toThrow(/append-only/);
    } finally {
      db.close();
    }
    expect(historyRows(root)).toEqual([{project: 'alpha', revision: 1, data: {v: 1}}]);
  });

  it('rolls back a failed write and stays usable', async () => {
    const root = await tempRoot();
    const store = open(root);
    store.save('alpha', 0, {v: 1});
    const db = new DatabaseSync(path.join(root, '.vimax/studio.sqlite3'));
    db.exec(`CREATE TRIGGER fail_insert BEFORE INSERT ON edit_revisions
      BEGIN SELECT RAISE(ABORT, 'injected failure'); END`);
    expect(() => store.save('alpha', 1, {v: 2})).toThrow(/injected failure/);
    db.exec('DROP TRIGGER fail_insert');
    db.close();
    expect(store.read('alpha')).toEqual({revision: 1, data: {v: 1}});
    expect(store.save('alpha', 1, {v: 2}).revision).toBe(2);
  });

  it('rejects unsafe project ids and non-object or oversized data without writing', async () => {
    const root = await tempRoot();
    const store = open(root);
    for (const id of ['', '../alpha', 'a/b', '.hidden', '-lead', 'a b', 'x'.repeat(97), 7, null]) {
      expect(caught(() => store.read(id)).statusCode).toBe(400);
      expect(caught(() => store.save(id, 0, {})).statusCode).toBe(400);
    }
    const circular = {};
    circular.self = circular;
    for (const data of [null, undefined, [], 'text', 3, new Date(0), new Map(), circular, {n: 1n}]) {
      expect(caught(() => store.save('alpha', 0, data)).statusCode).toBe(400);
    }
    for (const revision of [-1, 1.5, '0', Number.NaN]) {
      expect(caught(() => store.save('alpha', revision, {})).statusCode).toBe(400);
    }
    const tooLarge = caught(() => store.save('alpha', 0, {text: 'x'.repeat(EDIT_STORE_MAX_BYTES)}));
    expect(tooLarge.statusCode).toBe(413);
    const fits = {text: 'x'.repeat(EDIT_STORE_MAX_BYTES - '{"text":""}'.length)};
    expect(store.save('alpha', 0, fits).revision).toBe(1);
    expect(historyRows(root).length).toBe(1);
    expect(store.read('x'.repeat(96)).revision).toBe(0);
  });

  it('refuses a symlinked .vimax folder and leaves its target untouched', async () => {
    const root = await tempRoot();
    const outside = await tempRoot();
    await symlink(outside, path.join(root, '.vimax'));
    expect(caught(() => createEditStore(root)).code).toBe('EDIT_STORE_UNSAFE');
    expect(await readdir(outside)).toEqual([]);
  });

  it('refuses a symlinked or hard-linked database file', async () => {
    const root = await tempRoot();
    const outside = await tempRoot();
    const target = path.join(outside, 'target.sqlite3');
    await writeFile(target, 'keep');
    await mkdir(path.join(root, '.vimax'));
    await symlink(target, path.join(root, '.vimax/studio.sqlite3'));
    expect(() => createEditStore(root)).toThrow();
    expect(await readFile(target, 'utf8')).toBe('keep');
    expect((await lstat(path.join(root, '.vimax/studio.sqlite3'))).isSymbolicLink()).toBe(true);

    await rm(path.join(root, '.vimax/studio.sqlite3'));
    await link(target, path.join(root, '.vimax/studio.sqlite3'));
    expect(caught(() => createEditStore(root)).code).toBe('EDIT_STORE_UNSAFE');
    expect(await readFile(target, 'utf8')).toBe('keep');
  });

  it('leaves existing .vimax contents alone and refuses use after close', async () => {
    const root = await tempRoot();
    await mkdir(path.join(root, '.vimax'), {mode: 0o755});
    await writeFile(path.join(root, '.vimax/sessions.json'), '{"sessions":{}}');
    const store = createEditStore(root);
    store.save('alpha', 0, {v: 1});
    store.close();
    store.close();
    expect(await readFile(path.join(root, '.vimax/sessions.json'), 'utf8')).toBe('{"sessions":{}}');
    expect((await stat(path.join(root, '.vimax'))).mode & 0o777).toBe(0o755);
    expect(() => store.read('alpha')).toThrow(/closed/);
    expect(() => store.save('alpha', 1, {})).toThrow(/closed/);
  });
});
