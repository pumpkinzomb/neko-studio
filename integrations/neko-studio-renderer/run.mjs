// Runs one claimed render job: gather media by content id, run
// `python -m agent_runtime.local_render --stdio`, move the result to a new
// file under the output folder (never overwriting), report metadata.
import {spawn} from 'node:child_process';
import {link, mkdir, rm, stat, unlink} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {exportsDir} from './projects.mjs';
import {createInterface} from 'node:readline';
import {MEDIA_ID, MediaError, fetchToCache, findInFolders, hashes, pruneCache} from './media.mjs';

export const HEARTBEAT_MS = 15_000;
const STDERR_TAIL = 4000;

/** A folder or file name safe on macOS, Windows and Linux. */
export function safeName(value, fallback) {
  const name = String(value ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^\.+/, '').replace(/[. ]+$/, '').slice(0, 80);
  return name && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? name : fallback;
}

const stamp = (date) => date.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

/** Links `source` to `<dir>/<base>.mp4`, `<base> (2).mp4`, ... without ever replacing a file. */
export async function publishUnique(source, dir, base) {
  for (let n = 1; n < 1000; n++) {
    const name = base + (n > 1 ? ` (${n})` : '') + '.mp4';
    try {
      await link(source, path.join(dir, name));
      await unlink(source);
      return name;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  throw new Error('No free output name');
}

/** Where the result is, for the user to find it: the home folder shown as `~`. */
export function displayPath(file, home = os.homedir()) {
  return home && (file === home || file.startsWith(home + path.sep)) ? '~' + file.slice(home.length) : file;
}

/** Every `path` in the recipe must be one of the job's content ids. */
export function checkRecipe(recipe, ids) {
  if (!recipe || recipe.version !== (recipe.job?.look?.peakNormalize ? 3 : recipe.job?.look?.renderRange ? 2 : 1) || !recipe.job || typeof recipe.job !== 'object' || !Array.isArray(recipe.job.shots)) return false;
  let ok = true;
  JSON.stringify(recipe.job, (key, value) => {
    if (key === 'path' && (typeof value !== 'string' || !MEDIA_ID.test(value) || !ids.has(value))) ok = false;
    return value;
  });
  return ok;
}

/**
 * job: the claim response job. api: {heartbeat(id, body), media(id), complete(id, body), fail(id, body)}.
 * ctx: {folders, indexFile, cacheDir, outputRoot, studioRoot, python, signal, log, fetchImpl, heartbeatMs,
 *       results (results.mjs server: a play link for Studio, optional),
 *       recordExport(entry) (exports.mjs: which revision the file came from, optional)}
 * Returns 'done' | 'failed' | 'canceled' | 'lost'.
 */
export async function runJob(job, api, ctx) {
  const log = ctx.log ?? (() => {});
  const ids = new Set((job.media ?? []).map((m) => m.id));
  const total = job.recipe?.job?.shots?.length ?? 0;
  let progress = {stage: 'media', done: 0, total};
  let stopped = null; // 'canceled' | 'lost' | 'stopped'
  let child = null;
  const group = process.platform !== 'win32';
  const stop = (why) => {
    if (stopped) return;
    stopped = why;
    if (child && child.exitCode === null) {
      // The whole process group: FFmpeg children must stop with Python.
      const kill = (signal) => { try { if (group) process.kill(-child.pid, signal); else child.kill(signal); } catch { /* gone */ } };
      kill('SIGTERM');
      setTimeout(() => { if (child.exitCode === null) kill('SIGKILL'); }, 5000).unref();
    }
  };
  async function beat() {
    try {
      const reply = await api.heartbeat(job.id, progress);
      if (!reply) stop('lost');
      else if (reply.status !== 'rendering') stop(reply.status === 'canceled' ? 'canceled' : 'lost');
    } catch (e) { log('heartbeat failed: ' + e.message); }
  }
  const onAbort = () => stop('stopped');
  ctx.signal?.addEventListener('abort', onAbort);
  const timer = setInterval(beat, ctx.heartbeatMs ?? HEARTBEAT_MS);
  const staging = path.join(ctx.outputRoot, '.staging', job.id);
  const fail = async (code, message, missing) => {
    if (stopped && stopped !== 'stopped') return stopped;
    await api.fail(job.id, {code, message: stopped === 'stopped' ? 'renderer stopped' : message, ...(missing?.length ? {missing} : {})}).catch((e) => log('could not report failure: ' + e.message));
    return 'failed';
  };
  try {
    await beat();
    if (stopped) return stopped;
    if (!checkRecipe(job.recipe, ids)) return await fail('invalid_recipe', 'The recipe refers to media outside the job');

    // 1. Media, by content id only.
    const files = new Map();
    let server = job.media.filter((m) => m.url);
    for (let attempt = 0; server.length && attempt < 2; attempt++) {
      const expired = [];
      for (const item of server) {
        if (stopped) return stopped;
        try { files.set(item.id, await fetchToCache(item, ctx.cacheDir, {fetchImpl: ctx.fetchImpl})); }
        catch (e) {
          if (e instanceof MediaError && e.code === 'expired') expired.push(item.id);
          else if (e instanceof MediaError) return await fail(e.code, e.message, [item.id]);
          else throw e;
        }
      }
      if (!expired.length) break;
      // Signed URLs are short-lived: ask for fresh ones for what is left.
      const fresh = await api.media(job.id);
      if (!fresh) { stop('lost'); return 'lost'; }
      server = fresh.media.filter((m) => m.url && expired.includes(m.id));
      if (attempt === 1) return await fail('download_failed', 'Media URLs kept expiring', expired);
    }
    const wanted = new Set(job.media.filter((m) => !m.url && !files.has(m.id)).map((m) => m.id));
    if (wanted.size) {
      const found = await findInFolders(ctx.folders ?? [], wanted, {indexFile: ctx.indexFile});
      for (const [id, file] of found) files.set(id, file);
    }
    await pruneCache(ctx.cacheDir, {keep: new Set(files.values())});
    const missing = [...ids].filter((id) => !files.has(id));
    if (missing.length) {
      return await fail('missing_media', (ctx.folders?.length ? 'Not found in the linked folders' : 'No folders are linked; run `folders add <dir>`') + ` (${missing.length})`, missing);
    }
    if (stopped) return stopped;

    if(ctx.projectUnavailable)return await fail('missing_media','Project folder unavailable');
    // 2. Render into a private staging folder next to the output.
    const projectDir = ctx.projectRoot?await exportsDir(ctx.projectRoot):path.join(ctx.outputRoot, safeName(job.projectName, safeName(job.projectId, 'Project')));
    await mkdir(projectDir, {recursive: true});
    await rm(staging, {recursive: true, force: true});
    await mkdir(staging, {recursive: true, mode: 0o700});
    const output = path.join(staging, 'out.mp4');
    progress = {stage: 'render', done: 0, total};
    await beat();
    if (stopped) return stopped;
    let result = null, stderr = '';
    const code = await new Promise((resolve, reject) => {
      child = spawn(ctx.python, ['-B', '-m', 'agent_runtime.local_render', '--stdio'], {cwd: ctx.studioRoot,
        env: {NEKO_FRAME_ENGINE: process.env.NEKO_FRAME_ENGINE, NEKO_RENDER_WORKERS: process.env.NEKO_RENDER_WORKERS,
          NEKO_PIECE_CACHE: process.env.NEKO_RENDER_CACHE === '0' ? undefined : ctx.cacheDir,
          NEKO_RENDER_BATCH: process.env.NEKO_RENDER_BATCH, NEKO_PREVIEW_ENCODER: process.env.NEKO_PREVIEW_ENCODER,
          PATH: process.env.PATH, HOME: process.env.HOME, LANG: process.env.LANG || 'en_US.UTF-8', PYTHONNOUSERSITE: '1', SYSTEMROOT: process.env.SYSTEMROOT},
        stdio: ['pipe', 'pipe', 'pipe'], detached: group});
      child.once('error', reject);
      child.stderr.on('data', (c) => { stderr = (stderr + c).slice(-STDERR_TAIL); });
      createInterface({input: child.stdout}).on('line', (line) => {
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        if (Number.isInteger(msg?.progress)) {
          progress = msg.progress ? {stage: 'render', done: Math.min(total, msg.progress - 1), total} : {stage: 'encode', done: total, total};
          void beat();
        } else if (msg?.result && typeof msg.result === 'object') result = msg.result;
      });
      child.once('close', resolve);
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify({recipe: job.recipe, files: [...new Set(files.values())], output, preview: job.recipe.job.preview === true}));
    });
    if (stopped) return stopped === 'stopped' ? await fail('render_failed', '') : stopped;
    if (code !== 0 || !result) {
      const reason = stderr.trim().split('\n').filter(Boolean).at(-1) ?? `exit ${code}`;
      log('render failed: ' + stderr.trim().slice(-800));
      return await fail('render_failed', reason.slice(0, 280));
    }
    const info = await stat(output);
    const {id: contentId, sha256} = await hashes(output);
    const filename = await publishUnique(output, projectDir, safeName(job.label, 'render') + '-' + stamp(new Date()));
    progress = {stage: 'done', done: total, total};
    const saved = path.join(projectDir, filename);
    // Without a record the file is still fine; it only has to be picked by hand later.
    await ctx.recordExport?.({project: job.projectId, revision: job.recipe.timelineRevision, captions: job.recipe.captions, partial: job.recipe.job.look?.renderRange !== undefined,
      preview: job.recipe.job.preview === true, format: job.label ?? '', file: saved, contentId})?.catch((e) => log('no revision record: ' + e.message));
    let play = null;
    try { play = await ctx.results?.add(saved); } catch (e) { log('no play link: ' + e.message); }
    const reply = await api.complete(job.id, {width: result.width, height: result.height, fps: result.fps, durationMs: result.durationMs,
      bytes: info.size, sha256, filename, location: displayPath(saved),
      ...(play ? {localUrl: play.url, localUntil: play.expiresAt} : {})});
    log(`saved ${saved}` + (reply ? '' : ' (the job was no longer held by this PC)'));
    return reply ? 'done' : 'lost';
  } catch (e) {
    log('job error: ' + e.message);
    return await fail(e instanceof MediaError ? e.code : 'internal', e.message.slice(0, 280), e.missing);
  } finally {
    clearInterval(timer);
    ctx.signal?.removeEventListener('abort', onAbort);
    await rm(staging, {recursive: true, force: true}).catch(() => {});
  }
}
