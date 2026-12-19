-- Project knowledge: text extracted from uploaded files and from the project
-- conversation, split into chunks. Embeddings come from the account's own
-- embedding endpoint (BYOK), so their model and size vary: the column has no
-- fixed dimension and every search filters on (model, dims) first.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE knowledge_documents (
  id BIGSERIAL PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('file', 'conversation')),
  name TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT '',
  bytes BIGINT NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  chunk_count INTEGER NOT NULL DEFAULT 0,
  -- Conversation memory: the last message id already indexed.
  indexed_upto BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX knowledge_documents_by_project ON knowledge_documents (account_id, project_id, kind);
CREATE UNIQUE INDEX knowledge_documents_one_file ON knowledge_documents (account_id, project_id, sha256) WHERE kind = 'file';
CREATE UNIQUE INDEX knowledge_documents_one_conversation ON knowledge_documents (account_id, project_id) WHERE kind = 'conversation';

CREATE TABLE knowledge_chunks (
  id BIGSERIAL PRIMARY KEY,
  document_id BIGINT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  text TEXT NOT NULL,
  meta JSON,
  model TEXT,
  dims INTEGER,
  embedding vector
);
CREATE INDEX knowledge_chunks_by_project ON knowledge_chunks (account_id, project_id, model, dims);
CREATE INDEX knowledge_chunks_text ON knowledge_chunks USING gin (text gin_trgm_ops);
