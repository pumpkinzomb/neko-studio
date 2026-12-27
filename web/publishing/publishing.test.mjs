import {createHash} from 'node:crypto';
import {ANALYTICS_SCOPE, matchCuts} from './retention.mjs';
// Offline tests: provider calls go to a recorded fake fetch, never the network.
import {once} from 'node:events';
import {createServer} from 'node:http';
import {afterEach, describe, expect, it} from 'vitest';
import {createPublishingRoute, DESTINATIONS, PUBLISH_COOKIE} from './index.mjs';
import {checkTitle, looksLikeMp4, publishMaxBytes, sameOrigin} from './shared.mjs';
import {readYoutubeConfig, CHANNEL_URL, YOUTUBE_SCOPE, YOUTUBE_TOKEN_URL, YOUTUBE_UPLOAD_URL} from './youtube.mjs';
import {readTiktokConfig, TIKTOK_INBOX_INIT_URL, TIKTOK_MAX_BYTES, uploadTarget} from './tiktok.mjs';

const YT_SECRET = 'yt-client-secret-value';
const TT_SECRET = 'tt-client-secret-value';
const ACCESS = 'ya29.access-token-value';

function mp4(size = 4096) {
  const buffer = Buffer.alloc(size);
  buffer.writeUInt32BE(24, 0);
  buffer.write('ftypisom', 4, 'latin1');
  return buffer;
}

/** Fake provider: answers by URL and records every call. */
function fakeProvider(overrides = {}) {
  const calls = [];
  const routes = {
    [CHANNEL_URL]: () => Response.json({items:[{id:"UCExample",snippet:{title:"Studio test"}}]}),
    [YOUTUBE_TOKEN_URL]: () => Response.json({access_token: ACCESS, expires_in: 3599, scope: YOUTUBE_SCOPE, token_type: 'Bearer'}),
    [YOUTUBE_UPLOAD_URL]: () => new Response(null, {status: 200, headers: {Location: 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=abc'}}),
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=abc':
      () => Response.json({id: 'dQw4w9WgXcQ', status: {privacyStatus: 'private', uploadStatus: 'uploaded'}}),
    'https://oauth2.googleapis.com/revoke': () => new Response(null, {status: 200}),
    'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name':()=>Response.json({data:{user:{open_id:'x',display_name:'TikTok test'}}}),
    'https://open.tiktokapis.com/v2/oauth/token/': () => Response.json({access_token: 'act.tiktok', expires_in: 86400, scope: 'user.info.basic,video.upload', open_id: 'x'}),
    [TIKTOK_INBOX_INIT_URL]: () => Response.json({data: {publish_id: 'v_inbox_file~v2.123', upload_url: 'https://open-upload.tiktokapis.com/video/?upload_id=1&upload_token=t'}, error: {code: 'ok', message: ''}}),
    'https://open-upload.tiktokapis.com/video/?upload_id=1&upload_token=t': () => new Response(null, {status: 201}),
    ...overrides,
  };
  async function fetchImpl(url, init) {
    calls.push({url: String(url), init});
    const handler = routes[String(url)];
    if (!handler) throw new Error('unexpected network call');
    return handler(init);
  }
  return {fetchImpl, calls};
}

const servers = [];
afterEach(async () => {
  for (const server of servers.splice(0)) server.close();
});

/**
 * Starts the route on 127.0.0.1. The YouTube redirect is registered on the
 * server's own address, so the port is picked first.
 */
async function start({env = {}, provider = fakeProvider(), youtube = true} = {}) {
  let route;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url || '/', `http://${request.headers.host}`);
    if (await route.handle(request, response, url)) return;
    response.writeHead(418).end();
  });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  route = createPublishingRoute({
    env: {
      ...(youtube ? {
        VIMAX_YOUTUBE_CLIENT_ID: 'yt-client-id',
        VIMAX_YOUTUBE_CLIENT_SECRET: YT_SECRET,
        VIMAX_YOUTUBE_REDIRECT_URI: `${origin}/api/publishing/youtube/callback`,
      } : {}),
      ...env,
    },
    fetchImpl: provider.fetchImpl,
  });
  return {origin, provider};
}

function post(origin, path, body, {cookie = '', headers = {}} = {}) {
  return fetch(origin + path, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Origin: origin, ...(cookie ? {Cookie: cookie} : {}), ...headers},
    body: JSON.stringify(body),
  });
}

