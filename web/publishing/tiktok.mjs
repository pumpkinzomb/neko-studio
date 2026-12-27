// TikTok Content Posting API adapter, inbox upload only (scope video.upload).
// The video lands in the creator's TikTok inbox as a draft; they finish and
// post it in the TikTok app. Direct post is deliberately not implemented.
//
// Login Kit for web only redirects to a registered HTTPS URL. A local Studio on
// http://127.0.0.1 cannot receive that callback, so this channel stays
// unavailable unless the Studio itself is opened at the registered HTTPS
// origin. There is no callback relay.
import {renewGrant, renewalFields, discardBody, PublishError, providerFetch, readProviderJson} from './shared.mjs';

export const TIKTOK_AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/';
export const TIKTOK_TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
export const TIKTOK_REVOKE_URL = 'https://open.tiktokapis.com/v2/oauth/revoke/';
export const TIKTOK_INBOX_INIT_URL = 'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/';
export const TIKTOK_SCOPE = 'video.upload,user.info.basic';
export const TIKTOK_CALLBACK_PATH = '/api/publishing/tiktok/callback';
/** One chunk carries the whole file; TikTok caps a chunk at 64 MB. */
export const TIKTOK_MAX_BYTES = 64 * 1024 * 1024;
const TOKEN_TIMEOUT_MS = 30_000;
const INIT_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 20 * 60_000;
const PUBLISH_ID = /^[A-Za-z0-9._~-]{1,128}$/;

/**
 * Reads VIMAX_TIKTOK_CLIENT_KEY, VIMAX_TIKTOK_CLIENT_SECRET and
 * VIMAX_TIKTOK_REDIRECT_URI. Fails closed unless the redirect is HTTPS and
 * ends at this route's callback path.
 */
export function readTiktokConfig(env = process.env) {
  const clientKey = String(env.VIMAX_TIKTOK_CLIENT_KEY || '').trim();
  const clientSecret = String(env.VIMAX_TIKTOK_CLIENT_SECRET || '').trim();
  const redirect = String(env.VIMAX_TIKTOK_REDIRECT_URI || '').trim();
  if (!clientKey || !clientSecret) return {available: false, reason: 'notConfigured'};
  if (!redirect) return {available: false, reason: 'httpsRedirectRequired'};
  let url;
  try { url = new URL(redirect); } catch { return {available: false, reason: 'redirectInvalid'}; }
  if (url.protocol !== 'https:') return {available: false, reason: 'httpsRedirectRequired'};
  if (url.pathname !== TIKTOK_CALLBACK_PATH || url.search || url.hash || url.username || url.password) {
    return {available: false, reason: 'redirectInvalid'};
  }
  return {available: true, clientKey, clientSecret, redirectUri: url.href, origin: url.origin};
}

