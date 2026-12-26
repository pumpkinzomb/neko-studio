// Render on the user's PC: the account server keeps the recipe and the queue,
// a render device (integrations/neko-studio-renderer, OAuth scope `render`)
// pulls jobs and renders them with agent_runtime.local_render.
// API and data model: docs/local-render-design.ko.md. Queue state: db/render-store.mjs.
//
// A job is the same `makeJob()` body the browser sends to /api/cut, validated
// with the same rules. Its media may be server files of the project or files
// linked from a device (content ids). Server paths are replaced by their
// content id here, so the device never receives a server path, and the device
// resolves every file by content id only.
import {open, realpath, stat} from 'node:fs/promises';
import {sourceBridge} from './source-bridge.mjs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {validateCut} from './cut-route.mjs';
import {renderLookProblem} from './render-look.mjs';
import {renderedRevision} from './render-origin.mjs';
import {captionFacts} from './caption-state.mjs';
import {isRenderGrant} from './mcp-auth-store.mjs';
import {limiter, resourceUrl} from './oauth.mjs';
import {readSessionState, resolveArtifactPath} from './server-lib.mjs';
import {sendPacked} from './compress.mjs';
import {RENDER_LEASE_MS, RENDER_ONLINE_MS} from './db/render-store.mjs';

// Device jobs follow the timeline cap (5000 clips). A clip with a styled two-line
// caption, pan, zoom and grade measures about 770 characters in a job, so 5000 of
// them fit with about 30% headroom.
export const RECIPE_LIMIT = 5_000_000;
export const MAX_MEDIA = 100;
export const CLAIM_WAIT_MAX_S = 25;
const DEVICE_BODY_LIMIT = 16_384;
const BLOCK = 4 * 1024 * 1024;
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/;
const LABEL = /^[a-z]{0,16}$/;
const SOUND = 'mp3|wav|aac|m4a|ogg|flac';
// Every `path` anywhere in a job: a project file on the server or a device content id.
import {generatedAsset} from './asset-paths.mjs';
import {isReviewCut} from './timeline.mjs';
const SERVER_MEDIA = new RegExp(`^(?:uploads/[^/\\\\]+|production/vimax/scene_\\d+/shots/\\d+/(?:first_frame|last_frame|video))\\.(?:png|webp|jpe?g|gif|mp4|webm|mov|m4v|${SOUND})$`, 'i');
const DEVICE_MEDIA = new RegExp(`^local/[a-f0-9]{64}\\.(?:mp4|mov|webm|m4v|png|jpe?g|gif|webp|${SOUND})$`);
export const FAIL_CODES = ['missing_media', 'download_failed', 'hash_mismatch', 'invalid_recipe', 'render_failed', 'output_failed', 'internal'];

const invalid = (code, extra = {}) => Object.assign(new Error(code), {statusCode: 400, code, ...extra});
const clean = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/**
 * Content id of a file, same as agent_runtime.local_render.media_id and the
 * browser's localMedia.localId: SHA-256 over the SHA-256 of each 4 MiB block.
 */
export async function mediaId(file) {
  const handle = await open(file, 'r');
  try {
    const outer = createHash('sha256');
    const buffer = Buffer.allocUnsafe(BLOCK);
    for (;;) {
      let filled = 0;
      while (filled < BLOCK) {
        const {bytesRead} = await handle.read(buffer, filled, BLOCK - filled, null);
        if (!bytesRead) break;
        filled += bytesRead;
      }
      if (!filled) break;
      outer.update(createHash('sha256').update(buffer.subarray(0, filled)).digest());
      if (filled < BLOCK) break;
    }
    return 'local/' + outer.digest('hex') + path.extname(file).toLowerCase();
  } finally {
    await handle.close();
  }
}

/** Every value under a `path` key, anywhere in the job. Text layers and drawn shapes carry '' there: they have no file. */
function mediaPaths(job) {
  const found = new Set();
  JSON.stringify(job, (key, value) => {
    if (key === 'path' && value !== '') {
      if (typeof value !== 'string' || !(SERVER_MEDIA.test(value) || generatedAsset(value) || DEVICE_MEDIA.test(value) || isReviewCut(value)) || value.includes('\0')) throw invalid('invalid_job');
      found.add(value);
    }
    return value;
  });
  return [...found];
}

