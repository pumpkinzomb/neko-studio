import {afterEach, describe, expect, it} from 'vitest';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {chunkText, createEmbedder, createKnowledge, createReranker, extractText, subtitleText} from './knowledge.mjs';
import {createProjectTools} from './project-tools.mjs';
import {createPdChat} from './pd-chat.mjs';
import {freshDatabase, testDatabaseUrl} from './test/pg.mjs';

const cleanup = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });

/** A one-page PDF with Helvetica text, built by hand (valid xref offsets). */
export function tinyPdf(lines) {
  const text = lines.map((l, i) => `BT /F1 12 Tf 72 ${720 - i * 18} Td (${l.replace(/[()\\]/g, '\\$&')}) Tj ET`).join('\n');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** Deterministic bag-of-words embedding over a small vocabulary, so nearest neighbours are predictable. */
const VOCAB = ['ocean', 'sea', 'wave', 'mountain', 'snow', 'title', 'short', 'caption', 'red', 'blue', 'night', 'cat', 'music', 'drum', 'city', 'rain'];
function fakeEmbedder(calls = []) {
  return {model: 'fake-embed-16', async embed(texts) {
    calls.push(texts.length);
    return texts.map((t) => { const low = t.toLowerCase(); const v = VOCAB.map((w) => (low.split(w).length - 1)); v[0] += 0.01; return v; });
  }};
}

describe('text extraction and chunking', () => {
  it('reads text, subtitles and PDFs, and refuses other types', async () => {
    expect(await extractText(Buffer.from('﻿안녕 world'), 'a.txt')).toBe('안녕 world');
    expect(subtitleText('WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\n<i>바다로 가자</i>\n\n2\n00:00:03,000 --> 00:00:04,000\nRun!')).toBe('바다로 가자\nRun!');
    expect(await extractText(Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nHello\n'), 'x.srt')).toBe('Hello');
    expect(await extractText(tinyPdf(['The red cat sings at night.', 'Second line about the ocean.']), 'brief.pdf'))
      .toBe('The red cat sings at night.\nSecond line about the ocean.');
    await expect(extractText(Buffer.from('x'), 'a.exe')).rejects.toMatchObject({statusCode: 415});
  });
  it('splits on paragraphs with overlap and never returns empty chunks', () => {
    const text = Array.from({length: 30}, (_, i) => `Paragraph ${i} ` + 'word '.repeat(40)).join('\n\n');
    const chunks = chunkText(text, {size: 600, overlap: 100});
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks.every((c) => c.length <= 700 && c.trim())).toBe(true);
    expect(chunkText('   \n\n  ')).toEqual([]);
    expect(chunkText('x'.repeat(3000), {size: 1000}).every((c) => c.length <= 1000)).toBe(true);
  });
});

describe('provider contracts', () => {
  it('posts OpenAI-style embeddings and Cohere-style rerank requests with the account key', async () => {
    const seen = [];
    const fetchImpl = async (url, init) => {
      seen.push({url, body: JSON.parse(init.body), auth: init.headers.Authorization});
      if (url.endsWith('/embeddings')) return Response.json({data: [{index: 1, embedding: Array(8).fill(2)}, {index: 0, embedding: Array(8).fill(1)}]});
      return Response.json({results: [{index: 1, relevance_score: 0.9}, {index: 0, relevance_score: 0.2}, {index: 7, relevance_score: 1}]});
    };
    const embed = createEmbedder({baseUrl: 'https://e.example/v1/', model: 'm', apiKey: 'k1'}, {fetchImpl});
    expect(await embed.embed(['a', 'b'])).toEqual([Array(8).fill(1), Array(8).fill(2)]);
    const rank = createReranker({baseUrl: 'https://r.example/v1', model: 'r', apiKey: 'k2'}, {fetchImpl});
    expect(await rank.rerank('q', ['x', 'y'], 2)).toEqual([{index: 1, score: 0.9}, {index: 0, score: 0.2}]);
    expect(seen.map((s) => [s.url, s.auth])).toEqual([['https://e.example/v1/embeddings', 'Bearer k1'], ['https://r.example/v1/rerank', 'Bearer k2']]);
    expect(seen[1].body).toMatchObject({model: 'r', query: 'q', documents: ['x', 'y'], top_n: 2});
    expect(createEmbedder(null)).toBeNull();
    await expect(createEmbedder({baseUrl: 'https://e', model: 'm'}, {fetchImpl: async () => new Response('no', {status: 401})}).embed(['a']))
      .rejects.toMatchObject({code: 'KNOWLEDGE_PROVIDER'});
  });
});

describe.skipIf(!testDatabaseUrl)('project knowledge in PostgreSQL', () => {
  async function setup() {
    const pg = await freshDatabase();
    cleanup.push(() => pg.drop());
    for (const id of ['alice', 'bobby']) await pg.stores.accounts.ensure(id);
    return pg;
  }

  it('ingests files, searches by vector then reranks, and stays per account and project', async () => {
    const pg = await setup();
    const store = pg.stores.forAccount('alice').knowledge();
    const calls = [];
    let reranked = 0;
    const knowledge = createKnowledge({store, embedder: async () => fakeEmbedder(calls), reranker: async () => ({model: 'r', async rerank(q, docs) {
      reranked++;
      // Prefer documents mentioning "drum" whatever the vector order.
      return docs.map((d, index) => ({index, score: d.includes('drum') ? 1 : 0.1})).sort((a, b) => b.score - a.score);
    }})});
    const ocean = await knowledge.ingest('p1', {name: 'ocean.txt', buffer: Buffer.from('The ocean wave is blue at night. The sea is calm.'), mediaType: 'text/plain'});
    expect(ocean).toMatchObject({name: 'ocean.txt', chunks: 1, embedded: 1, mode: 'vector'});
    await knowledge.ingest('p1', {name: 'mountain.pdf', buffer: tinyPdf(['Snow on the mountain.', 'A city in the rain with music and drum.']), mediaType: 'application/pdf'});
    expect((await knowledge.ingest('p1', {name: 'again.txt', buffer: Buffer.from('The ocean wave is blue at night. The sea is calm.')})).duplicate).toBe(true);
    expect((await knowledge.list('p1')).map((f) => [f.name, f.embedded])).toEqual([['mountain.pdf', 1], ['ocean.txt', 1]]);

    const found = await knowledge.search('p1', 'sea wave ocean', {k: 2});
    expect(found.mode).toBe('vector+rerank');
    expect(reranked).toBe(1);
    expect(found.results[0].name).toBe('mountain.pdf'); // reranker moved the drum passage first
    const plain = await createKnowledge({store, embedder: async () => fakeEmbedder()}).search('p1', 'sea wave ocean', {k: 1});
    expect([plain.mode, plain.results[0].name]).toEqual(['vector', 'ocean.txt']);

    // Other projects and accounts see nothing.
    expect((await knowledge.search('p2', 'ocean')).results).toEqual([]);
    expect((await createKnowledge({store: pg.stores.forAccount('bobby').knowledge(), embedder: async () => fakeEmbedder()}).search('p1', 'ocean')).results).toEqual([]);
    expect(await pg.stores.forAccount('bobby').knowledge().remove('p1', ocean.id)).toBe(false);
    expect((await knowledge.remove('p1', ocean.id)).removed).toBe(true);
    expect((await knowledge.list('p1')).map((f) => f.name)).toEqual(['mountain.pdf']);
  });

  it('falls back to keyword search without an embedding model and backfills once one is set', async () => {
    const pg = await setup();
    const store = pg.stores.forAccount('alice').knowledge();
    const keyword = createKnowledge({store});
    const doc = await keyword.ingest('p1', {name: 'notes.md', buffer: Buffer.from('# 촬영 메모\n\n고양이가 빨간 우산을 들고 비 오는 도시를 걷는다.\n\nThe drum solo starts at the bridge.')});
    expect(doc).toMatchObject({embedded: 0, mode: 'keyword'});
    const hit = await keyword.search('p1', '빨간 우산');
    expect([hit.mode, hit.results[0].name]).toEqual(['keyword', 'notes.md']);
    expect((await keyword.search('p1', 'unrelated zebra')).results).toEqual([]);
    const calls = [];
    const vector = createKnowledge({store, embedder: async () => fakeEmbedder(calls)});
    expect((await vector.search('p1', 'drum')).mode).toBe('vector');
    expect((await store.list('p1'))[0].embedded).toBe(1);
  });

  it('indexes conversation memory incrementally and recalls only what the recent window no longer covers', async () => {
    const pg = await setup();
    const stores = pg.stores.forAccount('alice');
    const conversations = stores.conversations();
    const knowledge = createKnowledge({store: stores.knowledge(), embedder: async () => fakeEmbedder()});
    expect((await createKnowledge({store: stores.knowledge()}).indexConversation('p1', conversations)).mode).toBe('off');
    const first = await conversations.append('p1', {role: 'user', author: 'Studio', text: 'Decision: the title stays short and red.'});
    await conversations.append('p1', {role: 'assistant', author: 'AI PD', text: 'Noted, short red title.'});
    expect((await knowledge.indexConversation('p1', conversations)).indexed).toBe(1);
    expect((await knowledge.indexConversation('p1', conversations)).indexed).toBe(0);
    for (let i = 0; i < 6; i++) await conversations.append('p1', {role: 'user', author: 'Studio', text: `Talk about mountain snow ${i}.`});
    expect((await knowledge.indexConversation('p1', conversations)).indexed).toBeGreaterThan(0);
    const recall = await knowledge.search('p1', 'what did we decide about the title short red', {kinds: ['conversation'], k: 1});
    expect(recall.results[0].text).toContain('title stays short');
    expect(recall.results[0].messages[0]).toBe(first.id);
    // Already in the recent window: not recalled again.
    expect((await knowledge.search('p1', 'title short red', {kinds: ['conversation'], before: first.id})).results.every((r) => !r.text.includes('title stays'))).toBe(true);
  });

  it('exposes knowledge_list and knowledge_search to MCP as keyword search, with project allowlists', async () => {
    const pg = await setup();
    const home = await mkdtemp(path.join(tmpdir(), 'studio-knowledge-'));
    cleanup.push(() => rm(home, {recursive: true, force: true}));
    await mkdir(path.join(home, '.vimax'), {recursive: true});
    await writeFile(path.join(home, '.vimax', 'sessions.json'), JSON.stringify({sessions: {p1: {session_id: 'p1', project_name: 'One'}, p2: {session_id: 'p2', project_name: 'Two'}}}));
    const stores = pg.stores.forAccount('alice');
    await createKnowledge({store: stores.knowledge(), embedder: async () => fakeEmbedder()}).ingest('p1', {name: 'script.txt', buffer: Buffer.from('INT. KITCHEN - NIGHT. The cat plays the drum.')});
    const tools = createProjectTools({home, stores});
    const reader = {scopes: ['read'], projects: null, author: 'MCP', source: 'mcp'};
    expect(await tools.call('knowledge_list', {project_id: 'p1'}, reader)).toMatchObject({status: 'ok', files: [{name: 'script.txt', chunks: 1, embedded: 1}]});
    const found = await tools.call('knowledge_search', {project_id: 'p1', query: 'drum kitchen'}, reader);
    expect(found).toMatchObject({status: 'ok', mode: 'keyword', results: [{source: 'file', name: 'script.txt'}]});
    expect(await tools.call('knowledge_search', {project_id: 'p1', query: 'drum'}, {...reader, projects: ['p2']})).toEqual({status: 'not_found'});
    expect((await tools.call('knowledge_search', {project_id: 'p1', query: ''}, reader)).status).toBe('invalid');
    expect((await tools.call('knowledge_search', {project_id: 'p1', query: 'x', source: 'web'}, reader)).status).toBe('invalid');
  });
  it('lets the AI PD recall decisions older than the last 12 turns and search project files', async () => {
    const pg = await setup();
    const home = await mkdtemp(path.join(tmpdir(), 'studio-pd-memory-'));
    cleanup.push(() => rm(home, {recursive: true, force: true}));
    await mkdir(path.join(home, '.vimax'), {recursive: true});
    await writeFile(path.join(home, '.vimax', 'sessions.json'), JSON.stringify({sessions: {p1: {session_id: 'p1', project_name: 'One'}}}));
    const stores = pg.stores.forAccount('alice');
    const knowledge = createKnowledge({store: stores.knowledge(), embedder: async () => fakeEmbedder()});
    const talk = stores.conversations();
    await talk.append('p1', {role: 'user', author: 'Studio', text: 'Decision: the ending music is a slow drum, no lyrics.'});
    for (let i = 0; i < 14; i++) await talk.append('p1', {role: i % 2 ? 'assistant' : 'user', author: i % 2 ? 'AI PD' : 'Studio', text: `About the city rain shot ${i}.`});
    await knowledge.indexConversation('p1', talk);
    await knowledge.ingest('p1', {name: 'brief.txt', buffer: Buffer.from('Client brief: the cat mascot must appear in the first shot.')});
    const requests = [];
    const answers = [{reply: '', actions: [{tool: 'knowledge_search', arguments: {query: 'cat mascot', source: 'files'}}]}, {reply: 'Slow drum, and the cat opens the film.', actions: []}];
    const fetchImpl = async (url, init) => {
      requests.push(JSON.parse(init.body));
      return Response.json({choices: [{message: {content: JSON.stringify(answers.shift())}}], usage: {prompt_tokens: 1, completion_tokens: 1}});
    };
    const chat = createPdChat({home, stores, knowledge, loadEndpoint: async () => ({baseUrl: 'https://llm.example/v1', model: 'm', apiKey: 'k'}), fetchImpl, timeoutMs: 5000});
    const turn = await chat.runTurn('p1', 'Remind me what we picked for the ending music drum?');
    expect(turn.messages[1].text).toContain('Slow drum');
    const context = requests[0].messages.map((m) => m.content).join('\n');
    expect(context).toContain('earlier conversation (retrieved)');
    expect(context).toContain('slow drum, no lyrics');
    const toolResults = requests[1].messages.at(-1).content;
    expect(toolResults).toContain('first shot');
    expect(toolResults).toContain('brief.txt');
    // The new turn is indexed after the reply.
    await new Promise((r) => setTimeout(r, 200));
    expect((await stores.knowledge().conversationIndex('p1')).indexedUpto).toBe(turn.messages[1].id);
  });
});
