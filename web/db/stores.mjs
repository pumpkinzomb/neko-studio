import {notifyWrites} from '../history-stream.mjs';
// PostgreSQL implementations of the Studio stores. Each mirrors the
// interface of the SQLite store it replaces (edit-store.mjs,
// conversation-store.mjs, pd-usage.mjs, mcp-auth-store.mjs) with async
// methods, and is always bound to one account.
import {randomBytes} from 'node:crypto';
import {CONVERSATION_MAX_SUMMARY, CONVERSATION_ROLES, checkMessage} from '../conversation-store.mjs';
import {decisionText,checkPart, EDIT_SCOPES, historyRow, historyWindow, revisionConflict, serializeEditData, validateProjectId} from '../edit-store.mjs';
import {measure, projectKey} from '../pd-usage.mjs';
import {createSkills} from './pd-skills.mjs';
import {createPdMemory} from './pd-memory.mjs';
import {closeSteps, logSave, STEP_IDLE} from './edit-log.mjs';
import {createPgKnowledgeStore} from './knowledge-store.mjs';
import {createPgRenderStore} from './render-store.mjs';
import {CODE_TTL_MS, MAX_ACTIVE_GRANTS, TOKEN_TTL_MS, connectionScopes, hashSecret, summarizeUserAgent} from '../mcp-auth-store.mjs';

const ACCOUNT_ID = /^[a-z][a-z0-9-]{2,29}$/;
const invalid = (message, code = 'STORE_INVALID') => Object.assign(new Error(message), {statusCode: 400, code});
const num = (v) => v == null ? null : Number(v);
const checkAccount = (id) => { if (typeof id !== 'string' || !ACCOUNT_ID.test(id)) throw invalid('Invalid account id.'); return id; };

// ---------------------------------------------------------------- accounts

export function createAccountStore(db) {
  const clean = (v, n) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n) : '';
  return {
    /** Creates or refreshes the account row at sign-in. Display fields only; never used for access. */
    async upsert(id, {provider = 'google', email = '', displayName = ''} = {}) {
      checkAccount(id);
      await db.query(`INSERT INTO accounts (id, provider, email, display_name, last_login_at) VALUES ($1, $2, $3, $4, now())
        ON CONFLICT (id) DO UPDATE SET email = CASE WHEN excluded.email <> '' THEN excluded.email ELSE accounts.email END,
          display_name = CASE WHEN excluded.display_name <> '' THEN excluded.display_name ELSE accounts.display_name END,
          last_login_at = now()`, [id, clean(provider, 20) || 'google', clean(email, 120), clean(displayName, 80)]);
    },
    async ensure(id, provider = 'legacy') {
      checkAccount(id);
      await db.query('INSERT INTO accounts (id, provider) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [id, provider]);
    },
    async get(id) {
      if (typeof id !== 'string' || !ACCOUNT_ID.test(id)) return null;
      const row = (await db.query('SELECT id, provider, email, display_name FROM accounts WHERE id = $1', [id])).rows[0];
      return row ? {id: row.id, provider: row.provider, email: row.email, displayName: row.display_name} : null;
    },
  };
}

// ---------------------------------------------------------------- edit revisions

