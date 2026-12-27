import {it as test,expect,afterEach} from 'vitest';
import {freshDatabase,testDatabaseUrl} from './test/pg.mjs';
import {editDigest} from './edit-review.mjs';
import {factLine} from './edit-facts.mjs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {request} from 'node:http';
import {mkdir,mkdtemp,rm,readFile,writeFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {createSessionStore} from './session-store.mjs';

const it=test.skipIf(!testDatabaseUrl);
const cleanup=[];
afterEach(async()=>{for(const fn of cleanup.splice(0).reverse())await fn()});
async function database(){const pg=await freshDatabase({migrated:false});cleanup.push(()=>pg.drop());return pg}

it('separates accounts, provider settings, media, edits and project access via HTTP',async()=>{
  const cwd=await mkdtemp(path.join(tmpdir(),'studio-account-'));
  const pg=await database();
  // Isolated fixture: test the actual account server up to, but not through, provider login.
  await writeFile(path.join(cwd,'channels.env'),[
    'VIMAX_YOUTUBE_CLIENT_ID=fixture.apps.googleusercontent.com','VIMAX_YOUTUBE_CLIENT_SECRET=fixture-private',
    'VIMAX_YOUTUBE_REDIRECT_URI=http://localhost:4174/api/publishing/youtube/callback',
    'NEKO_META_APP_ID=123','NEKO_META_CONFIG_ID=456','NEKO_META_APP_SECRET=fixture-private',
    'NEKO_INSTAGRAM_REDIRECT_URI=https://studio.example.org/api/publishing/instagram/callback',
    'VIMAX_TIKTOK_CLIENT_KEY=fixture','VIMAX_TIKTOK_CLIENT_SECRET=fixture-private',
    'VIMAX_TIKTOK_REDIRECT_URI=https://studio.example.org/api/publishing/tiktok/callback',
  ].join('\n'),{mode:0o600});
  const child=spawn(process.execPath,[fileURLToPath(new URL('./accounts.mjs',import.meta.url))],{
    cwd,env:{NEKO_ACCOUNT_HOME:cwd,NEKO_DATABASE_URL:pg.url,NEKO_LOGIN_MODE:'password',PATH:process.env.PATH,NEKO_ACCOUNT_PORT:'0',NEKO_MEDIA_PORT:'0',VIMAX_PYTHON_CMD:process.env.VIMAX_PYTHON_CMD||'python3',VIMAX_API_KEY:'not-for-accounts'},stdio:['ignore','pipe','inherit']});
  try{
    const line=String((await once(child.stdout,'data'))[0]).trim();
    const port=Number(line.split(':').at(-1));
    const app='localhost:'+port, origin='http://'+app;
    // Every account uses the same origin; only the session cookie tells them apart.
    const call=(who,route,cookie='',method='GET',payload='',from=origin,host=app)=>new Promise((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port,method,path:route,headers:{host,cookie,origin:from,
        'content-type':route.startsWith('/auth/')?'application/x-www-form-urlencoded':'application/json'}},res=>{
        let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,text,headers:res.headers,robots:res.headers['x-robots-tag'],location:res.headers.location,cookie:res.headers['set-cookie']?.[0].split(';')[0],json:()=>JSON.parse(text)}));
      });req.on('error',reject);req.end(typeof payload==='string'?payload:JSON.stringify(payload));
    });
    expect((await fetch('http://127.0.0.1:'+port+'/healthz')).status).toBe(200);
    // 127.0.0.1 pages move to localhost; the old per-account hosts move to the single origin and are never indexed.
    expect((await fetch('http://127.0.0.1:'+port+'/?x=1',{redirect:'manual'})).headers.get('location')).toBe(origin+'/?x=1');
    const old=await call('alice','/projects/p1?x=1','', 'GET','',origin,'alice.localhost:'+port);
    expect([old.status,old.location,old.headers['x-robots-tag']]).toEqual([301,origin+'/projects/p1?x=1','noindex, nofollow']);
    expect((await call('alice','/','','GET','',origin,'evil.example')).status).toBe(403);
    // Search engines: only the marketing pages are indexable; everything else sends noindex.
    for(const route of ['/','/guides','/site/og.png','/site/contact.html','/site/favicon.svg']){
      const head=await call('alice',route,'','HEAD');
      expect([head.status,head.text,head.robots],route).toEqual([200,'',undefined]);
    }
    // Every picture the pages ask for is served: a new one once shipped as a broken image.
    const asked=new Set();
    for(const page of ['/','/ai-video-editor','/guides'])for(const [,name] of (await call('alice',page)).text.matchAll(/["=]\/site\/([\w.-]+\.(?:webp|png|svg))/g))asked.add(name);
    expect(asked.size).toBeGreaterThan(8);
    for(const name of asked)expect((await call('alice','/site/'+name,'','HEAD')).status,name).toBe(200);
    const slash=await call('alice','/guides/?utm_source=test');
    expect([slash.status,slash.location]).toEqual([301,'/guides?utm_source=test']);
    const robots=await call('alice','/robots.txt');
    expect(robots.text).toContain('Sitemap: https://nekostudio.app/sitemap.xml');
    expect(robots.robots).toBe(undefined);
    expect((await call('alice','/sitemap.xml')).text).toContain('<loc>https://nekostudio.app/shorts-editor</loc>');
    const landing=await call('alice','/en/shorts-editor');
    expect([landing.status,landing.robots]).toEqual([200,undefined]);
    expect(landing.text).toContain('<link rel="canonical" href="https://nekostudio.app/en/shorts-editor">');
    const guide=await call('alice','/guides/claude-video-editing');
    expect([guide.status,guide.robots,guide.headers['content-type']]).toEqual([200,undefined,'text/html;charset=utf-8']);
    expect(guide.text).toContain('<link rel="canonical" href="https://nekostudio.app/guides/claude-video-editing">');
    const llms=await call('alice','/llms.txt');
    expect([llms.status,llms.robots,llms.headers['content-type']]).toEqual([200,undefined,'text/plain;charset=utf-8']);
    expect(llms.text).toContain('(https://nekostudio.app/guides/claude-video-editing):');
    // No NEKO_INDEXNOW_KEY here: no key file route.
    expect((await call('alice','/3f9a6c2e8b7d4e1fa0c5.txt')).status).toBe(404);
    for(const route of ['/?error=login','/mcp','/api/account','/oauth/authorize'])expect((await call('alice',route)).robots).toBe('noindex, nofollow');
    const missing=await call('alice','/no-such-page');
    expect([missing.status,missing.robots]).toEqual([404,'noindex, nofollow']);
    for(const slug of ['index','privacy','terms','data-deletion','contact']){
      const page=await call('alice','/site/'+slug+'.html');
      expect(page.status).toBe(200);
      expect(page.text).toContain('mailto:zombcat@nekochat.xyz');
      if(slug==='privacy')expect(page.text).toContain('박태원');
    }
    const signup=name=>{const value=randomUUID();return new URLSearchParams({name,password:value,confirm:value,agree:'yes'}).toString()};
    const pass=signup('alice');
    expect((await call('alice','/?signup=1')).text).toContain('name="confirm"');
    expect((await call('alice','/auth/create','','POST','name=alice&password='+randomUUID())).status).toBe(400);
    expect((await call('alice','/auth/create','','POST',pass.replace('confirm=','confirm=x'))).status).toBe(400);
    const a=(await call('alice','/auth/create','','POST',pass)).cookie;
    const b=(await call('bobby','/auth/create','','POST',signup('bobby'))).cookie;
    expect(a).toBeTruthy();expect(b).toBeTruthy();
    expect((await call('alice','/api/director/usage',a)).json()).toEqual({rows:[]});
    expect((await call('alice','/api/config')).status).toBe(401);
    const A=(...args)=>call('alice',args[0],a,...args.slice(1));
    const B=(...args)=>call('bobby',args[0],b,...args.slice(1));
    const channelResponse=await A('/api/publishing/status');
    expect(channelResponse.text).not.toContain('fixture-private');
    const {channels}=channelResponse.json();
    expect(Object.keys(channels).sort()).toEqual(['instagram','tiktok','youtube']);
    for(const channel of Object.keys(channels)){
      expect(channels[channel]).toMatchObject({available:true,connected:false});
      const login=await A('/api/publishing/connect','POST',{channel,analytics:true});
      expect(login.status).toBe(200);
      expect(login.text).not.toContain('fixture-private');
      const dest=new URL(login.json().authorizeUrl);
      expect(dest.hostname).toBe({instagram:'www.facebook.com',youtube:'accounts.google.com',tiktok:'www.tiktok.com'}[channel]);
      expect(new URL(dest.searchParams.get('redirect_uri')).pathname).toBe('/api/publishing/'+channel+'/callback');
      expect(dest.searchParams.get('state')).toBeTruthy();
      if(channel==='youtube')expect(dest.searchParams.get('scope')).toContain('yt-analytics.readonly');
      if(channel==='tiktok')expect(dest.searchParams.get('scope')).toContain('video.list');
      expect((await B('/api/publishing/status')).json().channels[channel].connected).toBe(false);
    }
    expect((await B('/api/model-check','POST',{role:'llm'})).json()).toEqual({status:'missing'});
    expect((await B('/api/model-check','POST',{role:'invalid'})).status).toBe(400);
    expect((await call('alice','/api/model-check',a,'POST',{role:'llm'},'http://evil.localhost:'+port)).status).toBe(403);
    const marker=randomUUID();
    const config=await A('/api/config','PUT',{sections:{llm:{api_key:marker,model:'account-a'}}});
    expect(config.status).toBe(200);expect(config.text).not.toContain(marker);
    expect((await A('/api/config')).json().sections.llm.has_api_key).toBe(true);
    expect((await B('/api/config')).json().sections.llm.has_api_key).toBe(false);
    expect((await B('/api/config','PUT',{},'http://127.0.0.1:'+port)).status).toBe(403);
    const enc=await readFile(path.join(cwd,'.vimax/accounts/alice/work/configs/providers.enc'),'utf8');
    expect(enc).not.toContain(marker);
    expect((await A('/api/director','POST',{billing:'credits'})).status).toBe(409);
    expect((await B('/api/director')).json().configured).toBe(false);
    const otherMarker=randomUUID();
    const start=(await B('/api/config')).json();
    const create={connectionRevision:start.connectionRevision,connectionEdit:{action:'add',name:'Studio B',
      base_url:'https://openrouter.ai/api/v1',api_key:otherMarker,roles:['llm','image','video']}};
    const newConfig=await B('/api/config','PUT',create);
    expect(newConfig.status).toBe(200);
    expect(newConfig.text).not.toContain(otherMarker);
    expect((await B('/api/config','PUT',create)).json().code).toBe('stale_config');
    const {connectionRevision,connections}=newConfig.json();
    const choice={connectionId:connections[0].id,model:'test-default'};
    const assigned=await B('/api/config','PUT',{connectionRevision,defaults:{image:choice}});
    expect(assigned.json().sections.image.has_api_key).toBe(true);
    expect((await A('/api/config')).text).not.toContain(choice.connectionId);
    expect((await readFile(path.join(cwd,'.vimax/accounts/bobby/work/configs/providers.enc'),'utf8'))).not.toContain(otherMarker);
    const removed=await B('/api/config','PUT',{connectionRevision:assigned.json().connectionRevision,
      connectionEdit:{action:'remove',id:choice.connectionId,clearDefaults:true}});
    expect(removed.json().connections).toEqual([]);
    expect(removed.json().sections.image.has_api_key).toBe(false);
    // A worker that was ready but can no longer be reached (crashed, socket gone) is replaced
    // on the next request instead of answering 502, and the old worker's late exit keeps the new one.
    const aliceWork=path.join(cwd,'.vimax/accounts/alice/work');
    const sockets=async()=>(await readdir(aliceWork)).filter(f=>/^studio-.*\.sock$/.test(f));
    const [first]=await sockets();
    await rm(path.join(aliceWork,first));
    expect((await A('/api/director','POST',{billing:'credits'})).status).toBe(409);
    expect((await A('/api/config')).json().sections.llm.has_api_key).toBe(true);
    await new Promise(r=>setTimeout(r,300));
    expect((await A('/api/director')).status).toBe(200);
    expect((await sockets()).length).toBe(1);
    const created=await A('/api/agent/start','POST',{projectName:'Test film',videoType:'film',newSession:true});
    expect(created.status,created.text).toBe(200);
    const id=created.json().sessionId;
    expect((await A('/api/sessions')).text).toContain(id);
    expect((await B('/api/sessions')).json().sessions).toEqual([]);
    const sk='/api/pd-skills?scope=project&session='+id;
    expect((await B(sk)).status).toBe(404);
    const skillChange={key:'sound',action:'patch',revision:0,patch:{enabled:false}};
    expect((await A(sk,'POST',skillChange,'https://other.example')).status).toBe(403);
    expect((await A(sk,'POST',skillChange)).json()).toMatchObject({revision:1});
    expect((await A(sk)).json().skills.find(s=>s.id==='sound').enabled).toBe(false);
    expect((await A(sk,'POST',skillChange)).status).toBe(409);
    const memory='/api/pd-memory?session='+id;
    expect((await B(memory)).status).toBe(404);
    expect((await A(memory)).json()).toMatchObject({revision:0,book:null,embeddingConfigured:false});
    const settings={type:'settings',revision:0,channel:'series',paused:true};
    expect((await A(memory,'POST',settings,'https://other.example')).status).toBe(403);
    expect((await A(memory,'POST',settings)).json()).toMatchObject({revision:1,channel:'series',paused:true});
    expect((await A(memory,'POST',settings)).status).toBe(409);
    expect((await A(memory,'POST',{type:'sync',revision:1,book:{log:[]}})).status).toBe(400);
    expect((await A(memory)).json().revision).toBe(1);
    // The same edit review tools serve the workflow view of an account worker.
    const review='/api/edit-review?session='+id;
    expect((await B(review)).status).toBe(404);
    expect((await A(review)).json()).toMatchObject({status:'ok',revision:0,cuts:[],variants:[]});
    expect((await A('/api/edit-review','POST',{session:id,action:'variant_remove'},'https://other.example')).status).toBe(403);
    const file='/api/artifact?session='+id+'&path=uploads/demo.txt';
    expect((await A('/api/uploads?session='+id+'&name=demo.txt','POST','only A')).status).toBeLessThan(300);
    // Media: the app origin only hands out a short-lived signed URL on the separate media origin.
    const signed=await A(file);
    expect(signed.status).toBe(302);
    const mediaUrl=new URL(signed.location);
    expect(line).toContain('Studio media: '+mediaUrl.origin);
    expect(mediaUrl.origin).not.toBe(origin);
    const got=await fetch(mediaUrl);
    expect(await got.text()).toBe('only A');
    expect(got.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'");
    expect(got.headers.get('access-control-allow-origin')).toBe(origin);
    expect(got.headers.get('set-cookie')).toBeNull();
    // Ranged reads from a crossOrigin="anonymous" <video> (canvas thumbnails) stay CORS-readable.
    const ranged=await fetch(mediaUrl,{headers:{range:'bytes=5-',origin}});
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get('access-control-allow-origin')).toBe(origin);
    expect(ranged.headers.get('access-control-expose-headers')).toBe('Content-Range, Accept-Ranges, Content-Length');
    expect(ranged.headers.get('content-range')).toBe('bytes 5-5/6');
    const forged=new URL(mediaUrl);forged.pathname='/media/bobby';
    expect((await fetch(forged)).status).toBe(403);
    const tampered=new URL(mediaUrl);tampered.searchParams.set('path','uploads/other.txt');
    expect((await fetch(tampered)).status).toBe(403);
    const expired=new URL(mediaUrl);expired.searchParams.set('exp','1');
    expect((await fetch(expired)).status).toBe(403);
    expect((await fetch(new URL('/api/sessions',mediaUrl))).status).toBe(403);
    // Bobby's signed URL for Alice's project points into Bobby's own folder.
    expect((await fetch((await B(file)).location)).status).toBe(404);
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
    // Through HTTP and the worker channel: a fix is proven only by a passed check of this very render.
    const alice=pg.stores.forAccount('alice'),output={fps:30,resolution:1080,quality:'high'};
    const saved=(await alice.edits('timeline').read(id)).revision,draftAt=n=>({version:1,heading:'r'+n,clips:[{id:'c1',startMs:0,durationMs:4000+n*200,cues:[]}]});
    for(const n of [1,2])await alice.edits('timeline').save(id,saved+n-1,draftAt(n));
    const at=extra=>({date:'2026-12-24T00:00:00Z',version:1,note:'n',...extra});
    const print=(x,n)=>({hash:x.repeat(64),edit:editDigest(draftAt(n),output),timelineRevision:saved+n,output,name:'cut.mp4',seconds:5});
    const evidence={title_promise:'t',scene_continuity:'s',reading_and_placement:'r',exit_and_reaction:'e'};
    const row=(verdict,note)=>({id:'full',role:'cut',at:1,verdict,note});
    const plan={title:'T',goal:'G',scenes:[{id:'full',seconds:5,intent:'I'}]};
    const signed0={phase:'complete',version:1,plan,print:print('b',2),log:[at({phase:'review',plan}),at({phase:'screening',print:print('a',1)}),
      at({phase:'revise',findings:[row('revise','late')],evidence}),at({phase:'screening',print:print('b',2)}),
      at({phase:'verified',findings:[row('pass','lands')],evidence}),at({phase:'complete',adopt:[JSON.stringify(['full','cut',1000,'a'.repeat(12)])]})]};
    // Saved whatever the checks say; they only decide how much the memory it leaves is worth.
    expect((await A(memory,'POST',{type:'sync',revision:1,book:signed0})).status).toBe(200);
    const check={id:'r-000000000000',hash:'b'.repeat(64),revision:saved+2,identity:'attached_print',channels:{}};
    const learned=async()=>{await alice.pdMemory().consolidate(id);return (await A(memory)).json().lessons.find(l=>l.rule===factLine('clips.length:+'))};
    expect(await learned()).toBeUndefined(); // memory is paused for this project
    expect((await A(memory,'POST',{type:'settings',channel:'series',paused:false,revision:2})).status).toBe(200);
    for(const [n,verdict] of [undefined,'unverified','fail','pass'].entries()){
      await alice.edits('review').save(id,n,{variants:[],viewers:[],renders:verdict?[{...check,verdict}]:[]});
      expect(await learned()).toMatchObject({state:'formed',sources:[{kind:'pair',proof:verdict==='pass'}]});
    }
    expect((await B(memory)).status).toBe(404);
    expect((await A('/auth/logout','POST')).status).toBe(303);
    expect((await A('/api/config')).status).toBe(401);
    expect((await call('alice','/auth/login','','POST','name=alice&password='+randomUUID())).status).toBe(401);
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
},120000);

it('keeps account MCP connections across logout and process restart until revoked',async()=>{
  const cwd=await mkdtemp(path.join(tmpdir(),'studio-account-mcp-'));
  const pg=await database();
  // Restart on the same port: tokens are bound to the account's exact /mcp URL.
  const start=async(fixed='0')=>{
    const child=spawn(process.execPath,[fileURLToPath(new URL('./accounts.mjs',import.meta.url))],{
      cwd,env:{NEKO_ACCOUNT_HOME:cwd,NEKO_DATABASE_URL:pg.url,NEKO_LOGIN_MODE:'password',PATH:process.env.PATH,NEKO_ACCOUNT_PORT:String(fixed),NEKO_MEDIA_PORT:'0'},stdio:['ignore','pipe','inherit']});
    const port=Number(String((await once(child.stdout,'data'))[0]).trim().split(':').at(-1));
    return {child,port};
  };
  const stop=async child=>{if(child.exitCode===null){const end=once(child,'exit');child.kill();await end}};
  let server=await start();
  const call=(route,{cookie='',method='GET',body='',type='application/json',auth,origin=true,accept}={})=>new Promise((resolve,reject)=>{
    const host='localhost:'+server.port;
    const headers={host,cookie,'content-type':type,...(accept?{accept}:{}),...(origin?{origin:'http://'+host}:{}),...(auth?{authorization:'Bearer '+auth}:{})};
    const req=request({hostname:'127.0.0.1',port:server.port,method,path:route,headers},res=>{
      let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,text,location:res.headers.location,cookie:res.headers['set-cookie']?.[0].split(';')[0],json:()=>JSON.parse(text)}));
    });req.on('error',reject);req.end(typeof body==='string'?body:JSON.stringify(body));
  });
  const rpc=(id,method,params)=>({jsonrpc:'2.0',id,method,...(params?{params}:{})});
  try{
    // A device approved on an old per-account host: revoked at startup because its resource URL moved.
    await pg.stores.accounts.ensure('alice');
    const old=await pg.stores.auth.createGrant({accountId:'alice',clientId:'manual',clientName:'Old host',scopes:['read','edit'],
      resource:'http://alice.localhost:'+server.port+'/mcp',source:'manual'});
    await stop(server.child);
    server=await start(server.port);
    expect((await pg.stores.auth.getGrant(old.grant.id))).toMatchObject({status:'revoked',revokeReason:'resource_moved'});
    const value=randomUUID();
    const cookie=(await call('/auth/create',{method:'POST',type:'application/x-www-form-urlencoded',body:new URLSearchParams({name:'alice',password:value,confirm:value,agree:'yes'}).toString()})).cookie;
    expect(cookie).toBeTruthy();
    const work=path.join(cwd,'.vimax/accounts/alice/work');
    await writeFile(path.join(work,'.vimax/sessions.json'),JSON.stringify({sessions:{p1:{session_id:'p1',project_name:'One'}}}));
    expect((await call('/api/mcp-connections')).status).toBe(401);
    expect((await call('/api/account')).status).toBe(401);
    expect((await call('/api/account',{cookie})).json()).toEqual({name:'alice',provider:'password'});
    expect((await call('/api/mcp-connections',{cookie,method:'POST',body:{name:'x'},origin:false})).status).toBe(403);
    const issued=await call('/api/mcp-connections',{cookie,method:'POST',body:{name:'Claude Desktop'}});
    expect(issued.status).toBe(201);
    const {access_token:token,refresh_token:refreshToken,endpoint}=issued.json();
    const registered=await call('/oauth/register',{method:'POST',origin:false,body:{client_name:'Codex',redirect_uris:['http://127.0.0.1:9999/cb']}});
    expect(registered.status).toBe(201);
    const clientId=registered.json().client_id;
    expect((await call('/.well-known/oauth-protected-resource/mcp',{origin:false})).json().resource).toBe(endpoint);
    expect((await call('/.well-known/oauth-authorization-server',{origin:false})).json().issuer).toBe('http://localhost:'+server.port);
    expect(endpoint).toBe('http://localhost:'+server.port+'/mcp');
    // A browser session is not an MCP credential.
    expect((await call('/mcp',{cookie,method:'POST',body:rpc(1,'initialize')})).status).toBe(401);
    expect((await call('/mcp',{method:'POST',auth:token,body:rpc(1,'initialize')})).json().result.serverInfo.name).toBe('neko-studio');
    const login=async()=>(await call('/auth/login',{method:'POST',type:'application/x-www-form-urlencoded',body:new URLSearchParams({name:'alice',password:value}).toString()})).cookie;
    const kept=await login();
    expect((await call('/auth/logout',{cookie,method:'POST'})).status).toBe(303);
    await stop(server.child);
    server=await start(server.port);
    // Sessions live in PostgreSQL: a restart keeps the signed-in browser, not the signed-out one.
    expect((await call('/api/account',{cookie:kept})).json()).toEqual({name:'alice',provider:'password'});
    expect((await call('/api/account',{cookie})).status).toBe(401);
    expect((await call('/api/sessions',{cookie})).status).toBe(401);
    // Signed out: / is the sign-in page, other pages are a noindex 404, never the app.
    expect((await call('/projects/p1',{cookie,accept:'text/html'})).status).toBe(404);
    expect((await call('/',{cookie})).text).toContain('action="/auth/login"');
    expect((await call('/api/sessions',{cookie:kept})).status).toBe(200);
    const other=await login();
    expect((await call('/auth/logout?scope=all',{cookie:kept,method:'POST'})).status).toBe(303);
    expect((await call('/api/account',{cookie:other})).status).toBe(401);
    const listed=await call('/mcp',{method:'POST',auth:token,body:rpc(2,'tools/call',{name:'projects_list',arguments:{}}),origin:false});
    expect(JSON.parse(listed.json().result.content[0].text).projects).toEqual([expect.objectContaining({id:'p1',name:'One',revision:0})]);
    expect(JSON.stringify((await pg.db.query('SELECT * FROM mcp_tokens')).rows)).not.toContain(token.slice(4));
    // Refresh tokens and registered client IDs survive the restart (the signing key is persisted).
    const refreshed=await call('/oauth/token',{method:'POST',origin:false,type:'application/x-www-form-urlencoded',
      body:new URLSearchParams({grant_type:'refresh_token',refresh_token:refreshToken,client_id:'manual'}).toString()});
    expect(refreshed.status).toBe(200);
    const authorizeUrl='/oauth/authorize?'+new URLSearchParams({response_type:'code',client_id:clientId,redirect_uri:'http://127.0.0.1:9999/cb',
      code_challenge:'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',code_challenge_method:'S256',state:'s'});
    expect((await call(authorizeUrl,{origin:false})).text).toContain('먼저 로그인하세요');
    const fresh=await login();
    // Exercise the actual MCP -> account -> project worker -> browser stream path.
    const stream=await fetch('http://localhost:'+server.port+'/api/events?session=p1',{
      headers:{cookie:fresh},signal:AbortSignal.timeout(9000)});
    expect(stream.status).toBe(200);
    const reader=stream.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer='';
    async function nextEvent(){
      while(!buffer.includes('\n\n')){
        const chunk=await reader.read();
        if(chunk.done)throw Error('stream closed');
        buffer+=chunk.value;
      }
      const end=buffer.indexOf('\n\n'),line=buffer.slice(0,end);
      buffer=buffer.slice(end+2);
      return JSON.parse(line.slice(6));
    }
    try{
      expect((await nextEvent()).type).toBe('workspace_snapshot');
      const timeline={clips:[{contentId:'local/'+'a'.repeat(64)+'.mp4',durationMs:1400}]};
      const write=async revision=>(await call('/mcp',{method:'POST',auth:refreshed.json().access_token,
        body:rpc(22,'tools/call',{name:'timeline_import',arguments:{project_id:'p1',revision,timeline}})})).json().result.structuredContent;
      expect(await write(0)).toMatchObject({status:'saved',revision:1});
      expect(await nextEvent()).toEqual({type:'timeline_changed',revision:1});
      expect((await call('/api/studio-timeline?session=p1&versionOnly=1',{cookie:fresh})).json()).toEqual({revision:1});
      expect((await write(0)).status).toBe('conflict');
      expect((await write(1)).revision).toBe(2);
      expect(await nextEvent()).toEqual({type:'timeline_changed',revision:2});
    }finally{await reader.cancel()}
    expect((await call(authorizeUrl,{cookie:fresh,origin:false})).text).toContain('name="csrf"');
    const connection=(await call('/api/mcp-connections',{cookie:fresh})).json().devices.find(d=>d.clientName==='Claude Desktop');
    expect(connection).toMatchObject({clientName:'Claude Desktop',source:'manual',scopes:['read','edit'],revokedAt:null});
    expect((await call('/api/mcp-connections?id='+connection.id,{cookie:fresh,method:'DELETE'})).status).toBe(200);
    expect((await call('/mcp',{method:'POST',auth:token,body:rpc(3,'tools/list')})).status).toBe(401);
    expect((await call('/mcp',{method:'POST',auth:refreshed.json().access_token,body:rpc(3,'tools/list')})).status).toBe(401);
  }finally{
    await stop(server.child);
    await rm(cwd,{recursive:true,force:true});
  }
},120000);

