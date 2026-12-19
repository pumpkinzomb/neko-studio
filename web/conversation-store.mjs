// Per-project conversation log plus one rolling summary per project.
// Local-only backend for the single-user Studio; accounts use db/stores.mjs.
// <root>/.vimax/conversations.sqlite3. Both the in-Studio AI PD and MCP
// clients write here; the model only ever sees the summary and recent turns.
import path from 'node:path';
import {migrateTo, openPrivateDatabase} from './sqlite-file.mjs';

const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/;
export const CONVERSATION_ROLES = ['user', 'assistant', 'note', 'system'];
export const CONVERSATION_MAX_TEXT = 8000;
export const CONVERSATION_MAX_SUMMARY = 2000;
const META_MAX = 16_384;

const invalid = (message) => Object.assign(new Error(message), {statusCode: 400, code: 'CONVERSATION_INVALID'});

/** Validates one message. Shared with the PostgreSQL store. */
export function checkMessage({role, author, text, meta}) {
  if (!CONVERSATION_ROLES.includes(role)) throw invalid('Invalid role.');
  if (typeof author !== 'string' || !author.trim() || author.length > 80) throw invalid('Invalid author.');
  if (typeof text !== 'string' || !text.trim() || text.length > CONVERSATION_MAX_TEXT) throw invalid('Invalid message text.');
  const metaText = meta === undefined ? null : JSON.stringify(meta);
  if (metaText && metaText.length > META_MAX) throw invalid('Message metadata is too large.');
  return {role, author: author.trim(), text, metaText};
}

export function createConversationStore(root, {create = true} = {}) {
  const db = openPrivateDatabase(path.join(path.resolve(root), '.vimax'), 'conversations.sqlite3', {
    create,
    migrate: (conn) => migrateTo(conn, 1, `
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT NOT NULL,
        role TEXT NOT NULL,
        author TEXT NOT NULL,
        text TEXT NOT NULL,
        meta TEXT,
        created_at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS messages_by_project ON messages(project_id, id);
      CREATE TABLE IF NOT EXISTS summaries (
        project_id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        upto_id INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;`),
  });
  if (!db) return null;
  const insert = db.prepare('INSERT INTO messages (project_id, role, author, text, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const recentRows = db.prepare('SELECT id, role, author, text, meta, created_at FROM messages WHERE project_id = ? ORDER BY id DESC LIMIT ?');
  const afterRows = db.prepare('SELECT id, role, author, text, meta, created_at FROM messages WHERE project_id = ? AND id > ? ORDER BY id LIMIT ?');
  const byId = db.prepare('SELECT id, role, author, text, meta, created_at FROM messages WHERE project_id = ? AND id = ?');
  const summaryRow = db.prepare('SELECT text, upto_id, updated_at FROM summaries WHERE project_id = ?');
  const upsertSummary = db.prepare(`INSERT INTO summaries (project_id, text, upto_id, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(project_id) DO UPDATE SET text = excluded.text, upto_id = excluded.upto_id, updated_at = excluded.updated_at`);
  const countRow = db.prepare('SELECT COUNT(*) n FROM messages WHERE project_id = ?');
  let closed = false;
  const check = (projectId) => {
    if (closed) throw new Error('The conversation store is closed.');
    if (typeof projectId !== 'string' || !PROJECT_ID.test(projectId)) throw invalid('Invalid project id.');
  };
  const view = (row) => ({
    id: Number(row.id), role: row.role, author: row.author, text: row.text,
    meta: row.meta ? JSON.parse(row.meta) : undefined, createdAt: row.created_at,
  });
  return {
    append(projectId, message) {
      check(projectId);
      const {role, author, text, metaText} = checkMessage(message);
      const createdAt = new Date().toISOString();
      const {lastInsertRowid} = insert.run(projectId, role, author, text, metaText, createdAt);
      return view({id: lastInsertRowid, role, author, text, meta: metaText, created_at: createdAt});
    },
    /** Oldest first. */
    recent(projectId, limit = 20) {
      check(projectId);
      const n = Math.max(1, Math.min(200, Number.isSafeInteger(limit) ? limit : 20));
      return recentRows.all(projectId, n).map(view).reverse();
    },
    /** Messages after `afterId`, oldest first (conversation memory indexing). */
    range(projectId, afterId, limit = 200) {
      check(projectId);
      return afterRows.all(projectId, afterId, Math.min(500, limit)).map(view);
    },
    get(projectId, id) {
      check(projectId);
      const row = Number.isSafeInteger(id) ? byId.get(projectId, id) : undefined;
      return row ? view(row) : null;
    },
    count(projectId) {
      check(projectId);
      return Number(countRow.get(projectId).n);
    },
    summary(projectId) {
      check(projectId);
      const row = summaryRow.get(projectId);
      return row ? {text: row.text, uptoId: Number(row.upto_id), updatedAt: row.updated_at} : {text: '', uptoId: 0, updatedAt: ''};
    },
    setSummary(projectId, text, uptoId) {
      check(projectId);
      if (typeof text !== 'string' || text.length > CONVERSATION_MAX_SUMMARY) throw invalid('Invalid summary.');
      if (!Number.isSafeInteger(uptoId) || uptoId < 0) throw invalid('Invalid summary position.');
      upsertSummary.run(projectId, text, uptoId, new Date().toISOString());
    },
    close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}
