// Durable, append-only revision history for per-project edit metadata.
// Local-only backend: the single-user Studio (no account server) and the
// local timeline MCP (timeline-cli.mjs). Accounts use db/stores.mjs.
// One SQLite file at <root>/.vimax/studio.sqlite3. Every save appends a new
// revision; rows are never updated or deleted (enforced by triggers), so a
// failed or rejected save leaves the previous history untouched.
import {closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, realpathSync} from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

// A 5000-clip captioned timeline is ~4 MB of JSON (web/timeline.mjs MAX_CLIPS).
export const EDIT_STORE_MAX_BYTES = 8 * 1024 * 1024;
// Same shape as production project (session) ids in production-projects.mjs.
const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/;
const SCHEMA_VERSION = 2;

export const EDIT_SCOPES = ['timeline', 'snapshot', 'source', 'review', 'design', 'benchmark', 'alternative', 'workflow'];
export function checkPart({scope, expected}) {
  if (!EDIT_SCOPES.includes(scope)) throw invalid('Unknown edit scope');
  if (!Number.isSafeInteger(expected) || expected < 0) throw invalid('The expected revision must be a non-negative integer.');
}
/** `companion`: the second of two saves that belong together was out of date. Nothing was written. */
export const revisionConflict = (currentRevision, companion = false) => Object.assign(new Error('The edit was changed elsewhere. Reload and try again.'),
  {statusCode: 409, code: companion ? 'EDIT_COMPANION_CONFLICT' : 'EDIT_REVISION_CONFLICT', currentRevision});

