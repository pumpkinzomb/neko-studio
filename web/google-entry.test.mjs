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
