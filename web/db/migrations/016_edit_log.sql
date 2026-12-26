-- additive: one durable record per step of work on a cut. The server before this one never reads it.
-- A step is a run of saves by one maker answering one ask: an agent that answers a request with twelve saves leaves
-- one row, not twelve. Every cut of the run is still in edit_revisions; the row names the range.
-- Facts only: no model writes here. Never trimmed, and it does not go with its project: only with the account.
CREATE TABLE pd_edit_log (
 seq bigserial PRIMARY KEY,
 account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 project_id text NOT NULL,                             -- '' once its video was deleted
 video text NOT NULL,                                  -- the project it was made in, kept for grouping
 revision_before integer NOT NULL DEFAULT 0,           -- the cut before the step
 revision integer NOT NULL,                            -- its latest cut; the step saved revision_before+1 .. revision
 revisions integer NOT NULL DEFAULT 1, base integer,
 at timestamptz NOT NULL, last_at timestamptz NOT NULL,  -- its first and its latest save
 closed_at timestamptz,                                -- nothing is added to it any more; null: it may still grow while it is not idle
 maker text NOT NULL DEFAULT 'tool' CHECK (maker IN ('hand','agent','pd','tool')),  -- 'tool': saved by a tool whose ledger line never arrived
 client text NOT NULL DEFAULT '', model text NOT NULL DEFAULT '', mcp_grant text NOT NULL DEFAULT '',
 kind text NOT NULL DEFAULT 'edit' CHECK (kind IN ('edit','captions','import','restore','hand','switch')),
 tool text NOT NULL DEFAULT '', operations text[] NOT NULL DEFAULT '{}',
 trace_id bigint, message_id bigint,                   -- the ledger line and the creator's chat message, while they exist
 asked text NOT NULL DEFAULT '', why text NOT NULL DEFAULT '',   -- as given, 1,000 and 600 characters
 seen jsonb,                                           -- {revision, clip_id, at_ms, how}: what the creator had in front of them
 answers integer, restored_to integer,                 -- the earlier change this one revises; the revision a restore went back to
 clips text[] NOT NULL DEFAULT '{}', from_ms integer, to_ms integer,   -- where in the cut
 changed jsonb,                                        -- {facts:[{subject, count}], kinds, swapped}: from the cut before the step to its latest
 parts jsonb,                                          -- up to 8 touched clips, values before and after
 snapshot jsonb, delta jsonb,                          -- the edit as the step left it; what moved since the cut before the step
 kindof jsonb,                                         -- {genres, tone, skills, intent, craft, character}: the kind of video it was then
 measure smallint,                                     -- version of the measuring code; null: not measured yet, or grown since
 rendered_at timestamptz,                              -- set when its latest cut was rendered: where the edit landed
 blind boolean NOT NULL DEFAULT false, backfilled boolean NOT NULL DEFAULT false);
CREATE UNIQUE INDEX pd_edit_log_one ON pd_edit_log(account_id,video,revision);
CREATE INDEX pd_edit_log_by_project ON pd_edit_log(account_id,project_id,revision);
CREATE INDEX pd_edit_log_unmeasured ON pd_edit_log(account_id) WHERE measure IS NULL;
-- What was asked, longer than the 300 characters the ledger shows, and the connection a call came over.
ALTER TABLE pd_traces ADD COLUMN asked text NOT NULL DEFAULT '', ADD COLUMN mcp_grant text NOT NULL DEFAULT '';
