-- Source analysis is revisioned independently of the production plan and cut.
ALTER TABLE edit_revisions DROP CONSTRAINT edit_revisions_scope_check;
ALTER TABLE edit_revisions ADD CONSTRAINT edit_revisions_scope_check
  CHECK (scope IN ('snapshot', 'timeline', 'source'));
