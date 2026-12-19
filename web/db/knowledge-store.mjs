// PostgreSQL store for project knowledge (migration 003). Bound to one
// account. Retrieval logic (extraction, chunking, embedding, reranking) lives
// in ../knowledge.mjs; this file only stores and finds chunks.
import {validateProjectId} from '../edit-store.mjs';

export const KNOWLEDGE_LIMITS = {documentsPerProject: 50, chunksPerDocument: 2000, chunkChars: 4000, nameChars: 200};
const invalid = (message) => Object.assign(new Error(message), {statusCode: 400, code: 'KNOWLEDGE_INVALID'});
const KINDS = ['file', 'conversation'];
const vectorText = (v) => '[' + v.map((x) => { if (!Number.isFinite(x)) throw invalid('Invalid embedding.'); return x; }).join(',') + ']';
function checkVector(v) {
  if (!Array.isArray(v) || v.length < 8 || v.length > 4096) throw invalid('Invalid embedding.');
  return vectorText(v);
}
function checkModel(model) {
  if (typeof model !== 'string' || !model || model.length > 200) throw invalid('Invalid embedding model.');
  return model;
}
function checkKinds(kinds) {
  const list = kinds ?? KINDS;
  if (!Array.isArray(list) || !list.length || list.some((k) => !KINDS.includes(k))) throw invalid('Invalid source.');
  return list;
}
const docView = (r) => ({id: Number(r.id), kind: r.kind, name: r.name, mediaType: r.media_type, bytes: Number(r.bytes), chunks: r.chunk_count,
  embedded: Number(r.embedded ?? 0), createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at});

