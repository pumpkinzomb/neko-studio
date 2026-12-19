import {createStudioMcp,accountPaths,isPublicMcpPath} from './studio-mcp.mjs';
import {googleEntry,DEV_ACCOUNT} from './google-entry.mjs';
import {loginSite,devLoginEnabled} from './login-site.mjs';
import {socialLogin} from './social-login.mjs';
import {landingFile,noindex,robotsTxt,sitemapXml} from './site-pages.mjs';
import {persistentQuota} from './publishing/uploadQuota.mjs';
import {channelGateway} from './publishing/gateway.mjs';
import {parseEnv} from 'node:util';
import {homedir} from 'node:os';
import {createServer,request} from 'node:http';
import {randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {fork} from 'node:child_process';
import {lstat,mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const derive=promisify(scrypt);
const random=()=>randomBytes(32).toString('hex');
const valid=/^[a-z][a-z0-9-]{2,29}$/;
const base='.vimax/accounts';
const sessions=new Map(), workers=new Map(), attempts=new Map();
const port=Number(process.env.NEKO_ACCOUNT_PORT||4174);
const domain=process.env.NEKO_DOMAIN||'';
if(domain && (domain.length>253 || !domain.includes('.') || !domain.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))))
  throw Error('NEKO_DOMAIN must be a bare lowercase DNS name');
