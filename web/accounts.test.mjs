import {it,expect} from 'vitest';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {request} from 'node:http';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

it('separates accounts, provider settings, media, edits and project access via HTTP',async()=>{
  const cwd=await mkdtemp(path.join(tmpdir(),'studio-account-'));
  const child=spawn(process.execPath,[fileURLToPath(new URL('./accounts.mjs',import.meta.url))],{
    cwd,env:{NEKO_ACCOUNT_HOME:cwd,NEKO_LOGIN_MODE:'password',PATH:process.env.PATH,NEKO_ACCOUNT_PORT:'0',VIMAX_PYTHON_CMD:process.env.VIMAX_PYTHON_CMD||'python3',VIMAX_API_KEY:'not-for-accounts'},stdio:['ignore','pipe','inherit']});
  try{
    const port=Number(String((await once(child.stdout,'data'))[0]).trim().split(':').at(-1));
    const call=(who,route,cookie='',method='GET',payload='',origin=who)=>new Promise((resolve,reject)=>{
      const host=who+'.localhost:'+port;
      const req=request({hostname:'127.0.0.1',port,method,path:route,headers:{host,cookie,origin:'http://'+origin+'.localhost:'+port,
        'content-type':route.startsWith('/auth/')?'application/x-www-form-urlencoded':'application/json'}},res=>{
        let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,text,robots:res.headers['x-robots-tag'],cookie:res.headers['set-cookie']?.[0].split(';')[0],json:()=>JSON.parse(text)}));
      });req.on('error',reject);req.end(typeof payload==='string'?payload:JSON.stringify(payload));
    });
    expect((await call('127.0.0.1','/healthz')).status).toBe(403);
    expect((await fetch('http://127.0.0.1:'+port+'/healthz')).status).toBe(200);
    for(const signup of [false,true]){
      const res=await fetch('http://127.0.0.1:'+port+'/?name=alice'+(signup?'&signup=1':''),{redirect:'manual'});
      expect(res.headers.get('location')).toBe('http://alice.localhost:'+port+'/'+(signup?'?signup=1':''));
    }
    // Search engines: only the root host is indexable; account hosts are disallowed and send noindex.
    const root='http://127.0.0.1:'+port;
    const robots=await fetch(root+'/robots.txt');
    expect(await robots.text()).toContain('Sitemap: https://studio.nekochat.xyz/sitemap.xml');
    expect(robots.headers.get('x-robots-tag')).toBe(null);
    expect(await (await fetch(root+'/sitemap.xml')).text()).toContain('<loc>https://studio.nekochat.xyz/shorts-editor</loc>');
    const landing=await fetch(root+'/en/shorts-editor');
    expect(landing.status).toBe(200);
    expect(landing.headers.get('x-robots-tag')).toBe(null);
    expect(await landing.text()).toContain('<link rel="canonical" href="https://studio.nekochat.xyz/en/shorts-editor">');
    expect((await fetch(root+'/?error=login')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect((await call('alice','/robots.txt')).text).toBe('User-agent: *\nDisallow: /\n');
    for(const route of ['/','/site/privacy.html','/shorts-editor','/mcp'])expect((await call('alice',route)).robots).toBe('noindex, nofollow');
    for(const slug of ['index','privacy','terms','data-deletion','contact']){
      const page=await call('alice','/site/'+slug+'.html');
      expect(page.status).toBe(200);
      expect(page.text).toContain('mailto:zombcat@nekochat.xyz');
      if(slug==='privacy')expect(page.text).toContain('박태원');
    }
    const signup=()=>{const value=randomUUID();return new URLSearchParams({password:value,confirm:value,agree:'yes'}).toString()};
    const pass=signup();
    expect((await call('alice','/?signup=1')).text).toContain('name="confirm"');
    expect((await call('alice','/auth/create','','POST','password='+randomUUID())).status).toBe(400);
    expect((await call('alice','/auth/create','','POST',pass.replace('confirm=','confirm=x'))).status).toBe(400);
    const a=(await call('alice','/auth/create','','POST',pass)).cookie;
    const b=(await call('bobby','/auth/create','','POST',signup())).cookie;
    expect(a).toBeTruthy();expect(b).toBeTruthy();
    expect((await call('alice','/api/director/usage',b)).status).toBe(401);
    expect((await call('alice','/api/director/usage',a)).json()).toEqual({rows:[]});
    expect((await call('alice','/api/config')).status).toBe(401);
    expect((await call('alice','/api/config',b)).status).toBe(401);
    const A=(...args)=>call('alice',args[0],a,...args.slice(1));
    const B=(...args)=>call('bobby',args[0],b,...args.slice(1));
    expect((await call('alice','/api/publishing/status',b)).status).toBe(401);
    expect(Object.keys((await A('/api/publishing/status')).json().channels).sort()).toEqual(['instagram','tiktok','youtube']);
    expect((await B('/api/model-check','POST',{role:'llm'})).json()).toEqual({status:'missing'});
    expect((await B('/api/model-check','POST',{role:'invalid'})).status).toBe(400);
    expect((await call('alice','/api/model-check',a,'POST',{role:'llm'},'bobby')).status).toBe(403);
    const marker=randomUUID();
    const config=await A('/api/config','PUT',{sections:{llm:{api_key:marker,model:'account-a'}}});
    expect(config.status).toBe(200);expect(config.text).not.toContain(marker);
    expect((await A('/api/config')).json().sections.llm.has_api_key).toBe(true);
    expect((await B('/api/config')).json().sections.llm.has_api_key).toBe(false);
    expect((await B('/api/config','PUT',{},'alice')).status).toBe(403);
    const enc=await readFile(path.join(cwd,'.vimax/accounts/alice/work/configs/providers.enc'),'utf8');
    expect(enc).not.toContain(marker);
    expect((await A('/api/director','POST',{billing:'credits'})).status).toBe(409);
    expect((await B('/api/director')).json().configured).toBe(false);
    const created=await A('/api/agent/start','POST',{projectName:'Test film',newSession:true});
    expect(created.status,created.text).toBe(200);
    const id=created.json().sessionId;
    expect((await A('/api/sessions')).text).toContain(id);
    expect((await B('/api/sessions')).json().sessions).toEqual([]);
    const file='/api/artifact?session='+id+'&path=uploads/demo.txt';
    expect((await A('/api/uploads?session='+id+'&name=demo.txt','POST','only A')).status).toBeLessThan(300);
    expect((await A(file)).text).toBe('only A');
    expect((await B(file)).status).toBe(404);
    expect((await B('/api/sessions?session='+id,'DELETE')).status).toBe(404);
    const fields=Object.fromEntries(['captions','transitions','look','links','music','offset','review','layout'].map(k=>[k,null]));
    const item={session:id,revision:0,data:{version:1,heading:'Studio timeline',clips:[{id:'x',path:'local/abc.mp4',startMs:0,durationMs:2000,cues:[]}]}};
    const route='/api/studio-timeline';
    expect((await A(route,'PUT',item)).json().revision).toBe(1);
    expect((await A(route+'?session='+id)).json().data).toEqual(item.data);
    expect((await A(route+'?session='+id+'&versionOnly=1')).json()).toEqual({revision:1});
    expect((await B(route+'?session='+id)).status).toBe(404);
    expect((await A(route,'PUT',item)).status).toBe(409);
    expect((await A(route,'PUT',{...item,revision:1,data:{...item.data,url:'blob:private'}})).status).toBe(400);
    const snapshot={session:id,revision:0,data:{work:'work',fields}};
    expect((await A('/api/studio-edits','PUT',snapshot)).status).toBe(200);
    expect((await B('/api/studio-edits','PUT',snapshot)).status).toBe(404);
    expect((await A('/api/studio-edits','PUT',snapshot)).status).toBe(409);
    expect((await A('/auth/logout','POST')).status).toBe(303);
    expect((await A('/api/config')).status).toBe(401);
    expect((await call('alice','/auth/login','','POST','password='+randomUUID())).status).toBe(401);
    const fresh=(await call('alice','/auth/login','','POST',pass)).cookie;
    expect((await call('alice','/api/sessions',fresh)).text).toContain(id);
    expect((await call('alice','/api/config',fresh)).json().sections.llm.model).toBe('account-a');
    expect((await call('alice','/api/director',fresh)).json().configured).toBe(true);
    expect((await call('alice','/api/config',fresh,'PUT',{sections:{llm:{remove_key:'yes'}}})).json().sections.llm.has_api_key).toBe(false);
    expect((await call('alice','/api/director',fresh)).json().configured).toBe(false);
  }finally{
    if(child.exitCode===null){const end=once(child,'exit');child.kill();await end}
    await rm(cwd,{recursive:true,force:true});
  }
},30000);

