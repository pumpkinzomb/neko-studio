-- additive: the server before this one runs on the changed database, so a failed release can go back.
-- What a result changed and how the creator answered it. Raw flags: kinds, directions and counts, never words.
ALTER TABLE pd_traces
 ADD COLUMN subjects jsonb,                 -- [{subject, count}] measured from the two cuts, null: not looked at yet
 ADD COLUMN reactions jsonb;                -- [{what, on, at, seen, ref}] on the result they answer
ALTER TABLE pd_reviews
 ADD COLUMN tone text NOT NULL DEFAULT '',  -- beside the genres: horror and comedy streams are both 'streamer'
 ADD COLUMN engine jsonb;                   -- account row only: ageing rate, reaction share, health check
-- Who saved a revision. 'hand': the creator in the editor. 'before': saved before this was written down.
-- Empty: a tool, whose own ledger line says who it was. A ledger line that failed is therefore never read as a hand edit.
ALTER TABLE edit_revisions ADD COLUMN made text DEFAULT 'before',
 -- The revision the content of a hand edit was made from, when others were saved in between.
 ADD COLUMN base integer;
ALTER TABLE edit_revisions ALTER COLUMN made DROP DEFAULT;
