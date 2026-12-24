import {createHash, createHmac, createPrivateKey, randomBytes} from 'node:crypto';
import {createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT} from 'jose';
import {loginAccess} from './login-site.mjs';

const random = () => randomBytes(32).toString('hex');
const providers = {
  google: {issuer:'https://accounts.google.com', auth:'https://accounts.google.com/o/oauth2/v2/auth',
    token:'https://oauth2.googleapis.com/token', jwks:'https://www.googleapis.com/oauth2/v3/certs'},
  apple: {issuer:'https://appleid.apple.com', auth:'https://appleid.apple.com/auth/authorize',
    token:'https://appleid.apple.com/auth/token', jwks:'https://appleid.apple.com/auth/keys'}
};
const cookie = '__Host-neko_login';
const attrs = '; Path=/; Secure; HttpOnly; SameSite=None';
async function form(req) {
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] || '')) throw Error();
  let data='';
  for await (const part of req) { data+=part; if(data.length>16384) throw Error(); }
  return new URLSearchParams(data);
}

const APPLE_SETTINGS=['NEKO_APPLE_CLIENT_ID','NEKO_APPLE_TEAM_ID','NEKO_APPLE_KEY_ID','NEKO_APPLE_PRIVATE_KEY'];
const pem = env => env.NEKO_APPLE_PRIVATE_KEY.replaceAll('\\n','\n');

/**
 * Apple sign-in next to the Google landing, or null while it is not fully configured.
 * A missing or unusable setting hides Apple and warns by name; it never stops Google sign-in.
 */
export function appleLogin(domain, env, options={}) {
  const missing=APPLE_SETTINGS.filter(name=>!env[name]);
  if(!domain||missing.length===APPLE_SETTINGS.length)return null;
  let reason=missing.length?'missing '+missing.join(', '):'';
  if(!reason)try{
    const key=createPrivateKey(pem(env));
    if(key.asymmetricKeyDetails?.namedCurve!=='prime256v1')reason='NEKO_APPLE_PRIVATE_KEY is not a P-256 key';
  }catch{reason='NEKO_APPLE_PRIVATE_KEY is not a readable private key'}
  if(reason){console.warn('Apple sign-in is off: '+reason);return null}
  return socialLogin(domain,env,{...options,only:['apple'],landing:true});
}

