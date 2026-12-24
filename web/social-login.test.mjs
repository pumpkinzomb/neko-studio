import {it,expect,vi} from 'vitest';
import {generateKeyPair,exportPKCS8,SignJWT,jwtVerify} from 'jose';
import {Readable} from 'node:stream';
import {generateKeyPairSync} from 'node:crypto';
import {appleLogin,socialLogin} from './social-login.mjs';

const domain='studio.example.org', origin='https://'+domain;
const rsa=await generateKeyPair('RS256'), ec=await generateKeyPair('ES256',{extractable:true});
const env={NEKO_LOGIN_EMAILS:'tester@example.org',NEKO_LOGIN_MASTER:'01'.repeat(32),
  NEKO_GOOGLE_CLIENT_ID:'google-id',NEKO_GOOGLE_CLIENT_SECRET:'test-secret',
  NEKO_APPLE_TEAM_ID:'team',NEKO_APPLE_KEY_ID:'kid',NEKO_APPLE_CLIENT_ID:'apple-id',
  NEKO_APPLE_PRIVATE_KEY:await exportPKCS8(ec.privateKey)};
it('keeps unconfigured providers hidden and rejects partial setup',()=>{
  expect(socialLogin(domain,{}).buttons('')).toBe('');
  expect(socialLogin('',env).buttons('')).toBe('');
  expect(()=>socialLogin(domain,{...env,NEKO_LOGIN_EMAILS:''})).toThrow();
});
async function run(provider,overrides={},badCookie=false){
  const apple=provider==='apple', issuer=apple?'https://appleid.apple.com':'https://accounts.google.com';
  const path='/auth/social/'+provider;
  let params,checked=false;
  const service=socialLogin(domain,env,{keys:{[provider]:rsa.publicKey},post:async(url,{body})=>{
    expect(new URL(url).hostname).toBe(apple?'appleid.apple.com':'oauth2.googleapis.com');
    if(apple)await jwtVerify(body.get('client_secret'),ec.publicKey,{issuer:'team',audience:issuer});
    else expect(body.get('code_verifier')).toHaveLength(64);
    checked=true;
    const id_token=await new SignJWT({nonce:params.get('nonce'),email:'tester@example.org',email_verified:true,
      sub:'42',iss:issuer,aud:provider+'-id',...overrides}).setProtectedHeader({alg:'RS256'}).setIssuedAt().setExpirationTime('5m').sign(rsa.privateKey);
    return Response.json({id_token});
  }});
  let cookie='';
  async function call(url,body,from=origin){
    const req=Readable.from([body||'']);
    req.method=body?'POST':'GET';
    req.headers={cookie,origin:from,'content-type':'application/x-www-form-urlencoded'};
    return service.handle({req,url:new URL(url,origin),res:{setHeader(k,v){if(k==='Set-Cookie')cookie=v.split(';')[0]}},
      login:(name,key,profile)=>({name,key,profile}),send:(status,html)=>({status,html}),redirect:location=>({location})});
  }
  expect((await call(path+'/start','agree=yes','https://other.example')).status).toBe(403);
  const start=await call(path+'/start','agree=yes');
  params=new URL(start.location).searchParams;
  expect(params.get('redirect_uri')).toBe(origin+path+'/callback');
  if(badCookie)cookie='';
  const payload='code=fake&state='+params.get('state');
  const callback=()=>call(path+'/callback'+(apple?'':'?'+payload),apple?payload:null,issuer);
  const response=await callback();
  expect((await callback()).status).toBe(403);
  expect(checked).toBe(!badCookie);
  if(response.status)return response.status;
  // Single origin: the callback signs in directly, no cross-host ticket.
  expect(response.key).toHaveLength(64);
  expect((await call('/auth/social/finish','ticket=x')).status).toBe(403);
  return response;
}
it('accepts signed Google and Apple responses, stable but distinct accounts',async()=>{
  const google=await run('google'), apple=await run('apple');
  expect(google.name).toMatch(/^id-/);
  expect(apple.name).toMatch(/^id-/);
  expect(google).toEqual(await run('google'));
  expect(google.name).not.toEqual(apple.name);
  expect(google.key).not.toEqual(apple.key);
  expect(google.profile).toEqual({provider:'google',email:'tester@example.org',name:''});
  expect(apple.profile.provider).toBe('apple');
});
it('blocks uninvited, unverified, wrong audience, issuer, nonce and browser',async()=>{
  for(const claims of [{email:'other@example.org'},{email_verified:false},{aud:'other'},{iss:'other'},{nonce:'wrong'}])
    expect(await run('google',claims)).toBe(403);
  expect(await run('apple',{},true)).toBe(403);
});