export function createPgKnowledgeStore(db, accountId) {
  const insertChunks = async (q, documentId, projectId, chunks, model, start = 0) => {
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      if (typeof c?.text !== 'string' || !c.text.trim() || c.text.length > KNOWLEDGE_LIMITS.chunkChars) throw invalid('Invalid chunk.');
      const vector = c.embedding ? checkVector(c.embedding) : null;
      await q.query(`INSERT INTO knowledge_chunks (document_id, account_id, project_id, ordinal, text, meta, model, dims, embedding)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::vector)`, [documentId, accountId, projectId, start + i, c.text,
        c.meta ? JSON.stringify(c.meta) : null, vector ? checkModel(model) : null, vector ? c.embedding.length : null, vector]);
    }
  };
  return {
    /** Files of a project, newest first, with how many chunks are embedded. */
    async list(projectId) {
      validateProjectId(projectId);
      const {rows} = await db.query(`SELECT d.*, (SELECT COUNT(*) FROM knowledge_chunks c WHERE c.document_id = d.id AND c.embedding IS NOT NULL) embedded
        FROM knowledge_documents d WHERE d.account_id = $1 AND d.project_id = $2 AND d.kind = 'file' ORDER BY d.id DESC`, [accountId, projectId]);
      return rows.map(docView);
    },
    /** Adds one file with its chunks. Same content twice returns the existing document. */
    async add(projectId, {name, mediaType = '', bytes = 0, sha256, chunks, model = null}) {
      validateProjectId(projectId);
      if (typeof name !== 'string' || !name.trim() || name.length > KNOWLEDGE_LIMITS.nameChars) throw invalid('Invalid file name.');
      if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) throw invalid('Invalid checksum.');
      if (!Array.isArray(chunks) || !chunks.length || chunks.length > KNOWLEDGE_LIMITS.chunksPerDocument) throw invalid('No readable text, or the file is too long.');
      return db.tx(async (q) => {
        await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['knowledge/' + accountId + '/' + projectId]);
        const existing = (await q.query(`SELECT * FROM knowledge_documents WHERE account_id = $1 AND project_id = $2 AND kind = 'file' AND sha256 = $3`,
          [accountId, projectId, sha256])).rows[0];
        if (existing) return {...docView(existing), duplicate: true};
        const count = Number((await q.query(`SELECT COUNT(*) n FROM knowledge_documents WHERE account_id = $1 AND project_id = $2 AND kind = 'file'`, [accountId, projectId])).rows[0].n);
        if (count >= KNOWLEDGE_LIMITS.documentsPerProject) throw Object.assign(new Error('Too many files in this project.'), {statusCode: 409, code: 'KNOWLEDGE_LIMIT'});
        const doc = (await q.query(`INSERT INTO knowledge_documents (account_id, project_id, kind, name, media_type, bytes, sha256, chunk_count)
          VALUES ($1, $2, 'file', $3, $4, $5, $6, $7) RETURNING *`, [accountId, projectId, name.trim(), String(mediaType).slice(0, 100), Number(bytes) || 0, sha256, chunks.length])).rows[0];
        await insertChunks(q, doc.id, projectId, chunks, model);
        return {...docView(doc), embedded: chunks.filter((c) => c.embedding).length};
      });
    },
    async remove(projectId, documentId) {
      validateProjectId(projectId);
      if (!Number.isSafeInteger(documentId)) return false;
      const r = await db.query(`DELETE FROM knowledge_documents WHERE id = $1 AND account_id = $2 AND project_id = $3 AND kind = 'file' RETURNING sha256`,
        [documentId, accountId, projectId]);
      return r.rows[0] ? {removed: true, sha256: r.rows[0].sha256} : false;
    },
    /**
     * Vector search when `vector` and `model` are given, otherwise keyword
     * (trigram + term match). kinds: ['file', 'conversation']. Returns at most k chunks.
     */
    async search(projectId, {vector, model, query = '', k = 20, kinds} = {}) {
      validateProjectId(projectId);
      const sources = checkKinds(kinds);
      const limit = Math.max(1, Math.min(50, Number.isSafeInteger(k) ? k : 20));
      const cols = `c.id, c.text, c.meta::text AS meta, d.kind, d.name, d.id AS document_id`;
      if (vector) {
        const v = checkVector(vector);
        const {rows} = await db.query(`SELECT ${cols}, c.embedding <=> $5::vector AS distance FROM knowledge_chunks c JOIN knowledge_documents d ON d.id = c.document_id
          WHERE c.account_id = $1 AND c.project_id = $2 AND c.model = $3 AND c.dims = $4 AND d.kind = ANY($6)
          ORDER BY c.embedding <=> $5::vector LIMIT $7`, [accountId, projectId, checkModel(model), vector.length, v, sources, limit]);
        return rows.map((r) => ({id: Number(r.id), text: r.text, meta: r.meta ? JSON.parse(r.meta) : undefined, source: r.kind, name: r.name,
          documentId: Number(r.document_id), score: 1 - Number(r.distance)}));
      }
      const text = String(query).slice(0, 500).trim();
      if (!text) return [];
      const terms = [...new Set(text.toLowerCase().split(/[\s,.;:!?"'()[\]{}]+/).filter((t) => t.length >= 2))].slice(0, 12);
      const {rows} = await db.query(`SELECT ${cols},
          word_similarity($3, c.text) + (SELECT COUNT(*) FROM unnest($4::text[]) t WHERE position(t IN lower(c.text)) > 0) * 0.5 AS score
        FROM knowledge_chunks c JOIN knowledge_documents d ON d.id = c.document_id
        WHERE c.account_id = $1 AND c.project_id = $2 AND d.kind = ANY($5)
          AND ($3 <% c.text OR EXISTS (SELECT 1 FROM unnest($4::text[]) t WHERE position(t IN lower(c.text)) > 0))
        ORDER BY score DESC, c.id LIMIT $6`, [accountId, projectId, text, terms, sources, limit]);
      return rows.map((r) => ({id: Number(r.id), text: r.text, meta: r.meta ? JSON.parse(r.meta) : undefined, source: r.kind, name: r.name,
        documentId: Number(r.document_id), score: Number(r.score)}));
    },
    /** Chunks of the project not yet embedded with `model` (for backfill after settings change). */
    async pending(projectId, model, limit = 64) {
      validateProjectId(projectId);
      const {rows} = await db.query(`SELECT id, text FROM knowledge_chunks WHERE account_id = $1 AND project_id = $2 AND (model IS DISTINCT FROM $3 OR embedding IS NULL)
        ORDER BY id LIMIT $4`, [accountId, projectId, checkModel(model), Math.max(1, Math.min(256, limit))]);
      return rows.map((r) => ({id: Number(r.id), text: r.text}));
    },
    /** Stores embeddings for chunk ids of this account and project. */
    async embed(projectId, model, items) {
      validateProjectId(projectId);
      if (!Array.isArray(items) || items.length > 256) throw invalid('Invalid embeddings.');
      let n = 0;
      for (const {id, embedding} of items) {
        const r = await db.query(`UPDATE knowledge_chunks SET model = $1, dims = $2, embedding = $3::vector WHERE id = $4 AND account_id = $5 AND project_id = $6`,
          [checkModel(model), embedding.length, checkVector(embedding), id, accountId, projectId]);
        n += r.rowCount;
      }
      return n;
    },
    /** {documentId, indexedUpto} of the project's conversation memory. */
    async conversationIndex(projectId) {
      validateProjectId(projectId);
      const row = (await db.query(`SELECT id, indexed_upto FROM knowledge_documents WHERE account_id = $1 AND project_id = $2 AND kind = 'conversation'`,
        [accountId, projectId])).rows[0];
      return {documentId: row ? Number(row.id) : null, indexedUpto: row ? Number(row.indexed_upto) : 0};
    },
    /** Appends conversation chunks and moves the indexed position forward (never backward). */
    async appendConversation(projectId, {chunks, uptoId, model = null}) {
      validateProjectId(projectId);
      if (!Number.isSafeInteger(uptoId) || uptoId < 0 || !Array.isArray(chunks) || chunks.length > 200) throw invalid('Invalid conversation chunks.');
      return db.tx(async (q) => {
        await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['knowledge/' + accountId + '/' + projectId]);
        let doc = (await q.query(`SELECT * FROM knowledge_documents WHERE account_id = $1 AND project_id = $2 AND kind = 'conversation' FOR UPDATE`, [accountId, projectId])).rows[0];
        doc ??= (await q.query(`INSERT INTO knowledge_documents (account_id, project_id, kind, name) VALUES ($1, $2, 'conversation', 'conversation') RETURNING *`,
          [accountId, projectId])).rows[0];
        if (uptoId <= Number(doc.indexed_upto)) return {indexedUpto: Number(doc.indexed_upto), added: 0};
        await insertChunks(q, doc.id, projectId, chunks, model, doc.chunk_count);
        await q.query('UPDATE knowledge_documents SET indexed_upto = $1, chunk_count = chunk_count + $2, updated_at = now() WHERE id = $3', [uptoId, chunks.length, doc.id]);
        return {indexedUpto: uptoId, added: chunks.length};
      });
    },
  };
}