/** Runs the full connect + callback flow and returns the browser cookie. */
async function connectYoutube(origin, analytics = false) {
  const response = await post(origin, '/api/publishing/connect', {channel: 'youtube', analytics});
  expect(response.status).toBe(200);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const {authorizeUrl} = await response.json();
  expect(new URL(authorizeUrl).searchParams.get('scope').split(' ').includes(ANALYTICS_SCOPE)).toBe(analytics);
  const state = new URL(authorizeUrl).searchParams.get('state');
  const callback = await fetch(`${origin}/api/publishing/youtube/callback?code=auth-code&state=${state}`, {headers: {Cookie: cookie}});
  expect(callback.status).toBe(200);
  return cookie;
}

function uploadRequest(origin, cookie, {channel = 'youtube', title = 'Cat story', body = mp4(), meta = {}, headers = {}} = {}) {
  const details = {channel, title, confirmed: true, destination: DESTINATIONS[channel], ...meta};
  return fetch(origin + '/api/publishing/upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'video/mp4',
      Origin: origin,
      Cookie: cookie,
      'X-Publish-Request': encodeURIComponent(JSON.stringify(details)),
      ...headers,
    },
    body,
  });
}

describe('configuration', () => {
  it('needs all YouTube variables and a loopback callback', () => {
    expect(readYoutubeConfig({})).toEqual({available: false, reason: 'notConfigured'});
    const base = {VIMAX_YOUTUBE_CLIENT_ID: 'id', VIMAX_YOUTUBE_CLIENT_SECRET: 's'};
    expect(readYoutubeConfig({...base, VIMAX_YOUTUBE_REDIRECT_URI: 'https://example.com/api/publishing/youtube/callback'}).reason).toBe('redirectInvalid');
    expect(readYoutubeConfig({...base, VIMAX_YOUTUBE_REDIRECT_URI: 'http://127.0.0.1:4173/elsewhere'}).reason).toBe('redirectInvalid');
    expect(readYoutubeConfig({...base, VIMAX_YOUTUBE_REDIRECT_URI: 'http://127.0.0.1:4173/api/publishing/youtube/callback?x=1'}).reason).toBe('redirectInvalid');
    const ok = readYoutubeConfig({...base, VIMAX_YOUTUBE_REDIRECT_URI: 'http://127.0.0.1:4173/api/publishing/youtube/callback'});
    expect(ok).toMatchObject({available: true, origin: 'http://127.0.0.1:4173'});
  });

  it('keeps TikTok closed without a registered HTTPS callback', () => {
    const base = {VIMAX_TIKTOK_CLIENT_KEY: 'k', VIMAX_TIKTOK_CLIENT_SECRET: 's'};
    expect(readTiktokConfig({})).toEqual({available: false, reason: 'notConfigured'});
    expect(readTiktokConfig(base).reason).toBe('httpsRedirectRequired');
    expect(readTiktokConfig({...base, VIMAX_TIKTOK_REDIRECT_URI: 'http://127.0.0.1:4173/api/publishing/tiktok/callback'}).reason).toBe('httpsRedirectRequired');
    expect(readTiktokConfig({...base, VIMAX_TIKTOK_REDIRECT_URI: 'https://studio.example.com/other'}).reason).toBe('redirectInvalid');
    expect(readTiktokConfig({...base, VIMAX_TIKTOK_REDIRECT_URI: 'https://studio.example.com/api/publishing/tiktok/callback'}))
      .toMatchObject({available: true, origin: 'https://studio.example.com'});
  });

  it('clamps the upload limit', () => {
    expect(publishMaxBytes({})).toBe(256 * 1024 * 1024);
    expect(publishMaxBytes({VIMAX_PUBLISH_MAX_BYTES: '10'})).toBe(1024 * 1024);
    expect(publishMaxBytes({VIMAX_PUBLISH_MAX_BYTES: String(1e12)})).toBe(2 * 1024 * 1024 * 1024);
  });

  it('checks titles, MP4 headers and origins', () => {
    expect(checkTitle('A cat')).toBe('');
    expect(checkTitle('  ')).toBe('title');
    expect(checkTitle('a<b')).toBe('title');
    expect(checkTitle('x'.repeat(101))).toBe('title');
    expect(checkTitle('line\nbreak')).toBe('title');
    expect(looksLikeMp4(mp4())).toBe(true);
    expect(looksLikeMp4(Buffer.alloc(4096))).toBe(false);
    expect(sameOrigin({origin: 'http://a'}, 'http://a')).toBe(true);
    expect(sameOrigin({}, 'http://a')).toBe(false);
    expect(sameOrigin({origin: 'http://a', 'sec-fetch-site': 'cross-site'}, 'http://a')).toBe(false);
  });

  it('only accepts TikTok upload targets on tiktokapis.com over HTTPS', () => {
    expect(uploadTarget('https://open-upload.tiktokapis.com/video/?a=1')).toBe('https://open-upload.tiktokapis.com/video/?a=1');
    expect(uploadTarget('http://open-upload.tiktokapis.com/video/')).toBe('');
    expect(uploadTarget('https://tiktokapis.com.evil.test/video/')).toBe('');
    expect(uploadTarget('https://user@open-upload.tiktokapis.com/')).toBe('');
    expect(uploadTarget(42)).toBe('');
  });
});

