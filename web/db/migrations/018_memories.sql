-- additive: memories and their links, and a few memory sentences per role. The server before this one never reads them.
ALTER TABLE pd_experiences ADD COLUMN merged_at timestamptz;
CREATE TABLE pd_memories (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 text text NOT NULL,                          -- '' once removed
 acts jsonb NOT NULL DEFAULT '[]',            -- [{subject}] the measured way it stands for, set by code
 history jsonb NOT NULL DEFAULT '[]',         -- [{text, at}] sentences it had before
 pinned boolean NOT NULL DEFAULT false,       -- written by the creator: no writer changes it
 stale boolean NOT NULL DEFAULT false,        -- something it rested on was removed: held back until written again
 writer text NOT NULL DEFAULT 'provider' CHECK (writer IN ('provider','agent','creator')),
 lang text NOT NULL DEFAULT 'ko',
 except_of uuid, settled boolean NOT NULL DEFAULT false,
 settled_by text NOT NULL DEFAULT '' CHECK (settled_by IN ('','creator','told')),
 state text NOT NULL DEFAULT 'live' CHECK (state IN ('live','joined','replaced','removed','ended')),
 into_id uuid, changed_at timestamptz, gone jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX pd_memories_by_account ON pd_memories(account_id,state);
CREATE TABLE pd_memory_links (
 id bigserial PRIMARY KEY, account_id text NOT NULL,
 experience_id uuid NOT NULL REFERENCES pd_experiences(id) ON DELETE CASCADE,
 memory_id uuid NOT NULL REFERENCES pd_memories(id) ON DELETE CASCADE,
 side text NOT NULL CHECK (side IN ('for','against','before','unclear')),
 by_code boolean NOT NULL DEFAULT false,      -- the side came from comparing measured ways
 final boolean NOT NULL DEFAULT false,        -- its video was deleted: the side never changes again
 made_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz, reason text NOT NULL DEFAULT '');
CREATE UNIQUE INDEX pd_memory_links_one ON pd_memory_links(experience_id) WHERE ended_at IS NULL;
CREATE INDEX pd_memory_links_by_memory ON pd_memory_links(memory_id) WHERE ended_at IS NULL;
CREATE TABLE pd_pages (
 account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 role text NOT NULL,                          -- the role the work under it was done in
 lines jsonb NOT NULL DEFAULT '[]',           -- [{memory, crafts:[uuid], text, from}]
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(account_id,role));