function rewritePaths(job, ids) {
  return JSON.parse(JSON.stringify(job), (key, value) => key === 'path' && ids.has(value) ? ids.get(value) : value);
}

/**
 * Validates a browser job and turns it into a stored job.
 * home: the account's work folder. hashes: optional Map cache keyed by file+size+mtime.
 * Returns {projectId, label, recipe, media}. Throws statusCode 400/404 errors with a code.
 */
export async function prepareJob(body, {home, hashes = new Map()}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('invalid_job');
  const {job} = body;
  const label = body.label ?? '';
  if (typeof label !== 'string' || !LABEL.test(label)) throw invalid('invalid_job');
  if (!job || typeof job !== 'object' || Array.isArray(job) || !validateCut(job, 'mixed')) throw invalid('invalid_job');
  // Shapes the PC renderer reads by key (render-look.mjs): refuse here instead of failing on the PC.
  const problem = renderLookProblem(job);
  if (problem) throw invalid('invalid_job', {field: problem});
  if (JSON.stringify(job).length > RECIPE_LIMIT) throw invalid('too_large');
  const paths = mediaPaths(job);
  if (paths.length > MAX_MEDIA) throw invalid('too_many_media');
  const projectId = job.sessionId;
  if (!PROJECT.test(projectId) || !(await readSessionState(home)).sessions.some((s) => s.sessionId === projectId)) {
    throw Object.assign(new Error('project'), {statusCode: 404, code: 'project_not_found'});
  }
  const ids = new Map();
  const media = [];
  const missing = [];
  const base = await realpath(path.join(home, '.working_dir', projectId)).catch(() => null);
  for (const rel of paths) {
    if (DEVICE_MEDIA.test(rel)) { media.push({id: rel, source: 'device'}); continue; }
    try {
      if (!base) throw Error('no project folder');
      const file = resolveArtifactPath(home, projectId, rel);
      if (await realpath(file) !== path.join(base, rel)) throw Error('moved');
      const info = await stat(file);
      if (!info.isFile() || !info.size) throw Error('not a file');
      const key = [file, info.size, info.mtimeMs].join('\n');
      let id = hashes.get(key);
      if (!id) {
        id = await mediaId(file);
        if (hashes.size > 2000) hashes.clear();
        hashes.set(key, id);
      }
      ids.set(rel, id);
      if (!media.some((m) => m.id === id)) media.push({id, source: 'server', path: rel, bytes: info.size});
    } catch {
      missing.push(rel);
    }
  }
  if (missing.length) throw invalid('missing_media', {missing});
  const rewritten = rewritePaths(job, ids);
  return {projectId, label, recipe: {version: rewritten.look?.peakNormalize ? 3 : rewritten.look?.renderRange ? 2 : 1, job: rewritten}, media};
}

function reply(res, status, value, headers = {}) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers});
  res.end(value === undefined ? undefined : JSON.stringify(value));
}

async function readJson(req, limit) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return {error: 415};
  if (Number(req.headers['content-length'] || 0) > limit) { req.resume(); return {error: 413}; }
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) return {error: 413};
    chunks.push(chunk);
  }
  if (!length) return {value: {}};
  try { return {value: JSON.parse(Buffer.concat(chunks).toString('utf8'))}; } catch { return {error: 400}; }
}

