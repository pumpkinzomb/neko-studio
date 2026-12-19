-- Browser sessions. Only a SHA-256 hash of the cookie value is stored. The
-- account vault key is sealed with a key derived from the cookie value, so
-- the database alone cannot open an account's encrypted provider settings.
CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  last_seen_at BIGINT NOT NULL,
  idle_expires_at BIGINT NOT NULL,
  absolute_expires_at BIGINT NOT NULL,
  user_agent TEXT,
  profile JSON,
  vault_sealed TEXT NOT NULL,
  oauth_csrf TEXT,
  revoked_at BIGINT,
  revoke_reason TEXT
);
CREATE INDEX sessions_live_by_account ON sessions (account_id) WHERE revoked_at IS NULL;