// --- Apple next to the Google landing (NEKO_LOGIN_MODE=google) ---
const site='nekostudio.app',home='https://'+site;
const {NEKO_LOGIN_EMAILS:_,NEKO_GOOGLE_CLIENT_SECRET:__,...open}=env;
async function apple(claims={},{settings=open,host=site,callback={},sameBrowser=true,start='',from}={}){
  const base='https://'+host;let nonce,exchanges=0,session;
  const service=appleLogin(host,settings,{keys:{apple:rsa.publicKey},post:async()=>{
    exchanges++;
    return Response.json({id_token:await new SignJWT({nonce,sub:'001.apple',iss:'https://appleid.apple.com',aud:'apple-id',...claims})
      .setProtectedHeader({alg:'RS256'}).setIssuedAt().setExpirationTime('5m').sign(rsa.privateKey)});
  }});
  let cookie='';
  const call=(url,body,origin)=>{
    const req=Readable.from([body]);
    req.method='POST';req.headers={cookie,origin,'content-type':'application/x-www-form-urlencoded'};
    return service.handle({req,url:new URL(url,base),res:{setHeader(k,v){if(k==='Set-Cookie')cookie=v.split(';')[0]}},
      login:(...a)=>{session=a;return {location:base+'/auth/social/return'}},send:status=>({status}),redirect:location=>({location})});
  };
  const begun=await call('/auth/social/apple/start',start,from??base);
  const params=new URL(begun.location).searchParams;
  if(!params.get('state'))return {location:begun.location.slice(base.length)};
  nonce=params.get('nonce');
  const held=cookie;
  if(!sameBrowser)cookie='';
  const body=new URLSearchParams({code:'c',state:params.get('state'),...callback}).toString();
  const done=await call('/auth/social/apple/callback',body,'https://appleid.apple.com');
  const first=session;session=undefined;cookie=held;
  const replay=await call('/auth/social/apple/callback',body,'https://appleid.apple.com');
  expect([replay.location,session]).toEqual([base+'/?error=expired',undefined]);
  return {params,exchanges,location:done.location.slice(base.length),session:first};
}
const relay={email:'abc@privaterelay.appleid.com',email_verified:'true',is_private_email:'true'};
it('Apple: a hidden email signs in, and later sign-ins with another or no email reach the same workspace',async()=>{
  const first=await apple(relay);
  expect(first.location).toBe('/auth/social/return');
  expect(first.params.get('response_mode')).toBe('form_post');
  expect(first.session[2]).toEqual({provider:'apple',email:relay.email,name:''});
  for(const claims of [{},{email:'real@example.org',email_verified:true}]){
    const again=await apple(claims);
    expect(again.session.slice(0,2)).toEqual(first.session.slice(0,2));
  }
  expect((await apple({})).session[2].email).toBe('');
  expect((await apple({...relay,sub:'002.other'})).session[0]).not.toBe(first.session[0]);
});
it('Apple never merges into a Google account with the same email or even the same sub',async()=>{
  const google=await run('google'),same=await apple({sub:'42',email:'tester@example.org',email_verified:true});
  expect(same.session[0]).not.toBe(google.name);
  expect(same.session[1]).not.toBe(google.key);
});
it('Apple keeps every token, state and browser check on the public site',async()=>{
  for(const claims of [{aud:'other'},{iss:'https://accounts.google.com'},{nonce:'bad'},{sub:''},{email:'a@b.test'},{email:'a@b.test',email_verified:'false'},{azp:'other'}]){
    const r=await apple(claims);
    expect([r.location,r.session],JSON.stringify(claims)).toEqual(['/?error=apple',undefined]);
  }
  expect(await apple({},{sameBrowser:false})).toMatchObject({location:'/?error=expired',session:undefined,exchanges:0});
  expect(await apple({},{callback:{state:'x'.repeat(64)}})).toMatchObject({location:'/?error=expired',exchanges:0});
  expect(await apple({},{callback:{error:'user_cancelled_authorize'}})).toMatchObject({location:'/?error=cancelled',exchanges:0});
  expect((await apple({},{from:'https://evil.test'})).location).toBe('/?error=apple');
});
it('Apple on an invitation-only host still needs an invited, verified email',async()=>{
  const settings={...open,NEKO_LOGIN_EMAILS:'tester@example.org'},host=domain;
  expect((await apple({email:'tester@example.org',email_verified:true},{settings,host})).location).toBe('/auth/social/return');
  for(const claims of [relay,{}])expect((await apple(claims,{settings,host})).location).toBe('/?error=access');
  expect((await apple(relay,{settings:{...settings,NEKO_LOGIN_ACCESS:'invited'}})).location).toBe('/?error=access');
});
it('Apple stays off without a complete, usable setup and names only the setting',()=>{
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  try{
    expect(appleLogin(site,{NEKO_LOGIN_MASTER:open.NEKO_LOGIN_MASTER,NEKO_GOOGLE_CLIENT_ID:'x'})).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    for(const name of ['NEKO_APPLE_CLIENT_ID','NEKO_APPLE_TEAM_ID','NEKO_APPLE_KEY_ID','NEKO_APPLE_PRIVATE_KEY'])expect(appleLogin(site,{...open,[name]:''}),name).toBeNull();
    const p384=generateKeyPairSync('ec',{namedCurve:'P-384'}).privateKey.export({type:'pkcs8',format:'pem'});
    for(const key of ['not a key',p384])expect(appleLogin(site,{...open,NEKO_APPLE_PRIVATE_KEY:key})).toBeNull();
    expect(warn).toHaveBeenCalledTimes(6);
    expect(warn.mock.calls.flat().join()).not.toMatch(/not a key|BEGIN/);
    expect(appleLogin(site,open).providers).toEqual(['apple']);
    expect(appleLogin(site,{...open,NEKO_APPLE_PRIVATE_KEY:open.NEKO_APPLE_PRIVATE_KEY.replaceAll('\n','\\n')}).providers).toEqual(['apple']);
  }finally{warn.mockRestore()}
});
