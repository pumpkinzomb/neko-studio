// Browser sessions in PostgreSQL. The cookie carries a random 256-bit value;
// the database keeps only its SHA-256 hash, so a database read cannot be
// replayed as a cookie. Sessions slide: each use (at most every TOUCH_MS)
// pushes the idle expiry forward, never past the absolute expiry. Revoking
// a row signs that browser out on every server process at once.
import {createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes} from 'node:crypto';
import {summarizeUserAgent} from './mcp-auth-store.mjs';

export const SESSION_IDLE_MS = 14 * 24 * 3600_000;
export const SESSION_ABSOLUTE_MS = 30 * 24 * 3600_000;
const TOUCH_MS = 5 * 60_000;
export const SESSION_TOKEN = /^[0-9a-f]{64}$/;

const hash = (token) => createHash('sha256').update(token).digest('hex');
const sealKey = (token) => Buffer.from(hkdfSync('sha256', Buffer.from(token, 'hex'), 'neko-session', 'vault-v1', 32));

/** The vault key (64 hex) encrypted under the cookie value. */
function seal(token, vaultKey) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', sealKey(token), iv);
  const body = Buffer.concat([cipher.update(vaultKey, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}
function open(token, sealed) {
  const raw = Buffer.from(sealed, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', sealKey(token), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

export function createSessionStore(db, {now = Date.now, idleMs = SESSION_IDLE_MS, absoluteMs = SESSION_ABSOLUTE_MS} = {}) {
  const view = (row, token, vaultKey) => ({
    id: row.id_hash, accountId: row.account_id, vaultKey, profile: row.profile ? JSON.parse(row.profile) : null,
    oauthCsrf: row.oauth_csrf ?? null, createdAt: Number(row.created_at),
    idleExpiresAt: Number(row.idle_expires_at), absoluteExpiresAt: Number(row.absolute_expires_at),
  });
  return {
    maxAgeSeconds: Math.floor(absoluteMs / 1000),
    /** New session for a signed-in account. Returns {token, session}; only the cookie gets `token`. */
    async create(accountId, {vaultKey, profile = null, userAgent} = {}) {
      if (typeof vaultKey !== 'string' || !/^[0-9a-f]{64}$/.test(vaultKey)) throw Error('A vault key is required');
      const token = randomBytes(32).toString('hex');
      const t = now();
      const {rows} = await db.query(`INSERT INTO sessions (id_hash, account_id, created_at, last_seen_at, idle_expires_at, absolute_expires_at,
          user_agent, profile, vault_sealed) VALUES ($1, $2, $3, $3, $4, $5, $6, $7, $8)
        RETURNING id_hash, account_id, created_at, idle_expires_at, absolute_expires_at, profile::text AS profile, oauth_csrf`,
      [hash(token), accountId, t, Math.min(t + idleMs, t + absoluteMs), t + absoluteMs, summarizeUserAgent(userAgent) || null,
        profile ? JSON.stringify(profile) : null, seal(token, vaultKey)]);
      return {token, session: view(rows[0], token, vaultKey)};
    },
    /** The live session for a cookie value, or null. Slides the idle expiry. */
    async resolve(token) {
      if (typeof token !== 'string' || !SESSION_TOKEN.test(token)) return null;
      const id = hash(token);
      const row = (await db.query(`SELECT id_hash, account_id, created_at, last_seen_at, idle_expires_at, absolute_expires_at,
          profile::text AS profile, vault_sealed, oauth_csrf, revoked_at FROM sessions WHERE id_hash = $1`, [id])).rows[0];
      const t = now();
      if (!row || row.revoked_at != null || Number(row.idle_expires_at) <= t || Number(row.absolute_expires_at) <= t) return null;
      let vaultKey;
      try { vaultKey = open(token, row.vault_sealed); } catch { return null; }
      if (t - Number(row.last_seen_at) >= TOUCH_MS) {
        const idle = Math.min(t + idleMs, Number(row.absolute_expires_at));
        await db.query('UPDATE sessions SET last_seen_at = $1, idle_expires_at = $2 WHERE id_hash = $3 AND revoked_at IS NULL', [t, idle, id]);
        row.idle_expires_at = idle;
      }
      return view(row, token, vaultKey);
    },
    async revoke(sessionId, reason = 'logout') {
      const r = await db.query('UPDATE sessions SET revoked_at = $1, revoke_reason = $2 WHERE id_hash = $3 AND revoked_at IS NULL', [now(), reason, sessionId]);
      return r.rowCount > 0;
    },
    /** Signs the account out of every browser. */
    async revokeAll(accountId, reason = 'logout_all') {
      const r = await db.query('UPDATE sessions SET revoked_at = $1, revoke_reason = $2 WHERE account_id = $3 AND revoked_at IS NULL', [now(), reason, accountId]);
      return r.rowCount;
    },
    async activeCount(accountId) {
      const t = now();
      return Number((await db.query(`SELECT COUNT(*) n FROM sessions WHERE account_id = $1 AND revoked_at IS NULL
        AND idle_expires_at > $2 AND absolute_expires_at > $2`, [accountId, t])).rows[0].n);
    },
    /** CSRF token for the OAuth consent form, kept with the session so it survives restarts. */
    async oauthCsrf(sessionId) {
      const fresh = randomBytes(32).toString('hex');
      const {rows} = await db.query('UPDATE sessions SET oauth_csrf = COALESCE(oauth_csrf, $1) WHERE id_hash = $2 RETURNING oauth_csrf', [fresh, sessionId]);
      return rows[0]?.oauth_csrf ?? null;
    },
    /** Deletes rows that can no longer be used. */
    async prune() {
      const t = now();
      await db.query('DELETE FROM sessions WHERE absolute_expires_at < $1 OR idle_expires_at < $1 OR revoked_at < $2', [t, t - 7 * 24 * 3600_000]);
    },
  };
}
