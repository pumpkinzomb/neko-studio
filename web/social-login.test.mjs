import {it,expect} from 'vitest';
import {generateKeyPair,exportPKCS8,SignJWT,jwtVerify} from 'jose';
import {Readable} from 'node:stream';
import {socialLogin} from './social-login.mjs';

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
  if(response.status!==200)return response.status;
  const finish=response.html.match(/action="([^"]+)"/)[1];
  const ticket='ticket='+response.html.match(/value="([a-f0-9]+)"/)[1];
  const session=await call(finish,ticket);
  expect((await call(finish,ticket)).status).toBe(403);
  expect(session.key).toHaveLength(64);
  return session;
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