const accountsFile=fileURLToPath(new URL('./accounts.mjs',import.meta.url));
it('local default is the Google landing on localhost, with the guarded dev sign-in',async()=>{
  const cwd=await mkdtemp(path.join(tmpdir(),'studio-account-google-'));
  const loginFile=path.join(cwd,'login.env');
  await writeFile(loginFile,'NEKO_GOOGLE_CLIENT_ID=test.apps.googleusercontent.com\nNEKO_LOGIN_EMAILS=user@nekochat.xyz\n',{mode:0o600});
  const pg=await database();
  const child=spawn(process.execPath,[accountsFile],{cwd,env:{NEKO_ACCOUNT_HOME:cwd,NEKO_DATABASE_URL:pg.url,PATH:process.env.PATH,NEKO_ACCOUNT_PORT:'0',NEKO_MEDIA_PORT:'0',NEKO_LOGIN_FILE:loginFile,NEKO_DEV_LOGIN:'1'},stdio:['ignore','pipe','inherit']});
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
    // Every sitemap URL answers 200 with its own canonical; /en redirects to the English home.
    const {sitePages}=await import('./site-pages.mjs');
    for(const {path:route} of sitePages){
      const res=await call(root,route);
      expect(res.status,route).toBe(200);
      expect(res.text,route).toContain('<link rel="canonical" href="https://nekostudio.app'+route+'">');
      expect(res.headers['x-robots-tag'],route).toBe(undefined);
    }
    expect((await call(root,'/en/')).text).toContain('<html lang="en" data-lang-fixed>');
    const bare=await call(root,'/en');
    expect([bare.status,bare.headers.location]).toEqual([301,'/en/']);
    expect((await call(root,'/auth/create',{method:'POST',body:'password=x'})).status).toBe(404);
    expect((await call(root,'/auth/dev/start',{method:'POST',origin:'http://evil.test'})).status).toBe(403);
    // Same origin: the dev sign-in starts the session right away.
    const done=await call(root,'/auth/dev/start',{method:'POST'});
    expect([done.status,done.headers.location]).toEqual([303,'http://'+root+'/']);
    const session=done.headers['set-cookie'][0];
    expect(session).toMatch(/^neko_session=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/);
    expect(done.headers['set-cookie'][1]).toMatch(/^studio_nonce=; .*Max-Age=0$/);
    const account=await call(root,'/api/account',{cookie:session.split(';')[0]});
    // Signed in, the English home opens the app at /.
    const enSigned=await call(root,'/en/',{cookie:session.split(';')[0]});
    expect([enSigned.status,enSigned.headers.location]).toEqual([302,'/']);
    expect(JSON.parse(account.text)).toMatchObject({name:'dev-local',displayName:'Dev (local)'});
  }finally{
    if(child.exitCode===null){const end=once(child,'exit');child.kill();await end}
    await rm(cwd,{recursive:true,force:true});
  }
},120000);

