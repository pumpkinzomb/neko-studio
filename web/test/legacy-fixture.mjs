// A copy of the pre-PostgreSQL account data layout, built with the same
// SQLite schemas the old stores wrote. Used by the migration test and the
// documented dry run (node web/test/legacy-fixture.mjs <dir>).
import {mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {createConversationStore} from '../conversation-store.mjs';
import {createEditStore} from '../edit-store.mjs';
import {usageStore} from '../pd-usage.mjs';

const TIMELINE = {version: 1, heading: 'Legacy cut', clips: [{id: 'c1', path: 'uploads/a.mp4', startMs: 0, durationMs: 1000, cues: []}]};
const SNAPSHOT = {work: 'work', fields: Object.fromEntries(['captions', 'transitions', 'look', 'links', 'music', 'offset', 'review', 'layout'].map((k) => [k, null]))};

function mcpAuth(dir) {
  const db = new DatabaseSync(path.join(dir, 'mcp-auth.sqlite3'));
  db.exec(`CREATE TABLE grants (id TEXT PRIMARY KEY, client_id TEXT NOT NULL, client_name TEXT NOT NULL, mcp_client_name TEXT, user_agent TEXT,
      scopes TEXT NOT NULL, projects TEXT, resource TEXT NOT NULL, source TEXT NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER,
      last_refresh_at INTEGER, revoked_at INTEGER, revoke_reason TEXT) STRICT;
    CREATE TABLE tokens (hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL, kind TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, rotated_at INTEGER) STRICT;
    CREATE TABLE codes (hash TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER, grant_id TEXT) STRICT;
    PRAGMA user_version = 1;`);
  const add = db.prepare('INSERT INTO grants (id, client_id, client_name, scopes, projects, resource, source, created_at, revoked_at, revoke_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  add.run('a1a1a1a1a1a1a1a1', 'manual', 'Claude Desktop', '["read","edit"]', null, 'https://alice.studio.example/mcp', 'manual', 1766100000000, null, null);
  add.run('b2b2b2b2b2b2b2b2', 'dcr.x.y', 'Codex', '["read"]', '["p1"]', 'https://alice.studio.example/mcp', 'oauth', 1766100001000, 1766100002000, 'user');
  db.prepare('INSERT INTO tokens VALUES (?, ?, ?, ?, ?, ?)').run('f'.repeat(64), 'a1a1a1a1a1a1a1a1', 'access', 1, 9e15, null);
  db.close();
}

/** Returns the account names it created under <home>/.vimax/accounts. */
export function buildLegacyHome(home) {
  const accounts = path.join(home, '.vimax', 'accounts');
  const alice = path.join(accounts, 'alice'), google = path.join(accounts, 'id-0123456789abcdefghijklmnop');
  for (const dir of [alice, google]) mkdirSync(path.join(dir, 'work', '.vimax'), {recursive: true});
  writeFileSync(path.join(alice, 'identity.json'), JSON.stringify({salt: 'x', hash: 'y'}));
  const work = path.join(alice, 'work');
  const edits = createEditStore(work), timeline = createEditStore(work, 'timeline');
  edits.save('p1', 0, SNAPSHOT); edits.save('p1', 1, SNAPSHOT); timeline.save('p1', 0, TIMELINE);
  edits.close(); timeline.close();
  const talk = createConversationStore(work);
  const first = talk.append('p1', {role: 'user', author: 'Studio', text: '제목을 짧게'});
  talk.append('p1', {role: 'assistant', author: 'AI PD', text: '좋아요', meta: {source: 'pd'}});
  talk.append('p2', {role: 'note', author: 'Codex', text: 'decision: keep cut 2', meta: {kind: 'decision'}});
  talk.setSummary('p1', 'prefers short titles', first.id + 1);
  talk.close();
  const usage = usageStore(work);
  usage.record('p1', 'chat', {baseUrl: 'https://openrouter.ai/api/v1', model: 'm'}, {usage: {prompt_tokens: 5, completion_tokens: 1, cost: 0.1}}, 'ok');
  usage.record('p1', 'shot', {baseUrl: 'https://api.openai.com/v1', model: 'gpt-6-luna'}, undefined, 'failed');
  usage.close();
  mcpAuth(alice);
  const other = createConversationStore(path.join(google, 'work'));
  other.append('p9', {role: 'user', author: 'Studio', text: 'hello'});
  other.close();
  return ['alice', 'id-0123456789abcdefghijklmnop'];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  console.log(buildLegacyHome(path.resolve(process.argv[2] ?? 'legacy-fixture')).join('\n'));
}
