-- Empty project_id is the account layer. Store only deltas, not built-in recipes.
CREATE TABLE pd_skill_sets (
 account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 project_id text NOT NULL, revision integer NOT NULL DEFAULT 0,
 rules jsonb NOT NULL DEFAULT '{}', history jsonb NOT NULL DEFAULT '[]',
 PRIMARY KEY(account_id,project_id)
);