const isInt = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
// The renderer's play link (integrations/neko-studio-renderer/results.mjs): loopback only, one random token.
const LOCAL_URL = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/r\/[A-Za-z0-9_-]{43}\.mp4$/;
export const LOCAL_URL_MAX_MS = 24 * 3600_000;
/** Play link and where the file is (home shown as ~), both optional; dropped when malformed. */
function localResult({localUrl, localUntil, location}, now) {
  const extra = {};
  const port = typeof localUrl === 'string' ? Number(LOCAL_URL.exec(localUrl)?.[1]) : 0;
  if (port && port <= 65535 && isInt(localUntil, now + 1, now + LOCAL_URL_MAX_MS)) Object.assign(extra, {localUrl, localUntil});
  if (typeof location === 'string' && location.length <= 400 && !/[\u0000-\u001f\u007f]/.test(location) && /^(?:~|\/|[A-Za-z]:\\)/.test(location)) extra.location = location;
  return extra;
}
/** Metadata a device may report for a finished render, plus its optional play link and location. */
export function checkResult(value, now = Date.now()) {
  if (!value || typeof value !== 'object') return null;
  const {width, height, fps, durationMs, bytes, sha256, filename} = value;
  const name = typeof filename === 'string' ? filename.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
  if (!isInt(width, 1, 16384) || !isInt(height, 1, 16384) || typeof fps !== 'number' || !(fps > 0 && fps <= 240) ||
      !isInt(durationMs, 1, 86_400_000) || !isInt(bytes, 1, Number.MAX_SAFE_INTEGER) || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) ||
      !name || name.length > 200 || /[/\\]/.test(name)) return null;
  return {width, height, fps, durationMs, bytes, sha256, filename: name, ...localResult(value, now)};
}

/**
 * renders   -> createPgRenderStore (db/render-store.mjs)
 * auth      -> createPgAuthStore: verifies the device's bearer token
 * workHome  -> account work folder
 * signMedia -> (account, project, path) => short-lived URL on the media origin
 */