it('keeps account MCP connections across logout and process restart until revoked',async()=>{
  const cwd=await mkdtemp(path.join(tmpdir(),'studio-account-mcp-'));
  // Restart on the same port: tokens are bound to the account's exact /mcp URL.
  const start=async(fixed='0')=>{
    const child=spawn(process.execPath,[fileURLToPath(new URL('./accounts.mjs',import.meta.url))],{
      cwd,env:{NEKO_ACCOUNT_HOME:cwd,NEKO_LOGIN_MODE:'password',PATH:process.env.PATH,NEKO_ACCOUNT_PORT:String(fixed)},stdio:['ignore','pipe','inherit']});
    const port=Number(String((await once(child.stdout,'data'))[0]).trim().split(':').at(-1));
    return {child,port};
  };
  const stop=async child=>{if(child.exitCode===null){const end=once(child,'exit');child.kill();await end}};
  let server=await start();
  const call=(route,{cookie='',method='GET',body='',type='application/json',auth,origin=true}={})=>new Promise((resolve,reject)=>{
    const host='alice.localhost:'+server.port;
    const headers={host,cookie,'content-type':type,...(origin?{origin:'http://'+host}:{}),...(auth?{authorization:'Bearer '+auth}:{})};
    const req=request({hostname:'127.0.0.1',port:server.port,method,path:route,headers},res=>{
      let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,text,cookie:res.headers['set-cookie']?.[0].split(';')[0],json:()=>JSON.parse(text)}));
    });req.on('error',reject);req.end(typeof body==='string'?body:JSON.stringify(body));
  });
  const rpc=(id,method,params)=>({jsonrpc:'2.0',id,method,...(params?{params}:{})});
  try{
    const value=randomUUID();
    const cookie=(await call('/auth/create',{method:'POST',type:'application/x-www-form-urlencoded',body:new URLSearchParams({password:value,confirm:value,agree:'yes'}).toString()})).cookie;
    expect(cookie).toBeTruthy();
    const work=path.join(cwd,'.vimax/accounts/alice/work');
    await writeFile(path.join(work,'.vimax/sessions.json'),JSON.stringify({sessions:{p1:{session_id:'p1',project_name:'One'}}}));
    expect((await call('/api/mcp-connections')).status).toBe(401);
    expect((await call('/api/account')).status).toBe(401);
    expect((await call('/api/account',{cookie})).json()).toEqual({name:'alice',provider:'password'});
    expect((await call('/api/mcp-connections',{cookie,method:'POST',body:{name:'x',scopes:['read']},origin:false})).status).toBe(403);
    const issued=await call('/api/mcp-connections',{cookie,method:'POST',body:{name:'Claude Desktop',scopes:['read','edit']}});
    expect(issued.status).toBe(201);
    const {access_token:token,refresh_token:refreshToken,endpoint}=issued.json();
    const registered=await call('/oauth/register',{method:'POST',origin:false,body:{client_name:'Codex',redirect_uris:['http://127.0.0.1:9999/cb']}});
    expect(registered.status).toBe(201);
    const clientId=registered.json().client_id;
    expect((await call('/.well-known/oauth-protected-resource/mcp',{origin:false})).json().resource).toBe(endpoint);
    expect((await call('/.well-known/oauth-authorization-server',{origin:false})).json().issuer).toBe('http://alice.localhost:'+server.port);
    expect(endpoint).toBe('http://alice.localhost:'+server.port+'/mcp');
    // A browser session is not an MCP credential.
    expect((await call('/mcp',{cookie,method:'POST',body:rpc(1,'initialize')})).status).toBe(401);
    expect((await call('/mcp',{method:'POST',auth:token,body:rpc(1,'initialize')})).json().result.serverInfo.name).toBe('neko-studio');
    expect((await call('/auth/logout',{cookie,method:'POST'})).status).toBe(303);
    await stop(server.child);
    server=await start(server.port);
    const listed=await call('/mcp',{method:'POST',auth:token,body:rpc(2,'tools/call',{name:'projects_list',arguments:{}}),origin:false});
    expect(JSON.parse(listed.json().result.content[0].text).projects).toEqual([expect.objectContaining({id:'p1',name:'One',revision:0})]);
    expect((await readFile(path.join(cwd,'.vimax/accounts/alice/mcp-auth.sqlite3'))).includes(Buffer.from(token))).toBe(false);
    // Refresh tokens and registered client IDs survive the restart (the signing key is persisted).
    const refreshed=await call('/oauth/token',{method:'POST',origin:false,type:'application/x-www-form-urlencoded',
      body:new URLSearchParams({grant_type:'refresh_token',refresh_token:refreshToken,client_id:'manual'}).toString()});
    expect(refreshed.status).toBe(200);
    const authorizeUrl='/oauth/authorize?'+new URLSearchParams({response_type:'code',client_id:clientId,redirect_uri:'http://127.0.0.1:9999/cb',
      code_challenge:'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',code_challenge_method:'S256',state:'s'});
    expect((await call(authorizeUrl,{origin:false})).text).toContain('먼저 로그인하세요');
    const fresh=(await call('/auth/login',{method:'POST',type:'application/x-www-form-urlencoded',body:new URLSearchParams({password:value}).toString()})).cookie;
    expect((await call(authorizeUrl,{cookie:fresh,origin:false})).text).toContain('name="csrf"');
    const [connection]=(await call('/api/mcp-connections',{cookie:fresh})).json().devices;
    expect(connection).toMatchObject({clientName:'Claude Desktop',source:'manual',scopes:['read','edit'],revokedAt:null});
    expect((await call('/api/mcp-connections?id='+connection.id,{cookie:fresh,method:'DELETE'})).status).toBe(200);
    expect((await call('/mcp',{method:'POST',auth:token,body:rpc(3,'tools/list')})).status).toBe(401);
    expect((await call('/mcp',{method:'POST',auth:refreshed.json().access_token,body:rpc(3,'tools/list')})).status).toBe(401);
  }finally{
    await stop(server.child);
    await rm(cwd,{recursive:true,force:true});
  }
},30000);

