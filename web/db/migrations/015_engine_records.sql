-- additive: records for memory. The server before this one never reads them.
CREATE TABLE pd_views (                       -- what the creator played in the editor
 id bigserial PRIMARY KEY, account_id text NOT NULL, project_id text NOT NULL,
 revision integer NOT NULL, from_ms integer NOT NULL, to_ms integer NOT NULL,  -- output timeline of that revision
 at timestamptz NOT NULL DEFAULT now(), CHECK (from_ms>=0 AND to_ms>from_ms),
 FOREIGN KEY(account_id,project_id) REFERENCES pd_reviews ON DELETE CASCADE);
CREATE INDEX pd_views_by_project ON pd_views(account_id,project_id,revision);
CREATE TABLE pd_shown (                       -- the experience block as it was sent
 trace_id bigint PRIMARY KEY REFERENCES pd_traces(id) ON DELETE CASCADE,
 account_id text NOT NULL, project_id text NOT NULL, block jsonb NOT NULL,
 ids uuid[] NOT NULL DEFAULT '{}');           -- every point, experience and memory it quotes
CREATE INDEX pd_shown_by_account ON pd_shown(account_id);
CREATE TABLE pd_job_ends (                    -- how a job stood at a rendered or latest revision
 account_id text NOT NULL, project_id text NOT NULL, revision integer NOT NULL,
 at timestamptz NOT NULL DEFAULT now(), left_open jsonb NOT NULL,
 PRIMARY KEY(account_id,project_id,revision),
 FOREIGN KEY(account_id,project_id) REFERENCES pd_reviews ON DELETE CASCADE);
