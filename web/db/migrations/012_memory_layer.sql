-- Studio's own editing memory: items that form from work and outcomes, whoever the client is.
-- Additive only. Existing approved lessons stay where they are and become strong items.
-- Empty project_id is the account layer, as in pd_skill_sets.
ALTER TABLE pd_reviews
 ADD COLUMN genres text[] NOT NULL DEFAULT '{}',      -- what kind of video this job is, once known
 ADD COLUMN traits jsonb NOT NULL DEFAULT '{}',       -- choices the finished cut kept
 ADD COLUMN digested jsonb NOT NULL DEFAULT '{}',     -- what consolidation already read
 ADD COLUMN forgotten_at timestamptz;                 -- nothing older may form again

ALTER TABLE pd_lessons
 ADD COLUMN origin text NOT NULL DEFAULT 'review',
 ADD COLUMN stance text NOT NULL DEFAULT 'use' CHECK (stance IN ('use','avoid')),
 ADD COLUMN turned boolean NOT NULL DEFAULT false,    -- its edits were taken back: now a caution
 ADD COLUMN genres text[],                            -- null: not looked at yet, {}: any genre
 ADD COLUMN strength real NOT NULL DEFAULT 0,
 ADD COLUMN stats jsonb NOT NULL DEFAULT '{}',        -- shown, used, kept, redone, reversed
 ADD COLUMN sources jsonb NOT NULL DEFAULT '[]',      -- references to evidence, not transcripts
 ADD COLUMN skill text,                               -- the skill that carries it as learned guidance
 ADD COLUMN embeddable boolean NOT NULL DEFAULT false,-- account items: every source allowed semantic search
 ADD COLUMN superseded_by uuid,
 ADD COLUMN valid_to timestamptz,
 ADD COLUMN invalid_reason text,
 ADD COLUMN confirmed_at timestamptz;
ALTER TABLE pd_vectors DROP CONSTRAINT pd_vectors_account_id_project_id_id_fkey;
ALTER TABLE pd_vectors ADD CONSTRAINT pd_vectors_account_id_project_id_id_fkey
 FOREIGN KEY(account_id,project_id,id) REFERENCES pd_lessons ON DELETE CASCADE ON UPDATE CASCADE;

-- What was taught before keeps its text, scope and proof.
UPDATE pd_lessons l SET confirmed_at=created_at,
 genres=(SELECT array_agg(DISTINCT lower(m[1])) FROM regexp_matches(rule,'\[genre:([a-z-]+)\]','gi') m WHERE lower(m[1])<>'all'),
 sources=(CASE WHEN state='candidate' THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('key','taught:'||id,'kind','taught','project',project_id,'at',created_at)) END)
  ||(CASE WHEN evidence ? 'oldAt' THEN jsonb_build_array(jsonb_build_object(
    'key','pair:'||project_id||':'||(evidence->>'version')||':'||(evidence->>'after')||':'||(evidence->>'scene')||':'||(evidence->>'role')||':'||round((evidence->>'oldAt')::numeric*1000),
    'kind','pair','project',project_id,'proof',coalesce(evidence->>'proof','')='render_check','signed',true,
    'scene',evidence->'scene','seconds',evidence->'at','at',created_at)) ELSE '[]'::jsonb END),
 strength=CASE WHEN state='approved' THEN 0.7 WHEN evidence->>'proof'='render_check' THEN 0.6 ELSE 0.33 END;
UPDATE pd_lessons SET valid_to=now(),invalid_reason='corrected',
 superseded_by=(SELECT n.id FROM pd_lessons n WHERE n.account_id=pd_lessons.account_id AND n.replaces=pd_lessons.id LIMIT 1)
 WHERE state='superseded';
-- A picked fix no longer waits for a second approval.
UPDATE pd_lessons SET state='formed' WHERE state='candidate';
ALTER TABLE pd_lessons ALTER COLUMN state SET DEFAULT 'formed';
DROP INDEX pd_shared;
CREATE INDEX pd_shared ON pd_lessons(account_id,scope,channel)
 WHERE state IN ('approved','formed') AND scope IN ('creator','channel');

-- The work ledger: every turn or tool call that was shown memory, used it, changed the cut or left a
-- note, with the acting role and the client. Role records and continuity briefs are read from here.
CREATE TABLE pd_traces (
 id bigserial PRIMARY KEY, account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 project_id text NOT NULL, at timestamptz NOT NULL DEFAULT now(),
 source text NOT NULL, client text NOT NULL DEFAULT '', model text NOT NULL DEFAULT '', tool text NOT NULL DEFAULT '',
 message_id bigint, request text NOT NULL DEFAULT '', genres text[] NOT NULL DEFAULT '{}',
 shown uuid[] NOT NULL DEFAULT '{}', used uuid[] NOT NULL DEFAULT '{}',
 skills jsonb NOT NULL DEFAULT '[]', left_out text[] NOT NULL DEFAULT '{}',
 revision_before integer, revision_after integer, operations text[] NOT NULL DEFAULT '{}',
 role text NOT NULL DEFAULT 'pd', why text NOT NULL DEFAULT '', next text NOT NULL DEFAULT '', rejected jsonb NOT NULL DEFAULT '[]',
 parts jsonb,                                         -- the clips an edit touched, with their state right after it
 outcome text CHECK (outcome IN ('kept','redone','reversed')), judged_revision integer,
 notes jsonb, digested boolean NOT NULL DEFAULT false
);
CREATE INDEX pd_traces_by_project ON pd_traces(account_id,project_id,id);

-- Two items worded differently. Whoever works next may say whether they mean the same.
CREATE TABLE pd_pairs (
 account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 a uuid NOT NULL, b uuid NOT NULL, likeness real NOT NULL,
 asked integer NOT NULL DEFAULT 0, asked_at timestamptz,
 same integer NOT NULL DEFAULT 0, different integer NOT NULL DEFAULT 0, conflict integer NOT NULL DEFAULT 0,
 PRIMARY KEY(account_id,a,b)
);

-- What was done on one job and how it turned out. Looked up as a record, never as a rule.
CREATE TABLE pd_episodes (
 account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, project_id text NOT NULL,
 brief text NOT NULL DEFAULT '', genres text[] NOT NULL DEFAULT '{}',
 status text NOT NULL DEFAULT 'active', record jsonb NOT NULL DEFAULT '{}',
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(account_id,project_id)
);
