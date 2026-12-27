-- additive: older servers never read the workflow scope.
ALTER TABLE edit_revisions DROP CONSTRAINT edit_revisions_scope_check;
ALTER TABLE edit_revisions ADD CONSTRAINT edit_revisions_scope_check
  CHECK (scope IN ('snapshot', 'timeline', 'source', 'review', 'design', 'benchmark', 'alternative', 'workflow'));
-- Decision evidence is committed with the exact revision, independent of memory compaction.
ALTER TABLE edit_revisions ADD COLUMN decision json;
