import {createHmac,randomBytes} from 'node:crypto';
import {createRemoteJWKSet,jwtVerify} from 'jose';
import {homeHead} from './site-pages.mjs';
import {loginAccess,loginSite,isLoopbackAddress,isLoopbackHost} from './login-site.mjs';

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
 * `apple` shows the Apple button; accounts.mjs passes it only when appleLogin() is fully configured.
 * `dev` adds the local-only dev sign-in; accounts.mjs decides it through devLoginEnabled().
 */
export function googleEntry(where,env,keys=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')),{dev=false,apple=false}={}){
  const site=typeof where==='string'?loginSite({domain:where}):where;
  if(dev&&site.secure)throw Error('Dev sign-in is local only');
  const origin=site.origin,client=env.NEKO_GOOGLE_CLIENT_ID,master=env.NEKO_LOGIN_MASTER;
  const access=loginAccess({domain:site.secure?site.root:'',env}),{invited}=access;
  // Invitation mode only. Unset keeps the default Workspace domain; empty accepts any invited address.
  const hd=access.open?'':env.NEKO_GOOGLE_HD===undefined?'nekochat.xyz':env.NEKO_GOOGLE_HD.trim().toLowerCase();
  const configured=/^[a-z0-9-]+\.apps\.googleusercontent\.com$/.test(client||'')&&(access.open||invited.size>0);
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
      typeof p.email!=='string'||!p.email||p.email_verified!==true)return null;
    return p;
  }
  const permitted=p=>access.allows(p.email)&&(!hd||p.hd===hd);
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
  // The code comes from the URL: a public Studio never shows invitation copy, whatever the link says.
  const shownError=code=>access.open&&code==='access'?'login':code;
  /** Signed-out landing (GET / and /en/), Google callback/confirm and the local dev sign-in. */
  async function handle({req,res,url,redirect,send,login}){
    const {host,pathname:route}=url;
    const now=Date.now();
    for(const [k,v] of pending)if(v.until<=now)pending.delete(k);
    // Keeps a pending consent return across a failed attempt (when the cookie reached this request).
    // error: login (not verified), expired (this browser's attempt lapsed) or access (invitation-only host).
    const fail=(error='login')=>{const back=readReturn(req);return redirect(origin+'/?error='+error+(back?'&return_to='+encodeURIComponent(back):''))};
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
      // A failed attempt comes back with ?error=: keep the return so a retry still lands on the consent page.
      else if(cookie(req,returnCookie)&&!url.searchParams.has('error'))addCookie(res,clearReturn);
      res.setHeader('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; font-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; frame-src https://accounts.google.com/gsi/; connect-src https://accounts.google.com/gsi/; img-src 'self' data: https://*.googleusercontent.com");
      return send(200,screen({client:configured?client:'',nonce,origin,error:shownError(url.searchParams.get('error')),open:access.open,apple:apple&&site.secure,dev,env,lang:route==='/en/'?'en':'ko'}));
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
          if(!csrf||fields.get('g_csrf_token')!==csrf||!/^([a-f0-9]{64})$/.test(id))return fail('expired');
          const p=await verified(fields.get('credential'));
          if(!p)return fail();
          if(p.nonce!==sign('nonce',id))return fail('expired');
          if(!permitted(p))return fail('access');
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
        if(!entry||!csrf||entry.csrf!==csrf||!/^([a-f0-9]{64})$/.test(id)||entry.p.nonce!==sign('nonce',id))return fail('expired');
        if(!permitted(entry.p))return fail('access');
        return await open(req,res,redirect,login,google(entry.p));
      }
      return send(404);
    }catch{return fail()}
  }
  return {handle};
}

