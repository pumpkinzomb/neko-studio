import {createHmac,randomBytes} from 'node:crypto';
import {createRemoteJWKSet,jwtVerify} from 'jose';
import {homeHead} from './site-pages.mjs';
import {loginSite,isLoopbackAddress,isLoopbackHost} from './login-site.mjs';

const uid=()=>randomBytes(32).toString('hex');
// Fixed name for the local dev sign-in workspace. Never derived from request input.
export const DEV_ACCOUNT='dev-local';
function cookie(req,key){
  const values=(req.headers.cookie||'').split(/;\s*/).filter(v=>v.startsWith(key+'='));
  return values.length===1?values[0].slice(key.length+1):'';
}
async function readForm(req){
  if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type']||''))throw Error();
  const chunks=[];let n=0;
  for await(const part of req){n+=part.length;if(n>16384)throw Error();chunks.push(Buffer.from(part))}
  return new URLSearchParams(Buffer.concat(chunks).toString());
}
/** Adds a cookie without dropping one the session login already set. */
function addCookie(res,value){
  const prev=res.getHeader?.('Set-Cookie');
  res.setHeader('Set-Cookie',[...[prev].flat().filter(Boolean),value]);
}
// After sign-in the browser may return to one place only: an OAuth consent URL on this origin.
const RETURN_PREFIX='/oauth/authorize?',RETURN_MAX=2900;
/** A same-origin relative `/oauth/authorize?…` path, or '' for anything else. */
export function safeReturnPath(value,origin){
  if(typeof value!=='string'||!value.startsWith(RETURN_PREFIX)||value.length>RETURN_MAX)return '';
  if(/[\\\u0000-\u001f\u007f\s]/.test(value))return '';
  let url;
  try{url=new URL(value,origin)}catch{return ''}
  return url.origin===origin&&url.pathname==='/oauth/authorize'?value:'';
}
const autoPost=(action,name,value,label)=>'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Neko Studio</title><body style="background:#090a0c;color:#eef1f4;display:grid;min-height:95vh;place-items:center;font:14px system-ui"><form method="post" action="'+action+'"><input type="hidden" name="'+name+'" value="'+value+'">'+label+'<noscript><button>계속</button></noscript></form>';
/**
 * Google sign-in for the one Studio origin. GET / (signed out) shows the landing page; Google
 * posts the ID token to /auth/social/google/callback on the same origin and
 * `login(name, vaultKey, profile)` starts the session there.
 * `where` is the production domain or a loginSite() descriptor (local http://localhost:<port>).
 * `dev` adds the local-only dev sign-in; accounts.mjs decides it through devLoginEnabled().
 */
