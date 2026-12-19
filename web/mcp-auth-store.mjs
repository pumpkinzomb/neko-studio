// Account MCP credentials: one grant ("device") per OAuth authorization or
// manual connection, each with short-lived access tokens and rotating refresh
// tokens. One SQLite file in the account folder, outside the project worker's
// home. Only SHA-256 hashes of tokens and codes are stored.
//
// Rotation: each refresh marks the presented refresh token rotated and issues
// a new pair. Presenting an already-rotated refresh token is treated as theft
// and revokes the whole grant (both access and refresh tokens).
import {createHash, randomBytes} from 'node:crypto';
import {migrateTo, openPrivateDatabase} from './sqlite-file.mjs';

export const MCP_SCOPES = ['read', 'edit', 'render'];
export const GRANTABLE_SCOPES = ['read', 'edit'];
// Per grant type. OAuth clients refresh on their own, so their access tokens
// stay short. Manual tokens are pasted by hand, so they last a week. Both
// refresh tokens rotate and slide: each refresh issues a fresh 30-day token.
// No absolute lifetime cap (owner decision, 2026-12-19).
export const TOKEN_TTL_MS = {
  oauth: {access: 3600_000, refresh: 30 * 24 * 3600_000},
  manual: {access: 7 * 24 * 3600_000, refresh: 30 * 24 * 3600_000},
};
export const CODE_TTL_MS = 5 * 60_000;
export const MAX_ACTIVE_GRANTS = 50;
export const MAX_PROJECTS = 100;
const TOUCH_MS = 60_000;
const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/;
const TOKEN = {access: /^nka_[a-f0-9]{64}$/, refresh: /^nkr_[a-f0-9]{64}$/, code: /^nkc_[a-f0-9]{64}$/};

export const hashSecret = (value) => createHash('sha256').update(value).digest('hex');
const secret = (prefix) => prefix + randomBytes(32).toString('hex');
const invalid = (message) => Object.assign(new Error(message), {statusCode: 400, code: 'MCP_GRANT_INVALID'});
const clean = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** First product tokens of a User-Agent, enough to tell devices apart. */
export function summarizeUserAgent(ua) {
  const text = clean(ua, 300);
  if (!text) return '';
  return text.split(' ').slice(0, 2).join(' ').slice(0, 80);
}

/** Normalizes scopes and an optional project allowlist. Throws 400. */
export function checkAccess({scopes, projects = null}) {
  if (!Array.isArray(scopes) || scopes.some((s) => !MCP_SCOPES.includes(s))) throw invalid('Invalid scopes.');
  const granted = GRANTABLE_SCOPES.filter((s) => scopes.includes(s));
  if (!granted.includes('read')) throw invalid('The read scope is required.');
  if (projects !== null) {
    if (!Array.isArray(projects) || !projects.length || projects.length > MAX_PROJECTS ||
        projects.some((p) => typeof p !== 'string' || !PROJECT_ID.test(p))) throw invalid('Invalid project list.');
    projects = [...new Set(projects)];
  }
  return {scopes: granted, projects};
}