export function createPgEditStore(db, accountId, scope = 'snapshot', onTimeline, onSheet) {
  checkAccount(accountId);
  if (!EDIT_SCOPES.includes(scope)) throw Error('Unknown edit scope');
  const key = [accountId, scope];
  /** hand: the creator saved this in the editor. Tools leave it out; their ledger line says who it was. */
  async function append(projectId, parts, {hand = false, base, decision} = {}) {
    validateProjectId(projectId);
    for (const part of parts) checkPart(part);
    const texts = parts.map((part) => serializeEditData(part.data));
    const saved = await db.tx(async (client) => {
      // Always in the same order, so two pairs never wait for each other.
      for (const lock of parts.map((part) => 'edits/' + accountId + '/' + part.scope + '/' + projectId).sort()) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lock]);
      const done = [];
      for (const [i, part] of parts.entries()) {
        const row = (await client.query(`SELECT MAX(revision) AS revision FROM edit_revisions
          WHERE account_id = $1 AND scope = $2 AND project_id = $3`, [accountId, part.scope, projectId])).rows[0];
        const currentRevision = row.revision ?? 0, at = new Date().toISOString();
        if (currentRevision !== part.expected) throw revisionConflict(currentRevision, i > 0);
        await client.query('INSERT INTO edit_revisions (account_id, scope, project_id, revision, data, created_at, made, base, decision) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
          [accountId, part.scope, projectId, currentRevision + 1, texts[i], at, hand && !i ? 'hand' : null, hand && !i && base < currentRevision ? base : null,i?null:decisionText({hand,base,decision},currentRevision)]);
        // The record of this change is saved with it or not at all (edit-log.mjs).
        if (part.scope === 'timeline') await logSave(client, accountId, projectId, {revision: currentRevision + 1, base: hand && !i && base < currentRevision ? base : null, at, hand: hand && !i, alone: parts.length === 1});
        done.push({revision: currentRevision + 1, data: JSON.parse(texts[i])});
      }
      return done[0];
    });
    // Notify only after COMMIT. Losing the transport must not turn a saved edit into a failed write.
    if(scope==='timeline'&&saved.revision){
      try{onTimeline?.(accountId,projectId,saved.revision)}catch{/* reconnect reads the latest version */}
    }
    // The idea sheet is shown in Studio while an agent writes it: tell the open card.
    if(scope==='design'&&saved.revision){
      try{onSheet?.(accountId,projectId)}catch{/* the card reads again on focus */}
    }
    return saved;
  }
  return {
    async version(projectId) {
      validateProjectId(projectId);
      const {rows}=await db.query('SELECT revision FROM edit_revisions WHERE account_id=$1 AND scope=$2 AND project_id=$3 ORDER BY revision DESC LIMIT 1',[...key,projectId]);
      return rows[0]?.revision??0;
    },
    async read(projectId) {
      validateProjectId(projectId);
      const row = (await db.query(`SELECT revision, data::text AS data FROM edit_revisions
        WHERE account_id = $1 AND scope = $2 AND project_id = $3 ORDER BY revision DESC LIMIT 1`, [...key, projectId])).rows[0];
      return row ? {revision: row.revision, data: JSON.parse(row.data)} : {revision: 0, data: {}};
    },
    async readRevision(projectId, revision) {
      validateProjectId(projectId);
      if (!Number.isSafeInteger(revision) || revision < 1) return null;
      const row = (await db.query(`SELECT revision, data::text AS data, created_at FROM edit_revisions
        WHERE account_id = $1 AND scope = $2 AND project_id = $3 AND revision = $4`, [...key, projectId, revision])).rows[0];
      return row ? {revision: row.revision, data: JSON.parse(row.data), createdAt: row.created_at} : null;
    },
    async list(projectId, {before = null, limit = 20, evidence = false} = {}) {
      validateProjectId(projectId);
      const [below, n] = historyWindow(before, limit);
      const {rows} = await db.query(`SELECT revision, created_at, decision::text AS decision, data->>'heading' AS heading,
          CASE WHEN json_typeof(data->'clips') = 'array' THEN json_array_length(data->'clips') END AS clips
        FROM edit_revisions WHERE account_id = $1 AND scope = $2 AND project_id = $3 AND revision < $4
        ORDER BY revision DESC LIMIT $5`, [...key, projectId, below, n]);
      // The durable edit log can identify a historical restore even after
      // its short-lived trace has been compacted. Keep this out of normal
      // timeline history and blind reads.
      if(evidence===true&&scope==='timeline'&&rows.length){
        const log=await db.query(`SELECT revision, restored_to, asked, why, operations, kind, maker
          FROM pd_edit_log WHERE account_id=$1 AND project_id=$2 AND revision=ANY($3::int[]) AND NOT blind`,
          [accountId,projectId,rows.map(r=>r.revision)]);
        const steps=new Map(log.rows.map(step=>[step.revision,step]));
        for(const row of rows){
          const step=steps.get(row.revision);
          if(!step)continue;
          row.decision=JSON.stringify({actor:step.maker,request:step.asked,why:step.why,
            operation:step.operations?.join(' · '),restoredFrom:step.restored_to,...JSON.parse(row.decision||'{}')});
        }
      }
      return rows.map(row=>historyRow(row,evidence));
    },
    save: (projectId, expectedRevision, data, by) => append(projectId, [{scope, expected: expectedRevision, data}], by),
    /** This save and one in another scope of the same project, or neither. `also` is {scope, revision, data}. */
    saveWith: (projectId, expectedRevision, data, also, by) => append(projectId, [{scope, expected: expectedRevision, data}, {scope: also?.scope, expected: also?.revision, data: also?.data}],by),
    close() {},
  };
}

