-- Device fingerprints only. Names, absolute paths and file bytes stay on the device.
CREATE TABLE project_sources (
  account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  project_id text NOT NULL,
  content_id text NOT NULL CHECK (content_id ~ '^local/[0-9a-f]{64}[.][a-z0-9]{2,5}$'),
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, project_id, content_id)
);
