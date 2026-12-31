import {it,expect,afterEach} from 'vitest';
import {mkdtemp,mkdir,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {channelGateway} from './gateway.mjs';
import {createInstagramAdapter,readInstagramConfig} from './instagram.mjs';
const env={NEKO_META_APP_ID:'111',NEKO_META_APP_SECRET:'fake-app-secret',NEKO_META_CONFIG_ID:'222',
 NEKO_INSTAGRAM_REDIRECT_URI:'https://social.example.org/api/publishing/instagram/callback',
 VIMAX_TIKTOK_CLIENT_KEY:'test',VIMAX_TIKTOK_CLIENT_SECRET:'fake-tt',VIMAX_TIKTOK_REDIRECT_URI:'https://social.example.org/api/publishing/tiktok/callback',
 VIMAX_YOUTUBE_CLIENT_ID:'test',VIMAX_YOUTUBE_CLIENT_SECRET:'fake-yt',VIMAX_YOUTUBE_REDIRECT_URI:'http://127.0.0.1:4174/api/publishing/youtube/callback'};
let root;
afterEach(async()=>{if(root)await rm(root,{recursive:true,force:true});root=null});
const calls=[];
const fetchImpl=async(url,opts)=>{
  calls.push(String(url));
  expect(opts.redirect).toBe('error');
  const u=new URL(url);
  if(u.pathname==='/youtube/v3/channels')return Response.json({items:[{id:'UCExample',snippet:{title:'Example'}}]});
  if(u.host==='oauth2.googleapis.com')return Response.json({access_token:'mock-google',expires_in:3600,scope:'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly'});
  if(u.pathname==='/v2/user/info/')return Response.json({data:{user:{open_id:'test',display_name:'Test TikTok'}}});
  if(u.host==='open.tiktokapis.com')return Response.json({access_token:'mock-tiktok',expires_in:3600,scope:'video.upload,user.info.basic',open_id:'test'});
  if(u.pathname.endsWith('oauth/access_token'))return Response.json({access_token:'mock-token',expires_in:3600});
  if(u.pathname.endsWith('me/accounts'))return Response.json({data:[{id:'222',access_token:'mock-page',instagram_business_account:{id:'333',username:'cat'}}]});
  if(u.pathname.endsWith('/me'))return Response.json({id:'222',instagram_business_account:{id:'333'}});
  if(u.pathname.endsWith('/333/media'))return Response.json({id:'444'});
  if(u.host==='rupload.facebook.com')return Response.json({success:true});
  if(u.pathname.endsWith('/444'))return Response.json({status_code:'FINISHED'});
  if(u.pathname.endsWith('/333/media_publish'))return Response.json({id:'555'});
  throw Error('unexpected provider');
};
async function fixture(provider=fetchImpl,config=env,now=Date.now){
  root=await mkdtemp(path.join(tmpdir(),'studio-social-test-'));
  const accounts={};
  for(const name of ['alice','bob']){
    const home=path.join(root,name);await mkdir(path.join(home,'.vimax'),{recursive:true});
    accounts[name]={home,name,key:(name==='alice'?'af':'be').repeat(32)};
  }
  const gateway=channelGateway({env:config,fetchImpl:provider,now});
  async function call(name,route,body,meta){
    const origin='http://'+name+'.localhost:4174';
    const url=new URL(route.includes('://')?route:origin+'/api/publishing/'+route);
    const req=Readable.from(body?[Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body))]:[]);
    req.method=body?'POST':'GET';
    req.headers={origin,'content-type':meta?'video/mp4':'application/json','x-publish-request':encodeURIComponent(JSON.stringify(meta))};
    const res={writeHead(status,h){this.status=status;this.headers=h},end(text){this.text=text}};
    await gateway.handle(req,res,url,accounts[name],name);
    return {...res,json:()=>JSON.parse(res.text)};
  }
  return {call,gateway};
}
it('stores explicit YouTube consent per Studio account across sessions and permits withdrawal',async()=>{
  const {call,gateway}=await fixture();
  const route='youtube/terms';
  const state=(await call('alice',route)).json();
  expect(state.accepted).toBe(false);
  const yes={channel:'youtube',version:state.version,accepted:true};
  expect((await call('alice',route,{...yes,version:'old'})).status).toBe(400);
  expect((await call('alice',route,{...yes,accepted:'false'})).status).toBe(400);
  expect((await call('alice',route,yes)).json().accepted).toBe(true);
  gateway.clear('alice','alice',true);
  expect((await call('alice',route)).json().accepted).toBe(true);
  expect((await call('bob',route)).json().accepted).toBe(false);
  expect((await call('alice',route,{...yes,accepted:false})).json().accepted).toBe(false);
  gateway.clear('alice','alice',true);
  expect((await call('alice',route)).json().accepted).toBe(false);
});
for(const channel of ['instagram','youtube','tiktok'])it(channel+' binds callbacks, restores encrypted credentials and isolates logout',async()=>{
  const {call,gateway}=await fixture();
  const auth=new URL((await call('alice','connect',{channel})).json().authorizeUrl);
  const redirect=new URL(auth.searchParams.get('redirect_uri'));
  redirect.searchParams.set('state',auth.searchParams.get('state'));redirect.searchParams.set('code','mock-code');
  const link=(await call('public',redirect.href)).headers.Location;
  expect(link).not.toContain('mock-code');
  expect((await call('public',redirect.href)).status).toBe(403);
  expect((await call('bob',link)).status).toBe(403);
  expect((await call('alice',link)).status).toBe(200);
  expect((await call('alice',link)).status).toBe(403);
  const ciphertext=await readFile(path.join(root,'alice/.vimax/channels.enc'),'utf8');
  expect(ciphertext).not.toContain('mock-');
  gateway.clear('alice','alice',true);
  const status=async name=>(await call(name,'status')).json().channels[channel];
  expect((await status('bob')).connected).toBe(false);
  const connected=await status('alice');expect(connected.connected).toBe(true);
  expect(connected.label).toBeTruthy();
  expect((await call('alice','verify',{channel})).json()).toEqual({binding:connected.binding,label:connected.label});
  expect((await call('bob','verify',{channel})).status).toBe(401);
  expect(JSON.stringify(connected)).not.toContain('mock-');
  if(channel==='instagram'){
    expect(connected.label).toBe('@cat');
    const data=Buffer.alloc(2048);data.write('ftyp',4);
    const meta={channel,destination:'instagram:publish-reel',confirmed:true,title:'Test',binding:connected.binding};
    expect((await call('alice','upload',data,{...meta,confirmed:false})).status).toBe(400);
    expect((await call('alice','upload',data,{...meta,binding:'old'})).status).toBe(409);
    expect((await call('alice','upload',data,meta)).json().result.mediaId).toBe('555');
    expect(calls.filter(s=>s.endsWith('media_publish'))).toHaveLength(1);
  }
  expect((await call('alice','disconnect',{channel})).status).toBe(200);
  gateway.clear('alice','alice',true);
  expect((await status('alice')).connected).toBe(false);
});
for(const channel of ['youtube','tiktok','instagram'])it(channel+' retains renewable authorization across restarts and transient failures',async()=>{
  let time=Date.now(),mode='ok',refreshes=0,exchanged=false;
  const received=[];
  const provider=async(url,opts)=>{
    const u=new URL(url),form=new URLSearchParams(opts.body);
    if(u.pathname.endsWith('oauth/access_token')){
      if(form.get('grant_type')==='fb_exchange_token'){
        expect(form.get('fb_exchange_token')).toBe('mock-token');
        exchanged=true;return Response.json({access_token:'mock-long',expires_in:5184000});
      }
    }
    if(u.pathname.endsWith('/me/accounts'))expect(opts.headers.Authorization).toBe('Bearer mock-long');
    if(u.pathname.endsWith('/me'))expect(opts.headers.Authorization).toBe('Bearer mock-page');
    if(u.host==='oauth2.googleapis.com'||u.pathname==='/v2/oauth/token/'){
      if(form.get('grant_type')==='refresh_token'){
        received.push(form.get('refresh_token'));
        if(mode==='down')return Response.json({error:'unavailable'},{status:503});
        if(mode==='revoked')return Response.json({error:'invalid_grant'},{status:400});
        refreshes++;
        return Response.json({access_token:'mock-new'+refreshes,expires_in:3600,
          ...(channel==='tiktok'?{open_id:'test',refresh_token:'mock-next'+refreshes,refresh_expires_in:86400}:{})});
      }
      return Response.json({...await (await fetchImpl(url,opts)).json(),refresh_token:'mock-renew',refresh_expires_in:86400});
    }
    return fetchImpl(url,opts);
  };
  const {call,gateway}=await fixture(provider,env,()=>time);
  const auth=new URL((await call('alice','connect',{channel})).json().authorizeUrl);
  if(channel==='youtube')expect(auth.searchParams.get('access_type')).toBe('offline');
  const redirect=new URL(auth.searchParams.get('redirect_uri'));
  redirect.searchParams.set('state',auth.searchParams.get('state'));redirect.searchParams.set('code','test');
  expect((await call('alice',(await call('public',redirect.href)).headers.Location)).status).toBe(200);
  const status=async()=>(await call('alice','status')).json().channels[channel];
  const {binding}=await status();
  const verify=async()=>call('alice','verify',{channel,binding});
  time+=channel==='instagram'?90*86400000:3600000;
  gateway.clear('alice','alice',true);
  expect(await status()).toMatchObject({connected:true,binding});
  expect(JSON.stringify(await status())).not.toContain('mock-');
  if(channel==='instagram'){
    expect(exchanged).toBe(true);expect((await verify()).status).toBe(200);return;
  }
  mode='down';expect((await verify()).status).toBe(503);
  expect((await status()).connected).toBe(true);
  mode='ok';expect((await verify()).status).toBe(200);
  gateway.clear('alice','alice',true);
  time+=3600000;
  expect((await verify()).status).toBe(200);
  expect(received.at(-1)).toBe(channel==='tiktok'?'mock-next1':'mock-renew');
  mode='revoked';time+=3600000;
  expect((await verify()).status).toBe(401);
  expect(await status()).toMatchObject({connected:false,reconnect:true});
});

