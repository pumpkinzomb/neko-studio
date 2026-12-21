CREATE TABLE pd_reviews (
 account_id text REFERENCES accounts(id) ON DELETE CASCADE, project_id text,
 revision integer NOT NULL DEFAULT 0, channel text NOT NULL DEFAULT '',
 paused boolean NOT NULL DEFAULT false, book jsonb,
 PRIMARY KEY(account_id,project_id)
);
CREATE TABLE pd_lessons (
 account_id text, project_id text, id uuid DEFAULT gen_random_uuid(),
 evidence jsonb NOT NULL, rule text NOT NULL, scope text NOT NULL DEFAULT 'project',
 channel text NOT NULL DEFAULT '', state text NOT NULL DEFAULT 'candidate',
 replaces uuid, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(account_id,project_id,id),
 FOREIGN KEY(account_id,project_id) REFERENCES pd_reviews ON DELETE CASCADE
);
-- Project-local rules already have the account/project primary key.
CREATE INDEX pd_shared ON pd_lessons(account_id,scope,channel)
 WHERE state='approved' AND scope IN ('creator','channel');
