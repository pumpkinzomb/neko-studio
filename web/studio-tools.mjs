import {checkTimeline} from './timeline.mjs';
import {openedAt,saveOpen} from './open-version.mjs';
// Edit store snapshots may be up to 8 MiB (edit-store.mjs EDIT_STORE_MAX_BYTES), plus the request envelope.
const TIMELINE_BODY_LIMIT=8*1024*1024+65536;
import {lstat,realpath} from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {mediaId} from './render-jobs.mjs';

function run(command,args,options,input){
  return new Promise((resolve,reject)=>{
    const p=execFile(command,args,{...options,timeout:120000,maxBuffer:1024*1024},(err,stdout)=>{
      if(err)return reject(new Error('scanner'));
      try{resolve(JSON.parse(stdout))}catch{reject(new Error('output'))}
    });
    p.stdin.on('error',()=>{});p.stdin.end(JSON.stringify(input));
  });
}
const fields=['captions','transitions','look','links','music','offset','review','layout'];
export function validSnapshot(data){
  if(!data||typeof data.work!=='string'||!data.work||data.work.length>128||!data.fields||typeof data.fields!=='object'||Array.isArray(data.fields))return false;
  if(Object.keys(data).some(k=>k!=='fields'&&k!=='work'))return false;
  return fields.every(k=>data.fields[k]===null||typeof data.fields[k]==='string')&&Object.keys(data.fields).length===fields.length;
}
export function createStudioTools({root,appRoot,python,env,readBody,send,exists,stores}){
  const reviewer=createExportReviewer({appRoot,python,env});
  /** A hand edit is read once the creator pauses, never while a save waits. */
  const waiting=new Map();
  function readLater(id){
    if(!stores.pdMemory)return;
    clearTimeout(waiting.get(id));
    waiting.set(id,setTimeout(()=>{waiting.delete(id);void Promise.resolve(stores.pdMemory().consolidate?.(id)).catch(()=>{})},10_000).unref());
  }
  return async (req,res,url)=>{
    const timeline=url.pathname==='/api/studio-timeline';
    const review=url.pathname==='/api/export-review';
    const fail=(status,error)=>send(res,status,{error});
    // What the creator played. Their own page is the only source: no tool of an agent leads here.
    if(url.pathname==='/api/studio-views'){
      if(req.method!=='PUT'||req.headers.origin!==url.origin||req.headers['content-type']?.split(';')[0]!=='application/json')return fail(403,'origin');
      const id=url.searchParams.get('session');
      if(!id||!/^[A-Za-z0-9][\w-]{0,95}$/.test(id)||!stores.pdMemory||!await exists(id))return fail(404,'project');
      try{
        const {spans}=JSON.parse((await readBody(req,8192)).toString());
        await stores.pdMemory().viewed(id,spans);
        return send(res,200,{status:'saved'});
      }catch(e){return e instanceof SyntaxError||[400,413].includes(e.statusCode)?fail(400,'spans'):fail(500,'storage')}
    }
    const get=!review&&req.method==='GET';
    if(!get&&(req.method!==(review?'POST':'PUT')||req.headers.origin!==url.origin||req.headers['content-type']?.split(';')[0]!=='application/json'))return fail(403,'origin');
    let body;
    try{body=get?{}:JSON.parse((await readBody(req,review?2048:TIMELINE_BODY_LIMIT)).toString())}catch{return fail(400,'body')}
    const id=get?url.searchParams.get('session'):body?.session;
    if(typeof id!=='string'||!/^[A-Za-z0-9][\w-]{0,95}$/.test(id)||!await exists(id))return fail(404,'project');
    if(!review){
      if(!get&&(!Number.isSafeInteger(body.revision)||body.revision<0||(timeline?body.base!==undefined&&(!Number.isSafeInteger(body.base)||body.base<0):!validSnapshot(body.data))))return fail(400,'snapshot');
      try{
        if(timeline){
          if(!get){try{checkTimeline(body.data)}catch{return fail(400,'timeline')}}
          const timelineDb=stores.edits('timeline');
          res.setHeader?.('Cache-Control','no-store');
          if(get&&url.searchParams.has('versionOnly')&&timelineDb.version)return send(res,200,{revision:await timelineDb.version(id)});
          if(!get){const saved=await saveOpen(stores,id,body.revision,body.data,body.base);readLater(id);return send(res,200,saved)}
          const entry=await timelineDb.read(id);
          if(url.searchParams.has('versionOnly'))return send(res,200,{revision:entry.revision});
          // Since when the timeline holds this cut, so a browser knows whether its draft is from before that.
          return send(res,200,{...entry,opened_at:openedAt((await stores.edits('review').read(id)).data)});
        }
        const db=stores.edits('snapshot');
        const result=await (get?db.read(id):db.save(id,body.revision,body.data));
        return send(res,200,result);
      }catch(e){return e.statusCode===409?fail(409,'conflict'):fail(500,'storage')}
    }
    const result=await reviewer.review(root,id,body.name,body.title,body.cursor);
    if(result.status==='ok')return send(res,200,result.review);
    return fail({invalid:400,not_found:404,busy:409}[result.status]??422,result.reason);
  };
}

