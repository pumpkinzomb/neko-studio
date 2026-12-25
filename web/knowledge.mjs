// Project knowledge retrieval, shared by the AI PD chat, MCP and (as a seam)
// the novel pipeline: extract text -> chunk -> embed with the account's own
// embedding endpoint (BYOK) -> pgvector; search = vector top-k -> reranker.
// Without an embedding endpoint it falls back to keyword search; without a
// reranker it keeps the vector order. Nothing here sees media or keys of
// other accounts: `store` is the account's knowledge store.
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';
import {queryText} from './memory-core.mjs';

export const KNOWLEDGE_MAX_BYTES = 20 * 1024 * 1024;
export const KNOWLEDGE_TYPES = {
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.markdown': 'text/markdown',
  '.srt': 'application/x-subrip', '.vtt': 'text/vtt', '.csv': 'text/csv', '.json': 'application/json',
};
const CHUNK_CHARS = 1200, CHUNK_OVERLAP = 200, EMBED_BATCH = 32, CANDIDATES = 30;

const fail = (message, statusCode = 400, code = 'KNOWLEDGE_INVALID') => Object.assign(new Error(message), {statusCode, code});

/** Plain text of a PDF (pdf.js, CJK cmaps included), subtitle, or text file. */
export async function extractText(buffer, name) {
  const ext = path.extname(String(name)).toLowerCase();
  if (!Object.hasOwn(KNOWLEDGE_TYPES, ext)) throw fail('Upload a PDF, text, Markdown or subtitle (SRT/VTT) file.', 415, 'KNOWLEDGE_TYPE');
  if (buffer.length > KNOWLEDGE_MAX_BYTES) throw fail('The file is larger than 20 MB.', 413, 'KNOWLEDGE_TOO_LARGE');
  if (ext === '.pdf') return pdfText(buffer);
  const text = new TextDecoder('utf-8', {fatal: false}).decode(buffer).replace(/^﻿/, '');
  if (ext === '.srt' || ext === '.vtt') return subtitleText(text);
  return text;
}

/** Drops cue numbers, timestamps and markup; keeps the spoken lines in order. */
export function subtitleText(text) {
  return text.replace(/\r/g, '').split('\n').filter((line) => {
    const t = line.trim();
    return t && t !== 'WEBVTT' && !/^\d+$/.test(t) && !/-->/.test(t) && !/^(NOTE|STYLE|REGION)\b/.test(t);
  }).map((line) => line.replace(/<[^>]+>/g, '').trim()).join('\n');
}

async function pdfText(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const root = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const task = pdfjs.getDocument({data: new Uint8Array(buffer), cMapUrl: path.join(root, 'cmaps') + path.sep, cMapPacked: true,
    standardFontDataUrl: path.join(root, 'standard_fonts') + path.sep, isEvalSupported: false, useSystemFonts: false, verbosity: 0});
  try {
    const doc = await task.promise;
    const pages = [];
    for (let n = 1; n <= Math.min(doc.numPages, 1000); n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let line = '';
      const lines = [];
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        line += item.str;
        if (item.hasEOL) { lines.push(line); line = ''; }
      }
      if (line) lines.push(line);
      pages.push(lines.join('\n'));
      page.cleanup();
    }
    return pages.join('\n\n');
  } finally {
    await task.destroy();
  }
}