// The signed-out home in one language per URL: / (Korean) and /en/ (English), each with its hreflang twin.
const HOME_TEXT={
  ko:{tagline:'찍어 둔 영상,<br>이제 같이 편집해요',lead:'첫 장면부터 내 담당 AI PD와 함께 골라요.<br>다음 영상은 한 걸음 앞에서 시작해요.',
    invite:'아직 초대받지 않았나요? <a href="/site/contact.html#invite">초대 신청</a>',
    start:'Google 계정만 있으면 바로 시작할 수 있어요.',
    first:'찍어 둔 영상은 <b>새 프로젝트 › 영상 편집 › 가져오기</b>로 불러오세요. 아이디어만 있다면 <b>작품 전체 기획</b>에 한 줄부터 적어 보세요.<br>스튜디오 내 AI PD 채팅에는 본인의 API 키가 필요해요.',
    noKey:['쓰던 AI 에이전트로 편집하기 · MCP','Neko Agent, Claude, Codex를 이미 쓰고 있다면 같은 프로젝트의 컷과 자막을 이어서 맡길 수 있어요. 스튜디오에 API 키를 넣지 않아도 돼요. 로그인 후 <b>설정 › MCP 연결</b>에서 서버 주소를 복사해 에이전트에 추가하고, 브라우저에서 프로젝트 접근을 승인하세요. <a href="/mcp-video-editing">MCP 연결 가이드</a>'],
    apple:'Apple로 계속하기',
    error:{login:'Google 계정을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
      apple:'Apple 계정을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.',
      cancelled:'Apple 로그인을 취소했어요. 원하는 방법으로 다시 시작해 주세요.',
      expired:'로그인 시간이 지났거나 이 브라우저의 쿠키를 확인하지 못했어요. 쿠키를 허용한 뒤 다시 시도해 주세요.',
      access:'이 Studio는 초대받은 계정만 이용할 수 있어요. 다른 계정으로 다시 시도하거나 초대를 신청해 주세요.'},
    // Local only (see devLoginEnabled). Marked so nobody mistakes it for the production sign-in.
    dev:['개발용 로그인','로컬 전용 · 비밀번호 없이 dev-local 작업 공간을 엽니다'],
    unconfigured:'이 로컬 서버에는 로그인이 설정되지 않았어요. web/.env.local 을 만들거나 NEKO_DEV_LOGIN=1 로 시작하세요.',
    explore:['기능 둘러보기',[['/ai-video-editor','AI 영상 편집'],['/shorts-editor','쇼츠·릴스 세로 편집'],['/mcp-video-editing','MCP로 AI 에이전트와 편집'],['/guides','가이드']]],
    noscript:'Google 로그인에는 JavaScript가 필요합니다.',
    footer:[['/site/index.html','소개'],['/site/privacy.html','개인정보처리방침'],['/site/terms.html','이용약관'],['/site/contact.html','문의']]},
  en:{tagline:'Let’s edit what<br>you’ve filmed.',lead:'Pick your opening with your own AI PD, a producer-director at your side.<br>The next video starts a step ahead.',
    invite:'Not invited yet? <a href="/site/contact.html#invite">Request an invite</a>',
    start:'All you need is a Google account.',
    first:'Already filmed? <b>New project › Edit video › Import</b>. Only have an idea? Start in <b>Plan a full production</b>.<br>Studio’s built-in AI PD chat requires your own API key.',
    noKey:['Edit with the AI agent you already use','If you use Neko Agent, Claude or Codex, it can pick up the cuts and captions in the same project over MCP, with no API key in Studio. Sign in, copy the server URL from <b>Settings › MCP connections</b> and add it to your agent, then approve project access in your browser. <a href="/en/mcp-video-editing">MCP setup guide</a>'],
    apple:'Continue with Apple',
    error:{login:'We couldn’t verify your Google account. Please try again in a moment.',
      apple:'We couldn’t verify your Apple account. Please try again in a moment.',
      cancelled:'Apple sign-in was cancelled. Choose how you want to continue.',
      expired:'This sign-in timed out, or your browser blocked its cookies. Allow cookies and try again.',
      access:'This Studio is limited to invited accounts. Try another account or request an invite.'},
    dev:['Dev sign-in','Local only · opens the dev-local workspace without a password'],
    unconfigured:'Sign-in is not configured on this local server. Create web/.env.local or start with NEKO_DEV_LOGIN=1.',
    explore:['Explore features',[['/en/ai-video-editor','AI video editor'],['/en/shorts-editor','Shorts &amp; Reels editor'],['/en/mcp-video-editing','Edit with AI agents over MCP'],['/en/guides','Guides']]],
    noscript:'Enable JavaScript to sign in with Google.',
    footer:[['/site/index.html','About'],['/site/privacy.html','Privacy'],['/site/terms.html','Terms'],['/site/contact.html','Contact']]},
};
const links=list=>list.map(([href,label])=>`<a href="${href}">${label}</a>`).join('');
// Each feature on the cuts of the example project (public/site/cut-*.webp): two cuts in order, 16:9 to 9:16, a caption fixed.
const cut=(name,over='',kind='')=>`<span class="shot ${name}${kind}"><img src="/site/cut-${name}.webp" width="${name==='peek'?1672:1200}" height="${name==='peek'?941:675}" alt="" loading="lazy" decoding="async">${over}</span>`;
const cap=text=>`<span class="cap">${text}</span>`;
function explore(lang,[title,[ai,shorts,mcp,guides]]){
  const [hiding,found,typo,note]=lang==='ko'?['어디 갔지?','어, 찾았다!','어, 차잤다!','그림은 위 예시 프로젝트의 컷으로 만들었어요.']:['Where did you go?','Oh, there you are!','Oh, their you are!','The pictures use cuts from the example project above.'];
  const tile=([href,label],kind,pictures)=>`<a href="${href}"><span class="pic ${kind}" aria-hidden="true">${pictures}</span>${label}</a>`;
  return `<section class="explore"><h2 id="explore">${title}</h2><nav aria-labelledby="explore">${tile(ai,'cutpair',cut('hide',cap(hiding))+cut('peek',cap(found)))}${
    tile(shorts,'ratio',cut('peek','<span class="crop"></span>')+cut('peek',cap(found),' tall'))}${
    tile(mcp,'',cut('peek',`<span class="fix"><del class="cap">${typo}</del>${cap(found)}</span>`))}<a class="more" href="${guides[0]}">${guides[1]}</a></nav><p>${note}</p></section>`;
}
// The real editor on a made-up project, photographed by editor-example/capture.mjs: src/ManualEditor.tsx with its own
// player, timeline, waveforms and AI PD chat. Phones get the editor's phone layout, then the conversation.
// It is a picture, not a demo: no controls, and one text alternative for the whole thing.
const DESK={
  ko:{alt:'Neko Studio 편집 화면. 어디서 시작할지 모르겠다며 고양이가 나타나는 순간을 살리고 싶다고 하자, AI PD가 ‘봉투 뒤에 숨기’ 컷을 맨 앞에 놓고 바로 다음에 ‘얼굴 빼꼼’ 컷을 이었다고 답합니다. 타임라인도 그 순서이고, 모니터에는 창가 바닥의 종이봉투 옆으로 얼굴을 내민 아기 고양이가 보입니다.',
    note:'실제 편집기에 예시 프로젝트를 연 화면이에요. 영상과 대화, 파형은 예시로 만들었어요.'},
  en:{alt:'The Neko Studio editor. Someone says they don’t know where to start and want to make the most of the moment the kitten shows up. The AI PD answers that it put “Hiding” first and “Peekaboo” right after it. The timeline is in that order, and the monitor shows a kitten peeking around a paper bag on the floor by a window.',
    note:'The real editor with an example project open. The footage, conversation and waveforms are made up.'},
};
// Lazy, so the theme that is not shown is never downloaded.
const deskImage=(name,[width,height],media='')=>media?`<source media="${media}" srcset="/site/${name}.webp" width="${width}" height="${height}">`:`<img src="/site/${name}.webp" width="${width}" height="${height}" alt="" loading="lazy" decoding="async">`;
function desk(lang){
  const d=DESK[lang];
  const tones=['light','dark'].map(tone=>{
    const name=size=>`editor-${lang}-${tone}-${size}`;
    return `<div data-tone="${tone}"><picture>${deskImage(name('phone'),[390,571],'(max-width:859px)')}${deskImage(name('wide'),[1340,860])}</picture>${deskImage(name('chat'),[390,452])}</div>`;
  }).join('');
  return `<figure class="desk"><div class="desk-ui" role="img" aria-label="${d.alt}">${tones}</div><figcaption>${d.note}</figcaption></figure>`;
}
// A PD of one's own, in three moments. The pictures are the editor's own AI PD chat (editor-example/), each under a cut of
// its video. They hold with what Studio remembers across videos (experience.mjs); db/landing-story.test.mjs checks it.
// Used here and in ai-video-editor.html.
const VIDEOS={
  ko:{steps:[
    ['peek','어, 찾았다!','첫 영상','어떤 순간이 좋은지 이야기해요.'],
    ['blanket','잡았다!','다음 영상','다시 말하지 않아도 떠올려 줘요.'],
    ['sill','노을 예쁘다','그리고 몇 편 뒤','다른 AI와 만들다 와도, 금방 알아봐요.']],
    note:'실제 편집기의 대화 화면이에요. 영상과 대화는 예시이고, 실제 제안은 달라질 수 있어요.',
    // ai-video-editor.html speaks in 합니다.
    formal:{lines:['어떤 순간이 좋은지 이야기합니다.','다시 말하지 않아도 떠올립니다.','다른 AI와 만들다 와도, 금방 알아봅니다.'],note:'실제 편집기의 대화 화면입니다. 영상과 대화는 예시이며, 실제 제안은 달라질 수 있습니다.'},
    alt:['나: “이 표정이 좋아. 조금 더 머물러 줘.” AI PD: “네, 1초 더 두었어요. 이제 눈이 마주칠 시간이 있네요.”',
      '나: “새 영상이야. 어디서 시작하면 좋을까?” AI PD: “앞발이 쑥 나오는 컷으로 열어 볼까요? 지난번에 표정에 머무는 호흡, 좋아하셨죠. 이번에도 남겨 둘게요.”',
      'Claude의 메모: “창가 장면까지 이어 뒀어요. 머무는 호흡도 그대로요.” 나: “Claude랑 여기까지 만들어 왔어.” AI PD: “창가까지 이어졌네요. 좋아하시던 표정도 그대로예요. 이번엔 처음부터 끝까지 같이 볼까요?”']},
  en:{steps:[
    ['peek','Oh, there you are!','The first video','You say what you love about a moment.'],
    ['blanket','Got it!','The next one','It remembers, so you don’t start over.'],
    ['sill','Look at that sky','A few videos later','Back from another AI, and it still gets you.']],
    note:'The editor’s own chat. The footage and conversations are made up, and actual suggestions vary.',
    alt:['You: “Love that look. Stay on it a little longer.” AI PD: “Held it a second longer. Now the look can land.”',
      'You: “New video. Where should we start?” AI PD: “How about the paw reaching out? You liked lingering on the face last time, so I’ll leave room for that here too.”',
      'A note from Claude: “Carried the edit on to the window, and kept that pause on the face.” You: “I got this far with Claude.” AI PD: “All the way to the window, with that look you love. Shall we watch it through together?”']},
};
export function videos(lang,formal=false){
  const {steps,alt,...v}=VIDEOS[lang],{lines,note}=formal&&v.formal||{note:v.note};
  return `<figure class="videos"><ol>${steps.map(([shot,line,name,text],i)=>`<li><div class="scene" role="img" aria-label="${alt[i]}">${cut(shot,cap(line))}${
    ['light','dark'].map(tone=>`<div data-tone="${tone}">${deskImage(`editor-${lang}-${tone}-video${i+1}`,[390,lang==='ko'?238:276])}</div>`).join('')}</div><p><b>${name}</b>${lines?.[i]??text}</p></li>`).join('')}</ol><figcaption>${note}</figcaption></figure>`;
}
const GROW={
  ko:{title:'만들수록,<br>나를 더 잘 아는 PD',lead:'머물고 싶은 표정, 아껴 둔 첫 장면. 함께 고른 순간을 AI PD가 기억했다가 다음 영상에서 떠올려요. 한 편씩 만들다 보면, 어느새 손발이 맞아 가요.',rows:[
    ['첫 고민부터 마지막 장면까지','어디서 시작할지 막막한 날엔 첫 장면부터 같이 골라요. 다 만든 뒤엔 처음 보는 사람의 눈으로 한 번 더 살펴보고, 지난번에 못다 한 것도 슬쩍 꺼내 줘요.'],
    ['어떤 AI와 만들어도, 나만의 PD','오늘은 Studio에서, 내일은 Claude나 Codex와. 같이 만든 기억도, 손에 익은 내 방식도 Studio에 남아 있어요.'],
    ['오늘은 다르게 가고 싶다면','“이번엔 빠르게 가자.” 그렇게 말하면, 오늘은 그렇게 가요.']],
    quiet:'PD가 무엇을 기억하는지, 어떤 순간에서 왔는지는 편집기에서 보고 고치거나 지울 수 있어요.',go:'시작하기'},
  en:{title:'With every video, your<br>PD knows you better',lead:'The look you wanted to linger on, the shot you saved for the opening. Your AI PD remembers what you chose together and brings it to the next video. One video at a time, you find your rhythm.',rows:[
    ['From the first idea to the final shot','When you don’t know where to begin, you pick the opening together. Once the cut is done, you go over it again with fresh eyes, along with anything you didn’t get to last time.'],
    ['Any AI, a PD all your own','Studio today, Claude or Codex tomorrow. What you’ve made together, and the way you like to work, stay in Studio.'],
    ['When today feels different','“Let’s keep this one fast.” Say so, and that’s how today goes.']],
    quiet:'In the editor, you can see what your PD remembers and where it came from, and change or remove any of it.',go:'Get started'},
};
const grow=lang=>{
  const g=GROW[lang];
  return `<section class="grow"><h2>${g.title}</h2><p>${g.lead}</p>${videos(lang)}<div><dl>${g.rows.map(([name,body])=>`<div><dt>${name}</dt><dd>${body}</dd></div>`).join('')}</dl><a class="cta" href="#start">${g.go}</a><p class="quiet">${g.quiet}</p></div></section>`;
};
function facts(lang){
  const ko=lang==='ko';
  const base=ko?'':'/en';
  const rows=ko?[
    ['기획','찍어 둔 영상이 있다면 기획 없이 바로 편집해도 돼요. 아이디어만 있다면 작품 전체 기획에서 장면과 샷부터 정리해 보세요. 그 계획대로 찍거나 가진 영상과 이미지를 넣어 편집을 이어 가면 돼요.'],
    ['없는 장면','찍지 못한 장면은 샷 편집에서 짧은 영상으로 생성할 수 있어요. 외부 제공자의 전용 API 키가 필요하고, 한 건씩 확인해 승인하면 제공자가 요금을 청구해요. <a href="/ai-video-editor#generate">샷 영상 만드는 순서</a>'],
    ['자막','Mac에서 로컬 MCP 브리지와 Whisper를 설정하면, 에이전트가 받아쓴 대사를 확인하고 자막으로 넣을 수 있어요. 웹에서는 직접 쓰거나 SRT·VTT 파일을 불러오세요. <a href="/guides/ai-subtitle-editing#speech">Mac에서 대사 받아쓰는 순서</a>'],
    ['AI','직접 편집은 AI 없이도 할 수 있어요. Studio의 AI PD와 AI 감독을 쓰려면 본인의 API 키가 필요하고, 사용료는 제공자가 청구할 수 있어요. MCP로 연결한 Neko Agent, Claude, Codex는 Studio에 키가 없어도 되고, 이용 조건은 그 에이전트를 따라요.'],
    ['기억','함께 나눈 이야기와 직접 고친 것은 다음 영상을 만들 때도 떠올려요. 처음부터 꼭 지킬 기준이 있다면 설정의 제작 스타일 및 스킬에 적어 두세요. 쌓인 내용은 편집기의 제작 검토 › PD 기억에서 보고, 고치거나 지우거나 잠시 멈출 수 있어요.'],
    ['원본','PC에서 연결한 원본은 업로드되지 않아요. 이때 AI PD는 컷 정보와 자막만 읽고 화면은 보지 못해요.'],
    ['출력','로컬 렌더러를 따로 설치하면 원본을 올리지 않고 내 PC에서 영상을 내보낼 수 있어요. 서버에서 출력할 때는 원본을 업로드해 주세요.'],
    ['개발 방향','<strong>지금은</strong> 원본 연결부터 편집, 출력까지 내 PC에서 더 편하게 작업할 수 있도록 다듬고 있어요.<br><strong>다음은</strong> 서버에서 영상을 출력하는 과정도 단계적으로 개선할 계획이에요.']
  ]:[
    ['Planning','If you already have footage, you can edit without a plan. With only an idea, lay out scenes and shots in Plan a full production, then film from the plan or add the footage and images you have.'],
    ['Missing shots','Generate a short video for a shot you never filmed in the shot editor. It needs an outside provider’s API key, you approve each one, and the provider bills you. <a href="/en/ai-video-editor#generate">How shot generation works</a>'],
    ['Captions','On a Mac with the local MCP bridge and Whisper set up, your agent can transcribe dialogue and add it as captions once you’ve checked it. On the web, type them or import an SRT or VTT file. <a href="/en/guides/ai-subtitle-editing#speech">How to transcribe dialogue on a Mac</a>'],
    ['AI','You can edit by hand without AI. Studio’s AI PD and AI director need your own API key, and your provider may charge for usage. Neko Agent, Claude and Codex connect over MCP without a key in Studio; your agent’s own terms apply.'],
    ['Memory','What you talk through and fix by hand comes to mind on your next videos too. For a standard to follow from day one, write it in Production style &amp; skills in Settings. See what has built up under Production review › PD memory in the editor. You can correct it, remove it or pause it there.'],
    ['Footage','Footage linked from your PC is not uploaded. The AI PD then reads cut details and captions, but cannot see the picture.'],
    ['Export','Install the local renderer to export on your computer without uploading your footage. For a server export, upload the originals first.'],
    ['Roadmap','<strong>Now:</strong> We’re making it easier to link footage, edit and export on your own computer.<br><strong>Next:</strong> We plan to improve server exports in stages.']
  ];
  return '<section class="facts"><h2>'+(ko?'시작하기 전에':'Before you start')+'</h2><div><dl>'+
    rows.map(([name,body])=>'<div><dt>'+name+'</dt><dd>'+body+'</dd></div>').join('')+
    '</dl><p><a href="'+base+'/ai-video-editor#footage">'+(ko?'원본 연결과 출력 방법':'How linking and export work')+'</a><a href="'+base+'/guides/ai-subtitle-editing">'+(ko?'자막 다듬기 가이드':'Caption editing guide')+'</a></p></div></section>';
}

