import {watchFile,unwatchFile} from 'node:fs';
import path from 'node:path';

// Publish only after a store has committed. Never fail a successful write
// because a viewer disconnected. Keep both sync and async store contracts.
export function notifyWrites(store,methods,tell){
  if(!tell)return store;
  const wrapped={...store};
  for(const method of methods){
    wrapped[method]=(...args)=>{
      const done=result=>{
        try{tell(args[0])}catch{/* reconnect will read the committed record */}
        return result;
      };
      const result=store[method](...args);
      return result?.then?result.then(done):done(result);
    };
  }
  return wrapped;
}

// One instance per account worker. Events invalidate views, never transport
// project content. A fresh snapshot after every connection covers missed writes.
export function historyStream(localRoot){
  const viewers=new Set();
  let timer,heartbeat;
  const files=localRoot?['sessions.json','logs/loop_history.jsonl','studio.sqlite3','studio.sqlite3-wal',
    'conversations.sqlite3','conversations.sqlite3-wal'].map(f=>path.join(localRoot,'.vimax',f)):[];
  function send(data){
    for(const r of viewers){
      if(r.destroyed||r.writableEnded)continue;
      if(r.writableNeedDrain){r.destroy();continue}
      r.write(data);
    }
  }
  function changed(){
    if(!viewers.size||timer)return;
    timer=setTimeout(()=>{timer=null;send('data: changed\n\n')},120);
  }
  function disk(now,old){
    if(now.mtimeMs!==old.mtimeMs||now.size!==old.size||now.ino!==old.ino)changed();
  }
  function open(response){
    response.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no'});
    viewers.add(response);
    if(viewers.size===1){
      heartbeat=setInterval(()=>send(': keepalive\n\n'),15000);
      // Separate local MCP/CLI processes share files, not JS callbacks.
      for(const file of files)watchFile(file,{persistent:false,interval:500},disk);
    }
    response.on('close',()=>{
      viewers.delete(response);
      if(viewers.size)return;
      clearInterval(heartbeat);clearTimeout(timer);timer=null;
      for(const file of files)unwatchFile(file,disk);
    });
    response.write('retry: 1500\ndata: ready\n\n');
  }
  return {open,changed};
}
