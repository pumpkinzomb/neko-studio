// Loopback layout preview. No login routes, account cookies or database.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {googleEntry} from '../google-entry.mjs';
import {landingFile,withSiteOrigin} from '../site-pages.mjs';
// 4186 belongs to one checkout at a time; another worktree can take its own port.
const port=Number(process.env.NEKO_LANDING_PORT||4186);
const app=googleEntry('nekostudio.app',{NEKO_GOOGLE_CLIENT_ID:'preview.apps.googleusercontent.com',NEKO_LOGIN_MASTER:'ab'.repeat(32)},undefined,{apple:true});
createServer(async(req,res)=>{
  const path=req.url.split('?')[0];
  const fail=()=>res.writeHead(404).end();
  if(req.method!=='GET'||req.headers.host!=='127.0.0.1:'+port)return fail();
  res.setHeader('Cache-Control','no-store');
  try{
    const board = new Map([['/wordmark/', ['index.html','text/html; charset=utf-8']],['/wordmark/board.css',['board.css','text/css']],['/wordmark/space-grotesk.woff2',['space-grotesk.woff2','font/woff2']]]).get(path);
    if(board){
      const data=await readFile(new URL('../../docs/design/wordmark/'+board[0],import.meta.url));
      return res.writeHead(200,{'Content-Type':board[1],'Content-Security-Policy':"default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:"}).end(data);
    }
    const file=landingFile(path);
    if(file){
      const html=await readFile(new URL('../public/site/'+file,import.meta.url),'utf8');
      return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(withSiteOrigin(html));
    }
    if(path==='/'||path==='/en/')return await app.handle({
      req:{method:'GET',headers:{}},url:new URL(path,'https://nekostudio.app'),
      res:{setHeader(k,v){if(k==='Content-Security-Policy')res.setHeader(k,v+"; form-action 'none'")}},
      send:(s,h)=>res.writeHead(s,{'Content-Type':'text/html; charset=utf-8'}).end(h.replace('class="sign"','class="sign" inert'))
    });
    if(!/^\/site\/[a-z0-9-]+\.(js|woff2|css|svg|png|webp|html)$/.test(path))return fail();
    const data=await readFile(new URL((path==='/site/motion.js'?'../dist':'../public')+path,import.meta.url));
    res.setHeader('Content-Type',({js:'text/javascript',css:'text/css',woff2:'font/woff2',svg:'image/svg+xml',png:'image/png',webp:'image/webp',html:'text/html; charset=utf-8'})[path.split('.').pop()]);
    res.end(data);
  }catch{fail()}
}).listen(port,'127.0.0.1');