export function createTiktokAdapter(config, {fetchImpl = fetch, now = Date.now} = {}) {
  async function profile(accessToken){
    const response=await providerFetch(fetchImpl,'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name',
      {headers:{Authorization:'Bearer '+accessToken}},30000,'tokenFailed');
    const data=await readProviderJson(response);
    if(response.status===401||data?.error?.code==='access_token_invalid')
      throw new PublishError(401,'expired','Reconnect TikTok.');
    const user=data?.data?.user;
    if(!response.ok||!user?.open_id||!user.display_name)throw new PublishError(409,'tokenFailed','Check TikTok account.');
    return user;
  }
  return {
    id: 'tiktok',
    renew(previous){
      return renewGrant({fetchImpl,now,previous,timeout:TOKEN_TIMEOUT_MS,url:TIKTOK_TOKEN_URL,credentials:{client_key:config.clientKey,client_secret:config.clientSecret},
        required:TIKTOK_SCOPE.split(','),analytics:'video.list',tiktok:true});
    },
    async verify(token){return (await profile(token.accessToken)).open_id===token.accountId},
    origin: config.origin,
    callbackPath: TIKTOK_CALLBACK_PATH,
    maxBytes: TIKTOK_MAX_BYTES,

    authorizeUrl({state, analytics}) {
      const url = new URL(TIKTOK_AUTH_URL);
      url.search = new URLSearchParams({
        client_key: config.clientKey,
        // Show the grant screen even when a browser already has a TikTok session.
        disable_auto_auth: '1',
        scope: analytics ? TIKTOK_SCOPE+',video.list' : TIKTOK_SCOPE,
        response_type: 'code',
        redirect_uri: config.redirectUri,
        state,
      }).toString();
      return url.href;
    },

    async exchangeCode(code) {
      const response = await providerFetch(fetchImpl, TIKTOK_TOKEN_URL, {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: new URLSearchParams({
          client_key: config.clientKey,
          client_secret: config.clientSecret,
          code,
          grant_type: 'authorization_code',
          redirect_uri: config.redirectUri,
        }).toString(),
      }, TOKEN_TIMEOUT_MS, 'tokenFailed');
      if (!response.ok) {
        await discardBody(response);
        throw new PublishError(502, 'tokenFailed', 'TikTok did not accept the sign-in.');
      }
      const token = await readProviderJson(response);
      if (typeof token?.access_token !== 'string' || !token.access_token) {
        throw new PublishError(502, 'tokenFailed', 'TikTok did not return an access token.');
      }
      const scopes = String(token.scope || '').split(/[,\s]+/);
      if (!TIKTOK_SCOPE.split(',').every(scope=>scopes.includes(scope))) throw new PublishError(403, 'scopeDenied', 'The TikTok upload permission was not granted.');
      const user=await profile(token.access_token);
      if(user.open_id!==token.open_id)throw new PublishError(409,'connectionChanged','Check TikTok account.');
      const seconds = Number(token.expires_in);
      return {
        analytics:scopes.includes('video.list'),
        ...renewalFields(token,now),
        accessToken: token.access_token,accountId:user.open_id,label:user.display_name,
        expiresAt: now() + (Number.isFinite(seconds) && seconds > 60 ? seconds - 60 : 60) * 1000,
      };
    },

    async recent(token) {
      if (!token.analytics) throw new PublishError(403,'analyticsConsent','Connect with video.list first.');
      if (!await this.verify(token)) throw new PublishError(409,'connectionChanged','Check TikTok account.');
      const response = await providerFetch(fetchImpl,
        'https://open.tiktokapis.com/v2/video/list/?fields=id,title,view_count,like_count,comment_count,share_count', {
          method:'POST',headers:{Authorization:'Bearer '+token.accessToken,'Content-Type':'application/json'},
          body:JSON.stringify({max_count:10}),
        },20000,'analyticsUnavailable');
      const payload=await readProviderJson(response);
      if(response.status===401 || payload?.error?.code==='access_token_invalid')
        throw new PublishError(401,'expired','Reconnect TikTok.');
      if(response.status===403 || payload?.error?.code==='scope_not_authorized')
        throw new PublishError(403,'analyticsConsent','Grant video.list to view videos.');
      if(!response.ok || (payload?.error?.code && payload.error.code!=='ok') || !Array.isArray(payload?.data?.videos))
        throw new PublishError(response.status===429?429:502,'analyticsUnavailable','TikTok report unavailable.');
      const count=n=>Number.isSafeInteger(n)&&n>=0?String(n):null;
      const videos=payload.data.videos.slice(0,10).map(v=>{
        if(typeof v?.id!=='string'||!/^\d{1,30}$/.test(v.id))
          throw new PublishError(502,'invalidReport','Invalid TikTok video.');
        return {id:v.id,title:typeof v.title==='string'?v.title:'',views:count(v.view_count),
          likes:count(v.like_count),comments:count(v.comment_count),shares:count(v.share_count)};
      });
      return {videos};
    },

    /** Inbox upload: init with the exact size, then one PUT of the whole file. */
    async upload({accessToken, video}) {
      if (video.length > TIKTOK_MAX_BYTES) throw new PublishError(413, 'tooLarge', 'TikTok inbox upload here is limited to 64 MB.');
      const init = await providerFetch(fetchImpl, TIKTOK_INBOX_INIT_URL, {
        method: 'POST',
        headers: {Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8'},
        body: JSON.stringify({
          source_info: {source: 'FILE_UPLOAD', video_size: video.length, chunk_size: video.length, total_chunk_count: 1},
        }),
      }, INIT_TIMEOUT_MS, 'uploadFailed');
      const payload = await readProviderJson(init);
      const errorCode = typeof payload?.error?.code === 'string' ? payload.error.code : '';
      if (!init.ok || errorCode !== 'ok') throw initError(init.status, errorCode);
      const publishId = typeof payload?.data?.publish_id === 'string' && PUBLISH_ID.test(payload.data.publish_id) ? payload.data.publish_id : '';
      const uploadUrl = uploadTarget(payload?.data?.upload_url);
      if (!publishId || !uploadUrl) throw new PublishError(502, 'uploadFailed', 'TikTok did not open an upload session.');

      const response = await providerFetch(fetchImpl, uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Range': `bytes 0-${video.length - 1}/${video.length}`,
        },
        body: video,
      }, UPLOAD_TIMEOUT_MS, 'uploadFailed');
      await discardBody(response);
      if (!response.ok) throw new PublishError(502, 'uploadFailed', `TikTok returned HTTP ${response.status} for the file.`);
      // TikTok processes the file afterwards; the creator gets an inbox
      // notification once it is ready. This is a draft, not a post.
      return {channel: 'tiktok', publishId, destination: 'inbox'};
    },

    async revoke(accessToken) {
      try {
        const response = await providerFetch(fetchImpl, TIKTOK_REVOKE_URL, {
          method: 'POST',
          headers: {'Content-Type': 'application/x-www-form-urlencoded'},
          body: new URLSearchParams({client_key: config.clientKey, client_secret: config.clientSecret, token: accessToken}).toString(),
        }, TOKEN_TIMEOUT_MS, 'revokeFailed');
        await discardBody(response);
        return response.ok;
      } catch {
        return false;
      }
    },
  };
}

/** The upload URL comes from TikTok; only accept HTTPS on tiktokapis.com. */
export function uploadTarget(value) {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return '';
    return url.hostname.endsWith('.tiktokapis.com') ? url.href : '';
  } catch {
    return '';
  }
}

function initError(status, code) {
  if (status === 401 || code === 'access_token_invalid') return new PublishError(401, 'expired', 'The TikTok sign-in expired. Connect again.');
  if (code === 'scope_not_authorized') return new PublishError(403, 'scopeDenied', 'The TikTok upload permission was not granted.');
  if (code === 'spam_risk_too_many_pending_share') {
    return new PublishError(429, 'pendingLimit', 'TikTok allows only a few pending inbox uploads. Finish or delete drafts in the TikTok app first.');
  }
  if (status === 429 || code === 'rate_limit_exceeded') return new PublishError(429, 'rateLimited', 'TikTok is rate limiting uploads. Try again later.');
  return new PublishError(502, 'uploadFailed', `TikTok refused the upload (HTTP ${status}).`);
}
