// Real PostgreSQL for tests. Set NEKO_TEST_DATABASE_URL to a server where the
// user may create databases (CI starts pgvector/pgvector; locally see
// web/README.md). Each call creates a fresh, migrated database and drops it.
import {createHash, randomBytes} from 'node:crypto';
import pg from 'pg';
import {migrate, migrationFiles, openDatabase} from '../db/database.mjs';
import {createPgStores} from '../db/stores.mjs';

export const testDatabaseUrl = process.env.NEKO_TEST_DATABASE_URL || '';
if (!testDatabaseUrl && process.env.CI) throw Error('CI must set NEKO_TEST_DATABASE_URL');

async function admin(work) {
  const client = new pg.Client({connectionString: testDatabaseUrl});
  await client.connect();
  try { return await work(client); } finally { await client.end(); }
}

/** Changes with the text of any migration, also of one that was edited before it was released. */
const SCHEMA = createHash('sha256').update(migrationFiles().map((f) => f.name + f.sql).join('\0')).digest('hex').slice(0, 8);
let swept;
/**
 * Test databases of killed runs whose migrations read differently than now, such as the first 014 without `base`.
 * Nothing records that a migration was edited, so they would stay as they were. Only names made here, only idle ones,
 * and only after an hour, because another checkout may use the same server.
 */
export async function dropOutdated({like = 'neko_test_%', minutes = 60} = {}) {
  return admin(async (c) => {
    const {rows} = await c.query(`SELECT datname AS name FROM pg_database d WHERE datname LIKE $1 AND datname LIKE 'neko\\_test\\_%' AND datname NOT LIKE $2
      AND NOT EXISTS (SELECT 1 FROM pg_stat_activity a WHERE a.datname = d.datname)
      AND (pg_stat_file('base/' || d.oid || '/PG_VERSION')).modification <= now() - $3 * interval '1 minute'`, [like, `neko_test_${SCHEMA}_%`, minutes]);
    for (const {name} of rows) await c.query(`DROP DATABASE IF EXISTS "${name}"`);
    return rows.map((r) => r.name);
  });
}

/** {url, db, stores, drop()} on a new migrated database. */
export async function freshDatabase({migrated = true} = {}) {
  // A server that does not let this user look at file times keeps its leftovers.
  await (swept ??= dropOutdated().catch(() => {}));
  const name = `neko_test_${SCHEMA}_${randomBytes(6).toString('hex')}`;
  await admin((c) => c.query(`CREATE DATABASE ${name}`));
  const url = new URL(testDatabaseUrl);
  url.pathname = '/' + name;
  const db = openDatabase({connectionString: url.href}, {max: 4});
  if (migrated) await migrate(db);
  return {
    url: url.href, db, stores: createPgStores(db),
    async drop() {
      await db.close().catch(() => {});
      await admin((c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
    },
  };
}
