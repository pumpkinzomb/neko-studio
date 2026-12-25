// PostgreSQL queue of render jobs for the user's own PC. Policy (what a job may
// contain) lives in render-jobs.mjs; this file only keeps the state machine:
//   queued -> claimed -> rendering -> done | failed
//   queued | claimed | rendering -> canceled (browser)
// A claimed job carries a lease. Heartbeats extend it; when it runs out (the PC
// died or was disconnected) the next claim puts the job back in the queue, or
// fails it after MAX_ATTEMPTS.
import {randomBytes} from 'node:crypto';

export const RENDER_LEASE_MS = 120_000;
export const RENDER_ONLINE_MS = 75_000;
export const MAX_OPEN_JOBS = 10;
export const MAX_ATTEMPTS = 3;
export const KEEP_FINISHED = 100;
export const KEEP_FINISHED_MS = 30 * 24 * 3600_000;
export const OPEN_STATUSES = ['queued', 'claimed', 'rendering'];

const ACCOUNT_ID = /^[a-z][a-z0-9-]{2,29}$/;
const JOB_ID = /^[a-f0-9]{16}$/;
const num = (v) => v == null ? null : Number(v);
const parse = (v) => v == null ? null : JSON.parse(v);
const checkAccount = (id) => {
  if (typeof id !== 'string' || !ACCOUNT_ID.test(id)) throw Object.assign(new Error('Invalid account id.'), {statusCode: 400});
  return id;
};
const cols = `id, account_id, project_id, label, status, stage, done, total, claimed_by, attempts, lease_expires_at,
  result::text AS result, error, missing::text AS missing, facts::text AS facts, created_at, updated_at, claimed_at, finished_at`;
const fullCols = cols + ', recipe::text AS recipe, media::text AS media';

/** What the browser sees: no recipe, no server paths. */
function view(row) {
  if (!row) return null;
  return {id: row.id, projectId: row.project_id, label: row.label, ...(row.facts ? JSON.parse(row.facts) : {}), status: row.status, stage: row.stage ?? null,
    done: Number(row.done), total: Number(row.total), device: row.claimed_by ?? null, attempts: Number(row.attempts),
    result: parse(row.result), error: row.error ?? null, missing: parse(row.missing),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at), claimedAt: num(row.claimed_at), finishedAt: num(row.finished_at)};
}
/** What the device holding the job sees, plus the stored media list. */
function full(row) {
  return row ? {...view(row), accountId: row.account_id, recipe: parse(row.recipe), media: parse(row.media)} : null;
}

