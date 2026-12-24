// Run from the repository root on the public mirror, with full history.
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {sitePages,indexNowKey,sitemapXml,SITE_ORIGIN} from '../site-pages.mjs';
import {indexNowPayload,submitIndexNow} from './indexnow.mjs';

const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const source=p=>p.file?'web/public/site/'+p.file:'web/google-entry.mjs';
export function datesFor(pages,latest){
  return Object.fromEntries(pages.map(p=>{
    // The home shares its source with sign-in code, so a commit there does not date its content.
    if(!p.file)return [p.path,p.lastmod];
    const date=latest(source(p));
    if(!/^\d{4}-\d\d-\d\d$/.test(date))throw Error('Missing page history: '+p.path);
    return [p.path,date>p.lastmod?date:p.lastmod];
  }));
}
export function changedPaths(pages,files){
  // site-pages.mjs writes the head of the two homes; no other page's HTML comes from it.
  return pages.filter(p=>files.has(source(p))||(!p.file&&files.has('web/site-pages.mjs'))).map(p=>p.path);
}
async function main(){
  const dates=datesFor(sitePages,file=>git('log','-1','--format=%cs','--',file));
  const key=indexNowKey();
  if(process.argv[2]==='build'){
    writeFileSync('web/search-release.json',JSON.stringify({dates,key}));
    return;
  }
  if(process.argv[2]!=='notify'||!key||SITE_ORIGIN!=='https://nekostudio.app')throw Error('Invalid production notification configuration');
  const before=process.env.BEFORE_SHA;
  const paths=/^[a-f0-9]{40}$/.test(before)&&!/^0+$/.test(before)
    ?changedPaths(sitePages,new Set(git('diff','--name-only',before,'HEAD','--','web').split('\n')))
    :sitePages.map(p=>p.path);
  if(!paths.length)return console.log('No public content changes.');
  const response=await fetch(SITE_ORIGIN+'/sitemap.xml',{redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response.ok||await response.text()!==sitemapXml(dates))throw Error('Live sitemap mismatch');
  const result=await submitIndexNow(indexNowPayload({key,paths}),{fetchImpl:(url,opts)=>fetch(url,{...opts,redirect:'error',signal:AbortSignal.timeout(15000)})});
  console.log('IndexNow:',result.status,'URLs:',paths.length);
  if(!result.ok)throw Error('IndexNow submission failed');
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href)await main();
