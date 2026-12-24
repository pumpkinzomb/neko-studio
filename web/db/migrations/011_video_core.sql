-- Scene designs and blind benchmarks. Kept apart from the cut, its source notes and its reviews.
ALTER TABLE edit_revisions DROP CONSTRAINT edit_revisions_scope_check;
ALTER TABLE edit_revisions ADD CONSTRAINT edit_revisions_scope_check
  CHECK (scope IN ('snapshot', 'timeline', 'source', 'review', 'design', 'benchmark'));
