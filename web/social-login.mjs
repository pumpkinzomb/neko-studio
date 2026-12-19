import {createHash, createHmac, randomBytes} from 'node:crypto';
import {createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT} from 'jose';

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

// Preview: invitation only. No automatic email-based account linking.
export function socialLogin(domain, env, {post=fetch, keys={}}={}) {
  const origin='https://'+domain;
  const secret=env.NEKO_LOGIN_MASTER;
  const allowed=new Set((env.NEKO_LOGIN_EMAILS||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean));
  const configured = new Map();
  const pending=new Map();
  function save(value, ttl=300000) {
    const now=Date.now();
    for(const [k,v] of pending) if(v.expires<=now) pending.delete(k);
    if(pending.size>=1024) throw Error();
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
    if(!domain || !id) continue;
    if(!allowed.size || !/^[0-9a-f]{64}$/i.test(secret||'')) throw Error('Missing login allowlist or master key');
    if(provider==='google' ? !env.NEKO_GOOGLE_CLIENT_SECRET :
      !(env.NEKO_APPLE_TEAM_ID && env.NEKO_APPLE_KEY_ID && env.NEKO_APPLE_PRIVATE_KEY)) throw Error('Incomplete login provider: '+provider);
    configured.set(provider,{...p,id,keys:keys[provider]||createRemoteJWKSet(new URL(p.jwks)),
      redirect_uri:origin+'/auth/social/'+provider+'/callback'});
  }
  function buttons(terms) {
    if(!configured.size) return '';
    return '<form method="post"><label><input type="checkbox" name="agree" value="yes" required> '+terms+'에 동의합니다.</label>'+
      [...configured.keys()].map(p=>'<button formaction="/auth/social/'+p+'/start">'+(p==='apple'?'Apple':'Google')+'로 계속하기</button>').join('')+
      '<small>초대된 계정 전용 · 로그인 방식별로 작업 공간이 분리됩니다.</small></form>';
  }
  async function handle({req,res,url,send,redirect,login}) {
    const fail=()=>send(403,'로그인을 완료하지 못했습니다. 초대된 이메일과 로그인 방식을 확인한 뒤 다시 시도하세요.');
    try {
      if(url.pathname==='/auth/social/finish') {
        if(req.method!=='POST'||req.headers.origin!==origin) return fail();
        const {name,key,profile}=take((await form(req)).get('ticket'),'handoff');
        if(url.hostname!==name+'.'+domain) return fail();
        return await login(name,key,profile);
      }
      const match=/^\/auth\/social\/(google|apple)\/(start|callback)$/.exec(url.pathname);
      if(!match || url.origin!==origin) return fail();
      const [,provider,step]=match, p=configured.get(provider);
      if(!p) return fail();
      const apple=provider==='apple';
      if(step==='start') {
        if(req.method!=='POST'||req.headers.origin!==origin||(await form(req)).get('agree')!=='yes') return fail();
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
      const tx=take(params.get('state'),provider);
      if(!req.headers.cookie?.split(/;\s*/).includes(cookie+'='+tx.browser)||!params.get('code')||params.has('error')) return fail();
      res.setHeader('Set-Cookie',cookie+'='+attrs+'; Max-Age=0');
      const client_secret=apple?await new SignJWT({}).setProtectedHeader({alg:'ES256',kid:env.NEKO_APPLE_KEY_ID})
        .setIssuer(env.NEKO_APPLE_TEAM_ID).setSubject(p.id).setAudience(p.issuer).setIssuedAt().setExpirationTime('5m')
        .sign(await importPKCS8(env.NEKO_APPLE_PRIVATE_KEY.replaceAll('\\n','\n'),'ES256')):env.NEKO_GOOGLE_CLIENT_SECRET;
      const result=await post(p.token,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
        body:new URLSearchParams({client_id:p.id,client_secret,code:params.get('code'),redirect_uri:p.redirect_uri,
          grant_type:'authorization_code',...(apple?{}:{code_verifier:tx.verifier})})});
      if(!result.ok) return fail();
      const {payload}=await jwtVerify((await result.json()).id_token,p.keys,{issuer:p.issuer,audience:p.id,
        algorithms:['RS256'],requiredClaims:['sub','iat','exp','nonce'],maxTokenAge:'10m'});
      if(payload.nonce!==tx.nonce || typeof payload.sub!=='string'||!payload.sub ||
        (payload.azp!==undefined&&payload.azp!==p.id) || (Array.isArray(payload.aud)&&payload.aud.length>1&&payload.azp!==p.id) ||
        ![true,'true'].includes(payload.email_verified)||!allowed.has(payload.email?.toLowerCase())) return fail();
      const digest=purpose=>createHmac('sha256',Buffer.from(secret,'hex')).update(JSON.stringify([purpose,p.issuer,payload.sub])).digest('hex');
      const name='id-'+digest('name').slice(0,26);
      // Only claims from the verified ID token above, for display in Studio settings.
      const profile={provider,email:payload.email,name:typeof payload.name==='string'?payload.name:''};
      const ticket=save({kind:'handoff',name,key:digest('vault'),profile},30000);
      const nonce=random(),target='https://'+name+'.'+domain;
      res.setHeader('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; script-src 'nonce-"+nonce+"'; form-action "+target);
      return send(200,'<!doctype html><meta charset="utf-8"><form method="post" action="'+target+'/auth/social/finish"><input type="hidden" name="ticket" value="'+ticket+'"><button>작업 공간 열기</button></form><script nonce="'+nonce+'">document.forms[0].submit()</script>');
    } catch { return fail(); }
  }
  return {buttons,handle};
}