export function createPgRenderStore(db, {now = Date.now} = {}) {
  async function requeueExpired(q, accountId) {
    const t = now();
    await q.query(`UPDATE render_jobs SET status = 'failed', error = 'device_lost', claimed_by = NULL, lease_expires_at = NULL,
        finished_at = $1, updated_at = $1
      WHERE account_id = $2 AND status IN ('claimed', 'rendering') AND lease_expires_at < $1 AND attempts >= $3`, [t, accountId, MAX_ATTEMPTS]);
    await q.query(`UPDATE render_jobs SET status = 'queued', claimed_by = NULL, lease_expires_at = NULL, stage = NULL, done = 0, updated_at = $1
      WHERE account_id = $2 AND status IN ('claimed', 'rendering') AND lease_expires_at < $1`, [t, accountId]);
  }
  /** The job if `grant` holds it right now, locked for update. */
  async function held(q, grant, id) {
    if (typeof id !== 'string' || !JOB_ID.test(id)) return null;
    const row = (await q.query(`SELECT ${fullCols} FROM render_jobs WHERE id = $1 AND account_id = $2 FOR UPDATE`, [id, grant.accountId])).rows[0];
    return row && row.claimed_by === grant.id ? row : null;
  }
  const lock = (q, accountId) => q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['render-jobs/' + accountId]);

  return {
    /** Adds a queued job. Throws 409 RENDER_JOB_LIMIT when the account has too many open jobs. */
    async create(accountId, {projectId, label, recipe, media, facts = null}) {
      checkAccount(accountId);
      return db.tx(async (q) => {
        await lock(q, accountId);
        const t = now();
        // Keep only recent finished jobs.
        await q.query(`DELETE FROM render_jobs WHERE account_id = $1 AND status NOT IN ('queued', 'claimed', 'rendering') AND (finished_at < $2 OR id IN (
          SELECT id FROM render_jobs WHERE account_id = $1 AND status NOT IN ('queued', 'claimed', 'rendering') ORDER BY created_at DESC OFFSET $3))`,
        [accountId, t - KEEP_FINISHED_MS, KEEP_FINISHED]);
        const open = Number((await q.query(`SELECT COUNT(*) n FROM render_jobs WHERE account_id = $1 AND status IN ('queued', 'claimed', 'rendering')`, [accountId])).rows[0].n);
        if (open >= MAX_OPEN_JOBS) throw Object.assign(new Error('Too many render jobs in progress.'), {statusCode: 409, code: 'RENDER_JOB_LIMIT'});
        const id = randomBytes(8).toString('hex');
        await q.query(`INSERT INTO render_jobs (id, account_id, project_id, label, recipe, media, status, created_at, updated_at, facts)
          VALUES ($1, $2, $3, $4, $5, $6, 'queued', $7, $7, $8)`, [id, accountId, projectId, label, JSON.stringify(recipe), JSON.stringify(media), t, facts && JSON.stringify(facts)]);
        return view((await q.query(`SELECT ${cols} FROM render_jobs WHERE id = $1`, [id])).rows[0]);
      });
    },

    async list(accountId, {projectId = null, limit = 20} = {}) {
      checkAccount(accountId);
      const {rows} = await db.query(`SELECT ${cols} FROM render_jobs WHERE account_id = $1 AND ($2::text IS NULL OR project_id = $2)
        ORDER BY created_at DESC LIMIT $3`, [accountId, projectId, Math.max(1, Math.min(100, limit))]);
      return rows.map(view);
    },

    async get(accountId, id) {
      checkAccount(accountId);
      if (typeof id !== 'string' || !JOB_ID.test(id)) return null;
      return view((await db.query(`SELECT ${cols} FROM render_jobs WHERE id = $1 AND account_id = $2`, [id, accountId])).rows[0]);
    },

    /** Browser cancel. Returns the job (unchanged if already finished) or null. */
    async cancel(accountId, id) {
      checkAccount(accountId);
      if (typeof id !== 'string' || !JOB_ID.test(id)) return null;
      const t = now();
      await db.query(`UPDATE render_jobs SET status = 'canceled', lease_expires_at = NULL, finished_at = $1, updated_at = $1
        WHERE id = $2 AND account_id = $3 AND status IN ('queued', 'claimed', 'rendering')`, [t, id, accountId]);
      return this.get(accountId, id);
    },

    /** Records that a render device is polling. */
    async seen(grant, info = {}) {
      await db.query(`INSERT INTO render_devices (grant_id, account_id, last_seen_at, info) VALUES ($1, $2, $3, $4)
        ON CONFLICT (grant_id) DO UPDATE SET last_seen_at = excluded.last_seen_at, info = excluded.info`,
      [grant.id, grant.accountId, now(), JSON.stringify(info)]);
    },

    /** Connected (not revoked) render devices of the account, most recent first. */
    async devices(accountId) {
      checkAccount(accountId);
      const t = now();
      const {rows} = await db.query(`SELECT d.grant_id, d.last_seen_at, d.info::text AS info, g.client_name, g.mcp_client_name, g.user_agent
        FROM render_devices d JOIN mcp_grants g ON g.id = d.grant_id
        WHERE d.account_id = $1 AND g.revoked_at IS NULL ORDER BY d.last_seen_at DESC LIMIT 20`, [accountId]);
      const busy = new Set((await db.query(`SELECT claimed_by FROM render_jobs WHERE account_id = $1 AND status IN ('claimed', 'rendering') AND lease_expires_at > $2`,
        [accountId, t])).rows.map((r) => r.claimed_by));
      return rows.map((r) => {
        const info = parse(r.info) ?? {};
        return {id: r.grant_id, name: r.mcp_client_name || r.client_name, platform: typeof info.platform === 'string' ? info.platform : '',
          lastSeenAt: Number(r.last_seen_at), online: t - Number(r.last_seen_at) < RENDER_ONLINE_MS, busy: busy.has(r.grant_id)};
      });
    },

    /**
     * Gives the oldest queued job of the grant's account to that grant, or null.
     * A device renders one job at a time, so anything it still held (it restarted) goes back to the queue first.
     */
    async claim(grant) {
      return db.tx(async (q) => {
        await lock(q, grant.accountId);
        const t = now();
        await q.query(`UPDATE render_jobs SET status = 'queued', claimed_by = NULL, lease_expires_at = NULL, stage = NULL, done = 0, updated_at = $1
          WHERE account_id = $2 AND claimed_by = $3 AND status IN ('claimed', 'rendering')`, [t, grant.accountId, grant.id]);
        await requeueExpired(q, grant.accountId);
        const row = (await q.query(`SELECT id FROM render_jobs WHERE account_id = $1 AND status = 'queued' ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`,
          [grant.accountId])).rows[0];
        if (!row) return null;
        await q.query(`UPDATE render_jobs SET status = 'claimed', claimed_by = $1, attempts = attempts + 1, lease_expires_at = $2,
          claimed_at = $3, updated_at = $3, error = NULL, missing = NULL WHERE id = $4`, [grant.id, t + RENDER_LEASE_MS, t, row.id]);
        return full((await q.query(`SELECT ${fullCols} FROM render_jobs WHERE id = $1`, [row.id])).rows[0]);
      });
    },

    /** The full job if `grant` holds it (any status), else null. */
    async held(grant, id) {
      return full(await held(db, grant, id));
    },

    /**
     * Progress and lease renewal. Returns {status} — 'canceled' tells the device to stop — or null
     * when the device no longer holds the job.
     */
    async heartbeat(grant, id, {stage = null, done = 0, total = 0} = {}) {
      return db.tx(async (q) => {
        const row = await held(q, grant, id);
        if (!row) return null;
        if (!['claimed', 'rendering'].includes(row.status)) return {status: row.status};
        const t = now();
        await q.query(`UPDATE render_jobs SET status = 'rendering', stage = $1, done = $2, total = $3, lease_expires_at = $4, updated_at = $5 WHERE id = $6`,
          [stage, done, total, t + RENDER_LEASE_MS, t, id]);
        return {status: 'rendering', leaseMs: RENDER_LEASE_MS};
      });
    },

    /** Marks the job done or failed. {status} after the change, or null when the device does not hold it. */
    async finish(grant, id, outcome) {
      return db.tx(async (q) => {
        const row = await held(q, grant, id);
        if (!row) return null;
        if (!['claimed', 'rendering'].includes(row.status)) return {status: row.status, changed: false};
        const t = now();
        if (outcome.result) {
          await q.query(`UPDATE render_jobs SET status = 'done', result = $1, done = total, stage = NULL, lease_expires_at = NULL, finished_at = $2, updated_at = $2 WHERE id = $3`,
            [JSON.stringify(outcome.result), t, id]);
          return {status: 'done', changed: true};
        }
        await q.query(`UPDATE render_jobs SET status = 'failed', error = $1, missing = $2, lease_expires_at = NULL, finished_at = $3, updated_at = $3 WHERE id = $4`,
          [outcome.error, outcome.missing?.length ? JSON.stringify(outcome.missing) : null, t, id]);
        return {status: 'failed', changed: true};
      });
    },

    async queuedCount(accountId) {
      return Number((await db.query(`SELECT COUNT(*) n FROM render_jobs WHERE account_id = $1 AND status = 'queued'`, [checkAccount(accountId)])).rows[0].n);
    },
  };
}