/** Paragraph-aware chunks of about `size` characters with `overlap` carried over. */
export function chunkText(text, {size = CHUNK_CHARS, overlap = CHUNK_OVERLAP} = {}) {
  const clean = String(text).replace(/\r/g, '').replace(/[ \t\f\v]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return [];
  const pieces = clean.split(/\n\n+/).flatMap((p) => p.length <= size ? [p] : p.match(new RegExp(`[\\s\\S]{1,${size}}(?=\\s|$)|[\\s\\S]{1,${size}}`, 'g')) ?? []);
  const chunks = [];
  let current = '';
  for (const piece of pieces) {
    if (current && current.length + piece.length + 2 > size) {
      chunks.push(current.trim());
      const tail = current.slice(Math.max(0, current.length - overlap));
      current = tail.length + piece.length + 2 <= size ? tail : '';
    }
    current = current ? current + '\n\n' + piece : piece;
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter((c) => c.length >= 2);
}

/** Asked words found in a passage. None with a vector hit means related by meaning only: read it before citing it. */
export function matchedTerms(query, text) {
  const body = text.toLowerCase();
  return [...new Set(query.toLowerCase().split(/[\s,.;:!?"'()[\]{}]+/).filter((t) => t.length >= 2 && body.includes(t)))].slice(0, 6);
}

const trimUrl = (base) => String(base).replace(/\/+$/, '');
async function postJson(fetchImpl, url, apiKey, body, timeoutMs, signal) {
  const response = await fetchImpl(url, {method: 'POST', redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    headers: {'Content-Type': 'application/json', Accept: 'application/json', ...(apiKey ? {Authorization: 'Bearer ' + apiKey} : {})},
    body: JSON.stringify(body)});
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw fail('The provider refused the request (HTTP ' + response.status + ').', 502, 'KNOWLEDGE_PROVIDER');
  return payload;
}

/** OpenAI-compatible /embeddings. endpoint: {baseUrl, model, apiKey}. */
export function createEmbedder(endpoint, {fetchImpl = fetch, timeoutMs = 60_000} = {}) {
  if (!endpoint?.baseUrl || !endpoint?.model) return null;
  return {
    model: endpoint.model,
    endpointId: createHash('sha256').update(trimUrl(endpoint.baseUrl)).digest('hex'),
    async embed(texts, {signal} = {}) {
      const payload = await postJson(fetchImpl, trimUrl(endpoint.baseUrl) + '/embeddings', endpoint.apiKey, {model: endpoint.model, input: texts}, timeoutMs, signal);
      const rows = Array.isArray(payload?.data) ? [...payload.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)) : [];
      if (rows.length !== texts.length || rows.some((r) => !Array.isArray(r.embedding) || r.embedding.length < 8)) throw fail('The embedding answer was not usable.', 502, 'KNOWLEDGE_PROVIDER');
      return rows.map((r) => r.embedding.map(Number));
    },
  };
}

/** Cohere/Jina-style {baseUrl}/rerank, as used by the novel pipeline (tools/reranker_bge_silicon_api.py). */
export function createReranker(endpoint, {fetchImpl = fetch, timeoutMs = 60_000} = {}) {
  if (!endpoint?.baseUrl || !endpoint?.model) return null;
  return {
    model: endpoint.model,
    /** [{index, score}] best first. */
    async rerank(query, documents, topN, {signal} = {}) {
      const payload = await postJson(fetchImpl, trimUrl(endpoint.baseUrl) + '/rerank', endpoint.apiKey,
        {model: endpoint.model, query, documents, top_n: topN, return_documents: false}, timeoutMs, signal);
      const rows = Array.isArray(payload?.results) ? payload.results : [];
      return rows.filter((r) => Number.isSafeInteger(r.index) && r.index >= 0 && r.index < documents.length)
        .map((r) => ({index: r.index, score: Number(r.relevance_score ?? r.score ?? 0)})).sort((a, b) => b.score - a.score);
    },
  };
}

/**
 * store: the account's knowledge store (db/knowledge-store.mjs, or its IPC proxy).
 * embedder()/reranker(): async, return the configured clients or null (BYOK; may be unset).
 */
export function createKnowledge({store, embedder = async () => null, reranker = async () => null}) {
  /** Embeds chunks of the project that are missing for the current model, a bounded batch at a time. */
  async function backfill(projectId, embed, {rounds = 4, signal} = {}) {
    let done = 0;
    for (let i = 0; i < rounds; i++) {
      const pending = await store.pending(projectId, embed.model, EMBED_BATCH);
      if (!pending.length) break;
      const vectors = await embed.embed(pending.map((p) => p.text), {signal});
      done += await store.embed(projectId, embed.model, pending.map((p, j) => ({id: p.id, embedding: vectors[j]})));
      if (pending.length < EMBED_BATCH) break;
    }
    return done;
  }

  return {
    // Keep BYOK credentials in the worker. One bounded provider request per
    // search, with the query first and only previously unindexed rules after it.
    async recallLessons(memory,id,asked,signal,rememberQuery,scope){
      const q=queryText(asked).trim().slice(0,typeof asked==='string'?500:1500);
      if(!q)return [];
      try{
        const client=await embedder();
        if(client){
          const model=createHash('sha256').update(JSON.stringify([client.endpointId,client.model])).digest('hex');
          const rows=await memory.pendingRules(id,model);
          if(rows.length){
            const missing=rows.filter(r=>r.missing);
            const timeout=AbortSignal.timeout(1800);
            const bound=signal?AbortSignal.any([signal,timeout]):timeout;
            const [query,...vectors]=await client.embed([q,...missing.map(r=>r.missing)],{signal:bound});
            const valid=v=>Array.isArray(v)&&v.length>=8&&v.length<=4096&&v.every(Number.isFinite)&&Math.hypot(...v)>0;
            if(!valid(query)||vectors.length!==missing.length||vectors.some(v=>!valid(v)||v.length!==query.length))throw Error('Invalid vectors');
            if(missing.length)await memory.indexRules(id,model,missing.map(({id,source},i)=>({id,source,embedding:vectors[i]})));
            const semantic={model,embedding:query};
            const found=await memory.recall(id,asked,semantic,null,scope);
            rememberQuery?.(semantic);
            return found;
          }
        }
      }catch(e){if(signal?.aborted)throw e}
      return memory.recall(id,asked,null,null,scope);
    },
    list: (projectId) => store.list(projectId),
    remove: (projectId, id) => store.remove(projectId, id),

    /** Extracts, chunks and stores one uploaded file; embeds it when an embedding endpoint is set. */
    async ingest(projectId, {name, buffer, mediaType}, {signal} = {}) {
      const text = await extractText(buffer, name);
      const chunks = chunkText(text);
      if (!chunks.length) throw fail('No readable text was found in this file.', 422, 'KNOWLEDGE_EMPTY');
      const sha256 = createHash('sha256').update(buffer).digest('hex');
      const doc = await store.add(projectId, {name: path.basename(name), mediaType, bytes: buffer.length, sha256, chunks: chunks.map((t, i) => ({text: t, meta: {part: i + 1}}))});
      const embed = await embedder();
      let embedded = 0;
      if (embed) embedded = await backfill(projectId, embed, {rounds: Math.ceil(chunks.length / EMBED_BATCH) + 1, signal});
      return {...doc, embedded: doc.duplicate ? doc.embedded : embedded, mode: embed ? 'vector' : 'keyword'};
    },

    /**
     * Search: vector top-k then rerank when configured, keyword otherwise.
     * Returns {mode, results: [{text, source, name, score}]}.
     */
    async search(projectId, query, {k = 6, kinds, before, signal} = {}) {
      const q = String(query ?? '').trim().slice(0, 1000);
      if (!q) return {mode: 'none', results: []};
      const limit = Math.max(1, Math.min(20, k));
      const embed = await embedder();
      let mode = 'keyword', candidates;
      if (embed) {
        await backfill(projectId, embed, {rounds: 2, signal});
        const [vector] = await embed.embed([q], {signal});
        candidates = await store.search(projectId, {vector, model: embed.model, k: CANDIDATES, kinds});
        mode = 'vector';
      } else {
        candidates = await store.search(projectId, {query: q, k: CANDIDATES, kinds});
      }
      // Conversation memory: only what the recent-turn window no longer covers.
      // A chunk that starts before the window may end inside it; it still carries older context.
      if (before) candidates = candidates.filter((c) => c.source !== 'conversation' || (c.meta?.firstId ?? 0) < before);
      const rank = embed && candidates.length > 1 ? await reranker() : null;
      if (rank) {
        try {
          const order = await rank.rerank(q, candidates.map((c) => c.text), Math.min(limit, candidates.length), {signal});
          if (order.length) {
            candidates = order.map(({index, score}) => ({...candidates[index], score}));
            mode = 'vector+rerank';
          }
        } catch { /* A failing reranker keeps the vector order. */ }
      }
      return {mode, results: candidates.slice(0, limit).map(({text, source, name, score, meta}) => ({text, source, name, score: Math.round(score * 1000) / 1000,
        // Where the passage is in its file, and which asked words it really holds.
        ...(source === 'file' && Number.isSafeInteger(meta?.part) ? {part: meta.part} : {}), matched: matchedTerms(q, text),
        ...(source === 'conversation' && meta ? {messages: [meta.firstId, meta.lastId]} : {})}))};
    },

    /**
     * Adds conversation messages after the last indexed one to the project's memory.
     * Runs only with an embedding endpoint: without one, only recent turns are remembered.
     */
    async indexConversation(projectId, conversations, {signal} = {}) {
      const embed = await embedder();
      if (!embed) return {indexed: 0, mode: 'off'};
      const {indexedUpto} = await store.conversationIndex(projectId);
      const messages = (await conversations.range(projectId, indexedUpto, 200)).filter((m) => m.text?.trim());
      if (!messages.length) return {indexed: 0, mode: 'vector'};
      // Small windows of consecutive messages keep a decision together with its context.
      const groups = [];
      for (const m of messages) {
        const line = `${m.role === 'assistant' ? 'AI PD' : m.author}: ${m.text}`.slice(0, 1800);
        const last = groups.at(-1);
        if (last && last.text.length + line.length < CHUNK_CHARS && last.count < 4) { last.text += '\n' + line; last.lastId = m.id; last.count++; }
        else groups.push({text: line, firstId: m.id, lastId: m.id, count: 1});
      }
      const vectors = [];
      for (let i = 0; i < groups.length; i += EMBED_BATCH) vectors.push(...await embed.embed(groups.slice(i, i + EMBED_BATCH).map((g) => g.text), {signal}));
      const uptoId = messages.at(-1).id;
      const result = await store.appendConversation(projectId, {model: embed.model, uptoId,
        chunks: groups.map((g, i) => ({text: g.text, meta: {firstId: g.firstId, lastId: g.lastId}, embedding: vectors[i]}))});
      return {indexed: result.added, mode: 'vector'};
    },
  };
}

/** MCP: the same tool over the same chunks, keyword only — an MCP call never spends the account's provider credit. */
export function createKeywordKnowledge(store) {
  return createKnowledge({store});
}
