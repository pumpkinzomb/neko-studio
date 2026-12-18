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
  if(u.pathname.endsWith('me/accounts'))return Response.json({data:[{instagram_business_account:{id:'333',username:'cat'}}]});
  if(u.pathname.endsWith('/333/media'))return Response.json({id:'444'});
  if(u.host==='rupload.facebook.com')return Response.json({success:true});
  if(u.pathname.endsWith('/444'))return Response.json({status_code:'FINISHED'});
  if(u.pathname.endsWith('/333/media_publish'))return Response.json({id:'555'});
  throw Error('unexpected provider');
};
async function fixture(){
  root=await mkdtemp(path.join(tmpdir(),'studio-social-test-'));
  const accounts={};
  for(const name of ['alice','bob']){
    const home=path.join(root,name);await mkdir(path.join(home,'.vimax'),{recursive:true});
    accounts[name]={home,name,key:(name==='alice'?'af':'be').repeat(32)};
  }
  const gateway=channelGateway({env,fetchImpl});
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
it('does not publish when processing fails',async()=>{
  const count=calls.length;
  const ig=createInstagramAdapter(readInstagramConfig(env),{fetchImpl:(url,opts)=>url.includes('status_code')?Response.json({status_code:'ERROR'}):fetchImpl(url,opts)});
  await expect(ig.upload({accountId:'333',accessToken:'fake',title:'test',video:Buffer.alloc(2)})).rejects.toMatchObject({code:'uploadFailed'});
  expect(calls.slice(count).some(s=>s.endsWith('media_publish'))).toBe(false);
});
