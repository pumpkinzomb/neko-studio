// PostgreSQL connection and versioned migrations for the account server.
// Only the account server (accounts.mjs) connects. Project workers never get
// database credentials; they reach their own account's rows over IPC
// (worker-stores.mjs), so one account's worker cannot read another's data.
import {readFileSync, readdirSync, lstatSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import pg from 'pg';

const MIGRATIONS = fileURLToPath(new URL('./migrations/', import.meta.url));
// Any fixed 64-bit key; only Studio uses this database.
const MIGRATION_LOCK = 4_217_000_001;

/**
 * NEKO_DATABASE_URL, or NEKO_DATABASE_HOST/PORT/USER/NAME plus
 * NEKO_DATABASE_PASSWORD_FILE (a private file, as mounted by ops/compose.vm.yaml).
 * Returns null when no database is configured.
 */
export function databaseConfig(env = process.env) {
  if (env.NEKO_DATABASE_URL) return {connectionString: env.NEKO_DATABASE_URL};
  if (!env.NEKO_DATABASE_HOST) return null;
  let password;
  if (env.NEKO_DATABASE_PASSWORD_FILE) {
    const info = lstatSync(env.NEKO_DATABASE_PASSWORD_FILE);
    if (!info.isFile() || (info.mode & 0o077) !== 0) throw Error('The database password file must be private (chmod 600)');
    password = readFileSync(env.NEKO_DATABASE_PASSWORD_FILE, 'utf8').trim();
  }
  return {host: env.NEKO_DATABASE_HOST, port: Number(env.NEKO_DATABASE_PORT || 5432),
    user: env.NEKO_DATABASE_USER || 'neko', database: env.NEKO_DATABASE_NAME || 'neko_studio', password};
}

/** A small pool: the VM has 4 GB shared with renders. */
export function openDatabase(config, {max = 6} = {}) {
  if (!config) throw Error('PostgreSQL is not configured. Set NEKO_DATABASE_URL (see web/README.md).');
  const pool = new pg.Pool({...config, max, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000,
    application_name: 'neko-studio'});
  pool.on('error', () => { /* A dropped idle client is replaced on the next query. */ });
  return {
    pool,
    query: (text, params) => pool.query(text, params),
    /** Runs `work(client)` in one transaction. */
    async tx(work) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

export function migrationFiles() {
  return readdirSync(MIGRATIONS).filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort()
    .map((file) => ({version: Number(file.slice(0, 3)), name: file, sql: readFileSync(path.join(MIGRATIONS, file), 'utf8')}))
    .map((file) => ({...file, additive: file.sql.startsWith('-- additive:')}));
}

// A server refuses a database whose schema_migrations is ahead of its own files. That is right for a change it
// could damage, and leaves no way back from a failed release. A migration that only adds something the previous
// server never looks at starts with "-- additive:" and is recorded beside it, where an older server does not look.
const RECORD = {false: 'schema_migrations', true: 'schema_additions'};

/**
 * Applies pending migrations in order, each in its own transaction, under an
 * advisory lock so two starting servers never race. Returns applied names.
 * Migrations are forward-only; a database newer than this code is refused, except for additive ones.
 */
export async function migrate(db) {
  const client = await db.pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    for (const table of Object.values(RECORD)) await client.query(`CREATE TABLE IF NOT EXISTS ${table} (
      version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const versions = async (table) => (await client.query(`SELECT version FROM ${table}`)).rows.map((r) => r.version);
    const strict = await versions(RECORD.false), done = new Set([...strict, ...await versions(RECORD.true)]);
    const files = migrationFiles();
    const newest = Math.max(0, ...files.map((f) => f.version));
    if (strict.some((v) => v > newest)) throw Error('The database was migrated by a newer Studio version.');
    const applied = [];
    for (const file of files) {
      if (done.has(file.version)) continue;
      await client.query('BEGIN');
      try {
        await client.query(file.sql);
        await client.query('INSERT INTO ' + RECORD[file.additive] + ' (version, name) VALUES ($1, $2)', [file.version, file.name]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw Object.assign(error, {message: `Migration ${file.name} failed: ${error.message}`});
      }
      applied.push(file.name);
    }
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]).catch(() => {});
    client.release();
  }
}

export async function migrationStatus(db) {
  const done = [];
  for (const table of Object.values(RECORD)) {
    if ((await db.query('SELECT to_regclass($1) AS t', [table])).rows[0].t) done.push(...(await db.query(`SELECT version, name, applied_at FROM ${table}`)).rows);
  }
  done.sort((a, b) => a.version - b.version);
  const applied = new Set(done.map((r) => r.version));
  return {applied: done, pending: migrationFiles().filter((f) => !applied.has(f.version)).map((f) => f.name)};
}

// `node web/db/database.mjs migrate|status`
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const db = openDatabase(databaseConfig());
  try {
    const command = process.argv[2] ?? 'status';
    if (command === 'migrate') console.log(JSON.stringify({applied: await migrate(db)}));
    else if (command === 'status') console.log(JSON.stringify(await migrationStatus(db)));
    else throw Error('Usage: node web/db/database.mjs migrate|status');
  } finally {
    await db.close();
  }
}