// ---------------------------------------------------------------- conversations

export function createPgConversationStore(db, accountId) {
  checkAccount(accountId);
  const view = (row) => ({id: Number(row.id), role: row.role, author: row.author, text: row.text,
    meta: row.meta ? JSON.parse(row.meta) : undefined, createdAt: row.created_at});
  const cols = 'id, role, author, text, meta::text AS meta, created_at';
  return {
    async append(projectId, message) {
      validateProjectId(projectId);
      const {role, author, text, metaText} = checkMessage(message);
      const createdAt = new Date().toISOString();
      const {rows} = await db.query(`INSERT INTO conversation_messages (account_id, project_id, role, author, text, meta, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [accountId, projectId, role, author, text, metaText, createdAt]);
      return view({id: rows[0].id, role, author, text, meta: metaText, created_at: createdAt});
    },
    /** Oldest first. */
    async recent(projectId, limit = 20) {
      validateProjectId(projectId);
      const n = Math.max(1, Math.min(200, Number.isSafeInteger(limit) ? limit : 20));
      const {rows} = await db.query(`SELECT ${cols} FROM conversation_messages WHERE account_id = $1 AND project_id = $2
        ORDER BY id DESC LIMIT $3`, [accountId, projectId, n]);
      return rows.map(view).reverse();
    },
    /** Messages with id <= uptoId, oldest first, for memory indexing. */
    async range(projectId, afterId, limit = 200) {
      validateProjectId(projectId);
      const {rows} = await db.query(`SELECT ${cols} FROM conversation_messages WHERE account_id = $1 AND project_id = $2 AND id > $3
        ORDER BY id LIMIT $4`, [accountId, projectId, afterId, Math.min(500, limit)]);
      return rows.map(view);
    },
    async get(projectId, id) {
      validateProjectId(projectId);
      if (!Number.isSafeInteger(id)) return null;
      const row = (await db.query(`SELECT ${cols} FROM conversation_messages WHERE account_id = $1 AND project_id = $2 AND id = $3`,
        [accountId, projectId, id])).rows[0];
      return row ? view(row) : null;
    },
    async count(projectId) {
      validateProjectId(projectId);
      return Number((await db.query('SELECT COUNT(*) n FROM conversation_messages WHERE account_id = $1 AND project_id = $2', [accountId, projectId])).rows[0].n);
    },
    async summary(projectId) {
      validateProjectId(projectId);
      const row = (await db.query('SELECT text, upto_id, updated_at FROM conversation_summaries WHERE account_id = $1 AND project_id = $2',
        [accountId, projectId])).rows[0];
      return row ? {text: row.text, uptoId: Number(row.upto_id), updatedAt: row.updated_at} : {text: '', uptoId: 0, updatedAt: ''};
    },
    async setSummary(projectId, text, uptoId) {
      validateProjectId(projectId);
      if (typeof text !== 'string' || text.length > CONVERSATION_MAX_SUMMARY) throw invalid('Invalid summary.', 'CONVERSATION_INVALID');
      if (!Number.isSafeInteger(uptoId) || uptoId < 0) throw invalid('Invalid summary position.', 'CONVERSATION_INVALID');
      await db.query(`INSERT INTO conversation_summaries (account_id, project_id, text, upto_id, updated_at) VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (account_id, project_id) DO UPDATE SET text = excluded.text, upto_id = excluded.upto_id, updated_at = excluded.updated_at`,
      [accountId, projectId, text, uptoId, new Date().toISOString()]);
    },
    close() {},
  };
}
export {CONVERSATION_ROLES};

// ---------------------------------------------------------------- usage

export function createPgUsageStore(db, accountId) {
  checkAccount(accountId);
  return {
    async record(project, kind, endpoint, payload, outcome) {
      const m = measure(endpoint, payload);
      await db.query(`INSERT INTO usage_calls (account_id, ts, project, kind, provider, model, input, output, cached, usd, basis, outcome)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [accountId, Date.now(), projectKey(project), kind, m.provider, m.model, m.input, m.output, m.cached, m.usd, m.basis, outcome]);
    },
    async summary(project) {
      const {rows} = await db.query(`SELECT kind, provider, model, basis, COUNT(*) calls,
        SUM(input) input, SUM(output) output, SUM(cached) cached, SUM(usd) usd,
        COUNT(*) FILTER (WHERE input IS NULL OR output IS NULL) incomplete, COUNT(*) FILTER (WHERE outcome IS DISTINCT FROM 'ok') failed
        FROM usage_calls WHERE account_id = $1 AND project = $2 GROUP BY kind, provider, model, basis ORDER BY MAX(ts) DESC`,
      [accountId, projectKey(project)]);
      return rows.map((r) => ({kind: r.kind, provider: r.provider, model: r.model, basis: r.basis, calls: Number(r.calls),
        input: num(r.input), output: num(r.output), cached: num(r.cached), usd: num(r.usd), incomplete: Number(r.incomplete), failed: Number(r.failed)}));
    },
    close() {},
  };
}

