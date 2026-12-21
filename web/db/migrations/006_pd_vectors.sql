-- Keep vectors out of review reads and keyword scans.
ALTER TABLE pd_reviews ADD COLUMN semantic boolean NOT NULL DEFAULT false;
CREATE TABLE pd_vectors (
 account_id text, project_id text, id uuid, model text NOT NULL,
 embedding vector NOT NULL,
 PRIMARY KEY(account_id,project_id,id),
 FOREIGN KEY(account_id,project_id,id) REFERENCES pd_lessons ON DELETE CASCADE
);