it('does not publish when processing fails',async()=>{
  const count=calls.length;
  const ig=createInstagramAdapter(readInstagramConfig(env),{fetchImpl:(url,opts)=>url.includes('status_code')?Response.json({status_code:'ERROR'}):fetchImpl(url,opts)});
  await expect(ig.upload({accountId:'333',accessToken:'fake',title:'test',video:Buffer.alloc(2)})).rejects.toMatchObject({code:'uploadFailed'});
  expect(calls.slice(count).some(s=>s.endsWith('media_publish'))).toBe(false);
});

async function reportFixture(channel, analytics=true, scenario='ok'){
  const reads=[];
  const provider=async(url,opts)=>{
    const u=new URL(url);
    if (u.pathname==='/v2/oauth/token/')return Response.json({access_token:'mock-tiktok',expires_in:3600,
      scope:'video.upload,user.info.basic,video.list',open_id:'test'});
    if(u.pathname==='/v2/video/list/'){
      expect(opts.method).toBe('POST');expect(JSON.parse(opts.body)).toEqual({max_count:10});
      reads.push('tiktok');
      return Response.json({data:{videos:[{id:'990011223344556677',title:'clip',view_count:0,share_count:2,like_count:4}]},error:{code:'ok'}});
    }
    if(u.pathname.endsWith('/333/media')){
      expect(opts.body).toBeUndefined();
      const expanded=u.searchParams.get('fields').includes('insights');
      reads.push(expanded?'insights':'media');
      if(scenario==='expired')return Response.json({error:{code:190}},{status:400});
      if(scenario==='partial'&&expanded)return Response.json({error:{code:10}},{status:403});
      return Response.json({data:[{id:'444',media_type:'IMAGE'},
        {id:'445',media_type:'VIDEO',caption:'clip',like_count:4,...(expanded?
          {insights:{data:[{name:'views',values:[{value:0}]},{name:'shares',values:[{value:2}]}]}}:{})}]});
    }
    return fetchImpl(url,opts);
  };
  const {call}=await fixture(provider);
  const auth=new URL((await call('alice','connect',{channel,analytics})).json().authorizeUrl);
  if(channel==='tiktok')expect(auth.searchParams.get('scope').includes('video.list')).toBe(analytics);
  const callback=new URL(auth.searchParams.get('redirect_uri'));
  callback.searchParams.set('state',auth.searchParams.get('state'));callback.searchParams.set('code','mock');
  const link=(await call('public',callback.href)).headers.Location;
  expect((await call('alice',link)).status).toBe(200);
  const {binding}=(await call('alice','status')).json().channels[channel];
  return {reads,call,query:(name='alice',extra={})=>call(name,channel+'/recent',{channel,binding,...extra})};
}
for(const channel of ['instagram','tiktok'])it(channel+' reads only connected profile videos, no uploads or leaked fields',async()=>{
  const {reads,query}=await reportFixture(channel);
  expect((await query('bob')).status).toBe(409);
  expect((await query('alice',{binding:'old'})).status).toBe(409);
  expect(reads).toEqual([]);
  const res=await query('alice',{accountId:'other',playlistId:'other'});
  expect(res.status).toBe(200);
  expect(res.json()).toEqual({videos:[{id:channel==='instagram'?'445':'990011223344556677',
    title:'clip',likes:'4',views:'0',shares:'2',comments:null}]});
  expect(reads).toHaveLength(1);
});
it('requires explicit TikTok video.list consent even with an overbroad token',async()=>{
  const {query,reads}=await reportFixture('tiktok',false);
  expect((await query()).status).toBe(403);expect(reads).toEqual([]);
});
it('keeps Instagram basic counts without reporting unavailable metrics as zero',async()=>{
  const {query,reads}=await reportFixture('instagram',false,'partial');
  expect((await query()).json().videos[0]).toMatchObject({views:null,shares:null,likes:'4'});
  expect(reads).toEqual(['insights','media']);
});
it('never retries an expired Instagram account',async()=>{
  const {query,reads,call}=await reportFixture('instagram',false,'expired');
  expect((await query()).status).toBe(401);expect((await query()).status).toBe(409);expect(reads).toEqual(['insights']);
  const status=async()=> (await call('alice','status')).json().channels.instagram;
  expect(await status()).toMatchObject({connected:false,reconnect:true});
  expect(await status()).not.toHaveProperty('label');
  expect(await status()).not.toHaveProperty('binding');
  expect((await call('alice','disconnect',{channel:'instagram'})).status).toBe(200);
  expect(await status()).not.toHaveProperty('reconnect');
});