const scheme=domain?'https:':'http:';
const cookieName=domain?'__Host-neko_session':'neko_session';
const cookieAttrs='; Path=/; HttpOnly; SameSite=Lax'+(domain?'; Secure':'');
const landing=()=>domain?'https://'+domain:'http://localhost:'+server.address().port;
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
const channelEnv={};
try{
  const file=await lstat('channels.env');
  if(!file.isFile() || (file.mode & 0o077)!==0)throw Error('channels.env must be a private regular file (chmod 600)');
  Object.assign(channelEnv,parseEnv(await readFile('channels.env','utf8')));
}catch(e){if(e.code!=='ENOENT')throw e}
const loginEnv={};
const loginFile=process.env.NEKO_LOGIN_FILE||(!domain&&await lstat(localLoginFile).then(()=>localLoginFile,()=>''));
if(loginFile){
  const file=loginFile;
  const info=await lstat(file);
  if(!info.isFile() || (info.mode & 0o077)!==0)throw Error('Login configuration must be private');
  Object.assign(loginEnv,parseEnv(await readFile(file,'utf8')));
}
const loginSettings={...loginEnv,...process.env};
const loginMode=loginSettings.NEKO_LOGIN_MODE||'';
// Local default is the production Google landing; the legacy name/password page needs NEKO_LOGIN_MODE=password.
if(!domain&&!['','google','password'].includes(loginMode))throw Error('NEKO_LOGIN_MODE must be google or password');
const localGoogle=!domain&&loginMode!=='password';
const devLogin=devLoginEnabled({domain,env:loginSettings,listenHost});
let google=domain&&loginMode==='google'?googleEntry(domain,loginSettings):null;
const social=google?null:socialLogin(domain,loginSettings);
const channelSettings={...channelEnv,...process.env,NEKO_ACCOUNT_HOME:process.cwd()};
const publishingGateway=channelGateway({env:channelSettings,quota:persistentQuota(channelSettings)});
await directory('.vimax');await directory(base);
// Account-level MCP connections survive browser logouts and restarts until revoked.
// Signs dynamically registered OAuth client IDs. Private, created once, kept across restarts.
async function clientKey(file='.vimax/mcp-client.key'){
  await writeFile(file,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600}).catch(e=>{if(e.code!=='EEXIST')throw e});
  const info=await lstat(file);
  if(!info.isFile()||(info.mode&0o077)!==0)throw Error('mcp-client.key must be a private regular file');
  const key=Buffer.from((await readFile(file,'utf8')).trim(),'hex');
  if(key.length!==32)throw Error('Invalid '+file);
  return key;
}
const mcp=createStudioMcp({...accountPaths(base),secretKey:await clientKey()});
function page(name='',note='',signup=false){
  const create=signup&&!domain;
  const mode=create?'회원가입':'로그인';
  const terms='<a href="/site/privacy.html" target="_blank" rel="noreferrer">개인정보처리방침</a> · <a href="/site/terms.html" target="_blank" rel="noreferrer">이용약관</a>';
  const entry='<form method="get" action="/"><label>계정 이름<input name="name" placeholder="영문 소문자로 시작 · 3~30자" required pattern="[a-z][a-z0-9\\-]{2,29}" maxlength="30" autocomplete="username"></label><button>로그인</button>'+
    (domain?'':'<button class="secondary" name="signup" value="1">회원가입</button>')+'</form>';
  const account='<form method="post" action="/auth/'+(create?'create':'login')+'"><input type="hidden" name="name" autocomplete="username" value="'+name+'">'+
    '<label>비밀번호<input type="password" name="password" required minlength="12" maxlength="128" autocomplete="'+(create?'new-password':'current-password')+'" placeholder="12~128자"></label>'+
    (create?'<label>비밀번호 확인<input type="password" name="confirm" required minlength="12" maxlength="128" autocomplete="new-password"></label><label><input type="checkbox" name="agree" value="yes" required> '+terms+'에 동의합니다.</label>':'')+
    '<button>'+mode+'</button></form><p>'+(domain?'':'<a href="'+(create?'/':'/?signup=1')+'">'+(create?'로그인':'회원가입')+'</a> · ')+'<a href="'+landing()+'/">다른 계정</a></p>';
  return '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Neko Studio · '+mode+'</title>'+
    '<style>*{box-sizing:border-box}body{background:#0e1015;color:#f4f6ff;font:15px/1.65 system-ui;margin:8vh auto;padding:24px;max-width:460px}small,a{color:#a6c4ef}form{display:grid;gap:16px}input:not([type=checkbox]),button{width:100%;font:inherit;padding:12px;border:1px solid #373d4d;border-radius:10px;background:#191c24;color:inherit}button{cursor:pointer;background:#bfd6ff;color:#121522;font-weight:600}.secondary{background:none;color:#eee}aside{font-size:13px;color:#adb6c7;margin:22px 0}label input{margin-top:5px}</style>'+
    '<small>NEKO STUDIO　/　ACCOUNTS</small><h1>'+(name?mode+' · @'+name:'내 작업 공간')+'</h1>'+(note?'<p role="alert">'+note+'</p>':'')+
    (name?account:social.buttons(terms)+entry)+'<aside>프로젝트와 업로드한 파일은 Studio 서버에 계정별로 저장됩니다. 일부 초안은 이 브라우저에만 남습니다. 개인용 작업은 자동으로 옮겨지지 않습니다.</aside><small><a href="/site/index.html">소개</a> · '+terms+'</small></html>';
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
    NEKO_SOCKET:socket,NEKO_DOMAIN:domain,VIMAX_LOGO_PATH:path.resolve(root,'assets/vimax.png'),PYTHONNOUSERSITE:'1'};
  const child=fork(serverFile,[],{cwd:home,env,execArgv:[],silent:true});
  child.send({vault:key});
  child.stdout.resume();child.stderr.resume();
  const ready=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{child.kill();reject(Error('timeout'))},12000);
    child.once('message',()=>{clearTimeout(timer);resolve(socketPath)});
    child.once('error',reject);
    child.once('exit',()=>{clearTimeout(timer);workers.delete(name);reject(Error('stopped'))});
  });
  workers.set(name,{child,ready});
  return ready;
}
function expire(id){
  const s=sessions.get(id);if(!s)return;
  google?.forget(s.homePointer);
  sessions.delete(id);clearTimeout(s.timer);
  publishingGateway.clear(s.name,id,![...sessions.values()].some(x=>x.name===s.name));
  for(const r of s.live)r.destroy();
  if(![...sessions.values()].some(x=>x.name===s.name))workers.get(s.name)?.child.kill();
}
// Display identity from a verified ID token only. Never used for access decisions.
function displayProfile(profile){
  const text=(v,n)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,n):'';
  return {provider:['google','apple'].includes(profile?.provider)?profile.provider:'social',displayName:text(profile?.name,80),email:text(profile?.email,120)};
}
async function password(req){
  let raw='';
  for await(const chunk of req){raw+=chunk.toString();if(raw.length>2048)throw Error()}
  return new URLSearchParams(raw);
}
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  // same-origin, not no-referrer: under no-referrer browsers send `Origin: null` on form POSTs,
  // which the origin checks below reject (password login, OAuth consent). Cross-origin requests still get no Referer.
  res.setHeader('Referrer-Policy','same-origin');
  const send=(code,text='')=>{res.writeHead(code,{'Content-Type':'text/html;charset=utf-8'});res.end(text)};
  const redirect=location=>{res.writeHead(303,{Location:location});res.end()};
  try{
    const host=req.headers.host, p=server.address().port;
    if(!host||!req.url.startsWith('/')||req.url.startsWith('//'))return send(400);
    if(req.method==='GET'&&req.url==='/healthz'&&host==='127.0.0.1:'+p)return send(200,'ok');
    if(google&&domain&&host==='127.0.0.1:'+p&&req.method==='GET'&&req.url.startsWith('/internal/cert?')){
      const requested=new URL(req.url,'http://'+host).searchParams.get('domain');
      return send(google.allowed(requested)?200:403);
    }
    if(domain&&host!==domain&&!host.endsWith('.'+domain))return send(403);
    const url=new URL(req.url,scheme+'//'+host);
    if(url.host!==host)return send(403);
    const rootHost=domain?host===domain:(host==='127.0.0.1:'+p||host==='localhost:'+p);
    // Per-account hosts, sign-in flows, APIs and MCP never belong in search results.
    if(noindex(rootHost,url))res.setHeader('X-Robots-Tag','noindex, nofollow');
    const sitePage=file=>readFile(new URL('./public/site/'+file,import.meta.url),'utf8');
    const publicText=(type,body,code=200)=>{res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-cache'});res.end(body)};
    if(req.method==='GET'||req.method==='HEAD'){
      if(url.pathname==='/robots.txt')return publicText('text/plain;charset=utf-8',robotsTxt(rootHost));
      if(rootHost&&url.pathname==='/sitemap.xml')return publicText('application/xml;charset=utf-8',sitemapXml());
      const landingName=rootHost&&landingFile(url.pathname);
      if(landingName)return publicText('text/html;charset=utf-8',await sitePage(landingName));
    }
    const siteTypes={'site.js':'text/javascript','motion.js':'text/javascript','studio.css':'text/css','space-grotesk.woff2':'font/woff2','mark.svg':'image/svg+xml','space-grotesk-OFL.txt':'text/plain','favicon.svg':'image/svg+xml','og.png':'image/png'};
    const siteName=url.pathname.slice(6);
    if(req.method==='GET' && url.pathname.startsWith('/site/') && Object.hasOwn(siteTypes,siteName)){
      const file=siteName==='motion.js'?'dist':'public';
      const bytes=await readFile(new URL('./'+file+'/site/'+siteName,import.meta.url));
      res.writeHead(200,{'Content-Type':siteTypes[siteName],'Cache-Control':'no-cache'});
      return res.end(bytes);
    }
    if(req.method==='GET'&&/^\/site\/(index|privacy|terms|data-deletion|contact)\.html$/.test(url.pathname)){
      const file=url.pathname.slice(1);
      const read=dir=>readFile(new URL('./'+dir+'/'+file,import.meta.url),'utf8');
      return send(200,await read('public').catch(()=>read('dist')));
    }
    if(url.pathname.startsWith('/api/publishing/')&&url.pathname.endsWith('/callback')){
      await publishingGateway.handle(req,res,url);return;
    }
    // Google only allows the registered origin (http://localhost:<port>); cookies are per host.
    if(google&&!domain&&host==='127.0.0.1:'+p&&req.method==='GET'&&url.pathname==='/')return redirect(landing()+'/'+url.search);
    if(google&&((rootHost&&url.pathname==='/')||url.pathname.startsWith('/auth/social/')||(rootHost&&url.pathname.startsWith('/auth/dev/')))){
      return await google.handle({req,res,url,send,redirect,login:async(name,key,homePointer,profile)=>{
        // Never open a password account through the credential-free dev sign-in.
        if(profile?.provider==='dev'&&(name!==DEV_ACCOUNT||await lstat(path.join(base,name,'identity.json')).then(()=>true,()=>false)))throw Error('dev account');
        const home=await workspace(name),token=random();
        sessions.set(token,{name,home,key,homePointer,profile:displayProfile(profile),live:new Set(),timer:setTimeout(()=>expire(token),8*3600000).unref()});
        res.setHeader('Set-Cookie',cookieName+'='+token+cookieAttrs+'; Max-Age=28800');
      }});
    }
    if(domain && url.pathname.startsWith('/auth/social/')){
      return await social.handle({req,res,url,send,redirect,login:async(name,key,profile)=>{
        const home=await workspace(name);
        const token=random();
        sessions.set(token,{name,home,key,profile:displayProfile(profile),live:new Set(),timer:setTimeout(()=>expire(token),8*3600000).unref()});
        res.setHeader('Set-Cookie',cookieName+'='+token+cookieAttrs+'; Max-Age=28800');
        return redirect('/');
      }});
    }
    const name=host.split('.')[0];
    if(domain?host===domain:(host==='127.0.0.1:'+p||host==='localhost:'+p)){
      if(req.method==='GET'&&url.pathname==='/healthz')return send(200,'ok');
      if(google)return send(404,await sitePage('404.html'));
      const account=url.searchParams.get('name')||'';
      return valid.test(account)?redirect(scheme+'//'+account+'.'+(domain||'localhost:'+p)+(!domain&&url.searchParams.get('signup')==='1'?'/?signup=1':'/')):send(200,page());
    }
    if(!valid.test(name)||host!==name+'.'+(domain||'localhost:'+p)||url.host!==host)return send(403);
    // MCP, OAuth metadata, token, revoke and registration: never cookie-authenticated, checked before sessions.
    if(isPublicMcpPath(url.pathname))return await mcp.handlePublic(req,res,url,name);
    if(req.method!=='GET'&&req.method!=='HEAD'&&req.headers.origin!==url.origin)return send(403);
    const id=req.headers.cookie?.match(new RegExp('(?:^|; *)'+cookieName+'=([0-9a-f]{64})(?:;|$)'))?.[1];
    const session=sessions.get(id);
    const auth=session?.name===name;
    // Consent needs the signed-in session (and its CSRF token); signed-out visitors get a sign-in prompt.
    if(url.pathname==='/oauth/authorize'){
      return await mcp.authorize(req,res,url,name,auth?session:null);
    }
    if(req.method==='POST'&&url.pathname==='/auth/logout'){
      if(auth)expire(id);
      res.setHeader('Set-Cookie',cookieName+'=; Max-Age=0'+cookieAttrs);
      return redirect(google?landing()+'/':'/');
    }
    if(google&&url.pathname.startsWith('/auth/'))return send(404);
    if(google&&!auth)return req.method==='GET'&&url.pathname==='/'?redirect(landing()+'/'):send(401);
    if(domain&&url.pathname==='/auth/create')return send(403);
    if(req.method==='POST'&&['/auth/login','/auth/create'].includes(url.pathname)){
      if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))return send(415);
      const creating=url.pathname==='/auth/create';
      const form=await password(req);
      const pass=form.get('password')||'';
      if(creating&&form.get('agree')!=='yes')return send(400,page(name,'가입하려면 약관을 확인해 주세요.',true));
      if(creating&&form.get('confirm')!==pass)return send(400,page(name,'비밀번호가 일치하지 않습니다.',true));
      if(pass.length<12||pass.length>128)return send(400,page(name,'비밀번호는 12~128자입니다.',creating));
      const now=Date.now();
      const recent=(attempts.get(name)||[]).filter(t=>now-t<60000);
      if(recent.length>=6)return send(429,page(name,'잠시 후 다시 시도하세요.'));
      attempts.set(name,[...recent,now]);
      const dir=path.join(base,name), file=path.join(dir,'identity.json');

      if(creating)await directory(dir);
      const record=creating?{salt:random(),acceptedAt:new Date().toISOString(),policyVersion:'studio-draft-1'}:await readFile(file,'utf8').then(JSON.parse).catch(()=>null);
      const hash=await derive(pass,record?.salt||random(),64,{N:32768,r:8,p:1,maxmem:64*1024*1024});
      if(creating){
        try{await writeFile(file,JSON.stringify({...record,hash:hash.subarray(0,32).toString('hex')}),{flag:'wx',mode:0o600})}
        catch{return send(409,page(name,'이 이름으로 계정을 만들 수 없습니다.'))}
      }else if(!record||!timingSafeEqual(hash.subarray(0,32),Buffer.from(record.hash,'hex')))return send(401,page(name,'계정 또는 비밀번호를 확인하세요.'));
      const home=await workspace(name);
      attempts.delete(name);
      const token=random();
      sessions.set(token,{name,home,key:hash.subarray(32).toString("hex"),live:new Set(),timer:setTimeout(()=>expire(token),8*3600000).unref()});
      if(auth)expire(id);
      res.setHeader('Set-Cookie',cookieName+'='+token+cookieAttrs+'; Max-Age=28800');
      return redirect('/');
    }
    if(!auth)return url.pathname==='/'?send(200,page(name,'',url.searchParams.get('signup')==='1')):send(401);
    if(url.pathname.startsWith('/api/publishing/')){
      await publishingGateway.handle(req,res,url,session,id);return;
    }
    if(url.pathname==='/api/mcp-connections')return await mcp.manage(req,res,url,name);
    if(url.pathname==='/api/account'&&req.method==='GET'){
      res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});
      return res.end(JSON.stringify({name,...(session.profile??{provider:'password'})}));
    }
    if((url.pathname.startsWith('/api/agent/')&&url.pathname!=='/api/agent/start')||url.pathname==='/api/messages'||url.pathname==='/api/shot-actions')return send(403);
    const socketPath=await backend(name,session.home,session.key);
    if(!sessions.has(id))return send(401);
    const headers={host};
    for(const k of ['x-neko-billing','x-neko-project','origin','content-type','content-length','range','accept','last-event-id'])if(req.headers[k])headers[k]=req.headers[k];
    const upstream=request({socketPath,path:url.pathname+url.search,method:req.method,headers,agent:false},r=>{
      const out={...r.headers,'cache-control':'no-store'};
      delete out['set-cookie'];
      if(url.pathname==='/api/artifact')out['content-security-policy']="sandbox; default-src 'none'";
      res.writeHead(r.statusCode,out);r.pipe(res);
    });
    session.live.add(upstream);
    res.once('close',()=>{session.live.delete(upstream);upstream.destroy()});
    upstream.on('error',()=>{if(!res.headersSent&&!res.destroyed)send(502);else res.destroy()});
    req.pipe(upstream);
  }catch{if(!res.headersSent)send(500);else res.destroy()}
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,listenHost,resolve)});
if(localGoogle){
  // Without NEKO_LOGIN_MASTER, a private per-vault key keeps local account names and vault keys stable.
  const master=loginSettings.NEKO_LOGIN_MASTER||(await clientKey('.vimax/login-master.key')).toString('hex');
  google=googleEntry(loginSite({port:server.address().port}),{...loginSettings,NEKO_LOGIN_MASTER:master},undefined,{dev:devLogin});
}
console.log('Studio accounts: http://127.0.0.1:'+server.address().port);
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{
  for(const {child} of workers.values())child.kill();
  mcp.close();
  server.close();server.closeAllConnections();
});
