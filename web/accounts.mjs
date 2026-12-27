import {cutReceipts} from './publishing/cut-receipt.mjs';
import {readdirSync} from 'node:fs';
import {createStudioMcp,accountPaths,isPublicMcpPath} from './studio-mcp.mjs';
import {googleEntry,DEV_ACCOUNT} from './google-entry.mjs';
import {loginSite,devLoginEnabled} from './login-site.mjs';
import {canonicalRedirect,crawlerFile,isIndexable,landingFile,noindex,withSiteOrigin} from './site-pages.mjs';
import {appleLogin,socialLogin} from './social-login.mjs';
import {persistentQuota} from './publishing/uploadQuota.mjs';
import {channelFile} from './publishing/preflight.mjs';
import {channelGateway} from './publishing/gateway.mjs';
import {databaseConfig,migrate,openDatabase} from './db/database.mjs';
import {createPgStores} from './db/stores.mjs';
import {serveWorkerStores} from './worker-stores.mjs';
import {createSessionStore} from './session-store.mjs';
import {checkMediaOrigin,createMediaSigner,serveMedia} from './media-origin.mjs';
import {resourceUrl} from './oauth.mjs';
import {createRenderJobs,isRenderDevicePath,isRenderJobsPath} from './render-jobs.mjs';
import {parseEnv} from 'node:util';
import {homedir} from 'node:os';
import {createServer,request} from 'node:http';
import {randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {fork} from 'node:child_process';
import {lstat,mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {passOn} from './compress.mjs';
import {workerCacheControl} from './static-assets.mjs';

const derive=promisify(scrypt);
const random=()=>randomBytes(32).toString('hex');
const valid=/^[a-z][a-z0-9-]{2,29}$/;
const base='.vimax/accounts';
// workers: account -> forked project worker. live: account -> proxied requests, cut on sign-out.
const workers=new Map(), live=new Map(), attempts=new Map();
const WORKER_IDLE_MS=30*60_000;
const port=Number(process.env.NEKO_ACCOUNT_PORT||4174);
const dnsName=name=>name.length<=253&&name.includes('.')&&name.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
const domain=process.env.NEKO_DOMAIN||'';
if(domain&&!dnsName(domain))throw Error('NEKO_DOMAIN must be a bare lowercase DNS name');
// Earlier Studio domains (comma-separated, e.g. studio.nekochat.xyz). They and every host under
// them (the old id-<hash>.<domain> account hosts) only answer 301 to the same path on NEKO_DOMAIN.
const legacyDomains=(process.env.NEKO_LEGACY_DOMAINS||'').split(',').map(d=>d.trim()).filter(Boolean);
if(legacyDomains.some(d=>!dnsName(d)||d===domain||!domain))throw Error('NEKO_LEGACY_DOMAINS must be bare DNS names other than NEKO_DOMAIN');
const scheme=domain?'https:':'http:';
const cookieName=domain?'__Host-neko_session':'neko_session';
const cookieAttrs='; Path=/; HttpOnly; SameSite=Lax'+(domain?'; Secure':'');
// One origin for the app, sign-in, /mcp, /oauth/* and /.well-known/*. Locally: http://localhost:<port>.
const appHost=()=>domain||'localhost:'+server.address().port;
const appOrigin=()=>scheme+'//'+appHost();
const landing=appOrigin;
// User media comes from a separate origin. Production names it; locally it is a second loopback port.
const mediaPort=domain?null:Number(process.env.NEKO_MEDIA_PORT??(port?port+1:0));
if(domain&&!process.env.NEKO_MEDIA_ORIGIN)throw Error('Set NEKO_MEDIA_ORIGIN (for example https://media.'+domain+')');
const mediaOrigin=()=>process.env.NEKO_MEDIA_ORIGIN?checkMediaOrigin(process.env.NEKO_MEDIA_ORIGIN,domain?'https://'+domain:'',{secure:!!domain}):'http://127.0.0.1:'+mediaServer.address().port;
const listenHost=process.env.NEKO_CONTAINER==='1'?'0.0.0.0':'127.0.0.1';
// Local sign-in settings: NEKO_LOGIN_FILE, else web/.env.local when present (see web/.env.local.example).
const localLoginFile=fileURLToPath(new URL('./.env.local',import.meta.url));
const root=process.cwd();
const serverFile=fileURLToPath(new URL('./server.mjs',import.meta.url));
process.umask(0o077);
async function directory(dir){
  await mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e});
  if(!(await lstat(dir)).isDirectory())throw Error('Not a directory');
}
const vault=process.env.NEKO_ACCOUNT_HOME||path.join(homedir(),'.neko-studio');
await directory(vault);
process.chdir(vault);
// Only the gateway reads this opt-in file. Never pass channel secrets to project workers.
const channelEnv=await channelFile('channels.env');
const loginEnv={};
const loginFile=process.env.NEKO_LOGIN_FILE||(!domain&&await lstat(localLoginFile).then(()=>localLoginFile,()=>''));
if(loginFile){
  const info=await lstat(loginFile);
  if(!info.isFile() || (info.mode & 0o077)!==0)throw Error('Login configuration must be private');
  Object.assign(loginEnv,parseEnv(await readFile(loginFile,'utf8')));
}
// Public build fingerprint, not a machine identifier or any account data.
const renderBuild=(await readFile(new URL('./render-build.txt',import.meta.url),'utf8').catch(()=>'')).trim();
const loginSettings={...loginEnv,...process.env};
const loginMode=loginSettings.NEKO_LOGIN_MODE||'';
// Local default is the production Google landing; the legacy name/password page needs NEKO_LOGIN_MODE=password.
if(!domain&&!['','google','password'].includes(loginMode))throw Error('NEKO_LOGIN_MODE must be google or password');
const localGoogle=!domain&&loginMode!=='password';
const devLogin=devLoginEnabled({domain,env:loginSettings,listenHost});
// Local Google sign-in needs the listening port; it is created after listen() below.
const apple=domain&&loginMode==='google'?appleLogin(domain,loginSettings):null;
let google=domain&&loginMode==='google'?googleEntry(domain,loginSettings,undefined,{apple:!!apple}):null;
// Old per-account hosts (id-<hash>.<domain>) only redirect to the single origin now.
const legacyHost=/^[a-z][a-z0-9-]{2,29}\./;
const underLegacy=host=>legacyDomains.some(d=>host===d||host.endsWith('.'+d));
const social=domain&&!google?socialLogin(domain,loginSettings):null;
const channelSettings={...channelEnv,...process.env,NEKO_ACCOUNT_HOME:process.cwd()};
const publishingGateway=channelGateway({receiptsFor:(name,home)=>cutReceipts(home,()=>stores.forAccount(name).edits('timeline')),env:channelSettings,quota:persistentQuota(channelSettings)});
await directory('.vimax');await directory(base);
// Accounts, edit history, conversations, usage and MCP grants live in PostgreSQL.
// Only this process holds the credentials; workers use worker-stores.mjs over IPC.
const db=openDatabase(databaseConfig());
await migrate(db);
const stores=createPgStores(db,{onHistory(account){
  const child=workers.get(account)?.child;
  if(child?.connected)child.send({type:'history_changed'},()=>{});
},onSources(account,sessionId){
  const child=workers.get(account)?.child;
  if(child?.connected)child.send({type:'sources_changed',sessionId},()=>{});
},onTimeline(account,sessionId,revision){
  const child=workers.get(account)?.child;
  if(child?.connected)child.send({type:'timeline_changed',sessionId,revision},()=>{});
},onSheet(account,sessionId){
  const child=workers.get(account)?.child;
  if(child?.connected)child.send({type:'sheet_changed',sessionId},()=>{});
}});
const sessions=createSessionStore(db);
await sessions.prune();
setInterval(()=>sessions.prune().catch(()=>{}),3600_000).unref();
// Account-level MCP connections survive browser logouts and restarts until revoked.
// Private keys, created once and kept across restarts: mcp-client.key signs dynamically
// registered OAuth client IDs, media.key signs short-lived media URLs.
async function secretFile(file){
  await writeFile(file,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600}).catch(e=>{if(e.code!=='EEXIST')throw e});
  const info=await lstat(file);
  if(!info.isFile()||(info.mode&0o077)!==0)throw Error(file+' must be a private regular file');
  const key=Buffer.from((await readFile(file,'utf8')).trim(),'hex');
  if(key.length!==32)throw Error('Invalid '+file);
  return key;
}
const media=createMediaSigner({key:await secretFile('.vimax/media.key'),origin:()=>mediaOrigin()});
// MCP tools get account-bound capabilities only: signed media URLs, render job status, channel availability and
// the provider-free Python checks (storyboard status, export review). Never keys, tokens or paths.
const mcpPython=()=>({command:process.env.VIMAX_PYTHON_CMD||path.resolve(root,'.venv/bin/python3'),args:[]});
const mcp=createStudioMcp({...accountPaths(base),auth:stores.auth,storesFor:id=>stores.forAccount(id),secretKey:await secretFile('.vimax/mcp-client.key'),
  signMedia:(account,project,file)=>media.seal(account,project,file),renders:stores.renders,publishStatus:account=>publishingGateway.overview(account),python:mcpPython,
  onProject:account=>{const child=workers.get(account)?.child;if(child?.connected)child.send({type:'projects_changed'},()=>{})}});