describe('publishing route', () => {
  it('reports channel status without secrets', async () => {
    const {origin} = await start({env: {VIMAX_TIKTOK_CLIENT_KEY: 'k', VIMAX_TIKTOK_CLIENT_SECRET: TT_SECRET}});
    const response = await fetch(origin + '/api/publishing/status');
    const text = await response.text();
    expect(text).not.toContain(YT_SECRET);
    expect(text).not.toContain(TT_SECRET);
    const {channels} = JSON.parse(text);
    expect(channels.youtube).toMatchObject({available: true, connected: false});
    expect(channels.tiktok).toMatchObject({available: false, reason: 'httpsRedirectRequired', maxBytes: TIKTOK_MAX_BYTES});
  });

  it('marks YouTube unavailable when the Studio is opened at another host', async () => {
    const {origin} = await start();
    const other = origin.replace('127.0.0.1', 'localhost');
    const {channels} = await (await fetch(other + '/api/publishing/status')).json();
    expect(channels.youtube).toMatchObject({available: false, reason: 'originMismatch', openAt: origin});
  });

  it('runs the OAuth flow with state, PKCE and a browser-bound cookie', async () => {
    const {origin, provider} = await start();
    const response = await post(origin, '/api/publishing/connect', {channel: 'youtube'});
    const setCookie = response.headers.get('set-cookie');
    expect(setCookie).toMatch(new RegExp(`^${PUBLISH_COOKIE}=[A-Za-z0-9_-]{43}; Path=/api/publishing; HttpOnly; SameSite=Lax$`));
    const {authorizeUrl} = await response.json();
    const auth = new URL(authorizeUrl);
    expect(auth.origin + auth.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(auth.searchParams.get('scope')).toBe(YOUTUBE_SCOPE);
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
    expect(auth.searchParams.get('redirect_uri')).toBe(`${origin}/api/publishing/youtube/callback`);
    expect(authorizeUrl).not.toContain(YT_SECRET);
    const cookie = setCookie.split(';')[0];
    const state = auth.searchParams.get('state');

    // Wrong state, then a reused state, both fail without a token call.
    const wrong = await fetch(`${origin}/api/publishing/youtube/callback?code=c&state=${'x'.repeat(43)}`, {headers: {Cookie: cookie}});
    expect(wrong.status).toBe(400);
    const reused = await fetch(`${origin}/api/publishing/youtube/callback?code=c&state=${state}`, {headers: {Cookie: cookie}});
    expect(reused.status).toBe(400);
    expect(provider.calls).toHaveLength(0);

    const fresh = await connectYoutube(origin);
    const token = provider.calls.find((call) => call.url === YOUTUBE_TOKEN_URL);
    const form = new URLSearchParams(token.init.body);
    expect(form.get('code')).toBe('auth-code');
    expect(form.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{64}$/);
    const {channels} = await (await fetch(origin + '/api/publishing/status', {headers: {Cookie: fresh}})).json();
    expect(channels.youtube.connected).toBe(true);
    // Another browser (no cookie) is not connected.
    const anonymous = await (await fetch(origin + '/api/publishing/status')).json();
    expect(anonymous.channels.youtube.connected).toBe(false);
  });

  it('rejects a callback from a browser that did not start the flow', async () => {
    const {origin, provider} = await start();
    const response = await post(origin, '/api/publishing/connect', {channel: 'youtube'});
    const state = new URL((await response.json()).authorizeUrl).searchParams.get('state');
    const callback = await fetch(`${origin}/api/publishing/youtube/callback?code=c&state=${state}`);
    expect(callback.status).toBe(400);
    expect(await callback.text()).not.toContain(state);
    expect(provider.calls).toHaveLength(0);
  });

  it('rejects cross-origin and origin-less requests', async () => {
    const {origin} = await start();
    const cross = await post(origin, '/api/publishing/connect', {channel: 'youtube'}, {headers: {Origin: 'https://evil.test'}});
    expect(cross.status).toBe(403);
    const plain = await fetch(origin + '/api/publishing/connect', {method: 'POST', headers: {'Content-Type': 'text/plain', Origin: origin}, body: '{"channel":"youtube"}'});
    expect(plain.status).toBe(415);
  });

  it.each([200,403])('confirms public requests and reports actual privacy and cover status (%i)',async code=>{
    const provider=fakeProvider({'https://www.googleapis.com/upload/youtube/v3/thumbnails/set?uploadType=media&videoId=dQw4w9WgXcQ':()=>new Response('{}',{status:code})});
    const {origin}=await start({provider});
    const cookie=await connectYoutube(origin);
    const {channels}=await (await fetch(origin+'/api/publishing/status',{headers:{Cookie:cookie}})).json();
    const desc=Buffer.from('설명'),pic=Buffer.from('ffd8ff00ffd9','hex');
    const send=(extra={},body=Buffer.concat([desc,pic,mp4()]))=>uploadRequest(origin,cookie,{body,headers:{'Content-Type':'application/x-neko-youtube-v2'},
      meta:{destination:'youtube:public',visibility:'public',visibilityConfirmed:true,binding:channels.youtube.binding,textBytes:desc.length,imageBytes:pic.length,...extra}});
    expect((await send({binding:'old'})).status).toBe(409);
    expect((await send({visibilityConfirmed:false})).status).toBe(400);
    expect((await send({},Buffer.concat([desc,Buffer.alloc(pic.length),mp4()]))).status).toBe(415);
    const res=await send();
    expect(res.status).toBe(201);
    expect((await res.json()).result).toMatchObject({exportHash:createHash('sha256').update(mp4()).digest('hex'),requested:'public',privacy:'private',cover:code===200?'saved':'failed',videoId:'dQw4w9WgXcQ'});
    expect(JSON.parse(provider.calls.find(c=>c.url===YOUTUBE_UPLOAD_URL).init.body)).toMatchObject({snippet:{description:'설명'},status:{privacyStatus:'public'}});
    expect(provider.calls.filter(c=>c.init.method==='PUT').map(c=>c.init.body.length)).toEqual([4096]);
  });

  it('uploads privately to YouTube after confirmation', async () => {
    const {origin, provider} = await start();
    const cookie = await connectYoutube(origin);
    const response = await uploadRequest(origin, cookie, {meta: {privacy: 'public'}});
    expect(response.status).toBe(201);
    const {result} = await response.json();
    expect(result).toEqual({channel: 'youtube', videoId: 'dQw4w9WgXcQ', privacy: 'private', uploadStatus: 'uploaded', title: 'Cat story'});
    const init = provider.calls.find((call) => call.url === YOUTUBE_UPLOAD_URL);
    expect(JSON.parse(init.init.body)).toEqual({snippet: {title: 'Cat story'}, status: {privacyStatus: 'private'}});
    expect(init.init.headers.Authorization).toBe(`Bearer ${ACCESS}`);
    expect(init.init.redirect).toBe('error');
    const put = provider.calls.at(-1);
    expect(put.init.method).toBe('PUT');
    expect(put.init.body.length).toBe(4096);
  });

  it('refuses uploads without confirmation, a title, an MP4 or a connection', async () => {
    const {origin, provider} = await start();
    expect((await uploadRequest(origin, '')).status).toBe(401);
    const cookie = await connectYoutube(origin);
    const before = provider.calls.length;
    expect((await uploadRequest(origin, cookie, {meta: {confirmed: false}})).status).toBe(400);
    expect((await uploadRequest(origin, cookie, {meta: {destination: 'youtube:public'}})).status).toBe(400);
    expect((await uploadRequest(origin, cookie, {title: '<script>'})).status).toBe(400);
    expect((await uploadRequest(origin, cookie, {body: Buffer.alloc(4096)})).status).toBe(415);
    expect((await uploadRequest(origin, cookie, {headers: {'Content-Type': 'application/octet-stream'}})).status).toBe(415);
    expect((await uploadRequest(origin, cookie, {headers: {Origin: 'https://evil.test'}})).status).toBe(403);
    expect(provider.calls.length).toBe(before);
  });

  it('enforces the size limit before calling the provider', async () => {
    const {origin, provider} = await start({env: {VIMAX_PUBLISH_MAX_BYTES: String(1024 * 1024)}});
    const cookie = await connectYoutube(origin);
    const before = provider.calls.length;
    const response = await uploadRequest(origin, cookie, {body: mp4(1024 * 1024 + 1)});
    expect(response.status).toBe(413);
    expect(provider.calls.length).toBe(before);
  });

  it('passes no provider error detail back and drops an expired token', async () => {
    const provider = fakeProvider({
      [YOUTUBE_UPLOAD_URL]: () => new Response(`{"error":"bad token ${ACCESS}"}`, {status: 401}),
    });
    const {origin} = await start({provider});
    const cookie = await connectYoutube(origin);
    const response = await uploadRequest(origin, cookie);
    expect(response.status).toBe(401);
    const text = await response.text();
    expect(JSON.parse(text).code).toBe('expired');
    expect(text).not.toContain(ACCESS);
    const {channels} = await (await fetch(origin + '/api/publishing/status', {headers: {Cookie: cookie}})).json();
    expect(channels.youtube.connected).toBe(false);
  });

  it('refuses an upload session outside Google', async () => {
    const provider = fakeProvider({
      [YOUTUBE_UPLOAD_URL]: () => new Response(null, {status: 200, headers: {Location: 'https://evil.test/upload/youtube/v3/videos'}}),
    });
    const {origin} = await start({provider});
    const cookie = await connectYoutube(origin);
    const response = await uploadRequest(origin, cookie);
    expect(response.status).toBe(502);
    expect(provider.calls.some((call) => call.url.startsWith('https://evil.test'))).toBe(false);
  });

  it('disconnects and revokes', async () => {
    const {origin, provider} = await start();
    const cookie = await connectYoutube(origin);
    const response = await post(origin, '/api/publishing/disconnect', {channel: 'youtube'}, {cookie});
    expect(await response.json()).toEqual({connected: false, revoked: true});
    const revoke = provider.calls.at(-1);
    expect(new URLSearchParams(revoke.init.body).get('token')).toBe(ACCESS);
    expect((await uploadRequest(origin, cookie)).status).toBe(401);
  });

  it('sends TikTok uploads to the inbox with one chunk', async () => {
    // The HTTPS registration is simulated: requests arrive with the
    // registered host and origin, as behind the user's own TLS front end.
    const provider = fakeProvider();
    const {origin} = await start({provider, youtube: false});
    const port = new URL(origin).port;
    const httpsOrigin = `https://127.0.0.1:${port}`;
    servers.at(-1).removeAllListeners('request');
    const route = createPublishingRoute({
      env: {
        VIMAX_TIKTOK_CLIENT_KEY: 'k', VIMAX_TIKTOK_CLIENT_SECRET: TT_SECRET,
        VIMAX_TIKTOK_REDIRECT_URI: `${httpsOrigin}/api/publishing/tiktok/callback`,
      },
      fetchImpl: provider.fetchImpl,
    });
    servers.at(-1).on('request', async (request, response) => {
      await route.handle(request, response, new URL(request.url, `http://${request.headers.host}`));
    });
    const connect = await post(origin, '/api/publishing/connect', {channel: 'tiktok'}, {headers: {Origin: httpsOrigin}});
    expect(connect.status).toBe(200);
    expect(connect.headers.get('set-cookie')).toContain('; Secure');
    const cookie = connect.headers.get('set-cookie').split(';')[0];
    const auth = new URL((await connect.json()).authorizeUrl);
    expect(auth.origin + auth.pathname).toBe('https://www.tiktok.com/v2/auth/authorize/');
    expect(auth.searchParams.get('scope')).toBe('video.upload,user.info.basic');
    const callback = await fetch(`${origin}/api/publishing/tiktok/callback?code=c&state=${auth.searchParams.get('state')}`, {headers: {Cookie: cookie}});
    expect(callback.status).toBe(200);

    const response = await uploadRequest(origin, cookie, {channel: 'tiktok', headers: {Origin: httpsOrigin}});
    expect(response.status).toBe(201);
    expect((await response.json()).result).toEqual({channel: 'tiktok', publishId: 'v_inbox_file~v2.123', destination: 'inbox', title: 'Cat story'});
    const init = provider.calls.find((call) => call.url === TIKTOK_INBOX_INIT_URL);
    expect(JSON.parse(init.init.body)).toEqual({source_info: {source: 'FILE_UPLOAD', video_size: 4096, chunk_size: 4096, total_chunk_count: 1}});
    expect(provider.calls.some((call) => call.url.includes('/direct/') || call.url.includes('/video/init/') && !call.url.includes('/inbox/'))).toBe(false);
    const put = provider.calls.at(-1);
    expect(put.init.headers['Content-Range']).toBe('bytes 0-4095/4096');
  });

  it('ignores paths outside its prefix', async () => {
    const {origin} = await start();
    expect((await fetch(origin + '/api/other')).status).toBe(418);
    expect((await fetch(origin + '/api/publishing/nope')).status).toBe(404);
  });
});

it('charges only valid YouTube starts, including uncertain failures, across sessions',async()=>{
 const provider=fakeProvider({[YOUTUBE_UPLOAD_URL]:()=>new Response(null,{status:503})});
 const {origin}=await start({provider,env:{NEKO_YOUTUBE_DAILY_LIMIT:'1'}});
 const a=await connectYoutube(origin),b=await connectYoutube(origin);
 const status=async()=> (await (await fetch(origin+'/api/publishing/status',{headers:{cookie:b}})).json()).channels.youtube.quota;
 expect((await uploadRequest(origin,a,{meta:{confirmed:false}})).status).toBe(400);
 expect((await status()).used).toBe(0);
 expect((await uploadRequest(origin,a)).status).toBe(502);
 expect(await status()).toMatchObject({used:1,remaining:0});
 const denied=await uploadRequest(origin,b);
 expect(denied.status).toBe(429);
 expect((await denied.json()).code).toBe('uploadQuota');
 expect(provider.calls.filter(c=>c.url===YOUTUBE_UPLOAD_URL)).toHaveLength(1);
});

describe('YouTube retention', () => {
  const videoId = 'dQw4w9WgXcQ';
  const endpoint = '/api/publishing/youtube/retention';
  async function setup(analytics=true) {
    const state = {owner:'UCExample',rows:[[1.25,0.01],[0,1]]};
    const fake = fakeProvider({[YOUTUBE_TOKEN_URL]:()=>Response.json({
      access_token:ACCESS,expires_in:3600,scope:YOUTUBE_SCOPE+' '+ANALYTICS_SCOPE,
    })});
    const {origin} = await start({provider:{async fetchImpl(url,init) {
      const u = new URL(url);
      if (u.pathname==='/youtube/v3/channels' && u.searchParams.get('part')==='contentDetails')
        return Response.json({items:[{id:state.owner,contentDetails:{relatedPlaylists:{uploads:'my-uploads'}}}]});
      if (u.pathname==='/youtube/v3/playlistItems' && u.searchParams.get('playlistId')==='my-uploads')
        return Response.json({items:[videoId,'other000000'].map(videoId=>({contentDetails:{videoId}}))});
      if (u.pathname==='/youtube/v3/videos' && u.searchParams.get('part')==='snippet,statistics')
        return Response.json({items:[
          {id:videoId,snippet:{title:'My video',channelId:state.owner},statistics:{viewCount:'134',likeCount:'0'}},
          {id:'other000000',snippet:{title:'Not mine',channelId:'wrong'}},
        ]});
      if (u.pathname==='/youtube/v3/videos') return Response.json({items:[{
        id:u.searchParams.get('id'),snippet:{channelId:state.owner},contentDetails:{duration:'PT10S'},
      }]});
      if (u.host==='youtubeanalytics.googleapis.com') {
        state.query = u.searchParams.get('filters');
        return Response.json({columnHeaders:[{name:'audienceWatchRatio'},{name:'elapsedVideoTimeRatio'}],rows:state.rows});
      }
      return fake.fetchImpl(url,init);
    }}});
    const cookie = await connectYoutube(origin,analytics);
    const {channels} = await (await fetch(origin+'/api/publishing/status',{headers:{Cookie:cookie}})).json();
    const query = (extra={},headers={})=>post(origin,endpoint,{channel:'youtube',binding:channels.youtube.binding,
      videoId,startDate:'2026-01-01',endDate:'2026-01-31',...extra},{cookie,headers});
    const recent=()=>post(origin,'/api/publishing/youtube/recent',
      {channel:'youtube',binding:channels.youtube.binding,playlistId:'ignored'},{cookie});
    return {query,state,recent};
  }
  it('returns owned recent videos without Analytics, distinguishing missing counts from zero',async()=>{
    const {recent,state}=await setup(false);
    const res=await recent();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({videos:[{id:videoId,title:'My video',views:'134',likes:'0',comments:null}]});
    state.owner='different';
    expect((await recent()).status).toBe(409);
  });
  it('requires explicit opt-in even with a previously granted scope',async()=>{
    const {query}=await setup(false);
    expect((await query()).status).toBe(403);
  });
  it('rejects foreign origin, bad date, stale account, multiple videos and foreign content',async()=>{
    const {query,state}=await setup();
    expect((await query({},{Origin:'https://example.org'})).status).toBe(403);
    expect((await query({startDate:'2026-02-31'})).status).toBe(400);
    expect((await query({binding:'old'})).status).toBe(409);
    expect((await query({videoId:videoId+',abc'})).status).toBe(400);
    state.owner='other';
    expect((await query()).status).toBe(404);
    expect(state.query).toBeUndefined();
  });
  it('preserves repeats, sparse coverage and cut boundaries; rejects changed edits',async()=>{
    const {query,state}=await setup();
    const report=await (await query()).json();
    expect(state.query).toBe('video=='+videoId);
    expect(report.segments).toEqual([{bin:1,audienceWatchRatio:1.25},{bin:100,audienceWatchRatio:0}]);
    const receipt={videoId,projectId:'p',revision:2,exportHash:'abc'};
    const edit={...receipt,durationMs:10000,cuts:[{id:'a',startMs:0,endMs:60},
      {id:'b',startMs:60,endMs:100},{id:'c',startMs:100,endMs:10000}]};
    expect(matchCuts(report,receipt,edit).map(s=>s.cutIds)).toEqual([['a','b'],['c']]);
    for (const change of [{revision:3},{projectId:'q'},{exportHash:'xyz'},{durationMs:12000}])
      expect(matchCuts(report,receipt,{...edit,...change})).toBeNull();
    state.rows=[];
    expect(await (await query()).json()).toMatchObject({status:'noData',segments:[]});
    state.rows=[[0.5,0.01],[0.1,0.01]];
    expect((await query()).status).toBe(502);
  });
});

it('does not reconnect after a disconnect during OAuth exchange', async()=>{
  const started=Promise.withResolvers(), released=Promise.withResolvers();
  const provider=fakeProvider({[YOUTUBE_TOKEN_URL]:async()=>{
    started.resolve();await released.promise;
    return Response.json({access_token:ACCESS,expires_in:3600,scope:YOUTUBE_SCOPE});
  }});
  const {origin}=await start({provider});
  const res=await post(origin,'/api/publishing/connect',{channel:'youtube'});
  const cookie=res.headers.get('set-cookie').split(';')[0];
  const state=new URL((await res.json()).authorizeUrl).searchParams.get('state');
  const callback=fetch(origin+'/api/publishing/youtube/callback?code=c&state='+state,{headers:{Cookie:cookie}});
  await started.promise;
  try {
    expect((await post(origin,'/api/publishing/disconnect',{channel:'youtube'},{cookie})).status).toBe(200);
  } finally {released.resolve()}
  expect((await callback).status).toBe(409);
  const status=await fetch(origin+'/api/publishing/status',{headers:{Cookie:cookie}});
  expect((await status.json()).channels.youtube.connected).toBe(false);
});

it('marks a revoked YouTube grant for reconnection without disclosing the last identity',async()=>{
  let expired=false;
  const provider=fakeProvider({[CHANNEL_URL]:()=>expired?Response.json({},{status:401}):
    Response.json({items:[{id:'UCExample',snippet:{title:'Private channel'}}]})});
  const {origin}=await start({provider});
  const cookie=await connectYoutube(origin);
  expired=true;
  expect((await post(origin,'/api/publishing/verify',{channel:'youtube'},{cookie})).status).toBe(401);
  const res=await fetch(origin+'/api/publishing/status',{headers:{Cookie:cookie}});
  const channel=(await res.json()).channels.youtube;
  expect(channel).toMatchObject({available:true,connected:false,reconnect:true});
  expect(channel).not.toHaveProperty('label');
  expect(channel).not.toHaveProperty('binding');
});
