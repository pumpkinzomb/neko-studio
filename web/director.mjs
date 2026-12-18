// Server side of the AI director. It reuses the configured OpenAI-compatible
// chat endpoint. The browser never supplies a URL, key or model, and nothing
// from the provider's error body is passed back. One plain chat completion per
// explicit request: no tools, no retries, bounded in size and time.
import {
  buildDirectorMessages,
  checkDirectorRequest,
  normalizeDirectorRequest,
  parseDirectorAnswer,
} from './director-core.mjs';
import {
  buildProductionMessages,
  checkProductionRequest,
  normalizeProductionRequest,
  parseProductionAnswer,
} from './production-core.mjs';

export const DIRECTOR_REQUEST_MAX_BYTES = 8_192;
export const DIRECTOR_RESPONSE_MAX_BYTES = 256_000;
export const DIRECTOR_MAX_TOKENS = 2_000;
// A whole work is one answer with every scene and shot in it.
export const PRODUCTION_RESPONSE_MAX_BYTES = 768_000;
export const PRODUCTION_MAX_TOKENS = 12_000;
const DEFAULT_TIMEOUT_MS = 90_000;

export class DirectorError extends Error {
  constructor(status, code, message, detail) {
    super(message);
    this.status = status;
    this.code = code;
    if (detail) this.detail = detail;
  }
}

export function directorTimeout(env = process.env) {
  const value = Number(env.VIMAX_DIRECTOR_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.max(value, 5_000), 180_000) : DEFAULT_TIMEOUT_MS;
}

/** Public view of the endpoint: never the key or the full URL. */
export function describeEndpoint(endpoint) {
  const url = endpointUrl(endpoint?.baseUrl);
  return {
    configured: Boolean(url && endpoint.apiKey && endpoint.model),
    model: typeof endpoint?.model === 'string' ? endpoint.model : '',
    host: url ? url.host : '',
  };
}

