// Account-level MCP connections. One SQLite file in the account folder
// (outside the project worker's home, so the worker never sees token hashes).
// Only the SHA-256 of each token is stored; the token is shown once on issue.
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {migrateTo, openPrivateDatabase} from './sqlite-file.mjs';

export const MCP_SCOPES = ['read', 'edit', 'render'];
export const MCP_MAX_CONNECTIONS = 20;
export const MCP_MAX_PROJECTS = 100;
const TOKEN = /^nks_[a-f0-9]{64}$/;
const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/;
// Writes to last_used_at are throttled so a busy client does not write on every call.
const TOUCH_MS = 60_000;

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const invalid = (message) => Object.assign(new Error(message), {statusCode: 400, code: 'MCP_CONNECTION_INVALID'});

/** Validates and normalizes a create request. Throws 400 on bad input. */
export function checkConnectionRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('Invalid request.');
  for (const key of Object.keys(input)) if (!['name', 'scopes', 'projects'].includes(key)) throw invalid('Unknown field.');
  const name = typeof input.name === 'string' ? input.name.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
  if (!name || name.length > 60) throw invalid('Name must be 1-60 characters.');
  const scopes = input.scopes;
  if (!Array.isArray(scopes) || !scopes.length || scopes.some((s) => !MCP_SCOPES.includes(s))) throw invalid('Invalid scopes.');
  const unique = MCP_SCOPES.filter((s) => scopes.includes(s));
  if (!unique.includes('read')) throw invalid('The read scope is required.');
  let projects = input.projects ?? null;
  if (projects !== null) {
    if (!Array.isArray(projects) || !projects.length || projects.length > MCP_MAX_PROJECTS ||
        projects.some((p) => typeof p !== 'string' || !PROJECT_ID.test(p))) throw invalid('Invalid project list.');
    projects = [...new Set(projects)];
  }
  return {name, scopes: unique, projects};
}

export function createConnectionStore(dir, {create = true, now = Date.now} = {}) {
  const db = openPrivateDatabase(dir, 'mcp.sqlite3', {
    create,
    migrate: (conn) => migrateTo(conn, 1, `
      CREATE TABLE IF NOT EXISTS connections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        scopes TEXT NOT NULL,
        projects TEXT,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER,
        revoked_at INTEGER
      ) STRICT;`),
  });
  if (!db) return null;
  const insert = db.prepare('INSERT INTO connections (id, name, token_hash, scopes, projects, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const all = db.prepare('SELECT * FROM connections ORDER BY created_at DESC');
  const activeCount = db.prepare('SELECT COUNT(*) n FROM connections WHERE revoked_at IS NULL');
  const byHash = db.prepare('SELECT * FROM connections WHERE token_hash = ?');
  const byId = db.prepare('SELECT * FROM connections WHERE id = ?');
  const revokeRow = db.prepare('UPDATE connections SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL');
  const touchRow = db.prepare('UPDATE connections SET last_used_at = ? WHERE id = ?');
  let closed = false;
  const ensureOpen = () => { if (closed) throw new Error('The connection store is closed.'); };
  const view = (row) => ({
    id: row.id, name: row.name, scopes: JSON.parse(row.scopes),
    projects: row.projects ? JSON.parse(row.projects) : null,
    createdAt: Number(row.created_at), lastUsedAt: row.last_used_at == null ? null : Number(row.last_used_at),
    revokedAt: row.revoked_at == null ? null : Number(row.revoked_at),
  });
  return {
    issue(input) {
      ensureOpen();
      const {name, scopes, projects} = checkConnectionRequest(input);
      if (Number(activeCount.get().n) >= MCP_MAX_CONNECTIONS) {
        throw Object.assign(new Error('Too many connections.'), {statusCode: 409, code: 'MCP_CONNECTION_LIMIT'});
      }
      const token = 'nks_' + randomBytes(32).toString('hex');
      const id = randomBytes(8).toString('hex');
      insert.run(id, name, hashToken(token), JSON.stringify(scopes), projects ? JSON.stringify(projects) : null, now());
      return {connection: view(byId.get(id)), token};
    },
    list() {
      ensureOpen();
      return all.all().map(view);
    },
    /** Active connection for a presented token, or null. Never accepts revoked rows. */
    verify(token) {
      ensureOpen();
      if (typeof token !== 'string' || !TOKEN.test(token)) return null;
      const hash = hashToken(token);
      const row = byHash.get(hash);
      if (!row || row.revoked_at != null) return null;
      if (!timingSafeEqual(Buffer.from(row.token_hash, 'hex'), Buffer.from(hash, 'hex'))) return null;
      const t = now();
      if (row.last_used_at == null || t - Number(row.last_used_at) >= TOUCH_MS) {
        touchRow.run(t, row.id);
        row.last_used_at = t;
      }
      return view(row);
    },
    /** Re-reads one row; used to recheck revocation right before a write. */
    get(id) {
      ensureOpen();
      const row = typeof id === 'string' ? byId.get(id) : undefined;
      return row ? view(row) : null;
    },
    revoke(id) {
      ensureOpen();
      if (typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id)) return false;
      return revokeRow.run(now(), id).changes > 0;
    },
    close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}
