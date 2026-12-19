import {afterEach, describe, expect, it} from 'vitest';
import {createSessionStore, SESSION_ABSOLUTE_MS, SESSION_IDLE_MS} from './session-store.mjs';
import {freshDatabase, testDatabaseUrl} from './test/pg.mjs';

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });
const VAULT = 'ab'.repeat(32);
const HOUR = 3600_000, DAY = 24 * HOUR;

describe.skipIf(!testDatabaseUrl)('session store', () => {
  async function setup() {
    const pg = await freshDatabase();
    cleanup.push(() => pg.drop());
    for (const id of ['alice', 'bobby']) await pg.stores.accounts.ensure(id);
    const clock = {t: Date.parse('2026-12-19T00:00:00Z')};
    return {pg, clock, sessions: createSessionStore(pg.db, {now: () => clock.t})};
  }

  it('stores only a hash, seals the vault key and survives a new store instance', async () => {
    const {pg, clock, sessions} = await setup();
    const {token, session} = await sessions.create('alice', {vaultKey: VAULT, profile: {provider: 'google'}, userAgent: 'Firefox/140 (X11)'});
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const dump = JSON.stringify((await pg.db.query('SELECT * FROM sessions')).rows);
    expect(dump).not.toContain(token);
    expect(dump).not.toContain(VAULT);
    const again = createSessionStore(pg.db, {now: () => clock.t});
    expect(await again.resolve(token)).toMatchObject({id: session.id, accountId: 'alice', vaultKey: VAULT, profile: {provider: 'google'}});
    expect(await again.resolve('0'.repeat(64))).toBeNull();
    expect(await again.resolve('not-a-token')).toBeNull();
  });

  it('slides the idle expiry up to the absolute limit', async () => {
    const {clock, sessions} = await setup();
    const {token} = await sessions.create('alice', {vaultKey: VAULT});
    for (let used = 0; used + 10 * DAY < SESSION_ABSOLUTE_MS; used += 10 * DAY) {
      clock.t += 10 * DAY;
      expect(await sessions.resolve(token)).not.toBeNull();
    }
    clock.t = Date.parse('2026-12-19T00:00:00Z') + SESSION_ABSOLUTE_MS;
    expect(await sessions.resolve(token)).toBeNull();
    const idle = await sessions.create('alice', {vaultKey: VAULT});
    clock.t += SESSION_IDLE_MS + 1;
    expect(await sessions.resolve(idle.token)).toBeNull();
  });

  it('revokes one session or every session of an account', async () => {
    const {sessions} = await setup();
    const a1 = await sessions.create('alice', {vaultKey: VAULT});
    const a2 = await sessions.create('alice', {vaultKey: VAULT});
    const b = await sessions.create('bobby', {vaultKey: VAULT});
    expect(await sessions.activeCount('alice')).toBe(2);
    await sessions.revoke(a1.session.id);
    expect(await sessions.resolve(a1.token)).toBeNull();
    expect(await sessions.resolve(a2.token)).not.toBeNull();
    await sessions.create('alice', {vaultKey: VAULT});
    expect(await sessions.revokeAll('alice')).toBe(2);
    expect(await sessions.activeCount('alice')).toBe(0);
    expect(await sessions.resolve(b.token)).not.toBeNull();
    const csrf = await sessions.oauthCsrf(b.session.id);
    expect(csrf).toMatch(/^[0-9a-f]{64}$/);
    expect(await sessions.oauthCsrf(b.session.id)).toBe(csrf);
  });
});
