import {afterEach, describe, expect, it} from 'vitest';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createEditStore} from '../edit-store.mjs';
import {migrateLegacy} from './migrate-legacy.mjs';
import {buildLegacyHome} from '../test/legacy-fixture.mjs';
import {freshDatabase, testDatabaseUrl} from '../test/pg.mjs';

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });
const digest = async (file) => createHash('sha256').update(await readFile(file)).digest('hex');

describe.skipIf(!testDatabaseUrl)('legacy SQLite import', () => {
  it('dry-runs without writing, imports once, resumes idempotently and verifies counts', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'studio-legacy-'));
    cleanup.push(() => rm(home, {recursive: true, force: true}));
    buildLegacyHome(home);
    // Kept cuts and review notes live in the same file under their own names, and must not arrive as snapshots.
    const work = path.join(home, '.vimax/accounts/alice/work');
    for (const scope of ['review', 'alternative']) {
      const store = createEditStore(work, scope);
      store.save('p1', 0, {scope});
      store.close();
    }
    const source = path.join(home, '.vimax/accounts/alice/work/.vimax/studio.sqlite3');
    const before = await digest(source);
    const pg = await freshDatabase({migrated: false});
    cleanup.push(() => pg.drop());

    const dry = await migrateLegacy({home, db: pg.db, dryRun: true});
    expect(dry.accounts.map((a) => a.account)).toEqual(['alice', 'id-0123456789abcdefghijklmnop']);
    expect(dry.accounts[0].sources).toEqual({'studio.sqlite3': 'would-import', 'conversations.sqlite3': 'would-import', 'pd-usage.sqlite3': 'would-import', 'mcp-auth.sqlite3': 'would-import'});
    expect(dry.accounts[0].source).toEqual({snapshotRevisions: 2, sourceRevisions: 0, timelineRevisions: 1, reviewRevisions: 1, designRevisions: 0, benchmarkRevisions: 0, alternativeRevisions: 1, workflowRevisions: 0, messages: 3, summaries: 1, usageCalls: 2, mcpGrants: 2});
    expect(dry.accounts[1].provider).toBe('google');
    expect(dry.ok).toBe(true);
    expect((await pg.db.query("SELECT to_regclass('accounts') t")).rows[0].t).toBeNull();

    const run = await migrateLegacy({home, db: pg.db});
    expect(run.ok).toBe(true);
    expect(run.accounts[0].database).toEqual(run.accounts[0].source);
    expect(run.accounts[1].sources).toMatchObject({'conversations.sqlite3': 'imported', 'studio.sqlite3': 'missing'});

    const again = await migrateLegacy({home, db: pg.db});
    expect(Object.values(again.accounts[0].sources)).toEqual(['skipped', 'skipped', 'skipped', 'skipped']);
    expect(again.accounts[0].database).toEqual(run.accounts[0].database);
    expect(await digest(source)).toBe(before);

    const alice = pg.stores.forAccount('alice');
    expect((await alice.edits('timeline').read('p1'))).toMatchObject({revision: 1, data: {heading: 'Legacy cut'}});
    expect((await alice.edits('snapshot').read('p1')).revision).toBe(2);
    expect(await alice.edits('alternative').read('p1')).toMatchObject({revision: 1, data: {scope: 'alternative'}});
    expect((await alice.edits('review').read('p1')).data).toEqual({scope: 'review'});
    const recent = await alice.conversations().recent('p1');
    expect(recent.map((m) => m.text)).toEqual(['제목을 짧게', '좋아요']);
    expect((await alice.conversations().summary('p1')).uptoId).toBe(recent[1].id);
    expect(await alice.usage().summary('p1')).toHaveLength(2);
    const devices = await pg.stores.auth.listGrants('alice');
    expect(devices.map((d) => [d.clientName, d.status, d.revokeReason])).toEqual([['Codex', 'revoked', 'user'], ['Claude Desktop', 'revoked', 'resource_moved']]);
    expect((await pg.db.query('SELECT COUNT(*) n FROM mcp_tokens')).rows[0].n).toBe('0');
  });
});
