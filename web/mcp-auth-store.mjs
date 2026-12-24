// Account MCP credentials: one grant ("device") per OAuth authorization or
// manual connection, each with short-lived access tokens and rotating refresh
// tokens. Policy and validation live here; the PostgreSQL store is
// createPgAuthStore in db/stores.mjs. Only SHA-256 hashes are stored.
//
// Rotation: each refresh marks the presented refresh token rotated and issues
// a new pair. Presenting an already-rotated refresh token is treated as theft
// and revokes the whole grant (both access and refresh tokens).
import {createHash} from 'node:crypto';

// Two kinds of connection. An agent can use every project tool in all of the account's projects.
// A render device (integrations/neko-studio-renderer) holds `render` alone: it pulls render jobs
// and never sees MCP tools, and agents never pull jobs.
// Agents keep the scope names OAuth clients and installed bridges already ask for and store.
export const AGENT_SCOPES = ['read', 'edit'];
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

export const hashSecret = (value) => createHash('sha256').update(value).digest('hex');
const invalid = (message) => Object.assign(new Error(message), {statusCode: 400, code: 'MCP_GRANT_INVALID'});
const clean = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** First product tokens of a User-Agent, enough to tell devices apart. */
export function summarizeUserAgent(ua) {
  const text = clean(ua, 300);
  if (!text) return '';
  return text.split(' ').slice(0, 2).join(' ').slice(0, 80);
}

/** The scopes a connection holds: `render` when it asked for exactly that, else the agent scopes. Throws 400 on a mix. */
export function connectionScopes(scopes) {
  if (!scopes.includes(RENDER_SCOPE)) return AGENT_SCOPES;
  if (scopes.length > 1) throw invalid('The render scope cannot be combined.');
  return [RENDER_SCOPE];
}