it('refuses to start the dev sign-in with NEKO_DOMAIN or a non-loopback listener',async()=>{
  const cwd=await mkdtemp(path.join(tmpdir(),'studio-account-dev-'));
  try{
    for(const extra of [{NEKO_DOMAIN:'studio.example.test',NEKO_MEDIA_ORIGIN:'https://media.example.test'},{NEKO_CONTAINER:'1'}]){
      const child=spawn(process.execPath,[accountsFile],{cwd,env:{NEKO_ACCOUNT_HOME:cwd,NEKO_DATABASE_URL:testDatabaseUrl,PATH:process.env.PATH,NEKO_ACCOUNT_PORT:'0',NEKO_DEV_LOGIN:'1',...extra},stdio:['ignore','pipe','pipe']});
      let err='',out='';child.stderr.on('data',c=>err+=c);child.stdout.on('data',c=>out+=c);
      const [code]=await once(child,'exit');
      expect(code).not.toBe(0);
      expect(out).toBe('');
      expect(err).toMatch(/NEKO_DEV_LOGIN/);
    }
  }finally{await rm(cwd,{recursive:true,force:true})}
},120000);

it('production: old domains and old account hosts answer 301 to NEKO_DOMAIN, canonicals follow it',async()=>{
  const cwd=await mkdtemp(path.join(tmpdir(),'studio-account-domain-'));
  const pg=await database();
  const child=spawn(process.execPath,[accountsFile],{cwd,env:{NEKO_ACCOUNT_HOME:cwd,NEKO_DATABASE_URL:pg.url,PATH:process.env.PATH,NEKO_ACCOUNT_PORT:'0',
    NEKO_DOMAIN:'studio.example.test',NEKO_MEDIA_ORIGIN:'https://media.studio.example.test',NEKO_LEGACY_DOMAINS:'old.example.test',NEKO_INDEXNOW_KEY:'3f9a6c2e8b7d4e1fa0c5'},stdio:['ignore','pipe','inherit']});
  try{
    const port=Number(String((await once(child.stdout,'data'))[0]).trim().split(':').at(-1));
    const get=(host,route)=>new Promise((resolve,reject)=>{
      request({hostname:'127.0.0.1',port,path:route,headers:{host}},res=>{
        let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,text,location:res.headers.location,robots:res.headers['x-robots-tag']}));
      }).on('error',reject).end();
    });
    for(const host of ['old.example.test','id-abcdef.old.example.test','id-abcdef.studio.example.test'])
      expect(await get(host,'/projects/p1?x=1')).toMatchObject({status:301,location:'https://studio.example.test/projects/p1?x=1',robots:'noindex, nofollow'});
    expect((await get('evil.test','/')).status).toBe(403);
    expect((await get('studio.example.test','/robots.txt')).text).toContain('Sitemap: https://studio.example.test/sitemap.xml');
    expect((await get('studio.example.test','/en/shorts-editor')).text).toContain('<link rel="canonical" href="https://studio.example.test/en/shorts-editor">');
    expect(await get('studio.example.test','/3f9a6c2e8b7d4e1fa0c5.txt')).toMatchObject({status:200,text:'3f9a6c2e8b7d4e1fa0c5'});
    expect((await get('studio.example.test','/llms.txt')).text).toContain('https://studio.example.test/mcp');
    // On-demand TLS: legacy domains, and old hosts of accounts that exist.
    await pg.stores.accounts.upsert('id-abcdef',{provider:'google'});
    const cert=async name=>(await get('127.0.0.1:'+port,'/internal/cert?domain='+name)).status;
    expect(await cert('old.example.test')).toBe(200);
    expect(await cert('id-abcdef.old.example.test')).toBe(200);
    expect(await cert('id-abcdef.studio.example.test')).toBe(200);
    expect(await cert('id-nobody.old.example.test')).toBe(403);
    expect(await cert('evil.test')).toBe(403);
  }finally{
    if(child.exitCode===null){const end=once(child,'exit');child.kill();await end}
    await rm(cwd,{recursive:true,force:true});
  }
},120000);