const EXPORT_NAME=/^cut-[\w-]{1,80}\.mp4$/;
const checkTitleProbe=title=>!title||(Array.isArray(title.roi)&&title.roi.length===4&&title.roi.every(v=>Number.isFinite(v)&&v>=0&&v<=1)&&title.roi[2]>0&&title.roi[3]>0&&title.roi[0]+title.roi[2]<=1&&title.roi[1]+title.roi[3]<=1&&Number.isFinite(title.until)&&title.until>0&&title.until<=300&&Number.isFinite(title.sample)&&title.sample>=0&&title.sample<title.until);

/**
 * Local checks of one exported cut (exports/cut-*.mp4): frame, audio and caption-area scans.
 * One scan at a time per process; finished results are cached by file size and time.
 * review(root, project, name, title?) -> {status:'ok', review} | {status, reason}
 */
export function createExportReviewer({appRoot,python,env}){
  let scanning=false;
  /** The regular exported file itself, or null. Never follows a link out of the exports folder. */
  async function exported(root,id,name){
    try{
      const file=path.join(await realpath(root),'.working_dir',id,'exports',name),stat=await lstat(file);
      return !stat.isFile()||await realpath(file)!==file||stat.size>2000000000?{reason:'invalid'}:{file,stat};
    }catch{return {reason:'not_found'}}
  }
  /** Decoded frames, sound and caption timing against `expected` (edit-review.mjs renderExpectations). */
  async function compare(root,id,name,expected){
    if(typeof name!=='string'||!EXPORT_NAME.test(name))return {status:'invalid',reason:'file'};
    const {file,stat,reason}=await exported(root,id,name);
    if(!file)return {status:reason,reason:'file'};
    if(scanning)return {status:'busy',reason:'busy'};
    scanning=true;
    try{
      const py=python();
      const result=await run(py.command,[...py.args,'-m','agent_runtime.render_compare'],{cwd:root,env},{path:file,expected});
      if(!result?.channels)return {status:'failed',reason:'scan'};
      const hash=(await mediaId(file)).slice(6,70),after=await lstat(file);
      if(after.size!==stat.size||after.mtimeMs!==stat.mtimeMs)return {status:'failed',reason:'changed'};
      return {status:'ok',hash,result};
    }catch{return {status:'failed',reason:'scan'}}
    finally{scanning=false}
  }
  const cache=new Map();
  async function review(root,id,name,title,cursor){
    const startFrame=cursor?.frame??0;
    if(cursor!=null&&(!Number.isSafeInteger(startFrame)||startFrame<1||startFrame>2147483647))return {status:'invalid',reason:'cursor'};
    if(typeof name!=='string'||!EXPORT_NAME.test(name))return {status:'invalid',reason:'file'};
    if(!checkTitleProbe(title))return {status:'invalid',reason:'title'};
    const {file,stat,reason}=await exported(root,id,name);
    if(!file)return {status:reason,reason:'file'};
    const stamp=String(stat.size)+':'+stat.mtimeMs;
    if(cursor!=null&&cursor.stamp!==stamp)return {status:'invalid',reason:'changed'};
    const key=JSON.stringify([file,stamp,title??null,startFrame]);
    if(cache.has(key))return {status:'ok',review:cache.get(key)};
    if(scanning)return {status:'busy',reason:'busy'};
    scanning=true;
    try{
      const options={cwd:root,env};
      const py=python();
      const local=await run(py.command,[...py.args,'-m','agent_runtime.export_review'],options,{path:file,startFrame,...(title?{title}:{})});
      if(!Array.isArray(local?.issues)||!Array.isArray(local?.checks)||!local.frames||!local.fps)return {status:'failed',reason:'scan'};
      let boxes=null;
      if(!startFrame&&process.platform==='darwin')try{
        boxes=await run('/usr/bin/swift',['-suppress-warnings',path.join(appRoot,'agent_runtime/screen_review.swift'),file],options,{});
      }catch{ /* Still report the independent video checks. */ }
      const after=await lstat(file);
      if(after.size!==stat.size||after.mtimeMs!==stat.mtimeMs)return {status:"failed",reason:"changed"};
      const result={...local,boxes,cursor:local.nextFrame?{frame:local.nextFrame,stamp}:null};
      if(boxes){if(cache.size>=8)cache.delete(cache.keys().next().value);cache.set(key,result)}
      return {status:'ok',review:result};
    }catch{return {status:'failed',reason:'scan'}}
    finally{scanning=false}
  }
  return {review,compare};
}