// Who may sign in follows loginAccess(). Accounts are never linked by email: each provider's sub is its own account.
// `landing`: the button lives on the Google landing, which links the terms; failures return there as /?error=….
export function socialLogin(domain, env, {post=fetch, keys={}, only=Object.keys(providers), landing=false}={}) {
  const origin='https://'+domain;
  const secret=env.NEKO_LOGIN_MASTER;
  const access=loginAccess({domain,env});
  const configured = new Map();
  const pending=new Map();
  function save(value, ttl=300000) {
    const now=Date.now();
    for(const [k,v] of pending) if(v.expires<=now) pending.delete(k);
    // Bounded without locking anyone out: a flood drops the oldest attempts first.
    if(pending.size>=10000) pending.delete(pending.keys().next().value);
    const id=random();
    pending.set(id,{...value,expires:now+ttl});
    return id;
  }
  function take(id,kind) {
    const item=pending.get(id);
    if(!item || item.kind!==kind || item.expires<=Date.now()) throw Error();
    pending.delete(id);
    return item;
  }
  for(const [provider,p] of Object.entries(providers)) {
    const id=env['NEKO_'+provider.toUpperCase()+'_CLIENT_ID'];
    if(!domain || !id || !only.includes(provider)) continue;
    if(!(access.open||access.invited.size) || !/^[0-9a-f]{64}$/i.test(secret||'')) throw Error('Missing login allowlist or master key');
    if(provider==='google' ? !env.NEKO_GOOGLE_CLIENT_SECRET :
      !(env.NEKO_APPLE_TEAM_ID && env.NEKO_APPLE_KEY_ID && env.NEKO_APPLE_PRIVATE_KEY)) throw Error('Incomplete login provider: '+provider);
    configured.set(provider,{...p,id,keys:keys[provider]||createRemoteJWKSet(new URL(p.jwks)),
      redirect_uri:origin+'/auth/social/'+provider+'/callback'});
  }
  function buttons(terms) {
    if(!configured.size) return '';
    return '<form method="post"><label><input type="checkbox" name="agree" value="yes" required> '+terms+'에 동의합니다.</label>'+
      [...configured.keys()].map(p=>'<button formaction="/auth/social/'+p+'/start">'+(p==='apple'?'Apple':'Google')+'로 계속하기</button>').join('')+
      '<small>'+(access.open?'':'초대된 계정 전용 · ')+'로그인 방식별로 작업 공간이 분리됩니다.</small></form>';
  }
  async function handle({req,res,url,send,redirect,login}) {
    const fail=(error='apple')=>landing?redirect(origin+'/?error='+error):
      send(403,'로그인을 완료하지 못했습니다. '+(access.open?'':'초대된 이메일과 ')+'로그인 방식을 확인한 뒤 다시 시도하세요.');
    try {
      const match=/^\/auth\/social\/(google|apple)\/(start|callback)$/.exec(url.pathname);
      if(!match || url.origin!==origin) return fail();
      const [,provider,step]=match, p=configured.get(provider);
      if(!p) return fail();
      const apple=provider==='apple';
      if(step==='start') {
        if(req.method!=='POST'||req.headers.origin!==origin||(!landing&&(await form(req)).get('agree')!=='yes')) return fail();
        const browser=random(), nonce=random(), verifier=random();
        const state=save({kind:provider,browser,nonce,verifier});
        const params=new URLSearchParams({client_id:p.id,redirect_uri:p.redirect_uri,response_type:'code',state,nonce,
          ...(apple?{scope:'email',response_mode:'form_post'}:{scope:'openid email',prompt:'select_account',
            code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')})});
        res.setHeader('Set-Cookie',cookie+'='+browser+attrs+'; Max-Age=300');
        return redirect(p.auth+'?'+params);
      }
      if(req.method!==(apple?'POST':'GET')) return fail();
      const params=apple?await form(req):url.searchParams;
      let tx;
      try { tx=take(params.get('state'),provider); } catch { return fail('expired'); }
      if(!req.headers.cookie?.split(/;\s*/).includes(cookie+'='+tx.browser)) return fail('expired');
      if(params.get('error')==='user_cancelled_authorize') return fail('cancelled');
      if(!params.get('code')||params.has('error')) return fail();
      res.setHeader('Set-Cookie',cookie+'='+attrs+'; Max-Age=0');
      const client_secret=apple?await new SignJWT({}).setProtectedHeader({alg:'ES256',kid:env.NEKO_APPLE_KEY_ID})
        .setIssuer(env.NEKO_APPLE_TEAM_ID).setSubject(p.id).setAudience(p.issuer).setIssuedAt().setExpirationTime('5m')
        .sign(await importPKCS8(pem(env),'ES256')):env.NEKO_GOOGLE_CLIENT_SECRET;
      const result=await post(p.token,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
        body:new URLSearchParams({client_id:p.id,client_secret,code:params.get('code'),redirect_uri:p.redirect_uri,
          grant_type:'authorization_code',...(apple?{}:{code_verifier:tx.verifier})})});
      if(!result.ok) return fail();
      const {payload}=await jwtVerify((await result.json()).id_token,p.keys,{issuer:p.issuer,audience:p.id,
        algorithms:['RS256'],requiredClaims:['sub','iat','exp','nonce'],maxTokenAge:'10m'});
      if(payload.nonce!==tx.nonce || typeof payload.sub!=='string'||!payload.sub ||
        (payload.azp!==undefined&&payload.azp!==p.id) || (Array.isArray(payload.aud)&&payload.aud.length>1&&payload.azp!==p.id) ||
        (payload.email!==undefined&&(typeof payload.email!=='string'||![true,'true'].includes(payload.email_verified)))) return fail();
      // The sub is the identity. Apple may leave the email out (or send a private relay address); only the
      // invitation list needs one. Google always sends it for the email scope.
      if(!payload.email&&!apple) return fail();
      if(!access.open&&!(payload.email&&access.allows(payload.email))) return fail('access');
      const digest=purpose=>createHmac('sha256',Buffer.from(secret,'hex')).update(JSON.stringify([purpose,p.issuer,payload.sub])).digest('hex');
      const name='id-'+digest('name').slice(0,26);
      // Only claims from the verified ID token above, for display in Studio settings.
      const profile={provider,email:payload.email||'',name:typeof payload.name==='string'?payload.name:''};
      // Same origin: the session starts here, no cross-host handoff.
      return await login(name,digest('vault'),profile);
    } catch { return fail(); }
  }
  return {buttons,handle,providers:[...configured.keys()]};
}
