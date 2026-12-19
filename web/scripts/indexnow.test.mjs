import {it,expect,afterEach} from 'vitest';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {indexNowPayload,submitIndexNow,INDEXNOW_ENDPOINT} from './indexnow.mjs';
import {sitePages} from '../site-pages.mjs';

const KEY='3f9a6c2e8b7d4e1fa0c5';
const servers=[];
afterEach(()=>{for(const server of servers.splice(0))server.close()});

// A local stand-in for both the site (key file) and the IndexNow endpoint. Never the real api.indexnow.org.
async function fakeIndexNow({keyBody=KEY,status=202}={}){
  const posts=[];
  const server=createServer(async(req,res)=>{
    if(req.method==='GET'&&req.url==='/'+KEY+'.txt'){res.writeHead(200,{'Content-Type':'text/plain'});return res.end(keyBody)}
    if(req.method==='POST'&&req.url==='/indexnow'){
      let body='';for await(const chunk of req)body+=chunk;
      posts.push({type:req.headers['content-type'],body:JSON.parse(body)});
      res.writeHead(status);return res.end();
    }
    res.writeHead(404);res.end();
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');servers.push(server);
  return {origin:'http://127.0.0.1:'+server.address().port,posts};
}

it('builds the IndexNow payload from every sitemap URL',()=>{
  const payload=indexNowPayload({key:KEY,origin:'https://nekostudio.app'});
  expect(payload).toMatchObject({host:'nekostudio.app',key:KEY,keyLocation:'https://nekostudio.app/'+KEY+'.txt'});
  expect(payload.urlList).toEqual(sitePages.map(page=>'https://nekostudio.app'+page.path));
  expect(payload.urlList).toContain('https://nekostudio.app/guides/claude-video-editing');
  expect(()=>indexNowPayload({key:'bad key'})).toThrow();
  expect(INDEXNOW_ENDPOINT).toBe('https://api.indexnow.org/indexnow');
});

it('checks the live key file before posting and reports 202 as success',async()=>{
  const site=await fakeIndexNow();
  const payload=indexNowPayload({key:KEY,origin:site.origin,paths:['/','/guides']});
  expect(await submitIndexNow(payload,{endpoint:site.origin+'/indexnow'})).toEqual({ok:true,status:202});
  expect(site.posts).toEqual([{type:'application/json; charset=utf-8',body:payload}]);
});

it('does not post when the key file is missing or wrong, and reports endpoint errors',async()=>{
  const wrong=await fakeIndexNow({keyBody:'something-else'});
  const result=await submitIndexNow(indexNowPayload({key:KEY,origin:wrong.origin}),{endpoint:wrong.origin+'/indexnow'});
  expect(result.ok).toBe(false);
  expect(result.reason).toContain('does not return the key');
  expect(wrong.posts).toEqual([]);
  const rejecting=await fakeIndexNow({status:403});
  expect(await submitIndexNow(indexNowPayload({key:KEY,origin:rejecting.origin}),{endpoint:rejecting.origin+'/indexnow'})).toEqual({ok:false,status:403});
});

it('the CLI dry-runs by default and refuses to start without a key',async()=>{
  const run=env=>new Promise(resolve=>execFile(process.execPath,[fileURLToPath(new URL('./indexnow.mjs',import.meta.url))],
    {env:{PATH:process.env.PATH,...env}},(error,stdout,stderr)=>resolve({code:error?.code??0,stdout,stderr})));
  const dry=await run({NEKO_INDEXNOW_KEY:KEY,NEKO_DOMAIN:'studio.example.test'});
  expect(dry.code).toBe(0);
  expect(dry.stdout).toContain('"keyLocation": "https://studio.example.test/'+KEY+'.txt"');
  expect(dry.stdout).toContain('Dry run.');
  const missing=await run({});
  expect(missing.code).toBe(2);
  expect(missing.stderr).toContain('Set NEKO_INDEXNOW_KEY');
});
