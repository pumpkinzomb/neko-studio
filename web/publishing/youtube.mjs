// YouTube Data API v3 adapter: OAuth 2.0 web server flow with PKCE, then one
// resumable upload. Every upload is created private; the browser cannot ask
// for another visibility. Endpoints are fixed constants.
import {discardBody, isLoopbackHost, PublishError, providerFetch, readProviderJson} from './shared.mjs';

export const YOUTUBE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const YOUTUBE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const YOUTUBE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const YOUTUBE_UPLOAD_URL = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
export const YOUTUBE_SCOPE = 'https://www.googleapis.com/auth/youtube.upload';
export const YOUTUBE_CALLBACK_PATH = '/api/publishing/youtube/callback';
const TOKEN_TIMEOUT_MS = 30_000;
const INIT_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 30 * 60_000;
const VIDEO_ID = /^[A-Za-z0-9_-]{6,32}$/;

/**
 * Reads VIMAX_YOUTUBE_CLIENT_ID, VIMAX_YOUTUBE_CLIENT_SECRET and
 * VIMAX_YOUTUBE_REDIRECT_URI. The redirect must be this server's own loopback
 * callback, exactly as registered in the Google Cloud console.
 */
export function readYoutubeConfig(env = process.env) {
  const clientId = String(env.VIMAX_YOUTUBE_CLIENT_ID || '').trim();
  const clientSecret = String(env.VIMAX_YOUTUBE_CLIENT_SECRET || '').trim();
  const redirect = String(env.VIMAX_YOUTUBE_REDIRECT_URI || '').trim();
  if (!clientId || !clientSecret || !redirect) return {available: false, reason: 'notConfigured'};
  let url;
  try { url = new URL(redirect); } catch { return {available: false, reason: 'redirectInvalid'}; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return {available: false, reason: 'redirectInvalid'};
  if (!isLoopbackHost(url.hostname) || url.pathname !== YOUTUBE_CALLBACK_PATH || url.search || url.hash || url.username || url.password) {
    return {available: false, reason: 'redirectInvalid'};
  }
  return {available: true, clientId, clientSecret, redirectUri: url.href, origin: url.origin};
}

export function createYoutubeAdapter(config, {fetchImpl = fetch, now = Date.now} = {}) {
  return {
    id: 'youtube',
    origin: config.origin,
    callbackPath: YOUTUBE_CALLBACK_PATH,

    authorizeUrl({state, codeChallenge}) {
      const url = new URL(YOUTUBE_AUTH_URL);
      url.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        response_type: 'code',
        scope: YOUTUBE_SCOPE,
        access_type: 'online',
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      }).toString();
      return url.href;
    },

    async exchangeCode(code, codeVerifier) {
      const response = await providerFetch(fetchImpl, YOUTUBE_TOKEN_URL, {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: new URLSearchParams({
          code,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: config.redirectUri,
          grant_type: 'authorization_code',
          code_verifier: codeVerifier,
        }).toString(),
      }, TOKEN_TIMEOUT_MS, 'tokenFailed');
      if (!response.ok) {
        await discardBody(response);
        throw new PublishError(502, 'tokenFailed', 'Google did not accept the sign-in.');
      }
      const token = await readProviderJson(response);
      const scopes = String(token?.scope || '').split(' ');
      if (typeof token?.access_token !== 'string' || !token.access_token) {
        throw new PublishError(502, 'tokenFailed', 'Google did not return an access token.');
      }
      if (!scopes.includes(YOUTUBE_SCOPE)) throw new PublishError(403, 'scopeDenied', 'The YouTube upload permission was not granted.');
      const seconds = Number(token.expires_in);
      return {
        accessToken: token.access_token,
        expiresAt: now() + (Number.isFinite(seconds) && seconds > 60 ? seconds - 60 : 60) * 1000,
      };
    },

    async upload({accessToken, title, video}) {
      const init = await providerFetch(fetchImpl, YOUTUBE_UPLOAD_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(video.length),
          'X-Upload-Content-Type': 'video/mp4',
        },
        body: JSON.stringify({snippet: {title}, status: {privacyStatus: 'private'}}),
      }, INIT_TIMEOUT_MS, 'uploadFailed');
      await discardBody(init);
      if (!init.ok) throw statusError(init.status);
      const location = uploadSession(init.headers.get('location'));
      if (!location) throw new PublishError(502, 'uploadFailed', 'YouTube did not open an upload session.');

      const response = await providerFetch(fetchImpl, location, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'video/mp4',
        },
        body: video,
      }, UPLOAD_TIMEOUT_MS, 'uploadFailed');
      if (!response.ok) {
        await discardBody(response);
        throw statusError(response.status);
      }
      const resource = await readProviderJson(response);
      const videoId = typeof resource?.id === 'string' && VIDEO_ID.test(resource.id) ? resource.id : '';
      if (!videoId) throw new PublishError(502, 'uploadUnconfirmed', 'YouTube accepted the file but returned no video ID. Check YouTube Studio before retrying.');
      const privacy = resource?.status?.privacyStatus;
      return {
        channel: 'youtube',
        videoId,
        privacy: typeof privacy === 'string' ? privacy : 'unknown',
        uploadStatus: typeof resource?.status?.uploadStatus === 'string' ? resource.status.uploadStatus : 'unknown',
      };
    },

    async revoke(accessToken) {
      try {
        const response = await providerFetch(fetchImpl, YOUTUBE_REVOKE_URL, {
          method: 'POST',
          headers: {'Content-Type': 'application/x-www-form-urlencoded'},
          body: new URLSearchParams({token: accessToken}).toString(),
        }, TOKEN_TIMEOUT_MS, 'revokeFailed');
        await discardBody(response);
        return response.ok;
      } catch {
        return false;
      }
    },
  };
}

/** The resumable session must stay on Google's upload endpoint. */
function uploadSession(value) {
  if (!value) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.host === 'www.googleapis.com' && url.pathname === '/upload/youtube/v3/videos' ? url.href : '';
  } catch {
    return '';
  }
}

function statusError(status) {
  if (status === 401) return new PublishError(401, 'expired', 'The YouTube sign-in expired. Connect again.');
  if (status === 403) return new PublishError(403, 'forbidden', 'YouTube refused the upload. The channel may need verification or the daily quota is used up.');
  if (status === 429) return new PublishError(429, 'rateLimited', 'YouTube is rate limiting uploads. Try again later.');
  return new PublishError(502, 'uploadFailed', `YouTube returned HTTP ${status}.`);
}
