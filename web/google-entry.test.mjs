import {it,expect} from 'vitest';
import {generateKeyPair,SignJWT} from 'jose';
import {Readable} from 'node:stream';
import {videoMessages} from './editor-example/example.ts';
import {googleEntry,safeReturnPath,videos} from './google-entry.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {homeHead,sitePages} from './site-pages.mjs';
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
 for(const part of ['<body class="login">','<main class="landing">','class="explore"','<footer><nav','/site/site.js','https://accounts.google.com/gsi/client'])expect(page.html).toContain(part);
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
 expect(ko.html).toContain('<h1 class="tagline">찍어 둔 영상,<br>이제 같이 편집해요</h1>');
 expect(ko.html.match(/<h1/g).length).toBe(1);
 expect(ko.html).not.toContain('video editing studio');
 expect(en.html).toContain('<h1 class="tagline">Let’s edit what<br>you’ve filmed.</h1>');
 expect(en.html).toContain('<title>Neko Studio · AI Video Editor');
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
  // Separate workspaces are explained on the contact page, and nothing takes that place under the buttons.
  expect(html).not.toMatch(/작업 공간이 따로|separate workspaces/);
  expect(html.includes('class="invite-link"')).toBe(!apple);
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

it('home editor picture: a capture of the real editor per language and theme, marked as an example, with one text alternative',async()=>{
 for(const [route,lang,note,first,second] of [['/','ko','예시 프로젝트','봉투 뒤에 숨기','얼굴 빼꼼'],['/en/','en','example project','Hiding','Peekaboo']]){
  const {html}=await harness(googleEntry(official,cfg,keys.publicKey,{apple:true}),'https://'+official)(route);
  const desk=html.match(/<figure class="desk">[\s\S]*?<\/figure>/)[0];
  const files=[...desk.matchAll(/(?:src|srcset)="\/site\/([^"]+)"/g)].map(m=>m[1]);
  expect(files.sort()).toEqual(['light','dark'].flatMap(tone=>['wide','phone','chat'].map(size=>`editor-${lang}-${tone}-${size}.webp`)).sort());
  for(const file of files){
   // The space reserved for a picture has the shape of the picture. Extended WebP keeps its size, less one, from byte 24.
   const bytes=readFileSync(new URL('./public/site/'+file,import.meta.url)),[,width,height]=desk.match(new RegExp(file.replace('.','\\.')+'" width="(\\d+)" height="(\\d+)"'));
   expect(bytes.toString('latin1',8,16),file).toBe('WEBPVP8X');
   expect((bytes.readUIntLE(24,3)+1)/(bytes.readUIntLE(27,3)+1),file).toBeCloseTo(width/height,2);
  }
  const alt=desk.match(/role="img" aria-label="([^"]{40,})"/)[1];
  // The opening the AI PD describes is the order in the timeline that was photographed.
  expect(alt.indexOf(first)).toBeGreaterThan(-1);
  expect(alt.indexOf(second)).toBeGreaterThan(alt.indexOf(first));
  expect(desk).toContain(note);
  expect(desk.match(/<img /g).length).toBe(desk.match(/ alt="" loading="lazy"/g).length);
  // A picture of the editor: nothing in it can be pressed or typed into, and it carries no account data.
  expect(desk).not.toMatch(/<(button|a|input|textarea|select|form|video|script)\b|\son\w+="|@/);
 }
});
it('home: three moments in order, each the photographed chat with all of its words as text',()=>{
 for(const lang of ['ko','en']){
  const figure=videos(lang),scenes=figure.split('<li>').slice(1);
  expect(scenes).toHaveLength(3);
  scenes.forEach((scene,i)=>{
   const alt=scene.match(/role="img" aria-label="([^"]+)"/)[1];
   expect([...alt.matchAll(/“([^”]+)”/g)].map(m=>m[1])).toEqual(videoMessages(lang,i+1).map(m=>m.text));
   for(const tone of ['light','dark']){
    const file=`editor-${lang}-${tone}-video${i+1}.webp`,bytes=readFileSync(new URL('./public/site/'+file,import.meta.url)),[,width,height]=scene.match(new RegExp(file.replace('.','\\.')+'" width="(\\d+)" height="(\\d+)"'));
    expect((bytes.readUIntLE(24,3)+1)/(bytes.readUIntLE(27,3)+1),file).toBeCloseTo(width/height,2);
   }
  });
  expect(figure).not.toMatch(/<(button|a|input|textarea|select|form|video|script)\b|\son\w+="|@/);
 }
});
it('home: easy start and the AI PD first, the brand mark once, with the first step and conditions still on the page',async()=>{
 for(const [route,parts] of [['/',['내 담당 AI\u00a0PD','작품 전체 기획','설정 › MCP 연결','href="/mcp-video-editing"','프로젝트 접근을 승인','본인의 API 키','시작하기 전에','사용료는 제공자가','로컬 렌더러를 따로 설치','원본을 업로드해 주세요','개발 방향','단계적으로 개선할 계획','제작 스타일 및 스킬','한 건씩 확인해 승인','href="/ai-video-editor#generate"','Whisper']],
  ['/en/',['your own AI\u00a0PD','Plan a full production','Settings › MCP connections','href="/en/mcp-video-editing"','approve project access','your own API key','Before you start','may charge for usage','Install the local renderer','upload the originals first','Roadmap','improve server exports in stages','Production style &amp; skills','you approve each one','href="/en/ai-video-editor#generate"','Whisper']]]){
  const {html}=await harness(googleEntry(official,cfg,keys.publicKey,{apple:true}),'https://'+official)(route);
  for(const part of [...parts,'<div id="field"','/site/motion.js','href="#start"','id="start"'])expect(html).toContain(part);
  expect(html.match(/class="mark"/g).length).toBe(1);
  const mcpHelp=html.match(/<details class="no-key">([\s\S]*?)<\/details>/)?.[1]??'';
  expect(mcpHelp).toContain('MCP');
  expect(mcpHelp).toContain('Codex');
  expect(mcpHelp).not.toMatch(/지시문 복사|결과 붙여넣기|Copy brief|Paste result/);
  expect(html.indexOf('class="mark"')).toBeLessThan(html.indexOf('</header>'));
  expect(html).not.toMatch(/aria-pressed|class="(story|idea|mood)|어떤 이야기부터|다음 제안|Next suggestion/);
  expect(html).not.toMatch(/자동으로 (학습|배)|learns? (from|your) .*automatically/i);
  // The home and its PD are introduced once each: the section carries the line, the lead and the metadata do not repeat it.
  expect(html.match(/나를 더 잘 아는 PD<\/h2>|PD knows you better<\/h2>/g)).toHaveLength(1);
  expect(html.match(/<p class="lead">([\s\S]*?)<\/p>/)[1]).not.toMatch(/만들수록|knows you/);
 }
});
it('home sign-in: official Google options, labels in the page language and Apple as an equal pair',async()=>{
 for(const [route,lang] of [['/','ko'],['/en/','en']]){
  const {html,headers}=await harness(googleEntry(official,cfg,keys.publicKey,{apple:true}),'https://'+official)(route);
  // The desktop fallback and the responsive renderer use Google's official left logo option.
  for(const part of ['data-theme="outline"','data-size="large"','data-shape="rectangular"','data-logo_alignment="left"','data-width="199"'])expect(html).toContain(part);
  expect(html).toContain('src="https://accounts.google.com/gsi/client?hl='+lang+'"');
  expect(html.indexOf('class="entry"')).toBeLessThan(html.indexOf('class="desk"'));
  expect(headers['Content-Security-Policy']).toContain("script-src 'self' https://accounts.google.com/gsi/client;");
  expect(html).not.toMatch(/<script>(?!<)/);
 }
});
it('home: the first step differs for footage and for an idea, and an existing agent needs no key in Studio',async()=>{
 for(const [route,headline,steps,agent,noKey] of [
  ['/','찍어 둔 영상,<br>이제 같이 편집해요',['<b>새 프로젝트 › 영상 편집 › 가져오기</b>','<b>작품 전체 기획</b>','본인의 API 키'],['Neko Agent','Claude','Codex','설정 › MCP 연결'],'API 키를 넣지 않아도 돼요'],
  ['/en/','Let’s edit what<br>you’ve filmed.',['<b>New project › Edit video › Import</b>','<b>Plan a full production</b>','your own API key'],['Neko Agent','Claude','Codex','Settings › MCP connections'],'no API key in Studio']]){
  const {html}=await harness(googleEntry(official,cfg,keys.publicKey,{apple:true}),'https://'+official)(route);
  expect(html).toContain('<h1 class="tagline">'+headline+'</h1>');
  const step=html.match(/<p class="first-step">([\s\S]*?)<\/p>/)[1],help=html.match(/<details class="no-key">([\s\S]*?)<\/details>/)[1];
  for(const part of steps)expect(step).toContain(part);
  for(const part of [...agent,noKey])expect(help).toContain(part);
  // The lead stays two short lines: the first cut together, then the next video.
  const lead=html.match(/<p class="lead">([\s\S]*?)<\/p>/)[1].split('<br>');
  expect(lead.length).toBe(2);
  for(const line of lead)expect(line.length).toBeLessThanOrEqual(route==='/'?34:75);
 }
});

it('the home content and its sitemap date change together',async()=>{
 const call=harness(googleEntry(loginSite({port}),cfg,keys.publicKey),localOrigin);
 const seen=[];
 for(const [route,lang] of [['/','ko'],['/en/','en']]){
  const main=(await call(route)).html.match(/<main[\s\S]*<\/main>/)[0].replace(/<div class="entry">[\s\S]*?<\/noscript><\/div>/,'');
  seen.push([sitePages.find(p=>p.path===route).lastmod,createHash('sha256').update(homeHead({},lang)+main).digest('hex').slice(0,12)]);
 }
 // Failing here? The words, links or metadata of the home changed. After a significant change set `lastmod` of the home in
 // site-pages.mjs to the release date; for a cosmetic one keep it. Then copy the new values here.
 expect(seen).toEqual([['2026-12-25','1b086f0b92e7'],['2026-12-25','312c90348db4']]);
});