export function createAuthStore(dir, {create = true, now = Date.now} = {}) {
  const db = openPrivateDatabase(dir, 'mcp-auth.sqlite3', {
    create,
    migrate: (conn) => migrateTo(conn, 1, `
      CREATE TABLE IF NOT EXISTS grants (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        client_name TEXT NOT NULL,
        mcp_client_name TEXT,
        user_agent TEXT,
        scopes TEXT NOT NULL,
        projects TEXT,
        resource TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER,
        last_refresh_at INTEGER,
        revoked_at INTEGER,
        revoke_reason TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS tokens (
        hash TEXT PRIMARY KEY,
        grant_id TEXT NOT NULL REFERENCES grants(id),
        kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        rotated_at INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS tokens_by_grant ON tokens(grant_id, kind);
      CREATE TABLE IF NOT EXISTS codes (
        hash TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        grant_id TEXT
      ) STRICT;`),
  });
  if (!db) return null;
  const q = {
    grant: db.prepare('SELECT * FROM grants WHERE id = ?'),
    grants: db.prepare('SELECT * FROM grants ORDER BY created_at DESC'),
    activeCount: db.prepare('SELECT COUNT(*) n FROM grants WHERE revoked_at IS NULL'),
    insertGrant: db.prepare(`INSERT INTO grants (id, client_id, client_name, user_agent, scopes, projects, resource, source, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    insertToken: db.prepare('INSERT INTO tokens (hash, grant_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'),
    token: db.prepare('SELECT * FROM tokens WHERE hash = ?'),
    rotate: db.prepare('UPDATE tokens SET rotated_at = ? WHERE hash = ? AND rotated_at IS NULL'),
    revoke: db.prepare('UPDATE grants SET revoked_at = ?, revoke_reason = ? WHERE id = ? AND revoked_at IS NULL'),
    revokeAll: db.prepare('UPDATE grants SET revoked_at = ?, revoke_reason = ? WHERE revoked_at IS NULL'),
    touch: db.prepare('UPDATE grants SET last_used_at = ? WHERE id = ?'),
    clientInfo: db.prepare('UPDATE grants SET mcp_client_name = ? WHERE id = ?'),
    refreshed: db.prepare('UPDATE grants SET last_refresh_at = ?, user_agent = COALESCE(?, user_agent) WHERE id = ?'),
    expiry: db.prepare(`SELECT kind, MAX(expires_at) expires_at FROM tokens
      WHERE grant_id = ? AND rotated_at IS NULL AND expires_at > ? GROUP BY kind`),
    insertCode: db.prepare('INSERT INTO codes (hash, data, expires_at) VALUES (?, ?, ?)'),
    code: db.prepare('SELECT * FROM codes WHERE hash = ?'),
    useCode: db.prepare('UPDATE codes SET used_at = ? WHERE hash = ? AND used_at IS NULL'),
    codeGrant: db.prepare('UPDATE codes SET grant_id = ? WHERE hash = ?'),
    pruneTokens: db.prepare('DELETE FROM tokens WHERE expires_at < ?'),
    pruneCodes: db.prepare('DELETE FROM codes WHERE expires_at < ?'),
  };
  let closed = false;
  const ensureOpen = () => { if (closed) throw new Error('The MCP credential store is closed.'); };
  const transaction = (work) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  };
  const view = (row) => {
    if (!row) return null;
    const t = now();
    const expiry = Object.fromEntries(q.expiry.all(row.id, t).map((r) => [r.kind, Number(r.expires_at)]));
    const revokedAt = row.revoked_at == null ? null : Number(row.revoked_at);
    return {
      id: row.id, clientId: row.client_id, clientName: row.client_name, mcpClientName: row.mcp_client_name ?? null,
      userAgent: row.user_agent ?? '', scopes: JSON.parse(row.scopes), projects: row.projects ? JSON.parse(row.projects) : null,
      resource: row.resource, source: row.source, createdAt: Number(row.created_at),
      lastUsedAt: row.last_used_at == null ? null : Number(row.last_used_at),
      lastRefreshAt: row.last_refresh_at == null ? null : Number(row.last_refresh_at),
      accessExpiresAt: revokedAt ? null : expiry.access ?? null,
      refreshExpiresAt: revokedAt ? null : expiry.refresh ?? null,
      revokedAt, revokeReason: row.revoke_reason ?? null,
      status: revokedAt ? 'revoked' : (expiry.access || expiry.refresh) ? 'active' : 'expired',
    };
  };
  function issuePair(grantId, source) {
    const ttl = TOKEN_TTL_MS[source];
    if (!ttl) throw Error('Unknown grant type');
    const t = now();
    const access = secret('nka_'), refresh = secret('nkr_');
    q.insertToken.run(hashSecret(access), grantId, 'access', t, t + ttl.access);
    q.insertToken.run(hashSecret(refresh), grantId, 'refresh', t, t + ttl.refresh);
    return {access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: Math.floor(ttl.access / 1000),
      refresh_expires_in: Math.floor(ttl.refresh / 1000)};
  }
  function prune() {
    const t = now();
    q.pruneTokens.run(t);
    q.pruneCodes.run(t - CODE_TTL_MS);
  }

  return {
    /** New grant plus its first token pair. */
    createGrant({clientId, clientName, userAgent, scopes, projects, resource, source}) {
      ensureOpen();
      const access = checkAccess({scopes, projects});
      const name = clean(clientName, 80);
      if (!name || typeof clientId !== 'string' || !clientId || typeof resource !== 'string') throw invalid('Invalid grant.');
      return transaction(() => {
        prune();
        if (Number(q.activeCount.get().n) >= MAX_ACTIVE_GRANTS) {
          throw Object.assign(new Error('Too many connected devices.'), {statusCode: 409, code: 'MCP_GRANT_LIMIT'});
        }
        const id = randomBytes(8).toString('hex');
        const type = source === 'manual' ? 'manual' : 'oauth';
        q.insertGrant.run(id, clientId, name, summarizeUserAgent(userAgent) || null, JSON.stringify(access.scopes),
          access.projects ? JSON.stringify(access.projects) : null, resource, type, now());
        // Issue first so the returned view already carries the new expiries and 'active' status.
        const tokens = issuePair(id, type);
        return {grant: view(q.grant.get(id)), tokens};
      });
    },

    /** Stores an authorization code (hash only) with its request data. */
    createCode(data) {
      ensureOpen();
      const code = secret('nkc_');
      q.insertCode.run(hashSecret(code), JSON.stringify(data), now() + CODE_TTL_MS);
      return code;
    },

    /**
     * Single use. {status:'ok', data, bind(grantId)} or {status:'invalid'|'expired'|'reused'}.
     * A reused code also revokes the grant created from it (RFC 6749 §4.1.2).
     */
    redeemCode(code) {
      ensureOpen();
      if (typeof code !== 'string' || !TOKEN.code.test(code)) return {status: 'invalid'};
      const hash = hashSecret(code);
      return transaction(() => {
        const row = q.code.get(hash);
        if (!row) return {status: 'invalid'};
        if (row.used_at != null) {
          if (row.grant_id) q.revoke.run(now(), 'code_reuse', row.grant_id);
          return {status: 'reused'};
        }
        q.useCode.run(now(), hash);
        if (Number(row.expires_at) <= now()) return {status: 'expired'};
        return {status: 'ok', data: JSON.parse(row.data), bind: (grantId) => q.codeGrant.run(grantId, hash)};
      });
    },

    /** {status:'ok', grant} for a live access token; 'expired' or 'invalid' otherwise. Re-read every request. */
    verifyAccess(token) {
      ensureOpen();
      if (typeof token !== 'string' || !TOKEN.access.test(token)) return {status: 'invalid'};
      const row = q.token.get(hashSecret(token));
      if (!row || row.kind !== 'access') return {status: 'invalid'};
      const grant = q.grant.get(row.grant_id);
      if (!grant || grant.revoked_at != null) return {status: 'invalid'};
      if (Number(row.expires_at) <= now()) return {status: 'expired'};
      const t = now();
      if (grant.last_used_at == null || t - Number(grant.last_used_at) >= TOUCH_MS) {
        q.touch.run(t, grant.id);
        grant.last_used_at = t;
      }
      return {status: 'ok', grant: view(grant)};
    },

    /**
     * Refresh with rotation. Returns {status:'ok', grant, tokens} or
     * {status:'invalid'|'expired'|'reused'|'revoked'|'client_mismatch'}.
     */
    refresh(token, {clientId, userAgent} = {}) {
      ensureOpen();
      if (typeof token !== 'string' || !TOKEN.refresh.test(token)) return {status: 'invalid'};
      const hash = hashSecret(token);
      return transaction(() => {
        const row = q.token.get(hash);
        if (!row || row.kind !== 'refresh') return {status: 'invalid'};
        const grant = q.grant.get(row.grant_id);
        if (!grant) return {status: 'invalid'};
        if (grant.revoked_at != null) return {status: 'revoked'};
        if (clientId !== undefined && clientId !== grant.client_id) return {status: 'client_mismatch'};
        if (row.rotated_at != null) {
          // Someone holds an old refresh token: end the whole device session.
          q.revoke.run(now(), 'refresh_reuse', grant.id);
          return {status: 'reused'};
        }
        if (Number(row.expires_at) <= now()) return {status: 'expired'};
        q.rotate.run(now(), hash);
        q.refreshed.run(now(), summarizeUserAgent(userAgent) || null, grant.id);
        prune();
        const tokens = issuePair(grant.id, grant.source);
        return {status: 'ok', grant: view(q.grant.get(grant.id)), tokens};
      });
    },

    /** RFC 7009: revoking either token ends its grant. Unknown tokens are ignored. */
    revokeToken(token, {clientId} = {}) {
      ensureOpen();
      if (typeof token !== 'string' || !(TOKEN.access.test(token) || TOKEN.refresh.test(token))) return false;
      const row = q.token.get(hashSecret(token));
      if (!row) return false;
      const grant = q.grant.get(row.grant_id);
      if (!grant || (clientId !== undefined && clientId !== grant.client_id)) return false;
      return q.revoke.run(now(), 'client_revoked', grant.id).changes > 0;
    },

    revokeGrant(id, reason = 'user') {
      ensureOpen();
      if (typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id)) return false;
      return q.revoke.run(now(), reason, id).changes > 0;
    },

    revokeAll(reason = 'user') {
      ensureOpen();
      return Number(q.revokeAll.run(now(), reason).changes);
    },

    setClientInfo(id, name) {
      ensureOpen();
      const value = clean(name, 80);
      if (value) q.clientInfo.run(value, id);
    },

    getGrant(id) {
      ensureOpen();
      return view(q.grant.get(id));
    },

    listGrants() {
      ensureOpen();
      return q.grants.all().map(view);
    },

    close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}