const accountsFile=fileURLToPath(new URL('./accounts.mjs',import.meta.url));
it('local default is the Google landing on localhost, with the guarded dev sign-in',async()=>{
  const cwd=await mkdtemp(path.join(tmpdir(),'studio-account-google-'));
  const loginFile=path.join(cwd,'login.env');
  await writeFile(loginFile,'NEKO_GOOGLE_CLIENT_ID=test.apps.googleusercontent.com\nNEKO_LOGIN_EMAILS=user@nekochat.xyz\n',{mode:0o600});
  const child=spawn(process.execPath,[accountsFile],{cwd,env:{NEKO_ACCOUNT_HOME:cwd,PATH:process.env.PATH,NEKO_ACCOUNT_PORT:'0',NEKO_LOGIN_FILE:loginFile,NEKO_DEV_LOGIN:'1'},stdio:['ignore','pipe','inherit']});
  try{
    const port=Number(String((await once(child.stdout,'data'))[0]).trim().split(':').at(-1));
    const root='localhost:'+port;
    const call=(host,route,{method='GET',body='',cookie='',origin='http://'+root}={})=>new Promise((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port,method,path:route,headers:{host,cookie,origin,'content-type':'application/x-www-form-urlencoded'}},res=>{
        let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,text,headers:res.headers}));
      });req.on('error',reject);req.end(body);
    });
    // 127.0.0.1 is not the registered Google origin: send browsers to localhost.
    expect((await call('127.0.0.1:'+port,'/?error=login')).headers.location).toBe('http://'+root+'/?error=login');
    const page=await call(root,'/');
    expect(page.status).toBe(200);
    expect(page.text).toContain('<body class="login">');
    expect(page.text).toContain('data-login_uri="http://'+root+'/auth/social/google/callback"');
    expect(page.text).toContain('action="/auth/dev/start"');
    expect(page.text).not.toMatch(/NEKO STUDIO|계정 이름|type="password"/);
    expect(page.headers['set-cookie'][0]).toMatch(/^studio_nonce=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600$/);
    expect(page.headers['content-security-policy']).toContain('frame-src https://accounts.google.com/gsi/');
    expect((await call('alice.'+root,'/')).headers.location).toBe('http://'+root+'/');
    expect((await call('alice.'+root,'/auth/create',{method:'POST',body:'password=x',origin:'http://alice.'+root})).status).toBe(404);
    expect((await call(root,'/auth/dev/start',{method:'POST',origin:'http://evil.test'})).status).toBe(403);
    const opened=await call(root,'/auth/dev/start',{method:'POST'});
    const finish=new URL(opened.text.match(/action="([^"]+)"/)[1]);
    expect(finish.host).toBe('dev-local.'+root);
    const done=await call(finish.host,finish.pathname,{method:'POST',body:'ticket='+opened.text.match(/name="ticket" value="([^"]+)"/)[1]});
    expect(done.status).toBe(303);
    const session=done.headers['set-cookie'][0];
    expect(session).toMatch(/^neko_session=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=28800$/);
    const account=await call(finish.host,'/api/account',{cookie:session.split(';')[0]});
    expect(JSON.parse(account.text)).toMatchObject({name:'dev-local',displayName:'Dev (local)'});
  }finally{
    if(child.exitCode===null){const end=once(child,'exit');child.kill();await end}
    await rm(cwd,{recursive:true,force:true});
  }
},30000);

it('refuses to start the dev sign-in with NEKO_DOMAIN or a non-loopback listener',async()=>{
  const cwd=await mkdtemp(path.join(tmpdir(),'studio-account-dev-'));
  try{
    for(const extra of [{NEKO_DOMAIN:'studio.example.test'},{NEKO_CONTAINER:'1'}]){
      const child=spawn(process.execPath,[accountsFile],{cwd,env:{NEKO_ACCOUNT_HOME:cwd,PATH:process.env.PATH,NEKO_ACCOUNT_PORT:'0',NEKO_DEV_LOGIN:'1',...extra},stdio:['ignore','pipe','pipe']});
      let err='',out='';child.stderr.on('data',c=>err+=c);child.stdout.on('data',c=>out+=c);
      const [code]=await once(child,'exit');
      expect(code).not.toBe(0);
      expect(out).toBe('');
      expect(err).toMatch(/NEKO_DEV_LOGIN/);
    }
  }finally{await rm(cwd,{recursive:true,force:true})}
},30000);