export function createRenderJobs({readDraft, registerSources, readSources=async()=>[], renders, auth, workHome, signMedia, now = Date.now, claimPollMs = 5000}) {
  const deviceLimit = limiter(240, 60_000, now);
  const createLimit = limiter(30, 10 * 60_000, now);
  const hashes = new Map();
  const waiters = new Map();
  const wake = (account) => { for (const fn of waiters.get(account) ?? []) fn(); };
  function nextWake(account, ms) {
    return new Promise((resolve) => {
      const set = waiters.get(account) ?? waiters.set(account, new Set()).get(account);
      const done = () => { clearTimeout(timer); set.delete(done); if (!set.size) waiters.delete(account); resolve(); };
      const timer = setTimeout(done, ms);
      set.add(done);
    });
  }
  const sourceLimit = limiter(20, 60_000, now);
  const bridge = sourceBridge(wake);
  const projectName = async (account, projectId) =>
    (await readSessionState(workHome(account))).sessions.find((s) => s.sessionId === projectId)?.projectName || projectId;
  const signedMedia = (job) => job.media.map((m) => m.source === 'server'
    ? {id: m.id, bytes: m.bytes, url: signMedia(job.accountId, job.projectId, m.path)} : {id: m.id});

  async function authenticate(req, res, url) {
    if (req.headers.origin !== undefined && req.headers.origin !== url.origin) { reply(res, 403); return null; }
    const token = /^Bearer (\S{1,200})$/.exec(req.headers.authorization ?? '')?.[1];
    const bearer = (error) => reply(res, 401, {error}, {'WWW-Authenticate': `Bearer error="${error}"`});
    if (!token) { bearer('invalid_request'); return null; }
    const verified = await auth.verifyAccess(token);
    if (verified.status !== 'ok' || verified.grant.resource !== resourceUrl(url.origin)) { bearer('invalid_token'); return null; }
    // MCP read/edit connections never pull render jobs.
    if (!isRenderGrant(verified.grant)) { reply(res, 403, {error: 'insufficient_scope'}, {'WWW-Authenticate': 'Bearer error="insufficient_scope", scope="render"'}); return null; }
    if (deviceLimit(verified.grant.id)) { reply(res, 429, {error: 'slow_down'}, {'Retry-After': '30'}); return null; }
    return verified.grant;
  }

  /** /api/render-device/* — bearer render token, no cookie. */
  async function device(req, res, url) {
    const grant = await authenticate(req, res, url);
    if (!grant) return;
    const account = grant.accountId;
    if (url.pathname === '/api/render-device/status' && req.method === 'GET') {
      await renders.seen(grant, {version: clean(url.searchParams.get('version'), 40), platform: clean(url.searchParams.get('platform'), 40), busy: false});
      return reply(res, 200, {device: {id: grant.id, name: grant.mcpClientName || grant.clientName}, account, queued: await renders.queuedCount(account)});
    }
    if (req.method !== 'POST') return reply(res, 405, undefined, {Allow: 'POST'});
    const {value, error} = await readJson(req, DEVICE_BODY_LIMIT);
    if (error) return reply(res, error);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return reply(res, 400);
    const info = {version: clean(value.version, 40), platform: clean(value.platform, 40)};
    if (url.pathname === '/api/render-device/claim') {
      const wait = Math.max(0, Math.min(CLAIM_WAIT_MAX_S, Number.isFinite(value.wait) ? value.wait : 0)) * 1000;
      const deadline = now() + wait;
      let closed = false;
      res.once('close', () => { closed = true; });
      for (;;) {
        await renders.seen(grant, {...info, busy: false});
        if (closed) return;
        const job = await renders.claim(grant);
        if (job) {
          return await sendPacked(req, res, 200, {job: {id: job.id, projectId: job.projectId, projectName: await projectName(account, job.projectId), label: job.label,
            recipe: job.recipe, media: signedMedia(job), leaseMs: RENDER_LEASE_MS}});
        }
        const sources = bridge.claim(account, value.sourcePort);
        if (sources) return reply(res, 200, {sources});
        const left = deadline - now();
        if (left <= 0) return reply(res, 204);
        await nextWake(account, Math.min(left, claimPollMs));
      }
    }
    const match = /^\/api\/render-device\/jobs\/([a-f0-9]{16})\/(heartbeat|media|complete|fail)$/.exec(url.pathname);
    if (!match) return reply(res, 404);
    const [, id, action] = match;
    if (action === 'heartbeat') {
      const done = isInt(value.done, 0, 100_000) ? value.done : 0, total = isInt(value.total, 0, 100_000) ? value.total : 0;
      const result = await renders.heartbeat(grant, id, {stage: clean(value.stage, 40) || null, done, total});
      await renders.seen(grant, {...info, busy: result?.status === 'rendering'});
      return result ? reply(res, 200, result) : reply(res, 404);
    }
    if (action === 'media') {
      const job = await renders.held(grant, id);
      if (!job || !['claimed', 'rendering'].includes(job.status)) return reply(res, 404);
      return reply(res, 200, {media: signedMedia(job)});
    }
    if (action === 'complete') {
      const result = checkResult(value, now());
      if (!result) return reply(res, 400, {error: 'invalid_result'});
      const outcome = await renders.finish(grant, id, {result});
      return outcome ? reply(res, outcome.changed ? 200 : 409, {status: outcome.status}) : reply(res, 404);
    }
    const job = await renders.held(grant, id);
    if (!job) return reply(res, 404);
    const ids = new Set(job.media.map((m) => m.id));
    const code = FAIL_CODES.includes(value.code) ? value.code : 'render_failed';
    const missing = Array.isArray(value.missing) ? [...new Set(value.missing.filter((m) => ids.has(m)))].slice(0, MAX_MEDIA) : [];
    const message = clean(value.message, 300);
    const outcome = await renders.finish(grant, id, {error: message ? code + ': ' + message : code, missing});
    return outcome ? reply(res, outcome.changed ? 200 : 409, {status: outcome.status}) : reply(res, 404);
  }

  /** /api/render-jobs* — signed-in browser session for `account`, same-origin already checked by the caller. */
  async function browser(req, res, url, account) {
    if (url.pathname === '/api/render-jobs/sources' && req.method === 'PUT' && registerSources) {
      if(req.headers.origin!==url.origin)return reply(res,403);
      const {value,error}=await readJson(req,DEVICE_BODY_LIMIT);
      if(error)return reply(res,error);
      const {project,ids}=value??{};
      if(typeof project!=='string'||!PROJECT.test(project)||!Array.isArray(ids)||!ids.length||ids.length>MAX_MEDIA||
        ids.some(x=>typeof x!=='string'||!DEVICE_MEDIA.test(x)))return reply(res,400);
      if(!(await readSessionState(workHome(account))).sessions.some(s=>s.sessionId===project))return reply(res,404);
      const added=await registerSources(account,project,[...new Set(ids)]);
      return reply(res,200,{added});
    }
    if (url.pathname === '/api/render-jobs/sources' && req.method === 'GET') {
      const id=url.searchParams.get('project');
      res.setHeader('Cache-Control','no-store');
      if(!id||!PROJECT.test(id))return reply(res,400);
      if(!(await readSessionState(workHome(account))).sessions.some(s=>s.sessionId===id))return reply(res,404);
      return reply(res,200,{ids:await readSources(account,id)});
    }
    if (url.pathname === '/api/render-jobs/sources' && req.method === 'POST') {
      if (req.headers.origin !== url.origin) return reply(res, 403);
      if (sourceLimit(account)) return reply(res, 429);
      res.setHeader('Cache-Control', 'no-store');
      const {value, error} = await readJson(req, DEVICE_BODY_LIMIT);
      if (error) return reply(res, error);
      const id = value?.project;
      if (!readDraft || typeof id !== 'string' || !PROJECT.test(id) || !Array.isArray(value.ids)) return reply(res, 400);
      if (!(await readSessionState(workHome(account))).sessions.some(s => s.sessionId === id)) return reply(res, 404);
      const {data} = await readDraft(account, id);
      const saved = new Set(mediaPaths(data));
      if(value.ids.some(x=>typeof x==='string'&&DEVICE_MEDIA.test(x)&&!saved.has(x))){
        for(const path of await readSources(account,id))saved.add(path);
      }
      const ids = [...new Set(value.ids)].filter(x => typeof x === 'string' && DEVICE_MEDIA.test(x) && saved.has(x)).slice(0, MAX_MEDIA);
      const result = await bridge.request(account, ids, id);
      return result ? reply(res, 200, result) : reply(res, 204);
    }
    if (url.pathname === '/api/render-jobs' && req.method === 'GET') {
      const project = url.searchParams.get('project');
      if (project !== null && !PROJECT.test(project)) return reply(res, 400);
      const devices = await renders.devices(account);
      return reply(res, 200, {online: devices.some((d) => d.online), onlineWindowMs: RENDER_ONLINE_MS, devices, jobs: await renders.list(account, {projectId: project})});
    }
    if (url.pathname === '/api/render-jobs' && req.method === 'POST') {
      if (req.headers.origin !== url.origin) return reply(res, 403);
      if (createLimit(account)) return reply(res, 429, {error: 'slow_down'}, {'Retry-After': '60'});
      const {value, error} = await readJson(req, RECIPE_LIMIT + 4096);
      if (error) return reply(res, error, {error: error === 413 ? 'too_large' : 'invalid_job'});
      let prepared;
      try {
        prepared = await prepareJob(value, {home: workHome(account), hashes});
      } catch (e) {
        if (e?.statusCode) return reply(res, e.statusCode, {error: e.code, ...(e.missing ? {missing: e.missing} : {}), ...(e.field ? {field: e.field} : {})});
        throw e;
      }
      // The PC notes this next to the finished file, so local tools can tell which cut it shows.
      const revision = await Promise.resolve(readDraft?.(account, prepared.projectId)).then((saved) => renderedRevision(value.job, value.origin, saved ?? undefined)).catch(() => null);
      if (revision) prepared.recipe.timelineRevision = revision;
      // What was known about the captions when this was rendered. Facts for later, not a condition.
      prepared.recipe.captions = captionFacts(value.job.shots);
      prepared.facts = {...(revision ? {revision} : {}), captions: prepared.recipe.captions};
      try {
        const job = await renders.create(account, prepared);
        wake(account);
        return reply(res, 201, {job});
      } catch (e) {
        if (e?.statusCode === 409) return reply(res, 409, {error: 'too_many_jobs'});
        throw e;
      }
    }
    const cancel = /^\/api\/render-jobs\/([a-f0-9]{16})\/cancel$/.exec(url.pathname);
    if (cancel && req.method === 'POST') {
      if (req.headers.origin !== url.origin) return reply(res, 403);
      const job = await renders.cancel(account, cancel[1]);
      return job ? reply(res, 200, {job}) : reply(res, 404);
    }
    return reply(res, 404);
  }

  return {device, browser, wake};
}

export const isRenderDevicePath = (pathname) => pathname.startsWith('/api/render-device/');
export const isRenderJobsPath = (pathname) => pathname === '/api/render-jobs' || pathname.startsWith('/api/render-jobs/');