/** accounts.mjs as nekostudio.app runs it: domain, Google mode, no invitation settings. */
async function official(login={},env={}){
  const cwd=await mkdtemp(path.join(tmpdir(),'studio-official-'));
  const loginFile=path.join(cwd,'login.env');
  await writeFile(loginFile,Object.entries({NEKO_LOGIN_MODE:'google',NEKO_GOOGLE_CLIENT_ID:'test.apps.googleusercontent.com',NEKO_LOGIN_MASTER:'ab'.repeat(32),...login})
    .map(([k,v])=>k+'="'+v+'"').join('\n')+'\n',{mode:0o600});
  const pg=await database();
  const child=spawn(process.execPath,[accountsFile],{cwd,env:{NEKO_ACCOUNT_HOME:cwd,NEKO_DATABASE_URL:pg.url,PATH:process.env.PATH,NEKO_ACCOUNT_PORT:'0',
    NEKO_DOMAIN:'nekostudio.app',NEKO_MEDIA_ORIGIN:'https://media.nekostudio.app',NEKO_LOGIN_FILE:loginFile,VIMAX_PYTHON_CMD:process.env.VIMAX_PYTHON_CMD||'python3',...env},stdio:['ignore','pipe','pipe']});
  let err='';child.stderr.on('data',c=>err+=c);
  cleanup.push(async()=>{if(child.exitCode===null){const end=once(child,'exit');child.kill();await end}await rm(cwd,{recursive:true,force:true})});
  const port=Number(String((await once(child.stdout,'data'))[0]).trim().split(':').at(-1));
  const call=(route,{method='GET',body,cookie='',origin='https://nekostudio.app',host='nekostudio.app',type='application/json'}={})=>new Promise((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port,method,path:route,headers:{host,cookie,origin,'content-type':type}},res=>{
      let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,text,headers:res.headers,location:res.headers.location}));
    });req.on('error',reject);req.end(body===undefined?'':typeof body==='string'?body:JSON.stringify(body));
  });
  return {cwd,pg,call,stderr:()=>err};
}
it('official public mode: new accounts reach no other account, host key, shared billing or shell',async()=>{
  const hostKey='host-key-'+randomUUID();
  const {cwd,pg,call}=await official({},{VIMAX_API_KEY:hostKey,VIMAX_LLM_API_KEY:hostKey,VIMAX_LLM_BASE_URL:'https://host.example/v1',VIMAX_ENABLE_BASH:'1',VIMAX_ENABLE_RUN_SHELL:'1'});
  // What a completed Google sign-in stores: an account row and a session with that sub's own vault key.
  const sessions=createSessionStore(pg.db);
  const enter=async name=>{
    await mkdir(path.join(cwd,'.vimax/accounts',name,'work'),{recursive:true,mode:0o700});
    await pg.stores.accounts.upsert(name,{provider:'google'});
    const {token}=await sessions.create(name,{vaultKey:randomBytes(32).toString('hex'),profile:{provider:'google',email:name+'@gmail.com',displayName:''}});
    return (route,options)=>call(route,{cookie:'__Host-neko_session='+token,...options});
  };
  const A=await enter('id-'+'a'.repeat(26)),B=await enter('id-'+'b'.repeat(26));
  const made=await A('/api/agent/start',{method:'POST',body:{projectName:'Mine',videoType:'film',newSession:true}});
  expect(made.status,made.text).toBe(200);
  const id=JSON.parse(made.text).sessionId;
  expect((await A('/api/uploads?session='+id+'&name=a.txt',{method:'POST',body:'only A'})).status).toBe(201);
  // Projects and files of another account.
  expect(JSON.parse((await B('/api/sessions')).text).sessions).toEqual([]);
  for(const route of ['/api/studio-timeline?session=','/api/pd-memory?session=','/api/edit-review?session=','/api/production-progress?session='])
    expect((await B(route+id)).status,route).toBe(404);
  expect((await B('/api/uploads?session='+id+'&name=b.txt',{method:'POST',body:'x'})).status).toBe(404);
  const media=async(who,file)=>{
    const to=new URL((await who('/api/artifact?session='+id+'&path='+encodeURIComponent(file))).location);
    return call(to.pathname+to.search,{host:to.host});
  };
  expect((await media(A,'uploads/a.txt')).text).toBe('only A');
  for(const file of ['uploads/a.txt','../../../../id-'+'a'.repeat(26)+'/work/.working_dir/'+id+'/uploads/a.txt','../../../../../../login.env'])
    expect((await media(B,file)).status,file).toBeGreaterThanOrEqual(400);
  // Host keys and shared billing: the operator's provider key is neither shown nor used.
  for(const route of ['/api/config','/api/director']){
    const seen=await B(route);
    expect(seen.status,route).toBe(200);
    expect(seen.text,route).not.toMatch(/host-key-|host\.example/);
  }
  expect(JSON.parse((await B('/api/director')).text).configured).toBe(false);
  expect(JSON.parse((await B('/api/model-check',{method:'POST',body:{role:'llm'}})).text)).toEqual({status:'missing'});
  expect((await B('/api/director',{method:'POST',body:{billing:'credits'}})).status).toBe(409);
  // Shell and code execution: the chat agent, shot actions and Code to Video never start, whatever the host env says.
  for(const body of [{newSession:true,projectName:'x',mode:'experimental'},{sessionId:id},{newSession:true}])
    expect((await A('/api/agent/start',{method:'POST',body})).status,JSON.stringify(body)).toBe(403);
  for(const route of ['/api/messages','/api/shot-actions','/api/agent/stop','/api/agent/start/','/api/agent/x'])
    expect((await A(route,{method:'POST',body:{sessionId:id,text:'!id'}})).status,route).toBe(403);
  expect(JSON.parse((await A('/api/health')).text).agentRunning).toBe(false);
},120000);
it('official landing: Apple appears only when fully configured, and Google always stays',async()=>{
  const p8=generateKeyPairSync('ec',{namedCurve:'P-256'}).privateKey.export({type:'pkcs8',format:'pem'}).replaceAll('\n','\\n');
  const apple={NEKO_APPLE_CLIENT_ID:'app.nekostudio.web',NEKO_APPLE_TEAM_ID:'TEAM',NEKO_APPLE_KEY_ID:'KID',NEKO_APPLE_PRIVATE_KEY:p8};
  const start={method:'POST',type:'application/x-www-form-urlencoded'};
  const [on,off,partial]=await Promise.all([official(apple),official(),official({...apple,NEKO_APPLE_PRIVATE_KEY:''})]);
  for(const site of [on,off,partial])for(const route of ['/','/en/'])
    expect((await site.call(route)).text).toContain('data-login_uri="https://nekostudio.app/auth/social/google/callback"');
  expect((await on.call('/')).text).toContain('action="/auth/social/apple/start"');
  const go=await on.call('/auth/social/apple/start',start);
  expect(go.status).toBe(303);
  expect(new URL(go.location).searchParams.get('redirect_uri')).toBe('https://nekostudio.app/auth/social/apple/callback');
  expect((await on.call('/auth/social/apple/callback',{...start,body:'code=x&state=y',origin:'https://appleid.apple.com'})).location).toBe('https://nekostudio.app/?error=expired');
  for(const site of [off,partial]){
    expect((await site.call('/')).text).not.toContain('apple');
    expect((await site.call('/auth/social/apple/start',start)).status).toBe(404);
  }
  expect(partial.stderr()).toContain('Apple sign-in is off: missing NEKO_APPLE_PRIVATE_KEY');
  expect(partial.stderr()+on.stderr()).not.toContain('PRIVATE KEY-----');
},120000);

