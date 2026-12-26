// A headless Chromium driven over its own protocol. The headless shell has no window to open, and nothing is installed.
import {spawn} from 'node:child_process';
import {existsSync,mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import path from 'node:path';

function shell(){
  if(process.env.CHROME_HEADLESS_SHELL)return process.env.CHROME_HEADLESS_SHELL;
  for(const cache of [path.join(homedir(),'Library/Caches/ms-playwright'),path.join(homedir(),'.cache/ms-playwright')]){
    if(!existsSync(cache))continue;
    for(const build of readdirSync(cache).filter(n=>n.startsWith('chromium_headless_shell-')).sort().reverse())
      for(const dir of readdirSync(path.join(cache,build)))
        for(const name of ['chrome-headless-shell','headless_shell'])
          if(existsSync(path.join(cache,build,dir,name)))return path.join(cache,build,dir,name);
  }
  throw Error('No headless browser found. Set CHROME_HEADLESS_SHELL to a chrome-headless-shell binary');
}
export async function openBrowser(){
  const binary=shell(),profile=mkdtempSync(path.join(tmpdir(),'editor-example-'));
  // Only this machine's own page is reachable. Root, as in an image build, has no Chromium sandbox to enter.
  const child=spawn(binary,['--headless','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--disable-dev-shm-usage',...(process.getuid?.()===0?['--no-sandbox']:[]),'--remote-debugging-port=0','--mute-audio','--hide-scrollbars','--no-first-run','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']});
  const address=await new Promise((resolve,reject)=>{
    let log='';
    child.stderr.on('data',d=>{log+=d;const m=log.match(/ws:\/\/\S+/);if(m)resolve(m[0])});
    child.once('error',reject);child.once('exit',()=>reject(Error('Browser stopped: '+log.slice(-400))));
  });
  const socket=new WebSocket(address),waiting=new Map(),listeners=new Set();
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=()=>reject(Error('No browser connection'))});
  let id=0;
  socket.onmessage=({data})=>{
    const m=JSON.parse(data),w=waiting.get(m.id);
    if(!w){for(const f of listeners)f(m);return}
    waiting.delete(m.id);m.error?w.reject(Error(m.error.message)):w.resolve(m.result);
  };
  const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{waiting.set(++id,{resolve,reject});socket.send(JSON.stringify({id,method,params,sessionId}))});
  return {
    /** One isolated page. `script` runs before the page's own code. */
    async page({url,width,height,scale=1,mobile=false,theme,script=''}){
      const {browserContextId}=await send('Target.createBrowserContext');
      const {targetId}=await send('Target.createTarget',{url:'about:blank',browserContextId});
      const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
      const call=(method,params)=>send(method,params,sessionId),errors=[];
      listeners.add(m=>{
        if(m.sessionId!==sessionId)return;
        if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);
        if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')errors.push(m.params.args.map(a=>a.value??a.description).join(' ').slice(0,300));
      });
      await call('Page.enable');await call('Runtime.enable');
      const size=(width,height)=>call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:scale,mobile});
      await size(width,height);
      if(mobile)await call('Emulation.setTouchEmulationEnabled',{enabled:true});
      if(theme)await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:theme}]});
      if(script)await call('Page.addScriptToEvaluateOnNewDocument',{source:script});
      await call('Page.navigate',{url});
      const evaluate=async expression=>{
        const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
        if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
        return r.result.value;
      };
      return {errors,evaluate,size,
        async until(expression,ms=25000){
          for(const end=Date.now()+ms;Date.now()<end;await new Promise(r=>setTimeout(r,100)))if(await evaluate(expression).catch(()=>false))return;
          throw Error('Timed out: '+expression+'\n'+errors.join('\n'));
        },
        /** One real key press on whatever has the focus, as a keyboard sends it. */
        async key(key){
          const code={Tab:9,Enter:13,' ':32,End:35,Home:36,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40,Escape:27}[key];
          if(!code)throw Error('No such key: '+key);
          const text=key==='Enter'?'\r':key===' '?' ':undefined;
          await call('Input.dispatchKeyEvent',{type:text?'keyDown':'rawKeyDown',key,code:key===' '?'Space':key,windowsVirtualKeyCode:code,...(text?{text}:{})});
          await call('Input.dispatchKeyEvent',{type:'keyUp',key,code:key===' '?'Space':key,windowsVirtualKeyCode:code});
        },
        /** One real mouse event at a point; `held` keeps the left button down while moving. */
        mouse:(type,x,y,held=false)=>call('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'&&!held?'none':'left',buttons:type==='mouseReleased'||type==='mouseMoved'&&!held?0:1,clickCount:type==='mouseMoved'?0:1}),
        shot:async(options={})=>Buffer.from((await call('Page.captureScreenshot',{format:'png',...options})).data,'base64'),
        close:()=>send('Target.disposeBrowserContext',{browserContextId})};
    },
    async close(){
      const gone=new Promise(r=>child.once('exit',r));
      // The browser may leave before it answers, so its exit is what counts. One that does not leave is ended.
      send('Browser.close').catch(()=>{});
      const late=setTimeout(()=>child.kill('SIGKILL'),5000);
      await gone;clearTimeout(late);socket.close();
      rmSync(profile,{recursive:true,force:true});
    },
  };
}