export function googleEntry(where,env,keys=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')),{dev=false}={}){
  const site=typeof where==='string'?loginSite({domain:where}):where;
  if(dev&&site.secure)throw Error('Dev sign-in is local only');
  const origin=site.origin,client=env.NEKO_GOOGLE_CLIENT_ID,master=env.NEKO_LOGIN_MASTER;
  const invited=new Set((env.NEKO_LOGIN_EMAILS||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean));
  // Unset keeps the production Workspace domain. Empty (local testing only) accepts any invited address.
  const hd=env.NEKO_GOOGLE_HD===undefined?'nekochat.xyz':env.NEKO_GOOGLE_HD.trim().toLowerCase();
  const configured=/^[a-z0-9-]+\.apps\.googleusercontent\.com$/.test(client||'')&&invited.size>0;
  if(!/^[a-f0-9]{64}$/.test(master||'')||((site.secure||client||invited.size)&&!configured))throw Error('Incomplete Google login configuration');
  const nonceCookie=site.cookie('studio_nonce');
  const clearNonce=nonceCookie+'='+site.attrs+'; SameSite=Lax; Max-Age=0';
  // Where to go after sign-in (see safeReturnPath). Lax: it reaches the same-origin confirm/dev POST and
  // the top-level GET to /auth/social/return, never a cross-site POST.
  const returnCookie=site.cookie('studio_return');
  const clearReturn=returnCookie+'='+site.attrs+'; SameSite=Lax; Max-Age=0';
  // base64url keeps the cookie value to one safe alphabet whatever the query holds.
  const readReturn=req=>{
    const raw=cookie(req,returnCookie);
    return /^[A-Za-z0-9_-]{1,4000}$/.test(raw)?safeReturnPath(Buffer.from(raw,'base64url').toString(),origin):'';
  };
  const pending=new Map();
  // Unchanged derivation: the same Google account keeps its account id and vault key.
  const sign=(purpose,value)=>createHmac('sha256',Buffer.from(master,'hex')).update(JSON.stringify([purpose,'https://accounts.google.com',value])).digest('hex');
  // Everything except the browser binding (nonce cookie and g_csrf_token), which the caller checks.
  async function verified(credential){
    const {payload:p}=await jwtVerify(credential,keys,{issuer:['https://accounts.google.com','accounts.google.com'],audience:client,
      algorithms:['RS256'],requiredClaims:['iat','exp','sub','nonce'],maxTokenAge:'10m'});
    if(typeof p.sub!=='string'||!p.sub||p.aud!==client||(p.azp&&p.azp!==client)||
      p.email_verified!==true||!invited.has(p.email?.toLowerCase())||(hd&&p.hd!==hd))return null;
    return p;
  }
  async function open(req,res,redirect,login,{name,key,profile}){
    await login(name,key,profile);
    addCookie(res,clearNonce);
    const back=readReturn(req);
    if(back){addCookie(res,clearReturn);return redirect(origin+back)}
    // Production: Google's callback is a cross-site POST, so the Lax return cookie is not sent here.
    // The next top-level GET carries it; /auth/social/return resolves and consumes it.
    return redirect(origin+(site.secure?'/auth/social/return':'/'));
  }
  const google=p=>({name:'id-'+sign('name',p.sub).slice(0,26),key:sign('vault',p.sub),
    // Only claims from the verified ID token above, for display in Studio settings.
    profile:{provider:'google',email:p.email,name:typeof p.name==='string'?p.name:''}});
  /** Signed-out landing (GET / and /en/), Google callback/confirm and the local dev sign-in. */
  async function handle({req,res,url,redirect,send,login}){
    const {host,pathname:route}=url;
    const now=Date.now();
    for(const [k,v] of pending)if(v.until<=now)pending.delete(k);
    // Keeps a pending consent return across a failed attempt (when the cookie reached this request).
    const fail=()=>{const back=readReturn(req);return redirect(origin+'/?error=login'+(back?'&return_to='+encodeURIComponent(back):''))};
    res.setHeader('Referrer-Policy','strict-origin');
    if(host!==site.root)return send(404);
    if((route==='/'||route==='/en/')&&(req.method==='GET'||req.method==='HEAD')){
      if(req.method==='HEAD')return send(200,'');
      let nonce='';
      if(configured){
        const id=uid();nonce=sign('nonce',id);
        // Production: the GSI redirect is a cross-site POST, so the nonce cookie must be SameSite=None (needs Secure).
        // Local http: Lax, checked on the same-site confirm step instead.
        res.setHeader('Set-Cookie',nonceCookie+'='+id+site.attrs+(site.secure?'; SameSite=None':'; SameSite=Lax')+'; Max-Age=600');
      }
      const back=safeReturnPath(url.searchParams.get('return_to'),origin);
      if(back)addCookie(res,returnCookie+'='+Buffer.from(back).toString('base64url')+site.attrs+'; SameSite=Lax; Max-Age=600');
      else if(cookie(req,returnCookie))addCookie(res,clearReturn);
      res.setHeader('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; font-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; frame-src https://accounts.google.com/gsi/; connect-src https://accounts.google.com/gsi/; img-src 'self' data: https://*.googleusercontent.com");
      return send(200,screen({client:configured?client:'',nonce,origin,error:url.searchParams.has('error'),dev,env,lang:route==='/en/'?'en':'ko'}));
    }
    if(route==='/auth/social/return'&&req.method==='GET'){
      const back=readReturn(req);
      if(cookie(req,returnCookie))addCookie(res,clearReturn);
      return redirect(origin+(back||'/'));
    }
    if(req.method!=='POST')return send(404);
    if(route==='/auth/dev/start'&&dev){
      // Re-checked per request: loopback Host, loopback peer and same-origin form only.
      if(site.secure||!isLoopbackHost(host)||!isLoopbackAddress(req.socket?.remoteAddress)||req.headers.origin!==origin)return send(403);
      return open(req,res,redirect,login,{name:DEV_ACCOUNT,key:sign('vault','dev:'+DEV_ACCOUNT),profile:{provider:'dev',email:'',name:'Dev (local)'}});
    }
    if(!configured)return send(404);
    try{
      if(route==='/auth/social/google/callback'){
        const fields=await readForm(req);
        if(site.secure){
          const csrf=cookie(req,'g_csrf_token'),id=cookie(req,nonceCookie);
          if(!csrf||fields.get('g_csrf_token')!==csrf||!/^([a-f0-9]{64})$/.test(id))return fail();
          const p=await verified(fields.get('credential'));
          if(!p||p.nonce!==sign('nonce',id))return fail();
          return await open(req,res,redirect,login,google(p));
        }
        // Local http: the cross-site POST from Google carries no Lax cookies. Keep the verified token
        // server-side for two minutes and bind it to this browser on a same-origin confirm POST.
        const csrf=fields.get('g_csrf_token'),p=await verified(fields.get('credential'));
        if(!csrf||!p)return fail();
        const step=uid(),script=uid();
        pending.set(step,{p,csrf,until:Date.now()+120000});
        res.setHeader('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; script-src 'nonce-"+script+"'; form-action "+origin);
        return send(200,autoPost(origin+'/auth/social/google/confirm','step',step,'로그인 확인 중…')+'<script nonce="'+script+'">document.forms[0].submit()</script></body></html>');
      }
      if(route==='/auth/social/google/confirm'&&!site.secure){
        if(req.headers.origin!==origin)return fail();
        const step=(await readForm(req)).get('step'),entry=pending.get(step);
        pending.delete(step);
        const csrf=cookie(req,'g_csrf_token'),id=cookie(req,nonceCookie);
        if(!entry||!csrf||entry.csrf!==csrf||!/^([a-f0-9]{64})$/.test(id)||entry.p.nonce!==sign('nonce',id))return fail();
        return await open(req,res,redirect,login,google(entry.p));
      }
      return send(404);
    }catch{return fail()}
  }
  return {handle};
}

// The signed-out home in one language per URL: / (Korean) and /en/ (English), each with its hreflang twin.
const HOME_TEXT={
  ko:{tagline:'한 장면에서 시작해, 한 편으로.',sub:'기획부터 컷 편집, 자막까지 AI와 함께 만드는 영상 스튜디오',
    invite:'아직 초대받지 않았나요? <a href="/site/contact.html#invite">초대 신청</a>',
    error:'로그인하지 못했어요. 초대받은 Google 계정으로 다시 시도해 주세요.',
    // Local only (see devLoginEnabled). Marked so nobody mistakes it for the production sign-in.
    dev:['개발용 로그인','로컬 전용 · 비밀번호 없이 dev-local 작업 공간을 엽니다'],
    unconfigured:'이 로컬 서버에는 로그인이 설정되지 않았어요. web/.env.local 을 만들거나 NEKO_DEV_LOGIN=1 로 시작하세요.',
    explore:['기능 둘러보기',[['/ai-video-editor','AI 영상 편집'],['/shorts-editor','쇼츠·릴스 세로 편집'],['/mcp-video-editing','MCP로 AI 에이전트와 편집'],['/guides','가이드']]],
    noscript:'Google 로그인에는 JavaScript가 필요합니다.',
    footer:[['/site/index.html','소개'],['/site/privacy.html','개인정보처리방침'],['/site/terms.html','이용약관'],['/site/data-deletion.html','데이터 삭제'],['/site/contact.html','문의']]},
  en:{tagline:'From one scene to a finished film.',sub:'Plan your story, cut footage and add captions with AI.',
    invite:'Not invited yet? <a href="/site/contact.html#invite">Request an invite</a>',
    error:'Sign-in failed. Try again with your invited Google account.',
    dev:['Dev sign-in','Local only · opens the dev-local workspace without a password'],
    unconfigured:'Sign-in is not configured on this local server. Create web/.env.local or start with NEKO_DEV_LOGIN=1.',
    explore:['Explore features',[['/en/ai-video-editor','AI video editor'],['/en/shorts-editor','Shorts &amp; Reels editor'],['/en/mcp-video-editing','Edit with AI agents over MCP'],['/en/guides','Guides']]],
    noscript:'Enable JavaScript to sign in with Google.',
    footer:[['/site/index.html','About'],['/site/privacy.html','Privacy'],['/site/terms.html','Terms'],['/site/data-deletion.html','Data deletion'],['/site/contact.html','Contact']]},
};
const links=list=>list.map(([href,label])=>`<a href="${href}">${label}</a>`).join('');
function workflow(lang){
  const ko=lang==='ko';
  const base=ko?'':'/en';
  const steps=ko?[
    ['ai-video-editor','인터뷰에서 핵심 장면 고르기','“만들면서 가장 힘들었던 순간부터 시작해 줘.” AI PD와 도입부를 정하고, 타임라인에서 질문과 답변 사이의 여백을 조절하세요.'],
    ['guides/ai-subtitle-editing','말의 리듬에 맞춰 자막 나누기','긴 답변은 호흡이 바뀌는 곳에서 나눠 보세요. 한 단어를 강조할 때는 그 구간만 글자 크기와 위치를 바꿀 수 있습니다.'],
    ['guides/horizontal-to-vertical-video','가로 영상을 세로 쇼츠로','9:16 화면에서 화자가 바뀔 때마다 구도를 조절하고, 자막이 재생 버튼과 겹치지 않는지 가이드로 확인하세요.']
  ]:[
    ['ai-video-editor','Choose the opening line','Ask the AI PD to open on the hardest moment in the interview. Adjust the pause between the question and the answer on the timeline.'],
    ['guides/ai-subtitle-editing','Time captions to the speaker','Split a long answer at a breath. Move or enlarge one phrase without changing the rest of the captions.'],
    ['guides/horizontal-to-vertical-video','Cut a vertical Short','Reframe for each speaker in 9:16. Check the safe area so playback controls won’t cover the captions.']
  ];
  return '<section class="workflow"><h2>'+(ko?'인터뷰 한 편을 쇼츠로 편집하는 방법':'Turn an interview into a Short')+'</h2><ol>'+
    steps.map(([slug,title,body])=>'<li><a href="'+base+'/'+slug+'">'+title+'</a><p>'+body+'</p></li>').join('')+
    '</ol></section>';
}

function screen({client,nonce,origin,error,dev,env,lang='ko'}){
  const t=HOME_TEXT[lang];
  return `<!doctype html><html lang="${lang}" data-lang-fixed><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${homeHead(env,lang)}<link rel="stylesheet" href="/site/studio.css"></head>
<body class="login"><div id="field" aria-hidden="true"></div><header class="top"></header>
<main><span aria-hidden="true" class="mark"></span>
<h1 class="logo" translate="no"><b>Neko</b> Studio</h1>
<div><p class="tagline">${t.tagline}</p><p class="sub">${t.sub}</p></div>
<section class="sign">${client?`<div id="g_id_onload" data-client_id="${client}" data-nonce="${nonce}" data-ux_mode="redirect" data-login_uri="${origin}/auth/social/google/callback" data-auto_prompt="false"></div>
<div class="g_id_signin" data-type="standard" data-theme="outline" data-size="large" data-shape="rectangular" data-text="continue_with" data-width="280" data-locale="${lang}"></div>`:''}${dev?`<form class="dev-login" method="post" action="/auth/dev/start"><button>${t.dev[0]}</button><small>${t.dev[1]}</small></form>`:''}</section>
<p class="invite-link">${t.invite}</p>
${client||dev?'':`<div role="alert">${t.unconfigured}</div>`}
${error?`<div role="alert">${t.error}</div>`:''}
<nav class="explore" aria-label="${t.explore[0]}">${links(t.explore[1])}</nav>
<noscript>${t.noscript}</noscript></main>
${workflow(lang)}
<footer>${links(t.footer)}<a href="${lang==='ko'?'/en/':'/'}" hreflang="${lang==='ko'?'en':'ko'}">${lang==='ko'?'English':'Korean'}</a></footer>
<script src="/site/site.js"></script><script src="/site/motion.js" defer></script>${client?'<script src="https://accounts.google.com/gsi/client" async defer></script>':''}
</body></html>`;
}