export function createEditStore(root,scope='snapshot') {
  if(!EDIT_SCOPES.includes(scope))throw Error('Unknown edit scope');
  const db = openDatabase(root);
  const newest = db.prepare('SELECT revision FROM edit_revisions WHERE project_id = ? ORDER BY revision DESC LIMIT 1');
  const latest = db.prepare('SELECT revision, data FROM edit_revisions WHERE project_id = ? ORDER BY revision DESC LIMIT 1');
  const exact = db.prepare('SELECT revision, data, created_at FROM edit_revisions WHERE project_id = ? AND revision = ?');
  const history = db.prepare(`SELECT revision, created_at, decision, json_extract(data, '$.heading') AS heading,
    json_array_length(data, '$.clips') AS clips FROM edit_revisions WHERE project_id = ? AND revision < ? ORDER BY revision DESC LIMIT ?`);
  const insert = db.prepare('INSERT INTO edit_revisions (project_id, revision, data, created_at, decision) VALUES (?, ?, ?, ?, ?)');
  let closed = false;

  const ensureOpen = () => {
    if (closed) throw new Error('The edit store is closed.');
  };

  function append(projectId, parts, by) {
    ensureOpen();
    validateProjectId(projectId);
    const rows = parts.map((part) => {
      checkPart(part);
      return {...part, key: part.scope === 'snapshot' ? projectId : part.scope + ':' + projectId, text: serializeEditData(part.data)};
    });
    db.exec('BEGIN IMMEDIATE');
    try {
      const saved = rows.map(({key, expected, text}, i) => {
        const currentRevision = Number(newest.get(key)?.revision ?? 0);
        if (currentRevision !== expected) throw revisionConflict(currentRevision, i > 0);
        insert.run(key, currentRevision + 1, text, new Date().toISOString(), i ? null : decisionText(by, currentRevision));
        return {revision: currentRevision + 1, data: JSON.parse(text)};
      });
      db.exec('COMMIT');
      return saved;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    version(projectId) {
      ensureOpen();
      validateProjectId(projectId);
      if(scope!=='snapshot')projectId=scope+':'+projectId;
      return Number(newest.get(projectId)?.revision ?? 0);
    },

    read(projectId) {
      ensureOpen();
      validateProjectId(projectId);
      if(scope!=='snapshot')projectId=scope+':'+projectId;
      const row = latest.get(projectId);
      if (!row) return {revision: 0, data: {}};
      return {revision: Number(row.revision), data: JSON.parse(row.data)};
    },

    // One past revision, unchanged. Restoring saves it again as a new revision.
    readRevision(projectId, revision) {
      ensureOpen();
      validateProjectId(projectId);
      if(scope!=='snapshot')projectId=scope+':'+projectId;
      if (!Number.isSafeInteger(revision) || revision < 1) return null;
      const row = exact.get(projectId, revision);
      return row ? {revision: Number(row.revision), data: JSON.parse(row.data), createdAt: row.created_at} : null;
    },

    // Newest first: revision, time and a one-line label. Data stays in readRevision.
    list(projectId, {before = null, limit = 20, evidence = false} = {}) {
      ensureOpen();
      validateProjectId(projectId);
      if(scope!=='snapshot')projectId=scope+':'+projectId;
      return history.all(projectId, ...historyWindow(before, limit)).map(row=>historyRow(row,evidence));
    },

    save(projectId, expectedRevision, data, by) {
      return append(projectId, [{scope, expected: expectedRevision, data}],by)[0];
    },

    /** This save and one in another scope of the same project, or neither. `also` is {scope, revision, data}. */
    saveWith(projectId, expectedRevision, data, also, by) {
      return append(projectId, [{scope, expected: expectedRevision, data}, {scope: also?.scope, expected: also?.revision, data: also?.data}],by)[0];
    },

    close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}

function openDatabase(root) {
  if (typeof root !== 'string' || !root) throw new TypeError('An app root folder is required.');
  const realRoot = realpathSync(path.resolve(root));
  if (!lstatSync(realRoot).isDirectory()) throw unsafe('The app root is not a folder.');

  const stateDir = path.join(realRoot, '.vimax');
  try {
    mkdirSync(stateDir, {mode: 0o700});
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }
  // lstat, not stat: a symlinked .vimax could point the database anywhere.
  if (!lstatSync(stateDir).isDirectory() || realpathSync(stateDir) !== stateDir) {
    throw unsafe('The .vimax folder is not safe.');
  }

  const dbPath = path.join(stateDir, 'studio.sqlite3');
  // O_NOFOLLOW refuses a planted symlink; the file is created private (0600).
  const fd = openSync(dbPath, constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1) throw unsafe('The studio database is not safe.');
  } finally {
    closeSync(fd);
  }

  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = FULL');
    migrate(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

function migrate(db) {
  const {user_version: version} = db.prepare('PRAGMA user_version').get();
  if (version === SCHEMA_VERSION) return;
  if (version > SCHEMA_VERSION) throw new Error('The studio database was written by a newer version.');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS edit_revisions (
        project_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision > 0),
        data TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, revision)
      ) STRICT;
      CREATE TRIGGER IF NOT EXISTS edit_revisions_no_update BEFORE UPDATE ON edit_revisions
        BEGIN SELECT RAISE(ABORT, 'edit history is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS edit_revisions_no_delete BEFORE DELETE ON edit_revisions
        BEGIN SELECT RAISE(ABORT, 'edit history is append-only'); END;
      PRAGMA user_version = ${SCHEMA_VERSION};
    `);
    if(!db.prepare('PRAGMA table_info(edit_revisions)').all().some(c=>c.name==='decision'))
      db.exec('ALTER TABLE edit_revisions ADD COLUMN decision TEXT');
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

/** [before, limit] bounds for a history page: before is exclusive. */
export function historyWindow(before, limit) {
  return [Number.isSafeInteger(before) && before > 0 && before <= 2_147_483_647 ? before : 2_147_483_647,
    Math.max(1, Math.min(100, Number.isSafeInteger(limit) ? limit : 20))];
}

export function decisionText(by,current){
  const d=by?.decision??(by?.hand&&Number.isSafeInteger(by.base)&&by.base>0&&by.base<current?{base:by.base}:null);
  return d?JSON.stringify(d):null;
}
export const historyRow = (row,evidence=false) => ({...(evidence===true&&row.decision?{decision:JSON.parse(row.decision)}:{}),revision: Number(row.revision), createdAt: row.created_at,
  heading: typeof row.heading === 'string' ? row.heading : null, clips: row.clips == null ? null : Number(row.clips)});

export function validateProjectId(projectId) {
  if (typeof projectId !== 'string' || !PROJECT_ID.test(projectId)) throw invalid('Invalid project id.');
}

export function serializeEditData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw invalid('Edit metadata must be a JSON object.');
  }
  const prototype = Object.getPrototypeOf(data);
  if (prototype !== Object.prototype && prototype !== null) throw invalid('Edit metadata must be a JSON object.');
  let text;
  try {
    text = JSON.stringify(data);
  } catch {
    throw invalid('Edit metadata must be JSON serializable.');
  }
  if (Buffer.byteLength(text, 'utf8') > EDIT_STORE_MAX_BYTES) {
    throw Object.assign(new Error('Edit metadata is larger than 1 MB.'), {statusCode: 413, code: 'EDIT_STORE_TOO_LARGE'});
  }
  return text;
}

const invalid = (message) => Object.assign(new Error(message), {statusCode: 400, code: 'EDIT_STORE_INVALID'});
const unsafe = (message) => Object.assign(new Error(message), {statusCode: 409, code: 'EDIT_STORE_UNSAFE'});
