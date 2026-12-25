-- additive: the server before this one runs on the changed database, so a failed release can go back.
-- Whole cuts kept beside the current one, each save append-only like the timeline.
ALTER TABLE edit_revisions DROP CONSTRAINT edit_revisions_scope_check;
ALTER TABLE edit_revisions ADD CONSTRAINT edit_revisions_scope_check
  CHECK (scope IN ('snapshot', 'timeline', 'source', 'review', 'design', 'benchmark', 'alternative'));
-- {revision?, captions}: which saved cut a job shows and how far its captions were checked, without the recipe.
ALTER TABLE render_jobs ADD COLUMN facts JSON;