it('release output: every public page, link, redirect and private route as a crawler gets them',async()=>{
  const cwd=await mkdtemp(path.join(tmpdir(),'studio-account-seo-'));
  const pg=await database(),site='nekostudio.app',origin='https://'+site;
  const child=spawn(process.execPath,[accountsFile],{cwd,env:{NEKO_ACCOUNT_HOME:cwd,NEKO_DATABASE_URL:pg.url,PATH:process.env.PATH,NEKO_ACCOUNT_PORT:'0',
    NEKO_DOMAIN:site,NEKO_MEDIA_ORIGIN:'https://media.nekostudio.app',NEKO_LEGACY_DOMAINS:'studio.nekochat.xyz',NEKO_LOGIN_MODE:'google',
    NEKO_GOOGLE_CLIENT_ID:'test.apps.googleusercontent.com',NEKO_LOGIN_MASTER:'ca'.repeat(32)},stdio:['ignore','pipe','inherit']});
  try{
    const port=Number(String((await once(child.stdout,'data'))[0]).trim().split(':').at(-1));
    const get=(route,{method='GET',host=site}={})=>new Promise((resolve,reject)=>{
      request({hostname:'127.0.0.1',port,method,path:route,headers:{host}},res=>{
        let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,text,location:res.headers.location,robots:res.headers['x-robots-tag'],type:res.headers['content-type']}));
      }).on('error',reject).end();
    });
    const {sitePages}=await import('./site-pages.mjs');
    const all=(html,re)=>[...html.matchAll(re)].map(m=>m[1]);
    const pages=new Map(await Promise.all(sitePages.map(async page=>[page.path,{...page,...await get(page.path)}])));

    // The sitemap lists exactly the served pages, with the same hreflang set as each page's head.
    const sitemap=await get('/sitemap.xml');
    expect(sitemap.type).toMatch(/^application\/xml/);
    const entries=new Map(sitemap.text.split('<url>').slice(1).map(x=>[x.match(/<loc>([^<]+)/)[1],x]));
    expect([...entries.keys()].sort()).toEqual([...pages.keys()].map(p=>origin+p).sort());
    const langs=(text,re)=>Object.fromEntries([...text.matchAll(re)].map(m=>[m[1],m[2]]));
    const titles=new Set(),descriptions=new Set();
    for(const [route,page] of pages){
      expect([page.status,page.robots,page.type],route).toEqual([200,undefined,'text/html;charset=utf-8']);
      expect(all(page.text,/<link rel="canonical" href="([^"]+)"/g),route).toEqual([origin+route]);
      expect(page.text,route).not.toMatch(/<meta name="robots"|studio\.nekochat\.xyz/);
      const entry=entries.get(origin+route);
      expect(entry.match(/<lastmod>([^<]+)/)[1],route).toMatch(/^\d{4}-\d\d-\d\d$/);
      const head=langs(page.text,/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g);
      expect(langs(entry,/hreflang="([^"]+)" href="([^"]+)"/g),route).toEqual(head);
      if(page.alternates){
        const ko=page.alternates.ko,en=page.alternates.en;
        expect(head,route).toEqual({ko:origin+ko,en:origin+en,'x-default':origin+ko});
        expect(page.text,route).toContain('<html lang="'+(route===en?'en':'ko')+'"');
        expect(all(page.text,/<h1[^>]*>([\s\S]*?)<\/h1>/g),route).toHaveLength(1);
      }
      titles.add(all(page.text,/<title>([^<]+)<\/title>/g)[0]);descriptions.add(all(page.text,/<meta name="description" content="([^"]+)"/g)[0]);
      for(const json of all(page.text,/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)){
        const crumbs=JSON.parse(json)['@graph']?.find(n=>n['@type']==='BreadcrumbList')?.itemListElement??[];
        for(const crumb of crumbs)expect(entries.has(crumb.item),route+' breadcrumb '+crumb.item).toBe(true);
        if(crumbs.length)expect(crumbs[0].item,route).toBe(origin+(page.alternates.en===route?'/en/':'/'));
      }
    }
    expect([titles.size,descriptions.size]).toEqual([pages.size,pages.size]);

    // Links go straight to a public page in the reader's language (no redirect), and every #section exists.
    const links=new Map();
    for(const [route,page] of pages){
      const out=all(page.text,/<a [^>]*href="([^"]+)"/g).filter(h=>!/^(https?|mailto):/.test(h)).map(h=>new URL(h,origin+route));
      for(const url of out){
        expect(pages.has(url.pathname),route+' → '+url.pathname).toBe(true);
        if(url.hash)expect(pages.get(url.pathname).text,route+' → '+url.pathname+url.hash).toContain('id="'+url.hash.slice(1)+'"');
      }
      if(page.alternates?.en===route)for(const url of out)
        expect(/^\/(en|site)\//.test(url.pathname)||(route==='/en/'&&url.pathname==='/'),route+' → '+url.pathname).toBe(true);
      links.set(route,new Set(out.map(url=>url.pathname)));
    }
    // From its own home, each landing and guide is at most two links away and leads back to sign-in.
    for(const lang of ['ko','en']){
      const start=lang==='en'?'/en/':'/',first=links.get(start),second=new Set([...first].flatMap(p=>[...links.get(p)]));
      for(const [route,page] of pages)if(page.alternates?.[lang]===route&&page.file){
        expect(first.has(route)||second.has(route),start+' ⇒ '+route).toBe(true);
        expect(links.get(route).has(start),route).toBe(true);
      }
    }

    const see=async(route,options)=>{const r=await get(route,options);return [r.status,r.location,r.robots]};
    const hidden='noindex, nofollow';
    const checks=[
      // Campaign links keep the page indexable; its canonical is the clean URL.
      ...['/?utm_source=x','/en/?gclid=1','/shorts-editor?utm_source=naver','/guides?fbclid=1'].map(r=>[r,[200,undefined,undefined]]),
      ...['/?error=login','/en/?return_to=%2Foauth','/?signup=1&utm_source=x'].map(r=>[r,[200,undefined,hidden]]),
      ['/en?utm_source=x',[301,'/en/?utm_source=x',undefined]],['/guides/',[301,'/guides',undefined]],['/en/shorts-editor/',[301,'/en/shorts-editor',undefined]],
      ...['/shorts-editor.html','/guides/nope','/SHORTS-EDITOR','/projects/p1','/internal/cert?domain=x'].map(r=>[r,[404,undefined,hidden]]),
      ...['/api/account','/mcp'].map(r=>[r,[401,undefined,hidden]]),
    ];
    await Promise.all(checks.flatMap(([route,want])=>['GET','HEAD'].map(async method=>expect(await see(route,{method}),method+' '+route).toEqual(want))));
    // The old domain hands its public pages over; private paths and account hosts stay out of the index.
    const old='studio.nekochat.xyz';
    expect(await see('/shorts-editor?x=1',{host:old})).toEqual([301,origin+'/shorts-editor?x=1',undefined]);
    expect(await see('/projects/p1',{host:old})).toEqual([301,origin+'/projects/p1',hidden]);
    expect(await see('/shorts-editor',{host:'id-abcdef.'+old})).toEqual([301,origin+'/shorts-editor',hidden]);
  }finally{
    if(child.exitCode===null){const end=once(child,'exit');child.kill();await end}
    await rm(cwd,{recursive:true,force:true});
  }
},120000);
