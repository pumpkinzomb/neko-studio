// Opens one private SQLite file inside an existing folder. Same posture as
// edit-store.mjs: no symlinked folder or file, created 0600, single link.
// Stores built on this keep their SQL behind a small repository object so the
// planned PostgreSQL move only replaces the store module, not its callers.
import {closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, realpathSync} from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const unsafe = (message) => Object.assign(new Error(message), {statusCode: 409, code: 'STORE_UNSAFE'});

/**
 * dir: folder that holds the database (created 0700 when `create`).
 * Returns null when `create` is false and the file does not exist yet, so a
 * request for an unknown account never creates anything on disk.
 */
export function openPrivateDatabase(dir, file, {create = true, migrate} = {}) {
  if (typeof dir !== 'string' || !dir) throw new TypeError('A folder is required.');
  const target = path.resolve(dir);
  if (!create && !existsSync(path.join(target, file))) return null;
  if (create) {
    try { mkdirSync(target, {mode: 0o700}); } catch (error) { if (error?.code !== 'EEXIST') throw error; }
  }
  if (!lstatSync(target).isDirectory() || realpathSync(target) !== realpathSync(path.dirname(target)) + path.sep + path.basename(target)) {
    throw unsafe('The store folder is not safe.');
  }
  const dbPath = path.join(target, file);
  const fd = openSync(dbPath, constants.O_RDWR | (create ? constants.O_CREAT : 0) | constants.O_NOFOLLOW, 0o600);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1) throw unsafe('The store file is not safe.');
  } finally {
    closeSync(fd);
  }
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = FULL');
    if (migrate) migrate(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

/** Runs `sql` once when user_version is below `version`. */
export function migrateTo(db, version, sql) {
  const {user_version: current} = db.prepare('PRAGMA user_version').get();
  if (current === version) return;
  if (current > version) throw new Error('The store was written by a newer version.');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(sql + `\nPRAGMA user_version = ${version};`);
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