// Render jobs for the user's own PC (integrations/neko-studio-renderer). The PC gets signed media URLs for its job's files only.
const renderJobs=createRenderJobs({registerSources:(account,id,ids)=>stores.forAccount(account).sources.register(id,ids),readSources:(account,id)=>stores.forAccount(account).sources.list(id),readDraft:(account,id)=>stores.forAccount(account).edits('timeline').read(id),renders:stores.renders,auth:stores.auth,workHome:accountPaths(base).workHome,signMedia:(account,project,file)=>media.sign(account,project,file)});
const terms='<a href="/site/privacy.html" target="_blank" rel="noreferrer">개인정보처리방침</a> · <a href="/site/terms.html" target="_blank" rel="noreferrer">이용약관</a>';
/** Production social buttons, or the legacy local name/password page (NEKO_LOGIN_MODE=password). */
function page(note='',signup=false){
  const mode=signup?'회원가입':'로그인';
  const form='<form method="post" action="/auth/'+(signup?'create':'login')+'"><label>계정 이름<input name="name" placeholder="영문 소문자로 시작 · 3~30자" required pattern="[a-z][a-z0-9\\-]{2,29}" maxlength="30" autocomplete="username"></label>'+
    '<label>비밀번호<input type="password" name="password" required minlength="12" maxlength="128" autocomplete="'+(signup?'new-password':'current-password')+'" placeholder="12~128자"></label>'+
    (signup?'<label>비밀번호 확인<input type="password" name="confirm" required minlength="12" maxlength="128" autocomplete="new-password"></label><label><input type="checkbox" name="agree" value="yes" required> '+terms+'에 동의합니다.</label>':'')+
    '<button>'+mode+'</button></form><p><a href="'+(signup?'/':'/?signup=1')+'">'+(signup?'로그인':'회원가입')+'</a></p>';
  return '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Neko Studio · '+mode+'</title>'+
    '<style>*{box-sizing:border-box}body{background:#0e1015;color:#f4f6ff;font:15px/1.65 system-ui;margin:8vh auto;padding:24px;max-width:460px}small,a{color:#a6c4ef}form{display:grid;gap:16px}input:not([type=checkbox]),button{width:100%;font:inherit;padding:12px;border:1px solid #373d4d;border-radius:10px;background:#191c24;color:inherit}button{cursor:pointer;background:#bfd6ff;color:#121522;font-weight:600}aside{font-size:13px;color:#adb6c7;margin:22px 0}label input{margin-top:5px}</style>'+
    '<small>NEKO STUDIO　/　ACCOUNTS</small><h1>내 작업 공간</h1>'+(note?'<p role="alert">'+note+'</p>':'')+
    (domain?social.buttons(terms):form)+'<aside>프로젝트와 업로드한 파일은 Studio 서버에 계정별로 저장됩니다. 일부 초안은 이 브라우저에만 남습니다.</aside><small><a href="/site/index.html">소개</a> · '+terms+'</small></html>';
}
async function workspace(name){
  const dir=path.join(base,name);
  await directory(dir);
  const home=path.resolve(dir,'work');
  await directory(home);
  for(const d of ['configs','.vimax','.working_dir'])await directory(path.join(home,d));
  return home;
}
function backend(name,home,key){
  if(workers.has(name))return workers.get(name).ready;
  const socket='studio-'+random().slice(0,12)+'.sock';
  const socketPath=path.join(base,name,'work',socket);
  const env={PATH:process.env.PATH,HOME:home,LANG:'en_US.UTF-8',VIMAX_WORKSPACE_ROOT:home,
    VIMAX_PYTHON_CMD:process.env.VIMAX_PYTHON_CMD||path.resolve(root,'.venv/bin/python3'),
    NEKO_SOCKET:socket,NEKO_DOMAIN:domain,NEKO_ACCOUNT_ID:name,VIMAX_LOGO_PATH:path.resolve(root,'assets/vimax.png'),PYTHONNOUSERSITE:'1'};
  const child=fork(serverFile,[],{cwd:home,env,execArgv:[],silent:true});
  serveWorkerStores(child,stores.forAccount(name));
  child.send({type:'vault',vault:key});
  child.stdout.resume();child.stderr.resume();
  const ready=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{child.kill();reject(Error('timeout'))},12000);
    const ready=msg=>{if(msg!=='ready')return;child.off('message',ready);clearTimeout(timer);resolve(socketPath)};
    child.on('message',ready);
    child.once('error',reject);
    // A replaced worker may exit after its successor registered: only remove our own entry.
    child.once('exit',()=>{clearTimeout(timer);if(workers.get(name)?.child===child)workers.delete(name);reject(Error('stopped'))});
  });
  workers.set(name,{child,ready,used:Date.now()});
  return ready;
}
/** Stops an account's worker and forgets it now, so the next request starts a new one. */
function stopWorker(name){
  const w=workers.get(name);
  if(!w)return;
  workers.delete(name);
  w.ready.catch(()=>{});
  w.child.kill();
}
// Workers start on demand from any live session and stop after a quiet half hour.
setInterval(()=>{for(const [name,w] of workers)if(Date.now()-w.used>WORKER_IDLE_MS&&!live.get(name)?.size)w.child.kill()},60_000).unref();
/** Ends one browser session (or all of the account's). Stops the worker once no session is left. */
async function signOut(session,{everywhere=false}={}){
  const name=session.accountId;
  if(everywhere)await sessions.revokeAll(name);
  else await sessions.revoke(session.id);
  const last=everywhere||!(await sessions.activeCount(name));
  publishingGateway.clear(name,session.id,last);
  if(!last)return;
  for(const r of live.get(name)??[])r.destroy();
  stopWorker(name);
}
/** Starts a server-side session and sets its cookie. */
async function signIn(res,req,name,key,profile){
  const {token}=await sessions.create(name,{vaultKey:key,profile,userAgent:req.headers['user-agent']});
  res.setHeader('Set-Cookie',cookieName+'='+token+cookieAttrs+'; Max-Age='+sessions.maxAgeSeconds);
}
// Display identity from a verified ID token only. Never used for access decisions.
function displayProfile(profile){
  const text=(v,n)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,n):'';
  return {provider:['google','apple','dev'].includes(profile?.provider)?profile.provider:'social',displayName:text(profile?.name,80),email:text(profile?.email,120)};
}
/** The signed-in session for this request's cookie, with the fields the gateway and MCP use. */
async function currentSession(req){
  const token=req.headers.cookie?.match(new RegExp('(?:^|; *)'+cookieName+'=([0-9a-f]{64})(?:;|$)'))?.[1];
  const found=token?await sessions.resolve(token):null;
  if(!found)return null;
  const name=found.accountId;
  return {...found,name,home:path.resolve(base,name,'work'),key:found.vaultKey,
    label:found.profile?.email||found.profile?.displayName||(found.profile?.provider==='password'?'@'+name:name)};
}
async function password(req){
  let raw='';
  for await(const chunk of req){raw+=chunk.toString();if(raw.length>2048)throw Error()}
  return new URLSearchParams(raw);
}
const siteTypes={'site.js':'text/javascript','motion.js':'text/javascript','studio.css':'text/css','space-grotesk.woff2':'font/woff2','mark.svg':'image/svg+xml','wordmark.svg':'image/svg+xml','space-grotesk-OFL.txt':'text/plain','favicon.svg':'image/svg+xml','og.png':'image/png',
  // Every picture kept beside the pages is one of theirs; a list by hand left new ones unserved.
  ...Object.fromEntries(readdirSync(new URL('./public/site/',import.meta.url)).filter(name=>name.endsWith('.webp')).map(name=>[name,'image/webp']))};
