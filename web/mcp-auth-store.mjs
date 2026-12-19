// Account MCP credentials: one grant ("device") per OAuth authorization or
// manual connection, each with short-lived access tokens and rotating refresh
// tokens. Policy and validation live here; the PostgreSQL store is
// createPgAuthStore in db/stores.mjs. Only SHA-256 hashes are stored.
//
// Rotation: each refresh marks the presented refresh token rotated and issues
// a new pair. Presenting an already-rotated refresh token is treated as theft
// and revokes the whole grant (both access and refresh tokens).
import {createHash} from 'node:crypto';

export const MCP_SCOPES = ['read', 'edit', 'render'];
export const GRANTABLE_SCOPES = ['read', 'edit'];
// A render device (integrations/neko-studio-renderer) holds `render` alone: it
// pulls render jobs and never sees MCP tools, and read/edit grants never pull jobs.
export const RENDER_SCOPE = 'render';
export const isRenderGrant = (grant) => grant?.scopes?.length === 1 && grant.scopes[0] === RENDER_SCOPE;
// Per grant type. OAuth clients refresh on their own, so their access tokens
// stay short. Manual tokens are pasted by hand, so they last a week. Both
// refresh tokens rotate and slide: each refresh issues a fresh 30-day token.
// No absolute lifetime cap (owner decision, 2026-12-19).
export const TOKEN_TTL_MS = {
  oauth: {access: 3600_000, refresh: 30 * 24 * 3600_000},
  manual: {access: 7 * 24 * 3600_000, refresh: 30 * 24 * 3600_000},
};
export const CODE_TTL_MS = 5 * 60_000;
export const MAX_ACTIVE_GRANTS = 50;
export const MAX_PROJECTS = 100;
const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/;

export const hashSecret = (value) => createHash('sha256').update(value).digest('hex');
const invalid = (message) => Object.assign(new Error(message), {statusCode: 400, code: 'MCP_GRANT_INVALID'});
const clean = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** First product tokens of a User-Agent, enough to tell devices apart. */
export function summarizeUserAgent(ua) {
  const text = clean(ua, 300);
  if (!text) return '';
  return text.split(' ').slice(0, 2).join(' ').slice(0, 80);
}

/** Normalizes scopes and an optional project allowlist. Throws 400. */
export function checkAccess({scopes, projects = null}) {
  if (!Array.isArray(scopes) || scopes.some((s) => !MCP_SCOPES.includes(s))) throw invalid('Invalid scopes.');
  if (scopes.includes(RENDER_SCOPE)) {
    if (scopes.some((s) => s !== RENDER_SCOPE) || projects !== null) throw invalid('The render scope cannot be combined.');
    return {scopes: [RENDER_SCOPE], projects: null};
  }
  const granted = GRANTABLE_SCOPES.filter((s) => scopes.includes(s));
  if (!granted.includes('read')) throw invalid('The read scope is required.');
  if (projects !== null) {
    if (!Array.isArray(projects) || !projects.length || projects.length > MAX_PROJECTS ||
        projects.some((p) => typeof p !== 'string' || !PROJECT_ID.test(p))) throw invalid('Invalid project list.');
    projects = [...new Set(projects)];
  }
  return {scopes: granted, projects};
}
