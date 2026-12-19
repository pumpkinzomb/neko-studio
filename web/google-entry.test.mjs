import {it,expect} from 'vitest';
import {generateKeyPair,SignJWT} from 'jose';
import {Readable} from 'node:stream';
import {googleEntry} from './google-entry.mjs';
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
   return app.handle({req,res:{setHeader:(k,v)=>headers[k]=v},url:new URL(url,origin),
    send:(status,html)=>({headers,status,html}),redirect:location=>({headers,location}),login:(...a)=>{session=a}});
 }
 const page=await call('/');
 expect(page.html).toContain('<link rel="canonical" href="https://studio.nekochat.xyz/">');
 expect(page.html).toContain('<script type="application/ld+json">');
 expect(page.html).toContain('href="/mcp-video-editing"');
 expect(page.html).not.toMatch(/password|Apple로|appleid.apple.com|게스트|type="text"/);
 const nonce=page.html.match(/data-nonce="([^"]+)"/)[1];
 const credential=await new SignJWT({iss:'https://accounts.google.com',sub:'one',email:'user@nekochat.xyz',email_verified:true,hd:'nekochat.xyz',aud:client,nonce,...extra})
    .setProtectedHeader({alg:'RS256'}).setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);
 const result=await call('/auth/social/google/callback',new URLSearchParams({credential,g_csrf_token:'csrf'}).toString(),
   page.headers['Set-Cookie'].split(';')[0]+'; g_csrf_token='+(bad?'bad':'csrf'),'https://accounts.google.com');
 if(result.location)return result.location;
 const finish=result.html.match(/action="([^"]+)"/)[1],host=new URL(finish).hostname;
 const home=result.headers['Set-Cookie'][1].split(';')[0];
 const post='ticket='+result.html.match(/value="([^"]+)"/)[1];
 expect(app.allowed(host)).toBe(true);
 expect(app.allowed('other.'+domain)).toBe(false);
 expect((await call(finish,post,'','https://other.example.test')).status).toBe(403);
 expect((await call(finish,post)).location).toBe('/');
 expect((await call(finish,post)).status).toBe(403);
 expect((await call('/',null,home)).location).toBe('https://'+host+'/');
 expect(session[3]).toEqual({provider:'google',email:'user@nekochat.xyz',name:extra.name??''});
 app.forget(session[2]);
 expect((await call('/',null,home)).status).toBe(200);
 expect(app.allowed(host)).toBe(false);
 return session[0];
}
it('Google-only page, approved host, one-time handoff, return and logout',async()=>{
 expect(await attempt()).toMatch(/^id-/);
 // Only verified ID-token claims reach the session, for display.
 expect(await attempt({name:'Neko User'})).toMatch(/^id-/);
});
it('rejects invalid identity and CSRF before issuing any workspace ticket',async()=>{
 for(const c of [{aud:'other'},{email_verified:false},{email:'other@nekochat.xyz'},{nonce:'bad'},{hd:'other.test'}])
   expect(await attempt(c)).toBe(origin+'/?error=login');
 expect(await attempt({},true)).toBe(origin+'/?error=login');
});

// --- Local (http://localhost:<port>) mode and dev sign-in guard ---
import {loginSite,devLoginEnabled,isLoopbackHost} from './login-site.mjs';
const port=4999,localOrigin='http://localhost:'+port;
function harness(app,base){
 return async function call(url,{body,cookie='',from=base,peer='127.0.0.1'}={}){
   const req=Readable.from([body||'']);
   req.method=body!==undefined?'POST':'GET';req.headers={'content-type':'application/x-www-form-urlencoded',cookie,origin:from};req.socket={remoteAddress:peer};
   const headers={};
   let session;
   const out=await app.handle({req,res:{setHeader:(k,v)=>headers[k]=v},url:new URL(url,base),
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
 if(second.location)return {location:second.location};
 expect((await confirm()).location).toBe(localOrigin+'/?error=login');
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
it('local mode: verified ID token, same-origin confirm, then a one-time handoff to <account>.localhost',async()=>{
 const {app,call,second}=await localAttempt({name:'Local User'});
 expect(second.headers['Set-Cookie'][1]).toMatch(/^studio_home=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=28800$/);
 expect(second.headers['Set-Cookie'].join()).not.toMatch(/Secure|__Host-/);
 const finish=second.html.match(/action="([^"]+)"/)[1];
 expect(finish).toMatch(new RegExp('^http://id-[a-f0-9]{26}\\.localhost:'+port+'/auth/social/finish$'));
 const host=new URL(finish).host;
 expect(app.allowed(host)).toBe(true);
 const post='ticket='+second.html.match(/name="ticket" value="([^"]+)"/)[1];
 expect((await call(finish,{body:post,from:'http://evil.localhost:'+port})).status).toBe(403);
 const done=await call(finish,{body:post});
 expect(done.location).toBe('/');
 expect(done.session[3]).toEqual({provider:'google',email:'user@nekochat.xyz',name:'Local User'});
 expect((await call(finish,{body:post})).status).toBe(403);
 expect((await call('/',{cookie:second.headers['Set-Cookie'][1].split(';')[0]})).location).toBe('http://'+host+'/');
});
it('local mode still enforces every ID token rule and the browser binding',async()=>{
 const fail={location:localOrigin+'/?error=login'};
 for(const c of [{aud:'other'},{email_verified:false},{email:'other@nekochat.xyz'},{nonce:'bad'},{hd:'other.test'},{iss:'https://evil.test'}])
   expect(await localAttempt(c)).toEqual(fail);
 expect(await localAttempt({},{csrfAtConfirm:'other'})).toEqual(fail);
 expect(await localAttempt({},{confirmFrom:'https://accounts.google.com'})).toEqual(fail);
 // A token signed by another key is rejected.
 const other=await generateKeyPair('RS256');
 const app=googleEntry(loginSite({port}),cfg,other.publicKey),call=harness(app,localOrigin);
 const nonce=(await call('/')).html.match(/data-nonce="([^"]+)"/)[1];
 expect((await call('/auth/social/google/callback',{body:new URLSearchParams({credential:await token(nonce),g_csrf_token:'csrf'}).toString()})).location).toEqual(fail.location);
 // Empty NEKO_GOOGLE_HD (personal Gmail testing) only drops the hd rule; the invite list still applies.
 expect((await localAttempt({hd:undefined,email:'friend@gmail.com'},{env:{...cfg,NEKO_GOOGLE_HD:'',NEKO_LOGIN_EMAILS:'friend@gmail.com'}})).second.status).toBe(200);
 expect(await localAttempt({hd:undefined,email:'stranger@gmail.com'},{env:{...cfg,NEKO_GOOGLE_HD:'',NEKO_LOGIN_EMAILS:'friend@gmail.com'}})).toEqual(fail);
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
 const opened=await call('/auth/dev/start',{body:''});
 const finish=opened.html.match(/action="([^"]+)"/)[1];
 expect(finish).toBe('http://dev-local.localhost:'+port+'/auth/social/finish');
 const done=await call(finish,{body:'ticket='+opened.html.match(/name="ticket" value="([^"]+)"/)[1]});
 expect(done.session.slice(0,1)).toEqual(['dev-local']);
 expect(done.session[3].provider).toBe('dev');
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
