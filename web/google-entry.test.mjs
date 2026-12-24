import {it,expect} from 'vitest';
import {generateKeyPair,SignJWT} from 'jose';
import {Readable} from 'node:stream';
import {googleEntry,safeReturnPath} from './google-entry.mjs';
const domain='studio.example.test',origin='https://'+domain,client='test.apps.googleusercontent.com';
const keys=await generateKeyPair('RS256');
const cfg={NEKO_LOGIN_EMAILS:'user@nekochat.xyz',NEKO_LOGIN_MASTER:'ca'.repeat(32),NEKO_GOOGLE_CLIENT_ID:client};
async function attempt(extra={},bad=false){
 const app=googleEntry(domain,cfg,keys.publicKey);
 let session;
 async function call(url,body,cookie='',from=origin){
   const req=Readable.from([body||'']);
   req.method=body?'POST':'GET';req.headers={'content-type':'application/x-www-form-urlencoded',cookie,origin:from};
   const headers={};
   return app.handle({req,res:{setHeader:(k,v)=>headers[k]=v,getHeader:k=>headers[k]},url:new URL(url,origin),
    send:(status,html)=>({headers,status,html}),redirect:location=>({headers,location}),login:(...a)=>{session=a;headers['Set-Cookie']='__Host-neko_session=s'}});
 }
 const page=await call('/');
 expect(page.html).toMatch(/<link rel="canonical" href="https:\/\/[a-z.]+\/">/);
 expect(page.html).toContain('<script type="application/ld+json">');
 expect(page.html).toContain('href="/mcp-video-editing"');
 expect(page.html).not.toMatch(/password|Apple로|appleid.apple.com|게스트|type="text"/);
 const nonce=page.html.match(/data-nonce="([^"]+)"/)[1];
 const credential=await new SignJWT({iss:'https://accounts.google.com',sub:'one',email:'user@nekochat.xyz',email_verified:true,hd:'nekochat.xyz',aud:client,nonce,...extra})
    .setProtectedHeader({alg:'RS256'}).setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);
 const result=await call('/auth/social/google/callback',new URLSearchParams({credential,g_csrf_token:'csrf'}).toString(),
   page.headers['Set-Cookie'].split(';')[0]+'; g_csrf_token='+(bad?'bad':'csrf'),'https://accounts.google.com');
 if(!session)return result.location;
 // Signed in on the same origin: the session cookie stays and the nonce cookie is cleared.
 // Production lands on the return resolver: the Lax return cookie cannot ride Google's cross-site POST.
 expect(result.location).toBe(origin+'/auth/social/return');
 expect(result.headers['Set-Cookie'][0]).toBe('__Host-neko_session=s');
 expect(result.headers['Set-Cookie'][1]).toMatch(/^__Host-studio_nonce=; .*Max-Age=0$/);
 expect(session[2]).toEqual({provider:'google',email:'user@nekochat.xyz',name:extra.name??''});
 expect(session[1]).toMatch(/^[a-f0-9]{64}$/);
 return session[0];
}
it('Google-only page signs in on the same origin',async()=>{
 expect(await attempt()).toMatch(/^id-/);
 // Only verified ID-token claims reach the session, for display.
 expect(await attempt({name:'Neko User'})).toMatch(/^id-/);
});
it('rejects invalid identity and CSRF before starting any session',async()=>{
 for(const c of [{aud:'other'},{email_verified:false},{iss:'https://evil.test'}])
   expect(await attempt(c)).toBe(origin+'/?error=login');
 for(const c of [{email:'other@nekochat.xyz'},{hd:'other.test'}])expect(await attempt(c)).toBe(origin+'/?error=access');
 expect(await attempt({nonce:'bad'})).toBe(origin+'/?error=expired');
 expect(await attempt({},true)).toBe(origin+'/?error=expired');
});

