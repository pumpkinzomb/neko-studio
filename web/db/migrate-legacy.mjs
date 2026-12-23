// One-shot import of the per-account SQLite files into PostgreSQL.
//
//   node web/db/migrate-legacy.mjs --home /data --dry-run   # counts only, writes nothing
//   node web/db/migrate-legacy.mjs --home /data             # import, then verify
//   node web/db/migrate-legacy.mjs --home /data --verify    # verify only
//
// Layout read (NEKO_ACCOUNT_HOME): .vimax/accounts/<account>/
//   identity.json            legacy password verifier (only marks the provider)
//   mcp-auth.sqlite3         MCP devices -> imported as revoked (resource moved)
//   work/.vimax/studio.sqlite3         edit + timeline revisions
//   work/.vimax/conversations.sqlite3  AI PD log + summaries
//   work/.vimax/pd-usage.sqlite3       BYOK usage meter
// Run with Studio stopped. Each (account, file) imports in one transaction
// with a legacy_imports marker, so a re-run skips finished files and resumes
// after a failure. Source files are opened read-only and never changed.
import {existsSync, lstatSync, readdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {databaseConfig, migrate, migrationStatus, openDatabase} from './database.mjs';

const ACCOUNT = /^[a-z][a-z0-9-]{2,29}$/;
export const MOVED_REASON = 'resource_moved';

function openSource(file) {
  if (!existsSync(file)) return null;
  const info = lstatSync(file);
  if (!info.isFile()) throw Error('Not a regular file: ' + file);
  return new DatabaseSync(file, {readOnly: true});
}
const tableExists = (src, name) => Boolean(src.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const all = (src, table, sql) => tableExists(src, table) ? src.prepare(sql).all() : [];

/** Reads every legacy row for one account. No database access. */
export function readLegacyAccount(home, account) {
  const dir = path.join(home, '.vimax', 'accounts', account);
  const work = path.join(dir, 'work', '.vimax');
  const read = (file, fn) => {
    const src = openSource(file);
    if (!src) return null;
    try { return fn(src); } finally { src.close(); }
  };
  return {
    account,
    provider: existsSync(path.join(dir, 'identity.json')) ? 'password' : account.startsWith('id-') ? 'google' : 'legacy',
    edits: read(path.join(work, 'studio.sqlite3'), (src) => all(src, 'edit_revisions',
      'SELECT project_id, revision, data, created_at FROM edit_revisions ORDER BY project_id, revision').map((r) => {
      const scope = /^(timeline|source):/.exec(r.project_id)?.[1] ?? 'snapshot';
      return {scope, projectId: scope === 'snapshot' ? r.project_id : r.project_id.slice(scope.length+1),
        revision: Number(r.revision), data: r.data, createdAt: r.created_at};
    })),
    conversations: read(path.join(work, 'conversations.sqlite3'), (src) => ({
      messages: all(src, 'messages', 'SELECT id, project_id, role, author, text, meta, created_at FROM messages ORDER BY id'),
      summaries: all(src, 'summaries', 'SELECT project_id, text, upto_id, updated_at FROM summaries'),
    })),
    usage: read(path.join(work, 'pd-usage.sqlite3'), (src) => all(src, 'calls',
      'SELECT ts, project, kind, provider, model, input, output, cached, usd, basis, outcome FROM calls ORDER BY rowid')),
    grants: read(path.join(dir, 'mcp-auth.sqlite3'), (src) => all(src, 'grants', 'SELECT * FROM grants ORDER BY created_at')),
  };
}

export function listLegacyAccounts(home) {
  const base = path.join(home, '.vimax', 'accounts');
  if (!existsSync(base)) return [];
  return readdirSync(base, {withFileTypes: true}).filter((d) => d.isDirectory() && ACCOUNT.test(d.name)).map((d) => d.name).sort();
}

/** Source row counts, the numbers verify() compares against. */
export function sourceCounts(legacy) {
  return {
    snapshotRevisions: legacy.edits?.filter((e) => e.scope === 'snapshot').length ?? 0,
    sourceRevisions: legacy.edits?.filter((e) => e.scope === 'source').length ?? 0,
    timelineRevisions: legacy.edits?.filter((e) => e.scope === 'timeline').length ?? 0,
    messages: legacy.conversations?.messages.length ?? 0,
    summaries: legacy.conversations?.summaries.length ?? 0,
    usageCalls: legacy.usage?.length ?? 0,
    mcpGrants: legacy.grants?.length ?? 0,
  };
}

export async function databaseCounts(db, account) {
  const one = async (sql) => Number((await db.query(sql, [account])).rows[0].n);
  return {
    snapshotRevisions: await one("SELECT COUNT(*) n FROM edit_revisions WHERE account_id = $1 AND scope = 'snapshot'"),
    sourceRevisions: await one("SELECT COUNT(*) n FROM edit_revisions WHERE account_id = $1 AND scope = 'source'"),
    timelineRevisions: await one("SELECT COUNT(*) n FROM edit_revisions WHERE account_id = $1 AND scope = 'timeline'"),
    messages: await one('SELECT COUNT(*) n FROM conversation_messages WHERE account_id = $1'),
    summaries: await one('SELECT COUNT(*) n FROM conversation_summaries WHERE account_id = $1'),
    usageCalls: await one('SELECT COUNT(*) n FROM usage_calls WHERE account_id = $1'),
    mcpGrants: await one('SELECT COUNT(*) n FROM mcp_grants WHERE account_id = $1'),
  };
}

/** Each step: [source name, present?, rows, async (client) => void]. */
function steps(legacy, now) {
  const {account} = legacy;
  return [
    ['studio.sqlite3', legacy.edits, legacy.edits?.length ?? 0, async (q) => {
      for (const e of legacy.edits) {
        await q.query(`INSERT INTO edit_revisions (account_id, scope, project_id, revision, data, created_at) VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT DO NOTHING`, [account, e.scope, e.projectId, e.revision, e.data, e.createdAt]);
      }
    }],
    ['conversations.sqlite3', legacy.conversations, (legacy.conversations?.messages.length ?? 0) + (legacy.conversations?.summaries.length ?? 0), async (q) => {
      // Message ids are per-account in SQLite and global here; summaries point at the mapped id.
      const ids = new Map();
      for (const m of legacy.conversations.messages) {
        const {rows} = await q.query(`INSERT INTO conversation_messages (account_id, project_id, role, author, text, meta, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [account, m.project_id, m.role, m.author, m.text, m.meta, m.created_at]);
        ids.set(Number(m.id), {id: Number(rows[0].id), project: m.project_id});
      }
      for (const s of legacy.conversations.summaries) {
        let upto = 0;
        for (const [old, mapped] of ids) if (old <= Number(s.upto_id) && mapped.project === s.project_id) upto = Math.max(upto, mapped.id);
        await q.query(`INSERT INTO conversation_summaries (account_id, project_id, text, upto_id, updated_at) VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (account_id, project_id) DO NOTHING`, [account, s.project_id, s.text, upto, s.updated_at]);
      }
    }],
    ['pd-usage.sqlite3', legacy.usage, legacy.usage?.length ?? 0, async (q) => {
      for (const c of legacy.usage) {
        await q.query(`INSERT INTO usage_calls (account_id, ts, project, kind, provider, model, input, output, cached, usd, basis, outcome)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`, [account, Number(c.ts ?? 0), c.project ?? '_scratch', c.kind, c.provider, c.model,
          c.input, c.output, c.cached, c.usd, c.basis, c.outcome]);
      }
    }],
    // Devices are kept for the record but revoked: their resource URL was the
    // per-account host, which no longer exists. Tokens and codes are not copied.
    ['mcp-auth.sqlite3', legacy.grants, legacy.grants?.length ?? 0, async (q) => {
      for (const g of legacy.grants) {
        await q.query(`INSERT INTO mcp_grants (id, account_id, client_id, client_name, mcp_client_name, user_agent, scopes, projects, resource, source,
            created_at, last_used_at, last_refresh_at, revoked_at, revoke_reason)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) ON CONFLICT (id) DO NOTHING`,
        [g.id, account, g.client_id, g.client_name, g.mcp_client_name, g.user_agent, g.scopes, g.projects, g.resource, g.source,
          Number(g.created_at), g.last_used_at, g.last_refresh_at, g.revoked_at ?? now, g.revoke_reason ?? MOVED_REASON]);
      }
    }],
  ];
}

/**
 * {accounts: [{account, provider, sources: {name: 'imported'|'skipped'|'missing'|'would-import'}, source, database, ok}]}
 * dryRun: reads sources and (when the schema exists) which files are already imported. Writes nothing.
 */
export async function migrateLegacy({home, db, dryRun = false, verifyOnly = false, now = Date.now(), log = () => {}}) {
  const report = {home, dryRun, accounts: []};
  const schemaReady = db ? (await migrationStatus(db)).pending.length === 0 : false;
  if (db && !dryRun && !verifyOnly && !schemaReady) await migrate(db);
  for (const account of listLegacyAccounts(home)) {
    const legacy = readLegacyAccount(home, account);
    const entry = {account, provider: legacy.provider, sources: {}, source: sourceCounts(legacy)};
    const done = db && (schemaReady || !dryRun)
      ? new Set((await db.query('SELECT source FROM legacy_imports WHERE account_id = $1', [account]).catch(() => ({rows: []}))).rows.map((r) => r.source))
      : new Set();
    for (const [name, present, rows, run] of steps(legacy, now)) {
      if (!present) { entry.sources[name] = 'missing'; continue; }
      if (done.has(name)) { entry.sources[name] = 'skipped'; continue; }
      if (dryRun || verifyOnly) { entry.sources[name] = verifyOnly ? 'not-imported' : 'would-import'; continue; }
      await db.tx(async (q) => {
        await q.query('INSERT INTO accounts (id, provider) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [account, legacy.provider]);
        await run(q);
        await q.query('INSERT INTO legacy_imports (account_id, source, rows) VALUES ($1, $2, $3)', [account, name, rows]);
      });
      entry.sources[name] = 'imported';
      log(`${account} ${name}: ${rows} rows`);
    }
    if (db && (schemaReady || !dryRun)) {
      entry.database = await databaseCounts(db, account);
      // >=: rows written by Studio after go-live also count for the account.
      // A dry run only shows what is there now; there is nothing to verify yet.
      if (!dryRun) entry.ok = Object.entries(entry.source).every(([k, n]) => entry.database[k] >= n);
    }
    report.accounts.push(entry);
  }
  report.ok = report.accounts.every((a) => a.ok !== false);
  return report;
}

function table(report) {
  const keys = ['sourceRevisions', 'snapshotRevisions', 'timelineRevisions', 'messages', 'summaries', 'usageCalls', 'mcpGrants'];
  const lines = [`${report.dryRun ? 'DRY RUN — nothing written. ' : ''}${report.accounts.length} account(s) under ${report.home}`];
  for (const a of report.accounts) {
    lines.push(`- ${a.account} (${a.provider}) ${Object.entries(a.sources).map(([k, v]) => k.replace('.sqlite3', '') + '=' + v).join(' ')}`);
    lines.push('    ' + keys.map((k) => `${k} ${a.source[k]}${a.database ? '→' + a.database[k] : ''}`).join(', ') + (a.ok === undefined ? '' : a.ok ? '  OK' : '  MISMATCH'));
  }
  if (report.dryRun) lines.push('Counts are source→already in PostgreSQL. Run without --dry-run to import.');
  else lines.push(report.ok ? 'Verification: OK' : 'Verification: MISMATCH (see above)');
  return lines.join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const flag = (name) => args.includes(name);
  const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const home = path.resolve(value('--home') ?? process.env.NEKO_ACCOUNT_HOME ?? '.');
  const config = databaseConfig();
  if (!config && !flag('--dry-run')) throw Error('Set NEKO_DATABASE_URL (dry runs may omit it).');
  const db = config ? openDatabase(config, {max: 2}) : null;
  try {
    const report = await migrateLegacy({home, db, dryRun: flag('--dry-run'), verifyOnly: flag('--verify'), log: (l) => console.error(l)});
    console.log(flag('--json') ? JSON.stringify(report, null, 2) : table(report));
    if (!report.ok) process.exitCode = 1;
  } finally {
    await db?.close();
  }
}
