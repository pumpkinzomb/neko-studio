-- Server-side "brain" state for Studio accounts. Media and project files stay
-- in the account's work folder; everything here is small, transactional text.
-- Times that the application compares in milliseconds stay BIGINT ms (same as
-- the SQLite stores they replace); human-facing times are timestamptz.

CREATE TABLE accounts (
  id TEXT PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9-]{2,29}$'),
  provider TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);

-- Append-only timeline and editor snapshot revisions. `data` is json (not
-- jsonb) so the stored text round-trips byte for byte, as with SQLite.
CREATE TABLE edit_revisions (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('snapshot', 'timeline')),
  project_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  data JSON NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (account_id, scope, project_id, revision)
);
CREATE FUNCTION edit_revisions_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'edit history is append-only';
END $$;
CREATE TRIGGER edit_revisions_no_update BEFORE UPDATE ON edit_revisions
  FOR EACH ROW EXECUTE FUNCTION edit_revisions_append_only();
-- Account deletion (ON DELETE CASCADE) is the only way rows leave.
CREATE TRIGGER edit_revisions_no_delete BEFORE DELETE ON edit_revisions
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION edit_revisions_append_only();

CREATE TABLE conversation_messages (
  id BIGSERIAL PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'note', 'system')),
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  meta JSON,
  created_at TEXT NOT NULL
);
CREATE INDEX conversation_messages_by_project ON conversation_messages (account_id, project_id, id);

CREATE TABLE conversation_summaries (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  text TEXT NOT NULL,
  upto_id BIGINT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (account_id, project_id)
);

CREATE TABLE usage_calls (
  id BIGSERIAL PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  ts BIGINT NOT NULL,
  project TEXT NOT NULL,
  kind TEXT,
  provider TEXT,
  model TEXT,
  input BIGINT,
  output BIGINT,
  cached BIGINT,
  usd DOUBLE PRECISION,
  basis TEXT,
  outcome TEXT
);
CREATE INDEX usage_calls_by_project ON usage_calls (account_id, project, ts);

-- MCP devices. Only SHA-256 hashes of tokens and codes are stored.
CREATE TABLE mcp_grants (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  mcp_client_name TEXT,
  user_agent TEXT,
  scopes JSON NOT NULL,
  projects JSON,
  resource TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  last_used_at BIGINT,
  last_refresh_at BIGINT,
  revoked_at BIGINT,
  revoke_reason TEXT
);
CREATE INDEX mcp_grants_by_account ON mcp_grants (account_id, created_at DESC);
CREATE TABLE mcp_tokens (
  hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES mcp_grants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  rotated_at BIGINT
);
CREATE INDEX mcp_tokens_by_grant ON mcp_tokens (grant_id, kind);
CREATE TABLE mcp_codes (
  hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  data JSON NOT NULL,
  expires_at BIGINT NOT NULL,
  used_at BIGINT,
  grant_id TEXT
);

-- One row per imported legacy file (scripts/migrate-legacy.mjs). Written in
-- the same transaction as the imported rows, so a re-run skips finished work.
CREATE TABLE legacy_imports (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  rows INTEGER NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, source)
);
