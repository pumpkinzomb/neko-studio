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
const landing=()=>domain?'https://'+domain:'http://127.0.0.1:'+server.address().port;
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
const publishingGateway=channelGateway({env:{...channelEnv,...process.env}});
await directory('.vimax');await directory(base);
function page(name='',note=''){
  return '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Neko Studio · Accounts</title>'+
  '<style>body{background:#0e1015;color:#f4f6ff;font:15px system-ui;margin:13vh auto;padding:24px;max-width:360px}small,a{color:#99accc}form{display:grid;gap:14px}input,button{font:inherit;padding:13px;border:1px solid #373d4d;border-radius:10px;background:#191c24;color:inherit}button{cursor:pointer;background:#c5d9ff;color:#121522;font-weight:600}button+button{background:none;color:#eee}</style>'+
  '<small>NEKO STUDIO · LOCAL</small><h1>'+(name?'@'+name:'작업 공간 열기')+'</h1><p>'+note+'</p>'+
  (name?'<form method="post" action="/auth/login"><input type="hidden" name="name" autocomplete="username" value="'+name+'"><input type="password" name="password" required minlength="12" maxlength="128" autocomplete="current-password" placeholder="비밀번호 · 12자 이상"><button>로그인</button>'+(domain?'':'<button formaction="/auth/create">새 계정 만들기</button>')+'</form><p><a href="'+landing()+'/">다른 계정</a></p>':
  '<form method="get" action="/"><input name="name" placeholder="계정 이름 · 영문 소문자로 시작" required pattern="[a-z][a-z0-9\\-]{2,29}" maxlength="30"><button>계속</button><small>'+(domain?'등록된 계정으로 로그인하세요.':'처음이라면 다음 화면에서 새 계정을 만드세요. 기존 개인용 자료는 가져오지 않습니다.')+'</small></form>')+'</html>';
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
  sessions.delete(id);clearTimeout(s.timer);
  publishingGateway.clear(s.name,id,![...sessions.values()].some(x=>x.name===s.name));
  for(const r of s.live)r.destroy();
  if(![...sessions.values()].some(x=>x.name===s.name))workers.get(s.name)?.child.kill();
}
async function password(req){
  let raw='';
  for await(const chunk of req){raw+=chunk.toString();if(raw.length>2048)throw Error()}
  return new URLSearchParams(raw).get('password')||'';
}
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','no-referrer');
  const send=(code,text='')=>{res.writeHead(code,{'Content-Type':'text/html;charset=utf-8'});res.end(text)};
  const redirect=location=>{res.writeHead(303,{Location:location});res.end()};
  try{
    const host=req.headers.host, p=server.address().port;
    if(!host||!req.url.startsWith('/')||req.url.startsWith('//'))return send(400);
    if(req.method==='GET'&&req.url==='/healthz'&&host==='127.0.0.1:'+p)return send(200,'ok');
    if(domain&&host!==domain&&!host.endsWith('.'+domain))return send(403);
    const url=new URL(req.url,scheme+'//'+host);
    if(url.host!==host)return send(403);
    if(url.pathname.startsWith('/api/publishing/')&&url.pathname.endsWith('/callback')){
      await publishingGateway.handle(req,res,url);return;
    }
    const name=host.split('.')[0];
    if(domain?host===domain:(host==='127.0.0.1:'+p||host==='localhost:'+p)){
      if(req.method==='GET'&&url.pathname==='/healthz')return send(200,'ok');
      const account=url.searchParams.get('name')||'';
      return valid.test(account)?redirect(scheme+'//'+account+'.'+(domain||'localhost:'+p)+'/'):send(200,page());
    }
    if(!valid.test(name)||host!==name+'.'+(domain||'localhost:'+p)||url.host!==host)return send(403);
    if(req.method!=='GET'&&req.method!=='HEAD'&&req.headers.origin!==url.origin)return send(403);
    const id=req.headers.cookie?.match(new RegExp('(?:^|; *)'+cookieName+'=([0-9a-f]{64})(?:;|$)'))?.[1];
    const session=sessions.get(id);
    const auth=session?.name===name;
    if(req.method==='POST'&&url.pathname==='/auth/logout'){
      if(auth)expire(id);
      res.setHeader('Set-Cookie',cookieName+'=; Max-Age=0'+cookieAttrs);
      return redirect('/');
    }
    if(domain&&url.pathname==='/auth/create')return send(403);
    if(req.method==='POST'&&['/auth/login','/auth/create'].includes(url.pathname)){
      if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))return send(415);
      const pass=await password(req);
      if(pass.length<12||pass.length>128)return send(400,page(name,'비밀번호는 12~128자입니다.'));
      const now=Date.now();
      const recent=(attempts.get(name)||[]).filter(t=>now-t<60000);
      if(recent.length>=6)return send(429,page(name,'잠시 후 다시 시도하세요.'));
      attempts.set(name,[...recent,now]);
      const dir=path.join(base,name), file=path.join(dir,'identity.json');
      const creating=url.pathname==='/auth/create';
      if(creating)await directory(dir);
      const record=creating?{salt:random()}:await readFile(file,'utf8').then(JSON.parse).catch(()=>null);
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
    if(!auth)return url.pathname==='/'?send(200,page(name)):send(401);
    if(url.pathname.startsWith('/api/publishing/')){
      await publishingGateway.handle(req,res,url,session,id);return;
    }
    if((url.pathname.startsWith('/api/agent/')&&url.pathname!=='/api/agent/start')||url.pathname==='/api/messages'||url.pathname==='/api/shot-actions')return send(403);
    const socketPath=await backend(name,session.home,session.key);
    if(!sessions.has(id))return send(401);
    const headers={host};
    for(const k of ['x-neko-billing','origin','content-type','content-length','range','accept','last-event-id'])if(req.headers[k])headers[k]=req.headers[k];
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
server.listen(port,process.env.NEKO_CONTAINER==='1'?'0.0.0.0':'127.0.0.1',()=>console.log('Studio accounts: http://127.0.0.1:'+server.address().port));
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{
  for(const {child} of workers.values())child.kill();
  server.close();server.closeAllConnections();
});