// --- Local (http://localhost:<port>) mode and dev sign-in guard ---
import {loginSite,devLoginEnabled,isLoopbackHost} from './login-site.mjs';
const port=4999,localOrigin='http://localhost:'+port;
function harness(app,base){
 return async function call(url,{body,cookie='',from=base,peer='127.0.0.1',method}={}){
   const req=Readable.from([body||'']);
   req.method=method??(body!==undefined?'POST':'GET');req.headers={'content-type':'application/x-www-form-urlencoded',cookie,origin:from};req.socket={remoteAddress:peer};
   const headers={};
   let session;
   const out=await app.handle({req,res:{setHeader:(k,v)=>headers[k]=v,getHeader:k=>headers[k]},url:new URL(url,base),
    send:(status,html)=>({headers,status,html}),redirect:location=>({headers,location}),login:(...a)=>{session=a}});
   return {...out,session};
 };
}
const jar=set=>[set].flat().map(c=>c.split(';')[0]).join('; ');
async function token(nonce,extra={}){
 return new SignJWT({iss:'https://accounts.google.com',sub:'local-one',email:'user@nekochat.xyz',email_verified:true,hd:'nekochat.xyz',aud:client,nonce,...extra})
  .setProtectedHeader({alg:'RS256'}).setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);
}
async function localAttempt(extra={},{csrfAtConfirm='csrf',confirmFrom=localOrigin,env=cfg}={}){
 const app=googleEntry(loginSite({port}),env,keys.publicKey);
 const call=harness(app,localOrigin);
 const page=await call('/');
 const nonce=page.html.match(/data-nonce="([^"]+)"/)[1];
 // Google's redirect-mode POST is cross-site: Lax cookies are not sent.
 const first=await call('/auth/social/google/callback',{body:new URLSearchParams({credential:await token(nonce,extra),g_csrf_token:'csrf'}).toString(),from:'https://accounts.google.com'});
 if(first.location)return {location:first.location};
 expect(first.headers['Content-Security-Policy']).toContain('form-action '+localOrigin);
 const step=first.html.match(/name="step" value="([^"]+)"/)[1];
 expect(first.html).toContain('action="'+localOrigin+'/auth/social/google/confirm"');
 const cookies=jar(page.headers['Set-Cookie'])+'; g_csrf_token='+csrfAtConfirm;
 const confirm=()=>call('/auth/social/google/confirm',{body:'step='+step,cookie:cookies,from:confirmFrom});
 const second=await confirm();
 if(!second.session)return {location:second.location};
 expect((await confirm()).location).toBe(localOrigin+'/?error=expired');
 return {app,call,second};
}
it('local mode: same landing, http localhost URLs, host-only Lax cookies and CSP',async()=>{
 const call=harness(googleEntry(loginSite({port}),cfg,keys.publicKey),localOrigin);
 const page=await call('/');
 expect(page.status).toBe(200);
 expect(page.html).toContain('data-login_uri="'+localOrigin+'/auth/social/google/callback"');
 expect(page.html).toContain('data-client_id="'+client+'"');
 for(const part of ['<body class="login">','<div id="field"','class="explore"','<footer>','/site/site.js','https://accounts.google.com/gsi/client'])expect(page.html).toContain(part);
 expect(page.html).not.toMatch(/https:\/\/studio\.example|NEKO STUDIO|계정 이름|password|dev-login/);
 const set=page.headers['Set-Cookie'];
 expect(set).toMatch(/^studio_nonce=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600$/);
 expect(page.headers['Content-Security-Policy']).toContain("script-src 'self' https://accounts.google.com/gsi/client");
 expect((await call('/auth/social/google/callback',{body:'',from:localOrigin})).location).toBe(localOrigin+'/?error=login');
});
it('local mode: verified ID token, same-origin confirm, then a session on localhost itself',async()=>{
 const {second}=await localAttempt({name:'Local User'});
 expect(second.location).toBe(localOrigin+'/');
 expect(second.session[0]).toMatch(/^id-[a-f0-9]{26}$/);
 expect(second.session[2]).toEqual({provider:'google',email:'user@nekochat.xyz',name:'Local User'});
 expect([second.headers['Set-Cookie']].flat().join()).not.toMatch(/Secure|__Host-/);
});
it('local mode still enforces every ID token rule and the browser binding',async()=>{
 const fail={location:localOrigin+'/?error=login'},denied={location:localOrigin+'/?error=access'},expired={location:localOrigin+'/?error=expired'};
 for(const c of [{aud:'other'},{email_verified:false},{iss:'https://evil.test'}])expect(await localAttempt(c)).toEqual(fail);
 for(const c of [{email:'other@nekochat.xyz'},{hd:'other.test'}])expect(await localAttempt(c)).toEqual(denied);
 expect(await localAttempt({nonce:'bad'})).toEqual(expired);
 expect(await localAttempt({},{csrfAtConfirm:'other'})).toEqual(expired);
 expect(await localAttempt({},{confirmFrom:'https://accounts.google.com'})).toEqual(fail);
 // A token signed by another key is rejected.
 const other=await generateKeyPair('RS256');
 const app=googleEntry(loginSite({port}),cfg,other.publicKey),call=harness(app,localOrigin);
 const nonce=(await call('/')).html.match(/data-nonce="([^"]+)"/)[1];
 expect((await call('/auth/social/google/callback',{body:new URLSearchParams({credential:await token(nonce),g_csrf_token:'csrf'}).toString()})).location).toEqual(fail.location);
 // Empty NEKO_GOOGLE_HD (personal Gmail testing) only drops the hd rule; the invite list still applies.
 expect((await localAttempt({hd:undefined,email:'friend@gmail.com'},{env:{...cfg,NEKO_GOOGLE_HD:'',NEKO_LOGIN_EMAILS:'friend@gmail.com'}})).second.location).toBe(localOrigin+'/');
 expect(await localAttempt({hd:undefined,email:'stranger@gmail.com'},{env:{...cfg,NEKO_GOOGLE_HD:'',NEKO_LOGIN_EMAILS:'friend@gmail.com'}})).toEqual(denied);
});
it('dev sign-in: only on the local landing, loopback peer and same-origin form',async()=>{
 expect(()=>googleEntry(domain,cfg,keys.publicKey,{dev:true})).toThrow('local only');
 const master={NEKO_LOGIN_MASTER:cfg.NEKO_LOGIN_MASTER};
 const app=googleEntry(loginSite({port}),master,keys.publicKey,{dev:true}),call=harness(app,localOrigin);
 const page=await call('/');
 expect(page.html).toContain('action="/auth/dev/start"');
 expect(page.html).toContain('개발용 로그인');
 expect(page.html).not.toContain('g_id_onload');
 expect(page.headers['Set-Cookie']).toBe(undefined);
 expect((await call('/auth/dev/start',{body:'',peer:'192.168.0.7'})).status).toBe(403);
 expect((await call('/auth/dev/start',{body:'',from:'http://evil.test'})).status).toBe(403);
 expect((await call('http://127.0.0.1:'+port+'/auth/dev/start',{body:''})).status).toBe(404);
 const done=await call('/auth/dev/start',{body:''});
 expect(done.location).toBe(localOrigin+'/');
 expect(done.session[0]).toBe('dev-local');
 expect(done.session[2].provider).toBe('dev');
 // Without dev, the same route does nothing; with no Google config the page explains how to configure.
 const plain=harness(googleEntry(loginSite({port}),master,keys.publicKey),localOrigin);
 expect((await plain('/auth/dev/start',{body:''})).status).toBe(404);
 expect((await plain('/')).html).toContain('web/.env.local');
 // Production page never offers it and keeps its cookies and https callback.
 const prod=await harness(googleEntry(domain,cfg,keys.publicKey),origin)('/');
 expect(prod.html).not.toContain('dev-login');
 expect(prod.html).toContain('data-login_uri="'+origin+'/auth/social/google/callback"');
 expect(prod.headers['Set-Cookie']).toMatch(/^__Host-studio_nonce=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=None; Max-Age=600$/);
 expect((await harness(googleEntry(domain,cfg,keys.publicKey),origin)('/auth/dev/start',{body:''})).status).toBe(404);
});
it('serves the home in Korean at / and in English at /en/, each with hreflang and the matching Google button locale',async()=>{
 const call=harness(googleEntry(domain,cfg,keys.publicKey),origin);
 const ko=await call('/'),en=await call('/en/');
 for(const route of ['/','/en/']){
   const head=await call(route,{method:'HEAD'});
   expect(head.status).toBe(200);
   expect(head.headers['Set-Cookie']).toBeUndefined();
 }
 expect(ko.html).toContain('<a href="/en/" hreflang="en">');
 expect(en.html).toContain('<a href="/" hreflang="ko">');
 expect(ko.html).toContain('href="/guides/ai-subtitle-editing"');
 expect(en.html).toContain('href="/en/guides/ai-subtitle-editing"');
 for(const [page,lang,path] of [[ko,'ko','/'],[en,'en','/en/']]){
  expect(page.status).toBe(200);
  expect(page.html).toContain('<html lang="'+lang+'" data-lang-fixed>');
  expect(page.html).toContain('data-locale="'+lang+'"');
  expect(page.html).toContain('<link rel="canonical" href="https://nekostudio.app'+path+'">');
  expect(page.html).toContain('<link rel="alternate" hreflang="ko" href="https://nekostudio.app/"><link rel="alternate" hreflang="en" href="https://nekostudio.app/en/"><link rel="alternate" hreflang="x-default" href="https://nekostudio.app/">');
  expect(page.html).toContain('data-login_uri="'+origin+'/auth/social/google/callback"');
  expect(page.html).toContain('href="/site/contact.html#invite"');
  expect(page.html).not.toContain('<span lang=');
 }
 // One language per URL: crawlers see only that language.
 expect(ko.html).toContain('한 장면에서 시작해, 한 편으로.');
 expect(ko.html).not.toContain('From one scene to a finished film.');
 expect(en.html).toContain('From one scene to a finished film.');
 expect(en.html).toContain('<title>Neko Studio · AI Video Editing Studio');
 // Only the company's Korean alternate name in the Organization data stays Korean.
 expect(en.html.replace('"alternateName":"네코챗"','')).not.toMatch(/[가-힣]/);
 expect(en.html).toContain('href="/en/guides"');
 expect((await call('/en/?error=login')).html).toContain('We couldn’t verify your Google account.');
});
it('devLoginEnabled refuses public domains and non-loopback listeners',()=>{
 expect(devLoginEnabled({env:{},listenHost:'127.0.0.1'})).toBe(false);
 expect(devLoginEnabled({env:{NEKO_DEV_LOGIN:'1'},listenHost:'127.0.0.1'})).toBe(true);
 expect(()=>devLoginEnabled({domain:'studio.nekochat.xyz',env:{NEKO_DEV_LOGIN:'1'},listenHost:'127.0.0.1'})).toThrow('NEKO_DOMAIN');
 expect(()=>devLoginEnabled({env:{NEKO_DEV_LOGIN:'1'},listenHost:'0.0.0.0'})).toThrow('loopback');
 expect(()=>devLoginEnabled({env:{NEKO_DEV_LOGIN:'true'},listenHost:'127.0.0.1'})).toThrow();
 for(const h of ['localhost:1','127.0.0.1:4174','[::1]:80','localhost'])expect(isLoopbackHost(h)).toBe(true);
 for(const h of ['evil.localhost:1','localhost.evil.test','10.0.0.1:80','studio.nekochat.xyz',''])expect(isLoopbackHost(h)).toBe(false);
 expect(()=>googleEntry(loginSite({port}),{...cfg,NEKO_LOGIN_EMAILS:''},keys.publicKey)).toThrow('Incomplete');
});