// ---------------------------------------------------------------- MCP grants

const TOUCH_MS = 60_000;
const TOKEN = {access: /^nka_[a-f0-9]{64}$/, refresh: /^nkr_[a-f0-9]{64}$/, code: /^nkc_[a-f0-9]{64}$/};
const secret = (prefix) => prefix + randomBytes(32).toString('hex');
const cleanName = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/**
 * One store for every account. Tokens and codes identify their account, so
 * an MCP request never needs the account from the URL. Management calls
 * (list, revoke, create manual) take the signed-in account explicitly.
 */
export function createPgAuthStore(db, {now = Date.now} = {}) {
  async function view(q, row) {
    if (!row) return null;
    const t = now();
    const expiry = Object.fromEntries((await q.query(`SELECT kind, MAX(expires_at) expires_at FROM mcp_tokens
      WHERE grant_id = $1 AND rotated_at IS NULL AND expires_at > $2 GROUP BY kind`, [row.id, t])).rows.map((r) => [r.kind, Number(r.expires_at)]));
    const revokedAt = num(row.revoked_at);
    return {
      id: row.id, accountId: row.account_id, clientId: row.client_id, clientName: row.client_name, mcpClientName: row.mcp_client_name ?? null,
      userAgent: row.user_agent ?? '', scopes: connectionScopes(JSON.parse(row.scopes)),
      resource: row.resource, source: row.source, createdAt: Number(row.created_at),
      lastUsedAt: num(row.last_used_at), lastRefreshAt: num(row.last_refresh_at),
      accessExpiresAt: revokedAt ? null : expiry.access ?? null,
      refreshExpiresAt: revokedAt ? null : expiry.refresh ?? null,
      revokedAt, revokeReason: row.revoke_reason ?? null,
      status: revokedAt ? 'revoked' : (expiry.access || expiry.refresh) ? 'active' : 'expired',
    };
  }
  // mcp_grants.projects is an unused column: dropping it would block a rollback to the previous release.
  const grantCols = 'id, account_id, client_id, client_name, mcp_client_name, user_agent, scopes::text AS scopes, resource, source, created_at, last_used_at, last_refresh_at, revoked_at, revoke_reason';
  const grantRow = async (q, id, lock = false) => (await q.query(`SELECT ${grantCols} FROM mcp_grants WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0];
  const revoke = (q, id, reason) => q.query('UPDATE mcp_grants SET revoked_at = $1, revoke_reason = $2 WHERE id = $3 AND revoked_at IS NULL', [now(), reason, id]);
  async function issuePair(q, grantId, source) {
    const ttl = TOKEN_TTL_MS[source];
    if (!ttl) throw Error('Unknown grant type');
    const t = now();
    const access = secret('nka_'), refresh = secret('nkr_');
    await q.query('INSERT INTO mcp_tokens (hash, grant_id, kind, created_at, expires_at) VALUES ($1, $2, $3, $4, $5), ($6, $2, $7, $4, $8)',
      [hashSecret(access), grantId, 'access', t, t + ttl.access, hashSecret(refresh), 'refresh', t + ttl.refresh]);
    return {access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: Math.floor(ttl.access / 1000),
      refresh_expires_in: Math.floor(ttl.refresh / 1000)};
  }
  async function prune(q) {
    const t = now();
    await q.query('DELETE FROM mcp_tokens WHERE expires_at < $1', [t]);
    await q.query('DELETE FROM mcp_codes WHERE expires_at < $1', [t - CODE_TTL_MS]);
  }

  return {
    async createGrant({accountId, clientId, clientName, userAgent, scopes, resource, source}) {
      checkAccount(accountId);
      const granted = connectionScopes(scopes);
      const name = cleanName(clientName, 80);
      if (!name || typeof clientId !== 'string' || !clientId || typeof resource !== 'string') throw invalid('Invalid grant.', 'MCP_GRANT_INVALID');
      return db.tx(async (q) => {
        await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['mcp-grants/' + accountId]);
        await prune(q);
        const active = Number((await q.query('SELECT COUNT(*) n FROM mcp_grants WHERE account_id = $1 AND revoked_at IS NULL', [accountId])).rows[0].n);
        if (active >= MAX_ACTIVE_GRANTS) throw Object.assign(new Error('Too many connected devices.'), {statusCode: 409, code: 'MCP_GRANT_LIMIT'});
        const id = randomBytes(8).toString('hex');
        const type = source === 'manual' ? 'manual' : 'oauth';
        await q.query(`INSERT INTO mcp_grants (id, account_id, client_id, client_name, user_agent, scopes, resource, source, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [id, accountId, clientId, name, summarizeUserAgent(userAgent) || null,
          JSON.stringify(granted), resource, type, now()]);
        const tokens = await issuePair(q, id, type);
        return {grant: await view(q, await grantRow(q, id)), tokens};
      });
    },

    async createCode(accountId, data) {
      checkAccount(accountId);
      const code = secret('nkc_');
      await db.query('INSERT INTO mcp_codes (hash, account_id, data, expires_at) VALUES ($1, $2, $3, $4)',
        [hashSecret(code), accountId, JSON.stringify(data), now() + CODE_TTL_MS]);
      return code;
    },

    /** Single use. {status:'ok', accountId, data, bind(grantId)} or {status:'invalid'|'expired'|'reused'}. */
    async redeemCode(code) {
      if (typeof code !== 'string' || !TOKEN.code.test(code)) return {status: 'invalid'};
      const hash = hashSecret(code);
      return db.tx(async (q) => {
        const row = (await q.query('SELECT account_id, data::text AS data, expires_at, used_at, grant_id FROM mcp_codes WHERE hash = $1 FOR UPDATE', [hash])).rows[0];
        if (!row) return {status: 'invalid'};
        if (row.used_at != null) {
          if (row.grant_id) await revoke(q, row.grant_id, 'code_reuse');
          return {status: 'reused'};
        }
        await q.query('UPDATE mcp_codes SET used_at = $1 WHERE hash = $2', [now(), hash]);
        if (Number(row.expires_at) <= now()) return {status: 'expired'};
        return {status: 'ok', accountId: row.account_id, data: JSON.parse(row.data),
          bind: (grantId) => db.query('UPDATE mcp_codes SET grant_id = $1 WHERE hash = $2', [grantId, hash])};
      });
    },

    /** {status:'ok', grant} for a live access token (grant.accountId says whose); 'expired' or 'invalid' otherwise. */
    async verifyAccess(token) {
      if (typeof token !== 'string' || !TOKEN.access.test(token)) return {status: 'invalid'};
      const row = (await db.query('SELECT grant_id, kind, expires_at FROM mcp_tokens WHERE hash = $1', [hashSecret(token)])).rows[0];
      if (!row || row.kind !== 'access') return {status: 'invalid'};
      const grant = await grantRow(db, row.grant_id);
      if (!grant || grant.revoked_at != null) return {status: 'invalid'};
      if (Number(row.expires_at) <= now()) return {status: 'expired'};
      const t = now();
      if (grant.last_used_at == null || t - Number(grant.last_used_at) >= TOUCH_MS) {
        await db.query('UPDATE mcp_grants SET last_used_at = $1 WHERE id = $2', [t, grant.id]);
        grant.last_used_at = t;
      }
      return {status: 'ok', grant: await view(db, grant)};
    },

    async refresh(token, {clientId, userAgent} = {}) {
      if (typeof token !== 'string' || !TOKEN.refresh.test(token)) return {status: 'invalid'};
      const hash = hashSecret(token);
      return db.tx(async (q) => {
        const row = (await q.query('SELECT grant_id, kind, expires_at, rotated_at FROM mcp_tokens WHERE hash = $1 FOR UPDATE', [hash])).rows[0];
        if (!row || row.kind !== 'refresh') return {status: 'invalid'};
        const grant = await grantRow(q, row.grant_id, true);
        if (!grant) return {status: 'invalid'};
        if (grant.revoked_at != null) return {status: 'revoked'};
        if (clientId !== undefined && clientId !== grant.client_id) return {status: 'client_mismatch'};
        if (row.rotated_at != null) {
          await revoke(q, grant.id, 'refresh_reuse');
          return {status: 'reused'};
        }
        if (Number(row.expires_at) <= now()) return {status: 'expired'};
        await q.query('UPDATE mcp_tokens SET rotated_at = $1 WHERE hash = $2 AND rotated_at IS NULL', [now(), hash]);
        await q.query('UPDATE mcp_grants SET last_refresh_at = $1, user_agent = COALESCE($2, user_agent) WHERE id = $3',
          [now(), summarizeUserAgent(userAgent) || null, grant.id]);
        await prune(q);
        const tokens = await issuePair(q, grant.id, grant.source);
        return {status: 'ok', grant: await view(q, await grantRow(q, grant.id)), tokens};
      });
    },

    async revokeToken(token, {clientId} = {}) {
      if (typeof token !== 'string' || !(TOKEN.access.test(token) || TOKEN.refresh.test(token))) return false;
      const row = (await db.query('SELECT grant_id FROM mcp_tokens WHERE hash = $1', [hashSecret(token)])).rows[0];
      if (!row) return false;
      const grant = await grantRow(db, row.grant_id);
      if (!grant || (clientId !== undefined && clientId !== grant.client_id)) return false;
      return (await revoke(db, grant.id, 'client_revoked')).rowCount > 0;
    },

    async revokeGrant(accountId, id, reason = 'user') {
      if (typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id)) return false;
      const r = await db.query('UPDATE mcp_grants SET revoked_at = $1, revoke_reason = $2 WHERE id = $3 AND account_id = $4 AND revoked_at IS NULL',
        [now(), reason, id, checkAccount(accountId)]);
      return r.rowCount > 0;
    },

    async revokeAll(accountId, reason = 'user') {
      const r = await db.query('UPDATE mcp_grants SET revoked_at = $1, revoke_reason = $2 WHERE account_id = $3 AND revoked_at IS NULL',
        [now(), reason, checkAccount(accountId)]);
      return r.rowCount;
    },

    /** Revokes live grants bound to any other MCP resource URL (the Studio origin moved). */
    async revokeForeignResources(resource, reason = 'resource_moved') {
      const r = await db.query('UPDATE mcp_grants SET revoked_at = $1, revoke_reason = $2 WHERE revoked_at IS NULL AND resource <> $3', [now(), reason, resource]);
      return r.rowCount;
    },

    async setClientInfo(id, name) {
      const value = cleanName(name, 80);
      if (value) await db.query('UPDATE mcp_grants SET mcp_client_name = $1 WHERE id = $2', [value, id]);
    },

    async getGrant(id) {
      return view(db, await grantRow(db, id));
    },

    async listGrants(accountId) {
      const {rows} = await db.query(`SELECT ${grantCols} FROM mcp_grants WHERE account_id = $1 ORDER BY created_at DESC`, [checkAccount(accountId)]);
      return Promise.all(rows.map((row) => view(db, row)));
    },
    close() {},
  };
}

