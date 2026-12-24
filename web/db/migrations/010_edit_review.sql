-- Edit alternatives, render checks and viewer notes. Revisioned apart from the cut they describe.
ALTER TABLE edit_revisions DROP CONSTRAINT edit_revisions_scope_check;
ALTER TABLE edit_revisions ADD CONSTRAINT edit_revisions_scope_check
  CHECK (scope IN ('snapshot', 'timeline', 'source', 'review'));