// --- Returning to the OAuth consent page after a same-tab sign-in ---
const consentPath='/oauth/authorize?response_type=code&client_id=dcr.abc.def&redirect_uri=http%3A%2F%2F127.0.0.1%3A3%2Fcb&state=s1';
it('safeReturnPath accepts only same-origin /oauth/authorize? paths',()=>{
 expect(safeReturnPath(consentPath,origin)).toBe(consentPath);
 for(const bad of [undefined,null,'','/','/oauth/authorize','/oauth/authorize/x?a=1','/oauth/authorizex?a=1','/settings?x=/oauth/authorize?',
   'https://evil.test/oauth/authorize?a=1',origin+'/oauth/authorize?a=1','//evil.test/oauth/authorize?a=1','/\\evil.test/oauth/authorize?a=1',
   '/oauth/authorize?a=\\b','/oauth/authorize?a=1\r\nSet-Cookie: x=1','/oauth/authorize?a=1 b','javascript:alert(1)','/oauth/authorize?'+'a'.repeat(3000)])
   expect(safeReturnPath(bad,origin),String(bad)).toBe('');
});
const returnCookieOf=set=>[set].flat().find(c=>/^(__Host-)?studio_return=/.test(c||''));
it('production: landing stores the return path, the resolver consumes it once',async()=>{
 const call=harness(googleEntry(domain,cfg,keys.publicKey),origin);
 const page=await call('/?return_to='+encodeURIComponent(consentPath));
 const set=returnCookieOf(page.headers['Set-Cookie']);
 expect(set).toMatch(/^__Host-studio_return=[A-Za-z0-9_-]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/);
 // Rejected values never become a cookie.
 for(const bad of ['https://evil.test/','//evil.test/oauth/authorize?a','/settings','/oauth/authorize?a=\\x'])
   expect(returnCookieOf((await call('/?return_to='+encodeURIComponent(bad))).headers['Set-Cookie'])).toBe(undefined);
 const jarValue=set.split(';')[0];
 const back=await call('/auth/social/return',{cookie:jarValue});
 expect(back.location).toBe(origin+consentPath);
 expect(returnCookieOf(back.headers['Set-Cookie'])).toMatch(/^__Host-studio_return=; .*SameSite=Lax; Max-Age=0$/);
 // Without the cookie (consumed, or a normal sign-in) it goes home. A forged cookie is ignored.
 expect((await call('/auth/social/return')).location).toBe(origin+'/');
 const forged='__Host-studio_return='+Buffer.from('https://evil.test/').toString('base64url');
 expect((await call('/auth/social/return',{cookie:forged})).location).toBe(origin+'/');
 expect((await call('/auth/social/return',{cookie:'__Host-studio_return='+Buffer.from('//evil.test/oauth/authorize?a').toString('base64url')})).location).toBe(origin+'/');
 // Opening the landing without return_to clears a stale return.
 expect(returnCookieOf((await call('/',{cookie:jarValue})).headers['Set-Cookie'])).toMatch(/Max-Age=0$/);
});
it('local mode: confirm returns straight to the consent URL and clears the cookie',async()=>{
 const app=googleEntry(loginSite({port}),cfg,keys.publicKey),call=harness(app,localOrigin);
 const page=await call('/?return_to='+encodeURIComponent(consentPath));
 const cookies=jar(page.headers['Set-Cookie']);
 expect(returnCookieOf(page.headers['Set-Cookie'])).toMatch(/^studio_return=[A-Za-z0-9_-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600$/);
 const nonce=page.html.match(/data-nonce="([^"]+)"/)[1];
 const first=await call('/auth/social/google/callback',{body:new URLSearchParams({credential:await token(nonce),g_csrf_token:'csrf'}).toString(),from:'https://accounts.google.com'});
 const step=first.html.match(/name="step" value="([^"]+)"/)[1];
 const done=await call('/auth/social/google/confirm',{body:'step='+step,cookie:cookies+'; g_csrf_token=csrf'});
 expect(done.session[0]).toMatch(/^id-/);
 expect(done.location).toBe(localOrigin+consentPath);
 expect(returnCookieOf(done.headers['Set-Cookie'])).toMatch(/^studio_return=; .*Max-Age=0$/);
 // A failed attempt keeps the pending return on the error page.
 const failed=await call('/auth/social/google/confirm',{body:'step=nope',cookie:cookies+'; g_csrf_token=csrf'});
 expect(failed.location).toBe(localOrigin+'/?error=expired&return_to='+encodeURIComponent(consentPath));
});
it('dev sign-in returns to the consent URL too',async()=>{
 const call=harness(googleEntry(loginSite({port}),{NEKO_LOGIN_MASTER:cfg.NEKO_LOGIN_MASTER},keys.publicKey,{dev:true}),localOrigin);
 const page=await call('/?return_to='+encodeURIComponent(consentPath));
 const done=await call('/auth/dev/start',{body:'',cookie:jar(page.headers['Set-Cookie'])});
 expect(done.session[0]).toBe('dev-local');
 expect(done.location).toBe(localOrigin+consentPath);
});