function endpointUrl(baseUrl) {
  if (typeof baseUrl !== 'string' || !baseUrl) return null;
  try {
    const url = new URL(baseUrl);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

/**
 * Same-origin JSON only. A browser always sends Origin on a cross-site POST;
 * Sec-Fetch-Site catches the rest.
 */
export function sameOriginJson(headers, origin) {
  if (!String(headers['content-type'] || '').startsWith('application/json')) return false;
  if (headers.origin && headers.origin !== origin) return false;
  const site = headers['sec-fetch-site'];
  return !site || site === 'same-origin' || site === 'none';
}

/**
 * Runs one director call. `body` is the parsed browser JSON. `kind` selects a
 * single shot (default) or a whole work ('production'); each has its own
 * request check and answer check. Resolves to {plan} or {production}; rejects
 * with DirectorError.
 */
export async function runDirector(body, {endpoint, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS, signal} = {}) {
  if (!body || typeof body !== 'object' || body.consent !== true) {
    throw new DirectorError(400, 'consent', 'Confirm the request before sending it.');
  }
  const kind = body.kind ?? 'shot';
  if (kind !== 'shot' && kind !== 'production') throw new DirectorError(400, 'request', 'Invalid director request.', 'kind');
  const production = kind === 'production';
  const issue = production ? checkProductionRequest(body) : checkDirectorRequest(body);
  if (issue) throw new DirectorError(400, 'request', 'Invalid director request.', issue);
  const request = production ? normalizeProductionRequest(body) : normalizeDirectorRequest(body);
  const url = endpointUrl(endpoint?.baseUrl);
  if (!url || !endpoint.apiKey || !endpoint.model) {
    throw new DirectorError(409, 'notConfigured', 'No LLM is configured. Add one in Settings or use the copy and paste route.');
  }
  const messages = production ? buildProductionMessages(request) : buildDirectorMessages(request);
  const content = await completeOnce(url, endpoint, messages, {
    fetchImpl, timeoutMs, signal,
    maxTokens: production ? PRODUCTION_MAX_TOKENS : DIRECTOR_MAX_TOKENS,
    maxBytes: production ? PRODUCTION_RESPONSE_MAX_BYTES : DIRECTOR_RESPONSE_MAX_BYTES,
  });
  if (production) {
    const answer = parseProductionAnswer(content, request);
    if (!answer.ok) throw new DirectorError(422, 'invalidPlan', 'The LLM answer did not pass the production check.', {code: answer.code, path: answer.path});
    return {production: answer.production};
  }
  const answer = parseDirectorAnswer(content, request);
  if (!answer.ok) throw new DirectorError(422, 'invalidPlan', 'The LLM answer did not pass the plan check.', {code: answer.code, path: answer.path});
  return {plan: answer.plan};
}

/** One plain chat completion. Resolves to the assistant text. */
async function completeOnce(url, endpoint, {system, user}, {fetchImpl, timeoutMs, signal, maxTokens, maxBytes}) {
  const target = url.href.replace(/\/+$/, '') + '/chat/completions';
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const forwardAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', forwardAbort, {once: true});

  let text;
  try {
    let response;
    try {
      response = await fetchImpl(target, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${endpoint.apiKey}`},
        body: JSON.stringify({
          model: endpoint.model,
          messages: [{role: 'system', content: system}, {role: 'user', content: user}],
          max_tokens: maxTokens,
          temperature: 0.7,
          stream: false,
        }),
        signal: controller.signal,
        redirect: 'error',
      });
    } catch {
      throw abortOr(timedOut, signal) ?? new DirectorError(502, 'unreachable', 'Could not reach the LLM provider.');
    }
    if (!response.ok) {
      // Drop the body: provider errors can echo request details.
      try { await response.body?.cancel(); } catch { /* already closed */ }
      throw providerStatusError(response.status);
    }
    try {
      text = await readLimited(response, maxBytes);
    } catch (error) {
      if (error instanceof DirectorError) throw error;
      throw abortOr(timedOut, signal) ?? new DirectorError(502, 'unreachable', 'The LLM response was interrupted.');
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }

  let content;
  try {
    const payload = JSON.parse(text);
    content = payload?.choices?.[0]?.message?.content;
  } catch {
    content = undefined;
  }
  if (typeof content !== 'string' || !content.trim()) {
    throw new DirectorError(502, 'badResponse', 'The LLM returned no usable answer.');
  }
  return content;
}

function abortOr(timedOut, signal) {
  if (timedOut) return new DirectorError(504, 'timeout', 'The LLM did not answer in time.');
  if (signal?.aborted) return new DirectorError(499, 'cancelled', 'The request was cancelled.');
  return null;
}

function providerStatusError(status) {
  if (status === 401 || status === 403) return new DirectorError(502, 'auth', 'The LLM provider rejected the configured key.');
  if (status === 429) return new DirectorError(502, 'rateLimited', 'The LLM provider is rate limiting requests.');
  return new DirectorError(502, 'provider', `The LLM provider returned HTTP ${status}.`);
}

async function readLimited(response, maxBytes) {
  if (!response.body) return await response.text();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      try { await reader.cancel(); } catch { /* already closed */ }
      throw new DirectorError(502, 'tooLarge', 'The LLM response was too large.');
    }
    text += decoder.decode(value, {stream: true});
  }
  return text + decoder.decode();
}

/**
 * HTTP handlers for GET/POST /api/director. `loadEndpoint` reads the server's
 * own configuration on each call so Settings changes apply without restart.
 */
export function createDirectorRoute({loadEndpoint, fetchImpl = fetch, timeoutMs = directorTimeout()}) {
  let running = false;

  async function status(response) {
    let endpoint;
    try {
      endpoint = await loadEndpoint();
    } catch {
      // A YAML parse error can quote the file, key included.
      return sendJson(response, 500, {error: 'Could not read the LLM settings.', code: 'internal'});
    }
    sendJson(response, 200, describeEndpoint(endpoint));
  }

  async function run(request, response, origin) {
    if (!sameOriginJson(request.headers, origin)) {
      request.resume();
      return sendJson(response, 403, {error: 'Expected a same-origin JSON request.', code: 'origin'});
    }
    let body;
    try {
      body = JSON.parse(await readBody(request, DIRECTOR_REQUEST_MAX_BYTES));
    } catch (error) {
      if (error instanceof DirectorError) return sendJson(response, error.status, {error: error.message, code: error.code});
      return sendJson(response, 400, {error: 'Expected a JSON body.', code: 'request'});
    }
    if (running) return sendJson(response, 409, {error: 'The AI director is already working on a request.', code: 'busy'});
    running = true;
    // Closing the page or pressing Cancel stops the upstream call.
    const disconnected = new AbortController();
    const onClose = () => { if (!response.writableEnded) disconnected.abort(); };
    response.on('close', onClose);
    try {
      const endpoint = await loadEndpoint();
      const result = await runDirector(body, {endpoint, fetchImpl, timeoutMs, signal: disconnected.signal});
      sendJson(response, 200, result);
    } catch (error) {
      if (error instanceof DirectorError) {
        sendJson(response, error.status, {error: error.message, code: error.code, ...(error.detail ? {detail: error.detail} : {})});
      } else {
        // Config read failures and the like: keep the message generic.
        sendJson(response, 500, {error: 'The AI director failed.', code: 'internal'});
      }
    } finally {
      running = false;
      response.off('close', onClose);
    }
  }

  return {status, run};
}

async function readBody(request, maxBytes) {
  const declared = Number(request.headers['content-length'] || 0);
  if (declared > maxBytes) {
    request.resume();
    throw new DirectorError(413, 'tooLarge', 'The request is too large.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new DirectorError(413, 'tooLarge', 'The request is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size).toString('utf8');
}

function sendJson(response, status, payload) {
  if (response.writableEnded || response.destroyed) return;
  response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  response.end(JSON.stringify(payload));
}
