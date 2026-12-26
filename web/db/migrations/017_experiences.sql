-- additive: what happened, compressed. The server before this one never reads it.
-- Characters and experiences belong to the account: deleting a video leaves them, only the creator removes them.
CREATE TABLE pd_characters (
 account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, project_id text NOT NULL,
 deleted_at timestamptz,                               -- its video was deleted; kept for its craft
 text text NOT NULL,                                   -- five labelled lines, at most 400 characters; '' once removed
 craft uuid NOT NULL, like_project text,
 pinned boolean NOT NULL DEFAULT false, at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(account_id,project_id));
CREATE TABLE pd_experiences (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 project_id text NOT NULL,                             -- '' once its video was deleted
 video text NOT NULL, at timestamptz NOT NULL,
 craft uuid, craft_name text NOT NULL DEFAULT '',      -- the character's first line when it was formed
 stage text NOT NULL DEFAULT '', situation text NOT NULL DEFAULT '', generic boolean NOT NULL DEFAULT false,
 fact text NOT NULL,                                   -- written by code, with the values: the evidence underneath
 gist text NOT NULL DEFAULT '',                        -- written by code, in words and direction only: what is shown
 acts jsonb NOT NULL DEFAULT '[]',                     -- [{subject, n}] measured things and the way they went
 off_text text NOT NULL DEFAULT '',                    -- the reading
 told text NOT NULL DEFAULT '', brought text NOT NULL DEFAULT '',
 reading text NOT NULL DEFAULT 'none' CHECK (reading IN ('creator','told','model','none')),
 looked text NOT NULL DEFAULT 'numbers' CHECK (looked IN ('media','notes','numbers')),
 once boolean NOT NULL DEFAULT false, tally boolean NOT NULL DEFAULT false,
 records jsonb NOT NULL,                               -- the cited records: [{id, revision?, first?, trace?, message?}]
 writer text NOT NULL CHECK (writer IN ('provider','agent','code')), client text NOT NULL DEFAULT '',  -- code: nobody read it, the fact alone
 lang text NOT NULL DEFAULT 'ko',                      -- the creator's language, for the words around the line
 backing text NOT NULL CHECK (backing IN ('hand','words','told','none')),
 state text NOT NULL DEFAULT 'live' CHECK (state IN ('live','unchecked','removed','final')),
 gone jsonb,                                           -- prints of its words, once removed
 created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX pd_experiences_by_account ON pd_experiences(account_id,state,at DESC);
CREATE INDEX pd_experiences_by_video ON pd_experiences(account_id,video);
CREATE TABLE pd_compactions (                 -- finished runs and open claims: a working table
 id bigserial PRIMARY KEY, account_id text NOT NULL, project_id text NOT NULL,
 what text NOT NULL DEFAULT 'compact',        -- 'compact'; a later part adds 'merge'
 status text NOT NULL CHECK (status IN ('claimed','done','failed','dropped')),
 holder text NOT NULL DEFAULT '',             -- 'provider' or the MCP connection
 from_revision integer NOT NULL DEFAULT 0, from_message bigint NOT NULL DEFAULT 0, from_at timestamptz,
 upto_revision integer NOT NULL DEFAULT 0, upto_message bigint NOT NULL DEFAULT 0, upto_at timestamptz,
 note jsonb,                                  -- the prepared invitation, for an agent's claim
 offered_at timestamptz,                      -- when the invitation went out with a brief
 expires_at timestamptz, at timestamptz NOT NULL DEFAULT now(), error text NOT NULL DEFAULT '',
 FOREIGN KEY(account_id,project_id) REFERENCES pd_reviews ON DELETE CASCADE);
CREATE INDEX pd_compactions_by_project ON pd_compactions(account_id,project_id,what,id DESC);
