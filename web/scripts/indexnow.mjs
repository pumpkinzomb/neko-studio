#!/usr/bin/env node
// Tell IndexNow search engines (Bing, Naver, Yandex, Seznam, …) that the public pages changed.
//
//   NEKO_INDEXNOW_KEY=<key> NEKO_DOMAIN=nekostudio.app node web/scripts/indexnow.mjs            # dry run: print the payload
//   NEKO_INDEXNOW_KEY=<key> NEKO_DOMAIN=nekostudio.app node web/scripts/indexnow.mjs --submit   # check the live key file, then send
//
// Options: --submit, --endpoint <url> (default api.indexnow.org), --path /a,/b (default: every sitemap URL).
// The deployed server must run with the same NEKO_INDEXNOW_KEY so https://<domain>/<key>.txt answers with the key.
import {pathToFileURL} from 'node:url';
import {SITE_ORIGIN,indexNowKey,sitePages} from '../site-pages.mjs';

export const INDEXNOW_ENDPOINT='https://api.indexnow.org/indexnow';

/** IndexNow JSON body for the given paths on `origin` (indexnow.org protocol). */
export function indexNowPayload({key,origin=SITE_ORIGIN,paths=sitePages.map(page=>page.path)}){
  if(!indexNowKey({NEKO_INDEXNOW_KEY:key}))throw Error('IndexNow key must be 8-128 letters, digits or dashes');
  return {host:new URL(origin).host,key,keyLocation:origin+'/'+key+'.txt',urlList:paths.map(path=>new URL(path,origin).href)};
}

/** Verifies the key file is live, then posts the payload. 200 and 202 are success. */
export async function submitIndexNow(payload,{endpoint=INDEXNOW_ENDPOINT,fetchImpl=fetch}={}){
  const keyFile=await fetchImpl(payload.keyLocation,{redirect:'error'});
  const body=keyFile.ok?(await keyFile.text()).trim():'';
  if(body!==payload.key)return {ok:false,status:keyFile.status,reason:'key file '+payload.keyLocation+' does not return the key'};
  const response=await fetchImpl(endpoint,{method:'POST',headers:{'Content-Type':'application/json; charset=utf-8'},body:JSON.stringify(payload)});
  return {ok:response.status===200||response.status===202,status:response.status};
}

function parseArgs(argv){
  const args={submit:false,endpoint:INDEXNOW_ENDPOINT,paths:undefined};
  for(let i=0;i<argv.length;i++){
    if(argv[i]==='--submit')args.submit=true;
    else if(argv[i]==='--endpoint')args.endpoint=argv[++i];
    else if(argv[i]==='--path')args.paths=argv[++i].split(',').filter(Boolean);
    else throw Error('Unknown option '+argv[i]);
  }
  return args;
}

if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
  try{
    const key=indexNowKey();
    if(!key)throw Error('Set NEKO_INDEXNOW_KEY (8-128 letters, digits or dashes)');
    const args=parseArgs(process.argv.slice(2));
    const payload=indexNowPayload({key,paths:args.paths});
    if(!args.submit){
      console.log(JSON.stringify(payload,null,2));
      console.log('\nDry run. Add --submit to send '+payload.urlList.length+' URLs to '+args.endpoint);
    }else{
      const result=await submitIndexNow(payload,{endpoint:args.endpoint});
      console.log(JSON.stringify(result));
      process.exitCode=result.ok?0:1;
    }
  }catch(error){
    console.error(error.message);
    process.exitCode=2;
  }
}
