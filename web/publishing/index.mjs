import {destinations} from './destinations.mjs';
import {readRetention, recentVideos} from './retention.mjs';
import {uploadQuota} from './uploadQuota.mjs';
import {createInstagramAdapter,readInstagramConfig} from './instagram.mjs';
// Opt-in channel upload for the local Studio: YouTube (private by default) and TikTok
// (inbox draft). Mount once in server.mjs:
//
//   const publishing = createPublishingRoute();
//   ...at the top of the request handler, after `url` is parsed:
//   if (await publishing.handle(request, response, url)) return;
//
// Access tokens live only in this process's memory, keyed by an HttpOnly
// cookie, so they are bound to one browser and lost on restart. Client secrets
// stay on the server. A channel is available only when its environment
// variables are set; see README.md next to this file.
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {
  CHANNELS,
  checkTitle,
  JSON_MAX_BYTES,
  looksLikeMp4,
  META_MAX_BYTES,
  parseCookies,
  publishMaxBytes,
  PublishError,
  readBody,
  sameOrigin,
  sendJson,
} from './shared.mjs';
import {createYoutubeAdapter, readYoutubeConfig} from './youtube.mjs';
import {createTiktokAdapter, readTiktokConfig, TIKTOK_MAX_BYTES} from './tiktok.mjs';

export const PUBLISH_COOKIE = 'vimax_publish';
const PREFIX = '/api/publishing/';
const MAX_SESSIONS = 32;
const PENDING_TTL_MS = 10 * 60_000;
const SESSION_ID = /^[A-Za-z0-9_-]{43}$/;
/** What the browser must echo back to prove it showed the destination. */
export const DESTINATIONS = {youtube: 'youtube:private', tiktok: 'tiktok:inbox', instagram:'instagram:publish-reel'};

const CLOSE_SCRIPT = 'window.opener&&window.opener.postMessage("vimax-publishing","*");setTimeout(function(){window.close()},400);';
const CLOSE_SCRIPT_HASH = createHash('sha256').update(CLOSE_SCRIPT).digest('base64');

