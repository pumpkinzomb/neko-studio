import {PublishError,providerFetch,readProviderJson} from './shared.mjs';
import {setTimeout as wait} from 'node:timers/promises';

const path='/api/publishing/instagram/callback';
const id=v=>typeof v==='string'&&/^[0-9]{1,40}$/.test(v);
export function readInstagramConfig(env){
  const {NEKO_META_APP_ID:app,NEKO_META_APP_SECRET:secret,NEKO_META_CONFIG_ID:config,
    NEKO_INSTAGRAM_REDIRECT_URI:redirectUri,NEKO_META_VERSION:version='v27.0'}=env;
  if(!app||!secret||!config||!redirectUri)return {available:false,reason:'notConfigured'};
  let u;
  try{u=new URL(redirectUri)}catch{return {available:false,reason:'redirectInvalid'}}
  if(!id(app)||!id(config)||!/^v\d+\.0$/.test(version)||u.protocol!=='https:'||u.pathname!==path||u.username||u.password||u.search||u.hash)
    return {available:false,reason:'redirectInvalid'};
  return {available:true,origin:u.origin,app,secret,config,version,redirectUri};
}

export function createInstagramAdapter(cfg,{fetchImpl=fetch,now=Date.now,sleep=wait}={}){
  const graph='https://graph.facebook.com/'+cfg.version+'/';
  const fail=code=>new PublishError(502,code,'Instagram could not confirm this step.');
  async function call(url,opts,code='uploadFailed',timeout=30000){
    const r=await providerFetch(fetchImpl,url,opts,timeout,code);
    const data=await readProviderJson(r);
    if(data?.error?.code===190)throw new PublishError(401,'expired','Reconnect Instagram.');
    if(!r.ok||!data||data.error)throw fail(code);
    return data;
  }
  const auth=token=>({Authorization:'Bearer '+token});
  return {
    id:'instagram',origin:cfg.origin,callbackPath:path,
    authorizeUrl({state}){
      return 'https://www.facebook.com/'+cfg.version+'/dialog/oauth?'+new URLSearchParams({
        client_id:cfg.app,config_id:cfg.config,redirect_uri:cfg.redirectUri,response_type:'code',state});
    },
    async exchangeCode(code){
      const token=await call(graph+'oauth/access_token',{method:'POST',body:new URLSearchParams({
        client_id:cfg.app,client_secret:cfg.secret,redirect_uri:cfg.redirectUri,code})},'tokenFailed');
      if(typeof token.access_token!=='string'||!token.access_token)throw fail('tokenFailed');
      // Exchange server-side. Only the Page credential is kept, never the user grant.
      const extended=await call(graph+'oauth/access_token',{method:'POST',body:new URLSearchParams({
        client_id:cfg.app,client_secret:cfg.secret,grant_type:'fb_exchange_token',fb_exchange_token:token.access_token})},'tokenFailed');
      if(typeof extended.access_token!=='string'||!extended.access_token)throw fail('tokenFailed');
      const pages=await call(graph+'me/accounts?fields=id%2Caccess_token%2Cinstagram_business_account%7Bid%2Cusername%7D&limit=100',
        {headers:auth(extended.access_token)},'tokenFailed');
      const eligible=pages.data?.filter(p=>id(p?.instagram_business_account?.id))||[];
      // Never silently pick the first Page when the consent grants multiple profiles.
      if(eligible.length!==1||pages.paging?.next)throw fail('chooseProfile');
      const page=eligible[0],profile=page.instagram_business_account;
      if(!id(page.id)||typeof page.access_token!=='string'||!page.access_token)throw fail('tokenFailed');
      return {accessToken:page.access_token,pageId:page.id,accountId:profile.id,label:profile.username?'@'+profile.username:profile.id};
    },
    async revoke(){return false}, // disconnect locally, not all Meta app permissions
    async verify(token){
      if(token.pageId){
        const page=await call(graph+'me?fields=id%2Cinstagram_business_account%7Bid%7D',
          {headers:auth(token.accessToken)},'tokenFailed');
        return page.id===token.pageId&&page.instagram_business_account?.id===token.accountId;
      }
      // Existing limited user grants remain valid until they expire.
      const pages=await call(graph+'me/accounts?fields=instagram_business_account%7Bid%2Cusername%7D&limit=100',
        {headers:auth(token.accessToken)},'tokenFailed');
      const profiles=pages.data?.map(p=>p.instagram_business_account).filter(p=>id(p?.id))||[];
      return profiles.length===1&&!pages.paging?.next&&profiles[0].id===token.accountId;
    },
    async recent(token){
      if(!id(token.accountId)||!await this.verify(token))
        throw new PublishError(409,'connectionChanged','Check Instagram account.');
      const fields='id,caption,media_type,media_product_type,like_count,comments_count';
      const read=async expanded=>{
        const url=graph+token.accountId+'/media?'+new URLSearchParams({
          fields:fields+(expanded?',insights.metric(views,shares)':''),
          limit:'10',
        });
        const response=await providerFetch(fetchImpl,url,{headers:auth(token.accessToken)},20000,'analyticsUnavailable');
        const body=await readProviderJson(response,256000);
        if(response.status===401||body?.error?.code===190)throw new PublishError(401,'expired','Reconnect Instagram.');
        if(response.status===429||[4,17,32,613].includes(body?.error?.code))
          throw new PublishError(429,'rateLimited','Instagram rate limit.');
        // Some accounts allow media reads but not insights. Never retry a publish.
        if(expanded && [400,403].includes(response.status) && [10,100,200].includes(body?.error?.code))
          return read(false);
        if(!response.ok||body?.error||!Array.isArray(body?.data))
          throw new PublishError(response.status===403?403:502,'analyticsUnavailable','Instagram report unavailable.');
        return body.data;
      };
      const items=await read(true);
      const count=n=>Number.isSafeInteger(n)&&n>=0?String(n):null;
      const videos=items.slice(0,10).filter(m=>m?.media_type==='VIDEO'||m?.media_product_type==='REELS').map(m=>{
        if(!id(m.id))throw new PublishError(502,'invalidReport','Invalid Instagram media.');
        const metric=name=>count(Array.isArray(m.insights?.data)
          ?m.insights.data.find(row=>row?.name===name)?.values?.[0]?.value:undefined);
        return {id:m.id,title:typeof m.caption==='string'?Array.from(m.caption).slice(0,120).join(''):'',
          views:metric('views'),shares:metric('shares'),likes:count(m.like_count),comments:count(m.comments_count)};
      });
      return {videos};
    },
    async upload({accessToken,accountId,title,video}){
      if(!id(accountId))throw fail('notConnected');
      const headers=auth(accessToken);
      const container=await call(graph+accountId+'/media',{method:'POST',headers,
        body:new URLSearchParams({media_type:'REELS',upload_type:'resumable',caption:title})});
      if(!id(container.id))throw fail('uploadFailed');
      const sent=await call('https://rupload.facebook.com/ig-api-upload/'+cfg.version+'/'+container.id,
        {method:'POST',headers:{Authorization:'OAuth '+accessToken,offset:'0',file_size:String(video.length),
        'Content-Type':'application/octet-stream'},body:video},'uploadFailed',1200000);
      if(sent.success!==true)throw fail('uploadFailed');
      for(let i=0;i<5;i++){
        if(i)await sleep(60000);
        const status=await call(graph+container.id+'?fields=status_code',{headers});
        if(status.status_code==='FINISHED'){
          const post=await call(graph+accountId+'/media_publish',{method:'POST',headers,
            body:new URLSearchParams({creation_id:container.id})},'instagramUnconfirmed');
          if(!id(post.id))throw fail('instagramUnconfirmed');
          return {channel:'instagram',mediaId:post.id};
        }
        if(status.status_code!=='IN_PROGRESS')throw fail('uploadFailed');
      }
      throw fail('processingTimeout');
    }
  };
}
