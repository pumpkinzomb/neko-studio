// Saves a planner production (web/src/production.ts) as a real project.
// POST creates the project through SessionIndex.create in the Python runtime,
// keyed by the production's first scene id; GET reads it back; PUT replaces
// shot plans of the same production. Requests run one at a time, together with
// the storyboard route (production-storyboard.mjs).
import {execFile, spawn} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {mkdir, lstat, readFile, rename, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {DIRECTOR_LANGUAGES, DIRECTOR_PRESETS} from './director-core.mjs';
import {
  PRODUCTION_MAX_SCENES,
  PRODUCTION_MAX_SECONDS,
  PRODUCTION_MAX_SHOTS,
  PRODUCTION_MIN_SECONDS,
} from './production-core.mjs';

const ROUTE = '/api/production-projects';
const MAX_BODY = 1_000_000;
const MAX_TEXT = 4000;
const MAX_ID = 128;
const MAX_BEATS = 24;
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/;
const TOP_TEXT = ['idea', 'title', 'synopsis', 'style', 'continuity', 'avoid'];
const PLAN_TEXT = ['scene', 'style', 'subject', 'background', 'sound', 'avoid'];

/** Creates an empty project like the New project dialog and returns its id. The caller has checked the name (1-64 characters, trimmed). */
export async function createEmptyProject({root, python, env, name}) {
  const {command, args} = python();
  const {stdout} = await promisify(execFile)(command, [...args, '-c',
    'from agent_runtime.session_index import SessionIndex; import sys; print(SessionIndex(".").create(project_name=sys.argv[1])["session_id"])', name],
  {cwd: root, env, timeout: 15_000});
  const id = stdout.trim();
  if (!SESSION_ID.test(id)) throw new Error('Could not create the project.');
  return id;
}

/** A clean copy of a well-formed production, or null. Mirrors parseProduction. */
export function checkProduction(value) {
  if (!isRecord(value) || value.version !== 1) return null;
  if (!DIRECTOR_PRESETS.includes(value.preset) || !DIRECTOR_LANGUAGES.includes(value.language)) return null;
  const seconds = value.targetSeconds;
  if (!Number.isInteger(seconds) || seconds < PRODUCTION_MIN_SECONDS || seconds > PRODUCTION_MAX_SECONDS) return null;
  if (!TOP_TEXT.every((field) => text(value[field]))) return null;
  if (!Array.isArray(value.scenes) || !value.scenes.length || value.scenes.length > PRODUCTION_MAX_SCENES) return null;
  const ids = new Set();
  const scenes = [];
  let count = 0;
  for (const scene of value.scenes) {
    if (!isRecord(scene) || !id(scene.id) || ids.has(scene.id)) return null;
    if (!text(scene.title) || !text(scene.setting) || !text(scene.summary)) return null;
    if (!Array.isArray(scene.shots) || !scene.shots.length) return null;
    ids.add(scene.id);
    const shots = [];
    for (const shot of scene.shots) {
      if (++count > PRODUCTION_MAX_SHOTS || !isRecord(shot) || !id(shot.id) || ids.has(shot.id)) return null;
      ids.add(shot.id);
      const plan = checkPlan(shot.plan);
      if (!plan) return null;
      shots.push({id: shot.id, plan});
    }
    scenes.push({id: scene.id, title: scene.title, setting: scene.setting, summary: scene.summary, shots});
  }
  const production = {version: 1, preset: value.preset, targetSeconds: seconds, language: value.language};
  for (const field of TOP_TEXT) production[field] = value[field];
  production.scenes = scenes;
  return production;
}

function checkPlan(value) {
  if (!isRecord(value) || value.version !== 1 || !DIRECTOR_PRESETS.includes(value.preset)) return null;
  if (!PLAN_TEXT.every((field) => text(value[field])) || !storedNumber(value.duration)) return null;
  if (!Array.isArray(value.beats) || value.beats.length > MAX_BEATS) return null;
  const beats = [];
  for (const beat of value.beats) {
    if (!isRecord(beat) || !storedNumber(beat.start) || !storedNumber(beat.end)) return null;
    if (!text(beat.camera) || !text(beat.action) || (beat.id !== undefined && !id(beat.id))) return null;
    beats.push({...(beat.id === undefined ? {} : {id: beat.id}), start: beat.start, end: beat.end, camera: beat.camera, action: beat.action});
  }
  const plan = {version: 1, preset: value.preset, duration: value.duration};
  for (const field of PLAN_TEXT) plan[field] = value[field];
  plan.beats = beats;
  return plan;
}

/** True when next is the same production as saved with only shot plans changed. */
export function sameProduction(saved, next) {
  const {scenes: a, ...savedTop} = saved;
  const {scenes: b, ...nextTop} = next;
  if (JSON.stringify(savedTop) !== JSON.stringify(nextTop) || a.length !== b.length) return false;
  return a.every((scene, i) => {
    const other = b[i];
    return scene.id === other.id && scene.title === other.title && scene.setting === other.setting &&
      scene.summary === other.summary && scene.shots.length === other.shots.length &&
      scene.shots.every((shot, j) => shot.id === other.shots[j].id);
  });
}

export function createProductionProjectsRoute({repoRoot, pythonCommand, env, sessionExists, isBusy, onCreated = () => {}}) {
  let queue = Promise.resolve();
  let running = 0;

  // One request at a time, so overlapping submits see each other's result.
  function serialize(work) {
    running++;
    const result = queue.then(work);
    queue = result.catch(() => {}).finally(() => { running--; });
    return result;
  }

  async function handle(request, response, url) {
    if (url.pathname !== ROUTE) return false;
    if (request.method === 'GET') {
      const sessionId = url.searchParams.get('sessionId') || '';
      if (!SESSION_ID.test(sessionId)) return send(response, 400, {error: 'Invalid project id.'});
      if (!await sessionExists(sessionId)) return send(response, 404, {error: 'Project not found.'});
      const saved = await readSaved(sessionId);
      return send(response, 200, {production: saved?.production ?? null});
    }
    if (request.method !== 'POST' && request.method !== 'PUT') return false;
    if (!request.headers['content-type']?.startsWith('application/json') ||
        (request.headers.origin && request.headers.origin !== url.origin)) {
      return send(response, 403, {error: 'Expected a same-origin JSON request.'});
    }
    const body = await readJson(request);
    const production = checkProduction(body?.production);
    if (!production) return send(response, 400, {error: 'Invalid production.'});
    if (request.method === 'POST') {
      return serialize(async () => {
        if (isBusy()) return send(response, 409, {error: 'Wait for the current operation to finish.'});
        const sessionId = await createProject(production);
        onCreated(sessionId);
        return send(response, 200, {sessionId});
      });
    }
    const sessionId = body.sessionId;
    if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return send(response, 400, {error: 'Invalid project id.'});
    return serialize(async () => {
      if (!await sessionExists(sessionId)) return send(response, 404, {error: 'Project not found.'});
      if (isBusy()) return send(response, 409, {error: 'Wait for the current operation to finish.'});
      const saved = await readSaved(sessionId);
      if (!saved || saved.key !== production.scenes[0].id || !sameProduction(saved.production, production)) {
        return send(response, 409, {error: 'This project holds a different production. Reload it before saving.'});
      }
      const result = await saveProduction(repoRoot, sessionId, production, planRevision(saved.production));
      if (result.status !== 'saved') return send(response, 409, {error: 'Plan changed. Reload before saving.'});
      return send(response, 200, {sessionId});
    });
  }

  const readSaved = (sessionId) => readSavedProduction(repoRoot, sessionId);

  function createProject(production) {
    const {command, args} = pythonCommand();
    return new Promise((resolve, reject) => {
      const worker = spawn(command, [...args, '-m', 'agent_runtime.production_projects'], {
        cwd: repoRoot, env: {...env,NEKO_VIDEO_TYPE:production.preset}, stdio: ['pipe', 'pipe', 'ignore'], timeout: 60_000,
      });
      let output = '';
      worker.stdout.setEncoding('utf8').on('data', (chunk) => { output = (output + chunk).slice(-4096); });
      worker.stdin.on('error', () => {});
      worker.once('error', () => reject(new Error('Could not start the Neko Studio Python runtime.')));
      worker.once('close', (code) => {
        const done = output.match(/^PRODUCTION_PROJECT (\{.*\})$/m);
        const failed = output.match(/^PRODUCTION_PROJECT_ERROR (".*")$/m);
        if (code === 0 && done) {
          const {sessionId} = JSON.parse(done[1]);
          if (typeof sessionId === 'string' && SESSION_ID.test(sessionId)) return resolve(sessionId);
        }
        if (code === 2 && failed) return reject(Object.assign(new Error(JSON.parse(failed[1])), {statusCode: 409}));
        reject(new Error('Could not create the project.'));
      });
      worker.stdin.end(JSON.stringify({action: 'create', production}));
    });
  }

  // Storyboard builds share this queue: they read the production these requests write.
  return {
    handle, serialize, busy: () => running > 0,
    hasProduction: async (sessionId) => (await readSaved(sessionId)) !== null,
  };
}

export const planRevision = plan => createHash('sha256').update(JSON.stringify(plan)).digest('hex');

// The account MCP and web worker can be separate processes. Serialize the
// comparison and atomic replacement on disk, not just in the route queue.
export async function saveProduction(root, id, value, expected) {
  const production = checkProduction(value);
  if (!production || !SESSION_ID.test(id)) return {status:'invalid'};
  const key = production.scenes[0].id;
  const body = JSON.stringify({version:1,key,production}, null, 2) + '\n';
  if (Buffer.byteLength(body) > MAX_BODY) return {status:'invalid',reason:'Plan too large'};
  const {workingRoot,sessionRoot,dir} = productionPaths(root,id);
  const file = path.join(dir,'production.json');
  await assertNoLinksIn([workingRoot,sessionRoot,dir,file]);
  await mkdir(dir,{recursive:true,mode:0o700});
  await assertNoLinksIn([workingRoot,sessionRoot,dir,file]);
  const lock = path.join(dir,'.production.lock');
  const temp = path.join(dir,'.production-'+randomUUID()+'.tmp');
  try { await mkdir(lock,{mode:0o700}); }
  catch (e) { if (e.code==='EEXIST') return {status:'conflict'}; throw e; }
  try {
    const saved = await readSavedProduction(root,id);
    const current = saved ? planRevision(saved.production) : 'new';
    const revision = planRevision(production);
    if (current === revision) return {status:'saved',revision};
    if (expected !== current || (saved && key !== saved.key)) return {status:'conflict',revision:current};
    await writeFile(temp,body,{flag:'wx',mode:0o600});
    await rename(temp,file);
    return {status:'saved',revision};
  } finally {
    await Promise.all([rm(temp,{force:true}),rm(lock,{recursive:true,force:true})]);
  }
}

function productionPaths(repoRoot, sessionId) {
  const workingRoot = path.resolve(repoRoot, '.working_dir');
  return {workingRoot, sessionRoot: path.join(workingRoot, sessionId), dir: path.join(workingRoot, sessionId, 'production')};
}

// Refuses symbolic links anywhere between .working_dir and the file.
async function assertNoLinksIn(paths) {
  for (const entry of paths) {
    const info = await lstat(entry).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
    if (info?.isSymbolicLink()) throw Object.assign(new Error('The project folder is not safe.'), {statusCode: 409});
  }
}

/** {key, production} saved for a project, or null. Throws 409/422 for an unsafe or unreadable file. */
export async function readSavedProduction(repoRoot, sessionId) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return null;
  const {workingRoot, sessionRoot, dir} = productionPaths(repoRoot, sessionId);
  const file = path.join(dir, 'production.json');
  await assertNoLinksIn([workingRoot, sessionRoot, dir, file]);
  let saved;
  try { saved = JSON.parse(await readFile(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw Object.assign(new Error('The saved production is unreadable.'), {statusCode: 422});
  }
  const production = checkProduction(saved?.production);
  if (!production || saved.version !== 1 || saved.key !== production.scenes[0].id) {
    throw Object.assign(new Error('The saved production is unreadable.'), {statusCode: 422});
  }
  return {key: saved.key, production};
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Request body is too large.'), {statusCode: 413});
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Expected JSON.'), {statusCode: 400}); }
}

function send(response, status, payload) {
  response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
  response.end(JSON.stringify(payload));
  return true;
}

function text(value) {
  return typeof value === 'string' && value.length <= MAX_TEXT;
}

function id(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID;
}

// JSON turns NaN into null; the browser's parsePlan accepts both.
function storedNumber(value) {
  return value === null || typeof value === 'number';
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