export function createPublishingRoute({receipts,env = process.env, fetchImpl = fetch, now = Date.now, account, quota=uploadQuota({env,now}), actor=':local'} = {}) {
  const maxBytes = publishMaxBytes(env);
  const configs = {youtube: readYoutubeConfig(env), tiktok: readTiktokConfig(env), instagram:readInstagramConfig(env)};
  const adapters = {
    instagram:configs.instagram.available?createInstagramAdapter(configs.instagram,{fetchImpl,now}):null,
    youtube: configs.youtube.available ? createYoutubeAdapter(configs.youtube, {fetchImpl, now}) : null,
    tiktok: configs.tiktok.available ? createTiktokAdapter(configs.tiktok, {fetchImpl, now}) : null,
  };
  // Session tokens may be a legacy single grant or an explicit list. See destinations.mjs.
  const sessions = new Map();
  const uploads=new WeakMap();
  let uploading = false;

  function sessionFor(request) {
    if(account)return account;
    const id = parseCookies(request.headers.cookie).get(PUBLISH_COOKIE);
    if (!id || !SESSION_ID.test(id)) return null;
    const session = sessions.get(id);
    if (!session) return null;
    session.seen = now();
    return session;
  }

  function createSession() {
    while (sessions.size >= MAX_SESSIONS) {
      let oldest = null;
      for (const [id, session] of sessions) if (!oldest || session.seen < oldest[1].seen) oldest = [id, session];
      sessions.delete(oldest[0]);
    }
    const id = randomBytes(32).toString('base64url');
    const session = {id, tokens: {}, pending: {}, seen: now()};
    sessions.set(id, session);
    return session;
  }

  const links=destinations({account,now});

  function channelStatus(channel, session, url) {
    const config = configs[channel];
    const limit = channel === 'tiktok' ? Math.min(maxBytes, TIKTOK_MAX_BYTES) : maxBytes;
    if (!config.available) return {available: false, reason: config.reason, connected: false, maxBytes: limit};
    if (!sameHost(url, account?.origin||config.origin)) return {available: false, reason: 'originMismatch', openAt: config.origin, connected: false, maxBytes: limit};
    return {available:true,...links.status(session,channel),maxBytes:limit};
  }

  async function status(request, response, url) {
    const session = sessionFor(request);
    const channels = {};
    for (const channel of CHANNELS) channels[channel] = channelStatus(channel, session, url);
    if(channels.youtube.available)channels.youtube.quota=quota.status(actor);
    sendJson(response, 200, {channels});
  }

  /** Same-origin JSON with a known channel whose adapter is configured. */
  async function readChannelRequest(request, details = false) {
    if (!String(request.headers['content-type'] || '').startsWith('application/json')) {
      request.resume();
      throw new PublishError(415, 'request', 'Expected JSON.');
    }
    let body;
    try { body = JSON.parse((await readBody(request, JSON_MAX_BYTES)).toString('utf8')); }
    catch (error) {
      if (error instanceof PublishError) throw error;
      throw new PublishError(400, 'request', 'Expected a JSON body.');
    }
    const adapter = adapterFor(request, body?.channel);
    return details ? {adapter, body} : adapter;
  }

  function adapterFor(request, channel) {
    if (!CHANNELS.includes(channel)) throw new PublishError(400, 'request', 'Unknown channel.');
    const adapter = adapters[channel];
    if (!adapter) throw new PublishError(409, configs[channel].reason, 'This channel is not set up.');
    if (!sameOrigin(request.headers, account?.origin||adapter.origin)) {
      request.resume();
      throw new PublishError(403, 'origin', 'Open the Studio at the address registered for this channel.');
    }
    return adapter;
  }

  async function connect(request, response) {
    const {adapter, body} = await readChannelRequest(request, true);
    const analytics = adapter.id !== 'instagram' && body.analytics === true;
    const existing = sessionFor(request);
    const session = existing ?? createSession();
    const selection=links.prepare(session,adapter.id,body);
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
    if (session.exchanges) delete session.exchanges[adapter.id];
    session.pending[adapter.id] = {...selection, state, verifier, analytics, sid:request.studioSession, expiresAt: now() + PENDING_TTL_MS};
    if(account)account.onState(state,configs[adapter.id].redirectUri,request.studioSession);
    const headers = existing ? {} : {'Set-Cookie': sessionCookie(session.id, adapter.origin)};
    sendJson(response, 200, {authorizeUrl: adapter.authorizeUrl({state, codeChallenge, analytics})}, headers);
  }

  async function callback(request, response, url, channel) {
    const adapter = adapters[channel];
    const locale = String(request.headers['accept-language'] || '').toLowerCase().startsWith('ko') ? 'ko' : 'en';
    if (!adapter || !sameHost(url, account?.origin||adapter.origin)) return sendPage(response, 404, locale, false);
    const session = sessionFor(request);
    const pending = session?.pending[channel];
    const state = url.searchParams.get('state') || '';
    const code = url.searchParams.get('code') || '';
    // A delayed callback from a superseded window must not consume the newer flow.
    if(pending && pending.mode!=='legacy' && !sameSecret(state,pending.state))
      return sendPage(response,400,locale,false);
    if(session)delete session.pending[channel];
    if (!pending || pending.expiresAt <= now() || !sameSecret(state, pending.state) ||
        url.searchParams.has('error') || !code || code.length > 2_048) {
      return sendPage(response, 400, locale, false);
    }
    const exchanges = session.exchanges ??= {};
    exchanges[channel] = pending;
    try {
      const token=await adapter.exchangeCode(code, pending.verifier);
      if (exchanges[channel] !== pending || pending.expiresAt <= now() || sessionFor(request)!==session)
        return sendPage(response, 409, locale, false);
      if (!pending.analytics) delete token.analytics;
      token.binding=randomBytes(16).toString('hex');
      links.attach(session,channel,pending,token);
    } catch {
      return sendPage(response, 502, locale, false);
    } finally {
      if(exchanges[channel]===pending) delete exchanges[channel];
    }
    sendPage(response, 200, locale, true);
  }

  // Only read operations are safe to repeat when a provider expires a token early.
  async function authorizedRead(session,adapter,binding,read){
    let token=await links.acquire(session,adapter,binding);
    for(let attempt=0;token;attempt++){
      try{
        const result=await read(token);
        if(links.live(session,adapter.id,token.binding)!==token)
          throw new PublishError(409,'connectionChanged','Review this account again.');
        return {token,result};
      }catch(error){
        if(!(error instanceof PublishError)||error.status!==401)throw error;
        if(attempt||!token.refreshToken){
          links.expire(session,adapter.id,token);
          throw error;
        }
        links.invalidate(session,adapter.id,token);
        token=await links.acquire(session,adapter,token.binding);
      }
    }
    throw new PublishError(401,'notConnected','Connect first.');
  }

  async function verify(request,response){
    const {adapter,body}=await readChannelRequest(request,true);
    const session=sessionFor(request);
    const {token,result}=await authorizedRead(session,adapter,body.binding,t=>adapter.verify(t));
    if(!result)throw new PublishError(409,'connectionChanged','Reconnect the account.');
    sendJson(response,200,{binding:token.binding,label:token.label});
  }

  async function disconnect(request, response) {
    const {adapter,body}=await readChannelRequest(request,true);
    const session=sessionFor(request);
    const {token,revoke}=links.detach(session,adapter.id,body.binding);
    if(session){
      delete session.pending[adapter.id];
      if(session.exchanges)delete session.exchanges[adapter.id];
    }
    const revoked=revoke?await adapter.revoke(adapter.id==='youtube'&&token.refreshToken||token.accessToken):false;
    sendJson(response, 200, {connected: false, revoked});
  }

  // V2 packs UTF-8 description, optional image and MP4 into one bounded request.
  // v1 requests cannot opt into public uploads, even with extra header fields.
  function unpackRelease(body,meta){
    const {textBytes:t,imageBytes:i}=meta;
    if(!Number.isInteger(t)||t<0||t>5000||!Number.isInteger(i)||i<0||i>2097152||t+i>=body.length)
      throw new PublishError(400,'request','Invalid release lengths.');
    let description;
    try{description=new TextDecoder('utf-8',{fatal:true}).decode(body.subarray(0,t))}catch{}
    if(description===undefined||/[<>\x00]/.test(description))throw new PublishError(400,'request','Invalid description.');
    const image=body.subarray(t,t+i);
    const mime=image.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'image/png':
      image.subarray(0,3).toString('hex')==='ffd8ff'?'image/jpeg':'';
    if(i&&!mime)throw new PublishError(415,'request','Expected JPG or PNG.');
    return {description,image,mime,visibility:meta.visibility,video:body.subarray(t+i)};
  }

  async function upload(request, response) {
    let meta;
    try {
      const raw = String(request.headers['x-publish-request'] || '');
      if (!raw || raw.length > META_MAX_BYTES) throw new Error('meta');
      meta = JSON.parse(decodeURIComponent(raw));
    } catch {
      request.resume();
      throw new PublishError(400, 'request', 'Missing upload details.');
    }
    const adapter = adapterFor(request, meta?.channel);
    const v2=adapter.id==='youtube'&&request.headers['content-type']==='application/x-neko-youtube-v2';
    if (!v2 && String(request.headers['content-type'] || '') !== 'video/mp4') {
      request.resume();
      throw new PublishError(415, 'notMp4', 'Only MP4 files can be uploaded.');
    }
    const destination=v2?'youtube:'+meta.visibility:DESTINATIONS[adapter.id];
    if (meta.confirmed !== true || meta.destination !== destination ||
        (v2&&(!['private','unlisted','public'].includes(meta.visibility)||
          (meta.visibility!=='private'&&meta.visibilityConfirmed!==true)))) {
      request.resume();
      throw new PublishError(400, 'confirm', 'Confirm the destination before uploading.');
    }
    if (checkTitle(meta.title)) {
      request.resume();
      throw new PublishError(400, 'title', 'Enter a title of up to 100 characters without < or >.');
    }
    const session = sessionFor(request);
    let token;
    try { token=await links.acquire(session,adapter,meta.binding); }
    catch(error){request.resume();throw error;}
    if (!token) {
      request.resume();
      throw new PublishError(401, 'notConnected', 'Connect the channel first.');
    }
    if ((v2||account||adapter.id==='instagram'||meta.binding) && (!token.binding||meta.binding!==token.binding)) {
      request.resume();
      throw new PublishError(409,'connectionChanged','Review the current channel again.');
    }
    if (uploading) {
      request.resume();
      throw new PublishError(409, 'busy', 'Another upload is running.');
    }
    uploading = true;
    try {
      if(v2&&(!token.accountId||!token.label))throw new PublishError(409,'connectionChanged','Reconnect YouTube.');
      const limit=Math.min(maxBytes,adapter.maxBytes??maxBytes);
      const body=await readBody(request,limit+(v2?2097152+5000:0));
      const release=v2?unpackRelease(body,meta):undefined;
      const video=release?.video??body;
      if(video.length>limit)throw new PublishError(413,'tooLarge','File too large.');
      if (!looksLikeMp4(video)) throw new PublishError(415, 'notMp4', 'The file is not an MP4 video.');
      const title = meta.title.trim();
      let result;
      try {
        if (links.live(session,adapter.id,token.binding)!==token)throw new PublishError(409,'connectionChanged','Review the channel again.');
        // Reserve only after consent, binding, metadata and file checks. A lost
        // response may still have consumed Google's request; never refund it blindly.
        if(adapter.id==='youtube')quota.reserve(actor);
        result = await adapter.upload({accessToken: token.accessToken,accountId:token.accountId,title,video,release});
      } catch (error) {
        if (error instanceof PublishError && error.code === 'expired'){links.invalidate(session,adapter.id,token)}
        throw error;
      }
      if (adapter.id === 'youtube' && v2) result.exportHash = createHash('sha256').update(video).digest('hex');
      // A failed attribution never retries or changes the completed upload.
      if(v2&&receipts&&result.videoId&&meta.projectId&&meta.exportName){
        try{
          const proof=await receipts.verify(meta.projectId,meta.exportName,video);
          if(proof){
            const links=uploads.get(session)??new Map();
            links.set(result.videoId,{...proof,videoId:result.videoId,binding:token.binding});
            if(links.size>80)links.delete(links.keys().next().value);
            uploads.set(session,links);
          }
        }catch{/* optional metadata only */}
      }
      sendJson(response, 201, {result: {...result, title}});
    } finally {
      uploading = false;
    }
  }

  async function handle(request, response, url) {
    if (!url.pathname.startsWith(PREFIX)) return false;
    const route = url.pathname.slice(PREFIX.length);
    const method = request.method;
    try {
      if (route === 'status' && method === 'GET') await status(request, response, url);
      else if (route === 'youtube/terms' && (method === 'GET' || method === 'POST')) {
        // Scope to the signed-in Studio account, never an individual project or OAuth grant.
        const version = 'youtube-terms-v1';
        if (!account) throw new PublishError(404,'accountRequired','Account required.');
        if (method === 'POST') {
          const {body} = await readChannelRequest(request, true);
          if (body.channel !== 'youtube' || body.version !== version || typeof body.accepted !== 'boolean')
            throw new PublishError(400, 'request', 'Invalid consent.');
          const previous = account.tokens.youtubeTerms;
          if (body.accepted) account.tokens.youtubeTerms = {version, at:now()};
          else delete account.tokens.youtubeTerms;
          try { account.save(); }
          catch (error) {
            if (previous) account.tokens.youtubeTerms = previous;
            else delete account.tokens.youtubeTerms;
            throw error;
          }
        }
        sendJson(response, 200, {version, accepted:account.tokens.youtubeTerms?.version === version});
      }
      else if (route === 'connect' && method === 'POST') await connect(request, response);
      else if (route === 'verify' && method === 'POST') await verify(request,response);
      else if (route === 'disconnect' && method === 'POST') await disconnect(request, response);
      else if (['youtube/retention','youtube/recent','instagram/recent','tiktok/recent'].includes(route) && method === 'POST') {
        const {adapter, body} = await readChannelRequest(request, true);
        const session = sessionFor(request);
        if (adapter.id !== route.split('/')[0] || !body.binding)
          throw new PublishError(409,'connectionChanged','Review the current channel again.');
        let report,token;
        try {
          ({token,result:report}=await authorizedRead(session,adapter,body.binding,t=>
            route==='youtube/retention'?readRetention(fetchImpl,t,body)
              :adapter.id==='youtube'?recentVideos(fetchImpl,t):adapter.recent(t)));
        } catch (error) {
          if(error instanceof PublishError&&error.code==='notConnected')
            throw new PublishError(409,'connectionChanged','Review the current channel again.');
          if(error instanceof PublishError&&error.status===401)
            throw new PublishError(401,'expired','Reconnect your channel.');
          if (error instanceof PublishError && error.status===429)
            throw new PublishError(429,'rateLimited','Try again later.');
          throw error;
        }
        if (links.live(sessionFor(request),adapter.id,body.binding) !== token)
          throw new PublishError(409,'connectionChanged','Review the current channel again.');
        if(route==='youtube/retention'&&receipts){
          const receipt=uploads.get(session)?.get(report.videoId);
          if(receipt&&receipt.binding===token.binding){
            const cut=await receipts.observe(report,receipt).catch(()=>null);
            if(cut)report={...report,cut};
          }
          if(links.live(sessionFor(request),adapter.id,body.binding)!==token)
            throw new PublishError(409,'connectionChanged','Review the current channel again.');
        }
        sendJson(response, 200, report);
      }
      else if (route === 'upload' && method === 'POST') await upload(request, response);
      else if (route === 'youtube/callback' && method === 'GET') await callback(request, response, url, 'youtube');
      else if (route === 'instagram/callback' && method === 'GET') await callback(request,response,url,'instagram');
      else if (route === 'tiktok/callback' && method === 'GET') await callback(request, response, url, 'tiktok');
      else {
        request.resume();
        sendJson(response, 404, {error: 'Not found.', code: 'notFound'});
      }
    } catch (error) {
      if (error instanceof PublishError) sendJson(response, error.status, {error: error.message, code: error.code});
      else sendJson(response, 500, {error: 'The upload route failed.', code: 'internal'});
    }
    return true;
  }

  function endSession(sid) {
    if (!account) return;
    for (const group of [account.pending,account.exchanges]) {
      if (!group) continue;
      for (const [channel,entry] of Object.entries(group))
        if (entry.sid===sid) delete group[channel];
    }
  }
  return {handle,endSession};
}