function screen({client,nonce,origin,error,open,apple,dev,env,lang='ko'}){
  const t=HOME_TEXT[lang];
  return `<!doctype html><html lang="${lang}" data-lang-fixed><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${homeHead(env,lang)}<link rel="stylesheet" href="/site/studio.css"></head>
<body class="login"><div id="field" aria-hidden="true"></div><header class="top"><a class="home" href="${lang==='ko'?'/':'/en/'}"><span class="mark" aria-hidden="true"></span><span class="logo" translate="no"><b>Neko</b> Studio</span></a></header>
<main class="landing"><div class="stage" id="start"><div class="pitch"><h1 class="tagline">${t.tagline}</h1><p class="lead">${t.lead}</p></div>
<div class="entry"><section class="sign">${client?`<div id="g_id_onload" data-client_id="${client}" data-nonce="${nonce}" data-ux_mode="redirect" data-login_uri="${origin}/auth/social/google/callback" data-auto_prompt="false"></div>
<div class="g_id_signin" data-type="standard" data-theme="outline" data-size="large" data-shape="rectangular" data-logo_alignment="left" data-text="continue_with" data-width="199" data-locale="${lang}"></div>`:''}${apple?`<form class="apple-login" method="post" action="/auth/social/apple/start"><button><svg viewBox="0 0 384 512" aria-hidden="true"><path fill="currentColor" d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z"/></svg>${t.apple}</button></form>`:''}${dev?`<form class="dev-login" method="post" action="/auth/dev/start"><button>${t.dev[0]}</button><small>${t.dev[1]}</small></form>`:''}</section>
${open&&apple?'':`<p class="invite-link">${open?t.start:t.invite}</p>`}
${client||dev?'':`<div role="alert">${t.unconfigured}</div>`}
${error===null?'':`<div role="alert">${Object.hasOwn(t.error,error)?t.error[error]:t.error.login}</div>`}
<noscript>${t.noscript}</noscript></div>
<div class="notes"><p class="first-step">${t.first}</p>
<details class="no-key"><summary>${t.noKey[0]}</summary><p>${t.noKey[1]}</p></details></div>
${desk(lang)}</div>
${grow(lang)}
${explore(lang,t.explore)}
${facts(lang)}
<section class="facts publishing-channels">
<h2>${lang==='ko'?'게시 채널':'Publishing channels'}</h2>
<dl>
<div><dt><a href="https://www.youtube.com/" translate="no"><svg aria-hidden="true" width="29" height="20" viewBox="0 0 28.55 20"><path fill="#f03" d="M3.13,19.4c-1.23-.33-2.19-1.31-2.54-2.52-.58-2.23-.58-6.88-.58-6.88,0,0,0-4.65.58-6.86C.94,1.9,1.9.94,3.13.6c2.21-.6,11.14-.6,11.14-.6,0,0,8.95,0,11.16.6,1.25.33,2.19,1.29,2.52,2.52.6,2.21.6,6.86.6,6.86,0,0,0,4.65-.6,6.88-.33,1.21-1.27,2.19-2.52,2.52-2.21.6-11.16.6-11.16.6,0,0-8.93,0-11.14-.6ZM11.43,14.29l7.4-4.3-7.4-4.28v8.57Z"/>
  <polygon fill="#fff" points="11.43 14.29 18.83 9.99 11.43 5.71 11.43 14.29"/>
</svg>YouTube</a></dt>
<dd>${lang==='ko'?'완성한 영상을 내 채널에 올리고 실적을 확인해요.':'Upload videos to your channel and check how they perform.'}</dd></div>
<div><dt translate="no">TikTok</dt>
<dd>${lang==='ko'?'샌드박스 테스트 계정만 초안을 받을 수 있어요. 게시는 TikTok 앱에서 마무리해요.':'Only sandbox testers can receive drafts. Finish posting in the TikTok app.'}</dd></div>
</dl></section></main>
<footer><nav aria-label="${lang==='ko'?'소개와 정책':'About and policies'}">${links(t.footer)}<a href="${lang==='ko'?'/en/':'/'}" hreflang="${lang==='ko'?'en':'ko'}">${lang==='ko'?'English':'Korean'}</a></nav><address><span translate="no">NekoChat Co., Ltd.</span><a href="mailto:zombcat@nekochat.xyz">zombcat@nekochat.xyz</a></address></footer>
<script src="/site/site.js"></script><script src="/site/motion.js" defer></script>${client?`<script src="https://accounts.google.com/gsi/client?hl=${lang}" async defer></script>`:''}
</body></html>`;
}