it('discards a delayed grant after the originating Studio account logs out',async()=>{
  const started=Promise.withResolvers(), release=Promise.withResolvers();
  const {call,gateway}=await fixture(async(url,opts)=>{
    if(new URL(url).host==='oauth2.googleapis.com'){started.resolve();await release.promise}
    return fetchImpl(url,opts);
  });
  const auth=new URL((await call('alice','connect',{channel:'youtube'})).json().authorizeUrl);
  const redirect=new URL(auth.searchParams.get('redirect_uri'));
  redirect.searchParams.set('state',auth.searchParams.get('state'));
  redirect.searchParams.set('code','mock-code');
  const link=(await call('public',redirect.href)).headers.Location;
  const finish=call('alice',link);
  await started.promise;
  gateway.clear('alice','alice',true);
  release.resolve();
  expect((await finish).status).toBe(409);
  expect((await call('alice','status')).json().channels.youtube.connected).toBe(false);
});

describeMulti();
function describeMulti(){
  for (const channel of ['youtube','instagram','tiktok']) it(channel+' isolates multiple grants across restarts, owners, expiry and replacement',async()=>{
    let identity='1', expired='', pause;
    const reached=Promise.withResolvers(),resume=Promise.withResolvers();
    const writes=[];
    const {call,gateway}=await fixture(async(url,init)=>{
      const u=new URL(url),auth=init.headers?.Authorization??'',id=auth.split('grant-')[1];
      if(u.hostname==='oauth2.googleapis.com'||u.pathname.endsWith('/oauth/access_token')||u.pathname==='/v2/oauth/token/')
        return Response.json({access_token:'grant-'+identity,open_id:identity,expires_in:3600,
          scope:channel==='youtube'?'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly':'user.info.basic,video.upload,video.list'});
      if(!id)throw Error('unexpected unauthenticated request');
      if(expired===id)return Response.json({error:{code:190}},{status:401});
      if(u.pathname.endsWith('/me/accounts'))return Response.json({data:[{id,access_token:'grant-'+id,instagram_business_account:{id,username:'same'}}]});
      if(u.pathname.endsWith('/me'))return Response.json({id,instagram_business_account:{id}});
      if(u.pathname==='/v2/user/info/')return Response.json({data:{user:{open_id:id,display_name:'same'}}});
      if(u.pathname==='/youtube/v3/channels')return Response.json({items:[{id,snippet:{title:'same',customUrl:'@same'},contentDetails:{relatedPlaylists:{uploads:'p'+id}}}]});
      if(u.pathname==='/youtube/v3/playlistItems')return Response.json({items:[{contentDetails:{videoId:'1234567890'+id}}]});
      if(pause===id){reached.resolve();await resume.promise}
      if(u.pathname==='/youtube/v3/videos')return Response.json({items:[{id:'1234567890'+id,snippet:{channelId:id,title:'own '+id},statistics:{}}]});
      if(u.pathname==='/v2/video/list/')return Response.json({data:{videos:[{id,title:'own '+id}]}});
      if(u.pathname.endsWith('/'+id+'/media')&&!init.body)return Response.json({data:[{id,caption:'own '+id,media_type:'VIDEO'}]});
      if(u.pathname==='/upload/youtube/v3/videos'&&init.method==='POST'){
        writes.push(id);return new Response(null,{headers:{Location:'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=test'}});
      }
      if(u.pathname==='/upload/youtube/v3/videos'&&init.method==='PUT')return Response.json({id:'12345678901',status:{privacyStatus:'private'}});
      throw Error('unexpected provider write');
    });
    const connect=async(id,extra={mode:'add'})=>{
      identity=id;
      const start=await call('alice','connect',{channel,analytics:true,...extra});
      const redirect=new URL(new URL(start.json().authorizeUrl).searchParams.get('redirect_uri'));
      redirect.searchParams.set('state',new URL(start.json().authorizeUrl).searchParams.get('state'));
      redirect.searchParams.set('code','fixture');
      return (await call('alice',(await call('public',redirect.href)).headers.Location)).status;
    };
    const status=async(name='alice')=>(await call(name,'status')).json().channels[channel];
    const read=(binding,name='alice')=>call(name,channel+'/recent',{channel,binding});
    expect(await connect('1',{})).toBe(200);
    const one=(await status()).binding;
    expect(await connect('2')).toBe(200);
    gateway.clear('alice','alice',true);
    const both=await status(),two=both.accounts[1].binding;
    expect(both.accounts).toHaveLength(2);
    expect(both.accounts[0].binding).toBe(one);
    expect(both.accounts[0].label).toBe(both.accounts[1].label);
    expect(both.connected).toBe(false);
    expect(both.binding).toBeUndefined();
    expect(JSON.stringify(both)).not.toContain('grant-');
    expect((await status('bob')).accounts).toEqual([]);
    expect((await read(one,'bob')).status).toBe(409);
    expect((await call('alice','disconnect',{channel})).status).toBe(409);
    expect((await call('alice','verify',{channel})).status).toBe(409);
    expect((await call('alice','verify',{channel,binding:two})).status).toBe(200);
    expect((await read(one)).json().videos[0].title).toBe('own 1');
    expect((await read(two)).json().videos[0].title).toBe('own 2');
    expect(await connect('3',{mode:'reconnect',binding:one})).not.toBe(200);
    expect(await status()).toEqual(both);
    if(channel==='youtube'){
      const data=Buffer.alloc(2048);data.write('ftyp',4);
      const send=binding=>call('alice','upload',data,{channel,destination:'youtube:private',title:'test',confirmed:true,binding});
      expect((await send()).status).toBe(409);
      expect((await send('stale')).status).toBe(409);
      expect((await send(two)).status).toBe(201);
      expect(writes).toEqual(['2']);
    }
    expect(await connect('2')).toBe(200);
    const updated=await status();
    expect(updated.accounts).toHaveLength(2);
    expect(updated.accounts[1].binding).not.toBe(two);
    expect((await read(two)).status).toBe(409);
    expired='1';
    expect((await read(one)).status).toBe(401);
    expect((await status()).accounts[0].reconnect).toBe(true);
    if(channel==='tiktok')expect((await status()).accounts[0].analytics).toBe(true);
    expired='';
    expect(await connect('1',{mode:'reconnect',binding:one})).toBe(200);
    const fresh=(await status()).accounts[0].binding;
    expect(fresh).not.toBe(one);
    pause='1';
    const inflight=read(fresh);
    await reached.promise;
    try{expect((await call('alice','disconnect',{channel,binding:fresh})).json().revoked).toBe(false)}
    finally{resume.resolve()}
    expect((await inflight).status).toBe(409);
    expect((await status()).accounts).toEqual([updated.accounts[1]]);
    expect((await call('alice','disconnect',{channel,binding:fresh})).status).toBe(409);
    expect((await read(updated.accounts[1].binding)).status).toBe(200);
  });
}

it('offers sandbox login only to the configured Studio account, never based on request fields',async()=>{
  const config={NEKO_TIKTOK_SANDBOX_ACCOUNT:'alice',NEKO_TIKTOK_SANDBOX_KEY:'sandbox-test',
    NEKO_TIKTOK_SANDBOX_SECRET:'unused-secret',NEKO_TIKTOK_SANDBOX_REDIRECT_URI:env.VIMAX_TIKTOK_REDIRECT_URI};
  const {call,gateway}=await fixture(fetchImpl,config);
  expect(gateway.overview('alice').channels.tiktok.available).toBe(true);
  expect(gateway.overview('bob').channels.tiktok.available).toBe(false);
  expect((await call('bob','connect',{channel:'tiktok',name:'alice',sandbox:true})).status).toBe(409);
  const state=(await call('alice','status')).json().channels.tiktok;
  expect(state.sandbox).toBe(true);
  expect(JSON.stringify(state)).not.toContain('unused-secret');
  const auth=new URL((await call('alice','connect',{channel:'tiktok'})).json().authorizeUrl);
  expect(auth.searchParams.get('client_key')).toBe('sandbox-test');
  expect(auth.searchParams.get('disable_auto_auth')).toBe('1');
});