// --- Who may sign in: the official domain is public, everything else keeps the invitation list ---
import {loginAccess} from './login-site.mjs';
import {createHmac} from 'node:crypto';
const official='nekostudio.app';
async function officialAttempt(claims={},env=cfg,{csrf='csrf',jarOverride,host=official}={}){
 const base='https://'+host,call=harness(googleEntry(host,env,keys.publicKey),base);
 const page=await call('/');
 const credential=await token(page.html.match(/data-nonce="([^"]+)"/)[1],{hd:undefined,...claims});
 const done=await call('/auth/social/google/callback',{body:new URLSearchParams({credential,g_csrf_token:'csrf'}).toString(),
   cookie:jarOverride??jar(page.headers['Set-Cookie'])+'; g_csrf_token='+csrf,from:'https://accounts.google.com'});
 return {page,location:done.location.slice(base.length),session:done.session};
}
it('official domain: any verified Google account signs in, even with old invitation settings left behind',async()=>{
 const client1={NEKO_GOOGLE_CLIENT_ID:client,NEKO_LOGIN_MASTER:cfg.NEKO_LOGIN_MASTER};
 for(const env of [client1,cfg,{...cfg,NEKO_GOOGLE_HD:'nekochat.xyz'},{...client1,NEKO_LOGIN_ACCESS:''}])
  for(const c of [{email:'someone@gmail.com'},{email:'worker@company.test',hd:'company.test'}]){
   const {page,location,session}=await officialAttempt(c,env);
   expect(location).toBe('/auth/social/return');
   expect(session[2].email).toBe(c.email);
   expect(page.html).not.toMatch(/초대/);
  }
 // No link can bring invitation copy back on a public Studio, in either language.
 for(const apple of [false,true])for(const route of ['/','/en/'])for(const code of ['','?error=access','?error=login','?error=expired','?error=apple','?error=cancelled','?error=x']){
  const {html}=await harness(googleEntry(official,cfg,keys.publicKey,{apple}),'https://'+official)(route+code);
  expect(html,route+code).not.toMatch(/초대|#invite|invited|an invite|invitation/i);
  expect(html.includes('role="alert"'),route+code).toBe(code!=='');
  expect(html.includes('/auth/social/apple/start')).toBe(apple);
  expect(html).toContain('id="g_id_onload"');
 }
});
it('official domain: the public policy drops no token, nonce or CSRF check',async()=>{
 for(const c of [{aud:'other'},{azp:'other'},{iss:'https://evil.test'},{email_verified:false},{email_verified:'true'},{email:undefined},{sub:''}])
  expect((await officialAttempt(c)).location,JSON.stringify(c)).toBe('/?error=login');
 for(const [c,o] of [[{nonce:'bad'},{}],[{},{csrf:'bad'}],[{},{jarOverride:''}],[{},{jarOverride:'g_csrf_token=csrf'}]]){
  const r=await officialAttempt(c,cfg,o);
  expect([r.location,r.session]).toEqual(['/?error=expired',undefined]);
 }
});
it('official domain: accounts follow the Google sub, never the email, and existing ids do not change',async()=>{
 const id=async c=>(await officialAttempt(c)).session.slice(0,2);
 const first=await id({sub:'a',email:'x@gmail.com'});
 expect(await id({sub:'a',email:'renamed@gmail.com'})).toEqual(first);
 const other=await id({sub:'b',email:'x@gmail.com'});
 expect(other[0]).not.toBe(first[0]);expect(other[1]).not.toBe(first[1]);
 // The derivation earlier releases used; changing it would open empty workspaces.
 const old=purpose=>createHmac('sha256',Buffer.from(cfg.NEKO_LOGIN_MASTER,'hex')).update(JSON.stringify([purpose,'https://accounts.google.com','a'])).digest('hex');
 expect(first).toEqual(['id-'+old('name').slice(0,26),old('vault')]);
});
it('NEKO_LOGIN_ACCESS is the one explicit switch; other hosts and local runs stay invitation-only',async()=>{
 const closed={...cfg,NEKO_LOGIN_ACCESS:'invited'},friend={email:'someone@gmail.com'};
 expect((await officialAttempt(friend,closed)).location).toBe('/?error=access');
 expect((await officialAttempt({hd:'nekochat.xyz'},closed)).location).toBe('/auth/social/return');
 expect(()=>googleEntry(official,{...closed,NEKO_LOGIN_EMAILS:''},keys.publicKey)).toThrow('Incomplete');
 for(const host of [domain,'www.nekostudio.app','nekostudio.app.evil.test'])expect((await officialAttempt(friend,cfg,{host})).location,host).toBe('/?error=access');
 expect(()=>googleEntry(domain,{...cfg,NEKO_LOGIN_EMAILS:''},keys.publicKey)).toThrow('Incomplete');
 expect((await officialAttempt(friend,{...cfg,NEKO_LOGIN_ACCESS:'public'},{host:domain})).location).toBe('/auth/social/return');
 expect(loginAccess({env:{}}).open).toBe(false);
 expect(()=>loginAccess({domain:official,env:{NEKO_LOGIN_ACCESS:'yes'}})).toThrow('NEKO_LOGIN_ACCESS');
 const page=await harness(googleEntry(domain,cfg,keys.publicKey),origin)('/?error=access');
 expect(page.html).toContain('초대 신청');
 expect(page.html).toContain('초대받은 계정만');
 // Unknown codes never reach the page.
 expect((await harness(googleEntry(domain,cfg,keys.publicKey),origin)('/?error=constructor')).html).toContain('Google 계정을 확인하지 못했어요');
});
