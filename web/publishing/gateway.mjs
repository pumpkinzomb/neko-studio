import {uploadQuota} from './uploadQuota.mjs';
import {createPublishingRoute} from './index.mjs';
import {readYoutubeConfig} from './youtube.mjs';
import {readTiktokConfig} from './tiktok.mjs';
import {readInstagramConfig} from './instagram.mjs';
import {createCipheriv,createDecipheriv,hkdfSync,randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import path from 'node:path';

function tokenStore(session){
  const key=hkdfSync('sha256',Buffer.from(session.key,'hex'),'studio','oauth-v1:'+session.name,32);
  const file=path.join(session.home,'.vimax','channels.enc');
  let tokens={};
  try{
    const bytes=readFileSync(file);
    const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
    decipher.setAuthTag(bytes.subarray(12,28));
    tokens=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString());
  }catch(e){if(e.code!=='ENOENT')throw e}
  function save(){
    const iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',key,iv);
    const payload=Buffer.concat([cipher.update(JSON.stringify(tokens)),cipher.final()]);
    const temp=file+'.'+randomBytes(12).toString('hex');
    writeFileSync(temp,Buffer.concat([iv,cipher.getAuthTag(),payload]),{mode:0o600,flag:'wx'});
    renameSync(temp,file);
  }
  return {tokens,save,pending:{}};
}

// Sandbox credentials are never mapped into the global TikTok configuration.
// Only the exact Studio account selected by the operator can use test grants.
export function publishingEnv(env,name){
  if(!name || env.NEKO_TIKTOK_SANDBOX_ACCOUNT!==name)return env;
  return {...env,
    VIMAX_TIKTOK_CLIENT_KEY:env.NEKO_TIKTOK_SANDBOX_KEY,
    VIMAX_TIKTOK_CLIENT_SECRET:env.NEKO_TIKTOK_SANDBOX_SECRET,
    VIMAX_TIKTOK_REDIRECT_URI:env.NEKO_TIKTOK_SANDBOX_REDIRECT_URI,
  };
}

// Shared registered callbacks never accept account names or destinations from the provider.
// Only a short-lived opaque ticket returns to the initiating account origin.
export function channelGateway({receiptsFor,env=process.env,fetchImpl=fetch,now=Date.now,quota=uploadQuota({env,now})}={}){
  const routes=new Map(),pending=new Map(),tickets=new Map();
  const prefix='/api/publishing/';
  function remember(map,key,entry,ms){
    map.set(key,{...entry,until:now()+ms});
    setTimeout(()=>map.delete(key),ms).unref();
  }
  function clear(name,sid,last){
    for(const map of [pending,tickets])for(const [k,v] of map)if(v.sid===sid)map.delete(k);
    routes.get(name)?.endSession(sid);
    if(last)routes.delete(name);
  }
  async function handle(req,res,url,session,sid){
    const reject=()=>{res.writeHead(403);res.end('Connection expired. Return to Studio and try again.');return true};
    if(!url.pathname.startsWith(prefix))return false;
    if(url.pathname.endsWith('/callback')){
      const state=url.searchParams.get('state');
      const item=pending.get(state);
      if(req.method!=='GET'||!item||item.until<=now()||url.host!==item.callback.host||url.pathname!==item.callback.pathname)return reject();
      pending.delete(state);
      const ticket=randomBytes(32).toString('hex');
      remember(tickets,ticket,{...item,query:url.search},60000);
      res.writeHead(303,{Location:item.origin+prefix+'finish?ticket='+ticket,'Referrer-Policy':'no-referrer'});
      res.end();return true;
    }
    if(!session||!sid)return reject();
    if(url.pathname===prefix+'finish'){
      const ticket=url.searchParams.get('ticket');
      const item=tickets.get(ticket);
      if(req.method!=='GET'||!item||item.until<=now()||item.sid!==sid||item.origin!==url.origin)return reject();
      tickets.delete(ticket);
      url=new URL(item.callback.pathname+item.query,item.origin);
    }
    if(!routes.has(session.name)){
      const account=tokenStore(session);
      const selected=publishingEnv(env,session.name);
      account.tiktokSandbox=selected!==env;
      account.origin=url.origin;
      account.onState=(state,callback,sessionId)=>remember(pending,state,{callback:new URL(callback),origin:account.origin,sid:sessionId},600000);
      routes.set(session.name,createPublishingRoute({receipts:receiptsFor?.(session.name,session.home),account,env:selected,fetchImpl,now,quota,actor:session.name}));
    }
    req.studioSession=sid;
    return routes.get(session.name).handle(req,res,url);
  }
  /** Channels this deployment offers and the account's YouTube allowance today. No tokens, secrets or connection state. */
  function overview(name){
    const youtube=readYoutubeConfig(env).available;
    return {channels:{youtube:{available:youtube,...(youtube?{quota:quota.status(name)}:{})},
      tiktok:{available:readTiktokConfig(publishingEnv(env,name)).available},instagram:{available:readInstagramConfig(env).available}}};
  }
  return {handle,clear,overview};
}
