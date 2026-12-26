-- additive: the few words a memory is known by on the creator's page. The server before this one never reads them.
-- Written with the sentence at a merge and checked by code like it. '' where there is none: the sentence stands there.
ALTER TABLE pd_memories ADD COLUMN lead text NOT NULL DEFAULT '';