// ---------------------------------------------------------------- facade

/** A step is looked at a moment after each save, for what was closed by it, and once more when it has gone idle. */
const MEASURE_AFTER_MS = 1500;
/** All stores over one database. `forAccount(id)` is what tools and workers use. */
export function createPgStores(db, {now = Date.now,onTimeline:tell,onSources,onSheet,onHistory} = {}) {
  // What a step did is measured once it is over: closed by whoever came next, or idle. Comparing two cuts never
  // takes the turn of the reply to a save. The sweep measures whatever a stop leaves behind.
  const quiet = new Map();
  const onTimeline = (accountId, projectId, revision) => {
    const key = accountId + '\n' + projectId;
    clearTimeout(quiet.get(key));
    const look = (again) => setTimeout(() => {
      void createPdMemory(db, accountId).measure(projectId).catch(() => {});
      if (again) quiet.set(key, look(false)); else quiet.delete(key);
    }, again ? MEASURE_AFTER_MS : STEP_IDLE * 60_000 + 1000).unref();
    quiet.set(key, look(true));
    tell?.(accountId, projectId, revision);
  };
  const accounts = createAccountStore(db);
  const auth = createPgAuthStore(db, {now});
  const renders = createPgRenderStore(db, {now});
  const finish = renders.finish;
  // A finished render says the cut was good enough to export: one of the natural moments to look back.
  renders.finish = async (grant, id, outcome) => {
    const result = await finish(grant, id, outcome);
    if (result?.changed && result.status === 'done') void (async () => {
      const job = (await db.query("SELECT account_id, project_id, facts::jsonb->>'revision' AS revision FROM render_jobs WHERE id = $1", [id])).rows[0];
      // A render ends the step that was open, and says where the edit landed.
      if (job) await closeSteps(db, job.account_id, job.project_id);
      if (job?.revision) await db.query('UPDATE pd_edit_log SET rendered_at = now() WHERE account_id = $1 AND video = $2 AND revision_before < $3 AND revision >= $3', [job.account_id, job.project_id, Number(job.revision)]);
      if (job) await createPdMemory(db, job.account_id).consolidate(job.project_id);
    })().catch(() => {});
    return result;
  };
  return {
    db, accounts, auth, renders,
    forAccount(accountId) {
      checkAccount(accountId);
      const tellHistory=onHistory&&((id)=>onHistory(accountId,id));
      return {
        accountId,
        edits: (scope = 'snapshot') => notifyWrites(createPgEditStore(db, accountId, scope,onTimeline,onSheet),['save','saveWith'],tellHistory),
        conversations: () => notifyWrites(createPgConversationStore(db, accountId),['append'],tellHistory),
        usage: () => createPgUsageStore(db, accountId),
        sources: {
          async list(projectId) {
            validateProjectId(projectId);
            const {rows}=await db.query('SELECT content_id FROM project_sources WHERE account_id=$1 AND project_id=$2 ORDER BY linked_at,content_id',[accountId,projectId]);
            return rows.map(row=>row.content_id);
          },
          async register(projectId,contentId) {
            validateProjectId(projectId);
            const ids=Array.isArray(contentId)?contentId:[contentId];
            const {rowCount}=await db.query('INSERT INTO project_sources(account_id,project_id,content_id) SELECT $1,$2,unnest($3::text[]) ON CONFLICT DO NOTHING',[accountId,projectId,ids]);
            if(rowCount){
              try{onSources?.(accountId,projectId)}catch{/* A reconnect reads the committed list. */}
            }
            return rowCount>0;
          }
        },
        skills: () => createSkills(db,accountId),
        pdMemory: () => notifyWrites(createPdMemory(db, accountId),['trace','rendered'],tellHistory),
        knowledge: () => createPgKnowledgeStore(db, accountId),
      };
    },
  };
}
