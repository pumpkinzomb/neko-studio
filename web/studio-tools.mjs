import {checkTimeline} from './timeline.mjs';
import {lstat,realpath} from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {createEditStore} from './edit-store.mjs';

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
export function createStudioTools({root,appRoot,python,env,readBody,send,exists}){
  let db,timelineDb,scanning=false;
  const cache=new Map();
  return async (req,res,url)=>{
    const timeline=url.pathname==='/api/studio-timeline';
    const review=url.pathname==='/api/export-review';
    const fail=(status,error)=>send(res,status,{error});
    const get=!review&&req.method==='GET';
    if(!get&&(req.method!==(review?'POST':'PUT')||req.headers.origin!==url.origin||req.headers['content-type']?.split(';')[0]!=='application/json'))return fail(403,'origin');
    let body;
    try{body=get?{}:JSON.parse((await readBody(req,review?2048:1048576)).toString())}catch{return fail(400,'body')}
    const id=get?url.searchParams.get('session'):body?.session;
    if(typeof id!=='string'||!/^[A-Za-z0-9][\w-]{0,95}$/.test(id)||!await exists(id))return fail(404,'project');
    if(!review){
      if(!get&&(!Number.isSafeInteger(body.revision)||body.revision<0||(!timeline&&!validSnapshot(body.data))))return fail(400,'snapshot');
      try{
        if(timeline){
          if(!get){try{checkTimeline(body.data)}catch{return fail(400,'timeline')}}
          timelineDb??=createEditStore(root,'timeline');
          res.setHeader?.('Cache-Control','no-store');
          const entry=get?timelineDb.read(id):timelineDb.save(id,body.revision,body.data);
          return send(res,200,get&&url.searchParams.has('versionOnly')?{revision:entry.revision}:entry);
        }
        db??=createEditStore(root);
        const result=get?db.read(id):db.save(id,body.revision,body.data);
        return send(res,200,result);
      }catch(e){return e.statusCode===409?fail(409,'conflict'):fail(500,'storage')}
    }
    if(typeof body.name!=='string'||!/^cut-[\w-]{1,80}\.mp4$/.test(body.name))return fail(400,'file');
    const title=body.title;
    if(title&&(!Array.isArray(title.roi)||title.roi.length!==4||!title.roi.every(v=>Number.isFinite(v)&&v>=0&&v<=1)||title.roi[2]<=0||title.roi[3]<=0||title.roi[0]+title.roi[2]>1||title.roi[1]+title.roi[3]>1||!Number.isFinite(title.until)||title.until<=0||title.until>300||!Number.isFinite(title.sample)||title.sample<0||title.sample>=title.until))return fail(400,'title');
    const file=path.join(await realpath(root),'.working_dir',id,'exports',body.name);
    let stat;
    try{stat=await lstat(file);if(!stat.isFile()||await realpath(file)!==file||stat.size>2000000000)return fail(400,'file')}catch{return fail(404,'file')}
    const key=JSON.stringify([file,stat.size,stat.mtimeMs,title]);
    if(cache.has(key))return send(res,200,cache.get(key));
    if(scanning)return fail(409,'busy');
    scanning=true;
    try{
      const options={cwd:root,env};
      const py=python();
      const local=await run(py.command,[...py.args,'-m','agent_runtime.export_review'],options,{path:file,...(title?{title}:{})});
      if(!Array.isArray(local?.issues)||!Array.isArray(local?.checks)||!local.frames||!local.fps)return fail(422,'scan');
      let boxes=null;
      if(process.platform==='darwin')try{
        boxes=await run('/usr/bin/swift',['-suppress-warnings',path.join(appRoot,'agent_runtime/screen_review.swift'),file],options,{});
      }catch{ /* Still report the independent video checks. */ }
      const result={...local,boxes};
      if(boxes){if(cache.size>=8)cache.delete(cache.keys().next().value);cache.set(key,result)}
      return send(res,200,result);
    }catch{return fail(422,'scan')}
    finally{scanning=false}
  };
}
