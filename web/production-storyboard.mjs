// Offline ViMax storyboard of a saved production (production/production.json).
// GET reads its state; POST (an explicit user action) builds the isolated
// production/vimax/ boards. Both run `python -m agent_runtime.studio_board`
// with a provider-free environment, one request at a time together with the
// production project writes. Nothing here generates media or calls a provider.
import {spawn} from 'node:child_process';

const ROUTE = '/api/production-storyboard';
const MODULE = 'agent_runtime.studio_board';
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/;
const STATES = new Set(['missing', 'ready', 'stale', 'conflict']);
const COUNTS = ['sceneCount', 'shotCount', 'dependencyCount', 'duration', 'changedShots'];
const MAX_BODY = 4096;
const MAX_OUTPUT = 16_384;
const MAX_ERROR = 300;
const TIMEOUT = {status: 20_000, build: 120_000};

// Only what an interpreter (or `uv run`) needs to start. Provider keys and
// other credentials never reach the board worker.
const PASSED_ENV = /^(PATH|PATHEXT|HOME|USERPROFILE|USER|LOGNAME|LANG|LC_[A-Z]+|TZ|TMPDIR|TMP|TEMP|SYSTEMROOT|SYSTEMDRIVE|COMSPEC|WINDIR|APPDATA|LOCALAPPDATA|VIRTUAL_ENV|XDG_CACHE_HOME|XDG_DATA_HOME|UV_[A-Z0-9_]+)$/;
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH)/i;

/** The environment the board worker runs with. */
export function storyboardEnv(source, pythonPath) {
  const env = {};
  for (const [name, value] of Object.entries(source)) {
    if (typeof value === 'string' && PASSED_ENV.test(name) && !SECRET_NAME.test(name)) env[name] = value;
  }
  return {...env, PYTHONPATH: pythonPath, PYTHONIOENCODING: 'utf-8', PYTHONNOUSERSITE: '1',
    UV_OFFLINE: '1', HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1'};
}

/** A clean board state, or null when the value does not match the contract. */
export function checkBoardState(value) {
  if (!isRecord(value) || !STATES.has(value.state)) return null;
  const state = {state: value.state};
  for (const field of COUNTS) {
    const count = value[field];
    if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) return null;
    state[field] = count;
  }
  return state;
}

/** Reads the worker's answer: the last stdout line is the JSON result. */
export function parseBoardOutput(output, code) {
  const line = String(output).trim().split(/\r?\n/).at(-1) || '';
  let value;
  try { value = JSON.parse(line); } catch { value = undefined; }
  if (code === 0) {
    const state = checkBoardState(value);
    if (state) return {state};
  } else if (isRecord(value) && typeof value.error === 'string' && value.error.trim()) {
    return {error: value.error.trim().slice(0, MAX_ERROR), statusCode: 409};
  }
  return {error: 'The storyboard tool returned an unexpected answer.', statusCode: 502};
}

export function createProductionStoryboardRoute({
  repoRoot, pythonCommand, env, sessionExists, hasProduction, isBusy, serialize, onBuilt = () => {},
}) {
  async function handle(request, response, url) {
    if (url.pathname !== ROUTE) return false;
    if (request.method === 'GET') {
      const sessionId = url.searchParams.get('sessionId') || '';
      return serialize(async () => {
        const known = await knownProject(response, sessionId);
        if (!known) return true;
        return answer(response, await runBoard(sessionId, 'status'));
      });
    }
    if (request.method !== 'POST') return false;
    if (!request.headers['content-type']?.startsWith('application/json') ||
        (request.headers.origin && request.headers.origin !== url.origin)) {
      return send(response, 403, {error: 'Expected a same-origin JSON request.'});
    }
    const body = await readJson(request);
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
    return serialize(async () => {
      if (!await knownProject(response, sessionId)) return true;
      if (isBusy()) return send(response, 409, {error: 'Wait for the current operation to finish.'});
      const result = await runBoard(sessionId, 'build');
      if (result.state) onBuilt(sessionId);
      return answer(response, result);
    });
  }

  async function knownProject(response, sessionId) {
    if (!SESSION_ID.test(sessionId)) return !send(response, 400, {error: 'Invalid project id.'});
    if (!await sessionExists(sessionId)) return !send(response, 404, {error: 'Project not found.'});
    if (!await hasProduction(sessionId)) return !send(response, 404, {error: 'This project has no production plan.'});
    return true;
  }

  const runBoard = (sessionId, operation) => runStoryboard({repoRoot, pythonCommand, env, sessionId, operation});

  return {handle};
}

/** Runs the board worker once: {state} or {error, statusCode}. `status` only reads. */
export function runStoryboard({repoRoot, pythonCommand, env, sessionId, operation}) {
  const {command, args} = pythonCommand();
  return new Promise((resolve) => {
    let worker;
    try {
      worker = spawn(command, [...args, '-m', MODULE], {
        cwd: repoRoot, env, stdio: ['pipe', 'pipe', 'ignore'], timeout: TIMEOUT[operation], windowsHide: true,
      });
    } catch {
      return resolve({error: 'Could not start the Neko Studio Python runtime.', statusCode: 500});
    }
    let output = '';
    worker.stdout.setEncoding('utf8').on('data', (chunk) => { output = (output + chunk).slice(-MAX_OUTPUT); });
    worker.stdin.on('error', () => {});
    worker.once('error', () => resolve({error: 'Could not start the Neko Studio Python runtime.', statusCode: 500}));
    worker.once('close', (code, signal) => {
      if (signal) return resolve({error: 'The storyboard tool did not finish in time.', statusCode: 504});
      resolve(parseBoardOutput(output, code));
    });
    worker.stdin.end(JSON.stringify({sessionId, operation}));
  });
}

function answer(response, result) {
  return result.state ? send(response, 200, result.state) : send(response, result.statusCode, {error: result.error});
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
  response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  response.end(JSON.stringify(payload));
  return true;
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
