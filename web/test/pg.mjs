// Real PostgreSQL for tests. Set NEKO_TEST_DATABASE_URL to a server where the
// user may create databases (CI starts pgvector/pgvector; locally see
// web/README.md). Each call creates a fresh, migrated database and drops it.
import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {migrate, openDatabase} from '../db/database.mjs';
import {createPgStores} from '../db/stores.mjs';

export const testDatabaseUrl = process.env.NEKO_TEST_DATABASE_URL || '';
if (!testDatabaseUrl && process.env.CI) throw Error('CI must set NEKO_TEST_DATABASE_URL');

async function admin(work) {
  const client = new pg.Client({connectionString: testDatabaseUrl});
  await client.connect();
  try { return await work(client); } finally { await client.end(); }
}

/** {url, db, stores, drop()} on a new migrated database. */
export async function freshDatabase({migrated = true} = {}) {
  const name = 'neko_test_' + randomBytes(6).toString('hex');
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
