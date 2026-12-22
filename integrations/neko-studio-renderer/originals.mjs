import {stat as info, open, realpath, readFile, readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fingerprint, findInFolders, MEDIA_ID, writePrivateJson} from './media.mjs';

// Short-lived grants never enter results.json. Verify the actual returned
// bytes even on an index hit: a file may have changed since discovery.
export function originals(now) {
  const grants = new Map();
  let busy = false;
  function grant({token, ids}, folders, indexFile) {
    if (!/^[a-f0-9]{64}$/.test(token) || !Array.isArray(ids) || ids.length > 100) return;
    for (const [key, g] of grants) if (g.until <= now()) grants.delete(key);
    if (grants.size >= 8) return;
    const wanted = new Set(ids.filter(id => typeof id === 'string' && MEDIA_ID.test(id)));
    grants.set(token, {wanted, folders, indexFile, until: now() + 120000});
  }
  async function get(token, id) {
    const g = grants.get(token);
    if (!g || g.until <= now() || !g.wanted.has(id) || busy) return;
    busy = true;
    try {
      if (!g.files) {
        if (!g.folders.length) return {status:503};
        for (const folder of g.folders) await readdir(folder);
        const history = new Map();
        if (g.indexFile) {
          try {
            const entries = JSON.parse(await readFile(g.indexFile+'.links','utf8'));
            for (const [key,file] of entries) {
              if (g.folders.some(root=>file.startsWith(root+path.sep))) history.set(key,file);
            }
          } catch { /* first connection */ }
        }
        g.files = await findInFolders(g.folders, g.wanted, {indexFile:g.indexFile});
        for (const [key,file] of g.files) history.set(key,file);
        g.history = history;
        if (g.indexFile) await writePrivateJson(g.indexFile+'.links',[...history].slice(-2000)).catch(()=>{});
      }
      const file = g.files.get(id);
      if (!file) {
        const prev=g.history.get(id);
        if (!prev) return {status:410};
        try {
          if (await realpath(prev) !== prev) return {status:410};
          return {status:409};
        } catch (e) { return {status:e.code==='ENOENT'?410:503}; }
      }
      if (await realpath(file) !== file) return {status:410};
      const fd = await open(file, 'r');
      try {
        const stat = await fd.stat();
        if (!stat.isFile() || !Number.isSafeInteger(stat.size) || !stat.size) return {status:503};
        const block = 4 * 1024 ** 2;
        const {hex,leaves}=await fingerprint(fd,true);
        async function readPart(handle, offset) {
          const buf=Buffer.allocUnsafe(Math.min(block,stat.size-offset));
          for(let n=0;n<buf.length;){
            const {bytesRead}=await handle.read(buf,n,buf.length-n,offset+n);
            if(!bytesRead)throw Error('Original changed during read');
            n+=bytesRead;
          }
          return buf;
        }
        const digest=part=>createHash('sha256').update(part).digest();
        if(hex!==id.slice(6,70))return {status:409};
        // Admission was checked before hashing. A long scan must not expire
        // this request, but a replaced grant cannot authorize it.
        if(grants.get(token)!==g)return;
        g.wanted.delete(id);
        // Re-check each block before releasing bytes. Do not retain a whole movie in RAM.
        async function check(){
          try{
            if(await realpath(file)!==file)return 410;
            const current=await info(file);
            return ['ino','dev','size','mtimeMs','ctimeMs'].every(k=>current[k]===stat[k])?200:409;
          }catch(e){return e.code==='ENOENT'?410:503}
        }
        async function* chunks(start=0,end=stat.size-1){
          if(await realpath(file)!==file)throw Error('Original moved');
          const source=await open(file,'r');
          try{
            const current=await source.stat();
            if(!current.isFile()||current.size!==stat.size||current.ino!==stat.ino||current.dev!==stat.dev)throw Error('Changed original');
            for(let i=Math.floor(start/block);i*block<=end;i++){
              const part=await readPart(source,i*block);
              if(!digest(part).equals(leaves[i]))throw Error('Changed original');
              yield part.subarray(Math.max(0,start-i*block),end-i*block+1);
            }
          }finally{await source.close()}
        }
        return {check,chunks,size:stat.size,name:path.basename(file)};
      } finally { await fd.close(); }
    } catch (e) { return {status:e.code==='ENOENT'?410:503}; } finally { busy = false; }
  }
  return {grant, get};
}