/**
 * server.mjs parses every request as http://<Host>, so the scheme of a
 * TLS-terminated request is unknown here; compare the host. The Origin check
 * on every POST still compares the full origin.
 */
function sameHost(url, origin) {
  return new URL(origin).host === url.host;
}

function sameSecret(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

function sessionCookie(id, origin) {
  // Lax so the cookie comes back on the provider's top-level redirect.
  const secure = origin.startsWith('https:') ? '; Secure' : '';
  return `${PUBLISH_COOKIE}=${id}; Path=/api/publishing; HttpOnly; SameSite=Lax${secure}`;
}

const PAGES = {
  en: {ok: 'Channel connected. You can close this window and return to Neko Studio.', fail: 'The channel was not connected. Close this window and try again from Neko Studio.'},
  ko: {ok: '채널이 연결되었습니다. 이 창을 닫고 Neko Studio로 돌아가세요.', fail: '채널을 연결하지 못했습니다. 이 창을 닫고 Neko Studio에서 다시 시도하세요.'},
};

/** The result page never echoes the code, state or provider error. */
function sendPage(response, status, locale, ok) {
  const text = PAGES[locale][ok ? 'ok' : 'fail'];
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'none'; script-src 'sha256-${CLOSE_SCRIPT_HASH}'; style-src 'unsafe-inline'`,
  });
  response.end(`<!doctype html><html lang="${locale}"><meta charset="utf-8"><title>Neko Studio</title>` +
    `<p style="font:14px system-ui;margin:2rem">${text}</p><script>${CLOSE_SCRIPT}</script></html>`);
}
