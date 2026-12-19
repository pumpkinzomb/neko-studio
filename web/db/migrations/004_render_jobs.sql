-- Render jobs for the user's own PC (integrations/neko-studio-renderer). The
-- server keeps the recipe and the queue; the PC pulls a job, renders it and
-- reports metadata only. See docs/local-render-design.ko.md.
CREATE TABLE render_jobs (
  id TEXT PRIMARY KEY CHECK (id ~ '^[a-f0-9]{16}$'),
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  -- {version:1, job} with every media path replaced by its content id.
  recipe JSON NOT NULL,
  -- [{id, source:'server', path, bytes} | {id, source:'device'}]
  media JSON NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'claimed', 'rendering', 'done', 'failed', 'canceled')),
  stage TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  -- The render grant (device) holding the job. Revoking it lets the lease run out.
  claimed_by TEXT REFERENCES mcp_grants(id) ON DELETE SET NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_expires_at BIGINT,
  result JSON,
  error TEXT,
  missing JSON,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  claimed_at BIGINT,
  finished_at BIGINT
);
CREATE INDEX render_jobs_by_account ON render_jobs (account_id, created_at DESC);
CREATE INDEX render_jobs_queued ON render_jobs (account_id, created_at) WHERE status = 'queued';
CREATE INDEX render_jobs_leased ON render_jobs (lease_expires_at) WHERE status IN ('claimed', 'rendering');

-- Last contact of each render device, for "a render PC is online".
CREATE TABLE render_devices (
  grant_id TEXT PRIMARY KEY REFERENCES mcp_grants(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  last_seen_at BIGINT NOT NULL,
  info JSON
);
CREATE INDEX render_devices_by_account ON render_devices (account_id, last_seen_at DESC);