async function handle(req,res){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  // same-origin, not no-referrer: under no-referrer browsers send `Origin: null` on form POSTs,
  // which the origin checks below reject (sign-in, OAuth consent). Cross-origin requests still get no Referer.
  res.setHeader('Referrer-Policy','same-origin');
  const send=(code,text='')=>{res.writeHead(code,{'Content-Type':'text/html;charset=utf-8'});res.end(text)};
  const redirect=(location,code=303)=>{res.writeHead(code,{Location:location});res.end()};
  // Signed out: API calls get 401 (the app sends itself to sign-in); other pages get the noindex 404 page.
  const signedOut=async()=>['GET','HEAD'].includes(req.method)&&!req.url.startsWith('/api/')?send(404,await readFile(new URL('./public/site/404.html',import.meta.url),'utf8')):send(401);
  try{
    const host=req.headers.host, p=server.address().port;
    if(!host||!req.url.startsWith('/')||req.url.startsWith('//'))return send(400);
    const loopback=host==='127.0.0.1:'+p;
    if(req.method==='GET'&&req.url==='/healthz'){
      if(/^[a-f0-9]{16}$/.test(renderBuild))res.setHeader('X-Studio-Render',renderBuild);
      const revision=process.env.NEKO_BUILD_REVISION;
      if(/^[a-f0-9]{40}$/.test(revision))res.setHeader('X-Studio-Revision',revision);
    }
    if(req.method==='GET'&&req.url==='/healthz'&&loopback)return send(200,'ok');
    // Caddy on-demand TLS asks before issuing a certificate for an old host: a legacy domain itself,
    // or an existing account's old per-account host under NEKO_DOMAIN or a legacy domain.
    if(domain&&loopback&&req.method==='GET'&&req.url.startsWith('/internal/cert?')){
      const requested=new URL(req.url,'http://'+host).searchParams.get('domain')||'';
      if(legacyDomains.includes(requested))return send(200);
      const parent=[domain,...legacyDomains].find(d=>requested.endsWith('.'+d));
      const old=parent?requested.slice(0,-parent.length-1):'';
      return send(old&&valid.test(old)&&await stores.accounts.get(old)?200:403);
    }
    if(host===new URL(mediaOrigin()).host)return await serveMedia(req,res,new URL(req.url,mediaOrigin()),{signer:media,workHome:accountPaths(base).workHome,appOrigin:appOrigin()});
    // Old hosts: permanent redirect to the same path on the single origin. Account hosts are never indexed.
    const oldHost=domain?underLegacy(host)||(host.endsWith('.'+domain)&&legacyHost.test(host)):host.endsWith('.localhost:'+p);
    if(oldHost){
      // A moved public page must not say noindex: its 301 is what passes the old URL's standing to the new one.
      if(!legacyDomains.includes(host)||!isIndexable(true,new URL(req.url,appOrigin())))res.setHeader('X-Robots-Tag','noindex, nofollow');
      return redirect(appOrigin()+(req.method==='GET'||req.method==='HEAD'?req.url:'/'),301);
    }
    // Local: 127.0.0.1 and localhost are different origins; pages use localhost.
    if(!domain&&loopback&&(req.method==='GET'||req.method==='HEAD'))return redirect(appOrigin()+req.url,302);
    if(host!==appHost())return send(403);
    const url=new URL(req.url,appOrigin());
    // Only the marketing pages are indexable; APIs, sign-in flows, MCP and the app are not.
    if(noindex(true,url))res.setHeader('X-Robots-Tag','noindex, nofollow');
    const sitePage=file=>readFile(new URL('./public/site/'+file,import.meta.url),'utf8');
    const publicText=(type,body,code=200)=>{res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-cache'});res.end(body)};
    if(req.method==='GET'||req.method==='HEAD'){
      const crawler=await crawlerFile(url.pathname);
      if(crawler)return publicText(crawler.type,crawler.body);
      const canonical=canonicalRedirect(url.pathname);
      if(canonical)return redirect(canonical+url.search,301);
      const landingName=landingFile(url.pathname);
      if(landingName)return publicText('text/html;charset=utf-8',withSiteOrigin(await sitePage(landingName)));
    }
    const siteName=url.pathname.slice(6);
    if((req.method==='GET'||req.method==='HEAD') && url.pathname.startsWith('/site/') && Object.hasOwn(siteTypes,siteName)){
      const file=siteName==='motion.js'?'dist':'public';
      const bytes=await readFile(new URL('./'+file+'/site/'+siteName,import.meta.url));
      res.writeHead(200,{'Content-Type':siteTypes[siteName],'Cache-Control':'no-cache'});
      return res.end(bytes);
    }
    if((req.method==='GET'||req.method==='HEAD')&&/^\/site\/(index|privacy|terms|data-deletion|contact)\.html$/.test(url.pathname)){
      const file=url.pathname.slice(1);
      const read=dir=>readFile(new URL('./'+dir+'/'+file,import.meta.url),'utf8');
      return send(200,withSiteOrigin(await read('public').catch(()=>read('dist'))));
    }
    if(req.method==='GET'&&url.pathname==='/healthz')return send(200,'ok');
    if(url.pathname.startsWith('/api/publishing/')&&url.pathname.endsWith('/callback')){
      await publishingGateway.handle(req,res,url);return;
    }
    const login=async(name,key,profile)=>{
      await workspace(name);
      await stores.accounts.upsert(name,displayProfile(profile));
      await signIn(res,req,name,key,displayProfile(profile));
    };
    // Apple's callback is a cross-site POST like Google's: /auth/social/return resolves the pending return.
    if(apple&&url.pathname.startsWith('/auth/social/apple/'))
      return await apple.handle({req,res,url,send,redirect,login:async(...args)=>{await login(...args);return redirect(appOrigin()+'/auth/social/return')}});
    if(google&&(url.pathname.startsWith('/auth/social/')||url.pathname.startsWith('/auth/dev/')))
      return await google.handle({req,res,url,send,redirect,login:async(name,key,profile)=>{
        // Never open a password account through the credential-free dev sign-in.
        if(profile?.provider==='dev'&&(name!==DEV_ACCOUNT||await lstat(path.join(base,name,'identity.json')).then(()=>true,()=>false)))throw Error('dev account');
        await login(name,key,profile);
      }});
    if(domain&&!google&&url.pathname.startsWith('/auth/social/'))
      return await social.handle({req,res,url,send,redirect,login:async(...args)=>{await login(...args);return redirect('/')}});
    // MCP, OAuth metadata, token, revoke and registration: never cookie-authenticated, checked before sessions.
    if(isPublicMcpPath(url.pathname))return await mcp.handlePublic(req,res,url);
    // Render PCs: bearer render token only, never a cookie.
    if(isRenderDevicePath(url.pathname))return await renderJobs.device(req,res,url);
    if(req.method!=='GET'&&req.method!=='HEAD'&&req.headers.origin!==url.origin)return send(403);
    const session=await currentSession(req);
    // Consent needs the signed-in session (and its CSRF token); signed-out visitors get a sign-in prompt.
    if(url.pathname==='/oauth/authorize'){
      if(session)session.oauthCsrf=await sessions.oauthCsrf(session.id);
      return await mcp.authorize(req,res,url,session);
    }
    if(req.method==='POST'&&url.pathname==='/auth/logout'){
      if(session)await signOut(session,{everywhere:url.searchParams.get('scope')==='all'});
      res.setHeader('Set-Cookie',cookieName+'=; Max-Age=0'+cookieAttrs);
      return redirect(appOrigin()+'/');
    }
    if(!session&&(req.method==='GET'||req.method==='HEAD')&&(url.pathname==='/'||url.pathname==='/en/')){
      if(google)return await google.handle({req,res,url,send,redirect,login});
      if(url.pathname==='/en/')return redirect('/',302);
      return send(200,page('',url.searchParams.get('signup')==='1'));
    }
    // Signed in, the English home opens the app like /.
    if(session&&req.method==='GET'&&url.pathname==='/en/')return redirect('/',302);
    if((domain||google)&&['/auth/create','/auth/login'].includes(url.pathname))return send(404);
    if(req.method==='POST'&&['/auth/login','/auth/create'].includes(url.pathname)){
      if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))return send(415);
      const creating=url.pathname==='/auth/create';
      const form=await password(req);
      const name=form.get('name')||'';
      const pass=form.get('password')||'';
      if(!valid.test(name))return send(400,page('계정 이름을 확인하세요.',creating));
      if(creating&&form.get('agree')!=='yes')return send(400,page('가입하려면 약관을 확인해 주세요.',true));
      if(creating&&form.get('confirm')!==pass)return send(400,page('비밀번호가 일치하지 않습니다.',true));
      if(pass.length<12||pass.length>128)return send(400,page('비밀번호는 12~128자입니다.',creating));
      const now=Date.now();
      const recent=(attempts.get(name)||[]).filter(t=>now-t<60000);
      if(recent.length>=6)return send(429,page('잠시 후 다시 시도하세요.'));
      attempts.set(name,[...recent,now]);
      const dir=path.join(base,name), file=path.join(dir,'identity.json');
      if(creating)await directory(dir);
      const record=creating?{salt:random(),acceptedAt:new Date().toISOString(),policyVersion:'studio-draft-1'}:await readFile(file,'utf8').then(JSON.parse).catch(()=>null);
      const hash=await derive(pass,record?.salt||random(),64,{N:32768,r:8,p:1,maxmem:64*1024*1024});
      if(creating){
        try{await writeFile(file,JSON.stringify({...record,hash:hash.subarray(0,32).toString('hex')}),{flag:'wx',mode:0o600})}
        catch{return send(409,page('이 이름으로 계정을 만들 수 없습니다.'))}
      }else if(!record||!timingSafeEqual(hash.subarray(0,32),Buffer.from(record.hash,'hex')))return send(401,page('계정 또는 비밀번호를 확인하세요.'));
      await workspace(name);
      await stores.accounts.upsert(name,{provider:'password'});
      attempts.delete(name);
      if(session)await sessions.revoke(session.id,'replaced');
      await signIn(res,req,name,hash.subarray(32).toString('hex'),{provider:'password'});
      return redirect('/');
    }
    if(url.pathname.startsWith('/auth/'))return send(404);
    if(!session)return await signedOut();
    const name=session.accountId;
    if(url.pathname.startsWith('/api/publishing/')){
      await publishingGateway.handle(req,res,url,session,session.id);return;
    }
    if(url.pathname==='/api/mcp-connections')return await mcp.manage(req,res,url,name);
    if(isRenderJobsPath(url.pathname))return await renderJobs.browser(req,res,url,name);
    if(url.pathname==='/api/account'&&req.method==='GET'){
      res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});
      return res.end(JSON.stringify({name,...(session.profile??{provider:'password'})}));
    }
    // Media is never served from this origin: hand out a short-lived signed URL on the media origin.
    if(url.pathname==='/api/artifact'&&(req.method==='GET'||req.method==='HEAD')){
      const project=url.searchParams.get('session')||'', file=url.searchParams.get('path')||'';
      if(!/^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/.test(project)||!file||file.length>1024)return send(404);
      return redirect(media.sign(name,project,file),302);
    }
    if((url.pathname.startsWith('/api/agent/')&&url.pathname!=='/api/agent/start')||url.pathname==='/api/messages'||url.pathname==='/api/shot-actions')return send(403);
    const headers={host};
    for(const k of ['x-neko-billing','x-neko-project','origin','content-type','content-length','range','accept','accept-encoding','last-event-id'])if(req.headers[k])headers[k]=req.headers[k];
    const connect=socketPath=>new Promise((resolve,reject)=>{
      const upstream=request({socketPath,path:url.pathname+url.search,method:req.method,headers,agent:false});
      upstream.once('error',reject);
      upstream.once('socket',s=>s.connecting?s.once('connect',()=>resolve(upstream)):resolve(upstream));
    });
    let upstream;
    try{upstream=await connect(await backend(name,session.home,session.key))}
    catch(error){
      if(!['ENOENT','ECONNREFUSED'].includes(error?.code))return send(502);
      // The worker went away after it was ready (crash, kill, removed socket) and its exit is not
      // processed yet. Nothing of the request body was read, so start a fresh worker and retry once.
      stopWorker(name);
      try{upstream=await connect(await backend(name,session.home,session.key))}catch{return send(502)}
    }
    workers.get(name).used=Date.now();
    upstream.on('response',r=>{
      const out={...r.headers,'cache-control':workerCacheControl(url.pathname,r)};
      delete out['set-cookie'];
      passOn(req,res,r,out).catch(()=>res.destroy());
    });
    const open=live.get(name)??live.set(name,new Set()).get(name);
    open.add(upstream);
    res.once('close',()=>{open.delete(upstream);upstream.destroy()});
    upstream.on('error',()=>{if(!res.headersSent&&!res.destroyed)send(502);else res.destroy()});
    req.pipe(upstream);
  }catch{if(!res.headersSent)send(500);else res.destroy()}
}
const server=createServer(handle);
// Local only: the media origin is its own loopback port. In production Caddy routes the media host here.
const mediaServer=createServer(handle);
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,listenHost,resolve)});
if(localGoogle){
  // Without NEKO_LOGIN_MASTER, a private per-vault key keeps local account names and vault keys stable.
  const master=loginSettings.NEKO_LOGIN_MASTER||(await secretFile('.vimax/login-master.key')).toString('hex');
  google=googleEntry(loginSite({port:server.address().port}),{...loginSettings,NEKO_LOGIN_MASTER:master},undefined,{dev:devLogin});
}
if(mediaPort!==null)await new Promise(resolve=>mediaServer.listen(mediaPort,listenHost,resolve));
// Devices approved on another origin (the old per-account hosts) cannot be used here; mark them revoked.
await stores.auth.revokeForeignResources(resourceUrl(appOrigin()));
// One line: tests and the container smoke test read the port after the last colon.
console.log((mediaPort!==null?'Studio media: '+mediaOrigin()+' · ':'')+'Studio accounts: http://127.0.0.1:'+server.address().port);
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{
  for(const {child} of workers.values())child.kill();
  mcp.close();
  server.close();server.closeAllConnections();
  mediaServer.close();mediaServer.closeAllConnections();
  db.close();
});
