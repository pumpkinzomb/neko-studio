// Operator-only check. Never expose the raw environment, credentials, or provider returns.
import {readFile,lstat} from 'node:fs/promises';
import {parseEnv} from 'node:util';
import {homedir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {readYoutubeConfig} from './youtube.mjs';
import {readTiktokConfig} from './tiktok.mjs';
import {readInstagramConfig} from './instagram.mjs';

const channels = {
  youtube:[readYoutubeConfig,'VIMAX_YOUTUBE_CLIENT_ID','VIMAX_YOUTUBE_CLIENT_SECRET','VIMAX_YOUTUBE_REDIRECT_URI'],
  instagram:[readInstagramConfig,'NEKO_META_APP_ID','NEKO_META_APP_SECRET','NEKO_META_CONFIG_ID','NEKO_INSTAGRAM_REDIRECT_URI'],
  'tiktok-sandbox':[env=>readTiktokConfig({
    VIMAX_TIKTOK_CLIENT_KEY:env.NEKO_TIKTOK_SANDBOX_KEY,
    VIMAX_TIKTOK_CLIENT_SECRET:env.NEKO_TIKTOK_SANDBOX_SECRET,
    VIMAX_TIKTOK_REDIRECT_URI:env.NEKO_TIKTOK_SANDBOX_REDIRECT_URI,
  }),'NEKO_TIKTOK_SANDBOX_ACCOUNT','NEKO_TIKTOK_SANDBOX_KEY','NEKO_TIKTOK_SANDBOX_SECRET','NEKO_TIKTOK_SANDBOX_REDIRECT_URI'],
  tiktok:[readTiktokConfig,'VIMAX_TIKTOK_CLIENT_KEY','VIMAX_TIKTOK_CLIENT_SECRET','VIMAX_TIKTOK_REDIRECT_URI'],
};

export async function channelFile(file) {
  let info;
  try { info=await lstat(file); }
  catch (error) { if(error.code==='ENOENT')return {}; throw error; }
  if(!info.isFile() || (info.mode & 0o077)!==0)
    throw Error('channels.env must be a private regular file (chmod 600)');
  return parseEnv(await readFile(file,'utf8'));
}

export function readiness(env,includeSandbox=false) {
  return Object.fromEntries(Object.entries(channels).filter(([name])=>includeSandbox||name!=='tiktok-sandbox').map(([name,[read,...keys]])=>{
    const missing=keys.filter(key=>!String(env[key]??'').trim());
    const callbackPath='/api/publishing/'+(name==='tiktok-sandbox'?'tiktok':name)+'/callback';
    const config=read(env);
    const originMismatch=!!env.NEKO_DOMAIN && config.available && config.origin!=='https://'+env.NEKO_DOMAIN;
    const status=missing.length?'missing':!config.available?config.reason:originMismatch?'originMismatch':'configured';
    return [name,{status,missing,callbackPath}];
  }));
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try {
    const vault=process.env.NEKO_ACCOUNT_HOME||path.join(homedir(),'.neko-studio');
    const env={...await channelFile(path.join(vault,'channels.env')),...process.env};
    const selected=process.argv.slice(2);
    if(selected.some(name=>!Object.hasOwn(channels,name)))throw Error();
    for(const [name,result] of Object.entries(readiness(env,selected.includes('tiktok-sandbox')))){
      if(selected.length&&!selected.includes(name))continue;
      console.log(name+': '+result.status+' '+result.callbackPath+
        (result.missing.length?' missing: '+result.missing.join(', '):''));
      if(result.status!=='configured')process.exitCode=1;
    }
  } catch {
    console.error('Check channels.env format, ownership and mode 0600. Arguments: youtube instagram tiktok tiktok-sandbox');
    process.exitCode=2;
  }
}
