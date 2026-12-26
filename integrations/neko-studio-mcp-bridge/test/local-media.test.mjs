import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {chmod,mkdir,mkdtemp,readFile,realpath,rename,rm,stat,symlink,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {it} from 'node:test';
import {createForwarder} from '../bridge.mjs';
import {linkedFile,localMedia} from '../local-media.mjs';
import {matchReference,scanOriginal} from '../local-source.mjs';
import {screening} from '../local-review.mjs';
import {findExport,recordExport} from '../../neko-studio-renderer/exports.mjs';
import {mediaId} from '../../neko-studio-renderer/media.mjs';

const never=async()=>{throw Error('dialog opened')};
/** A project folder bound in a temporary renderer home, with one linked source. */
async function project(t){
  const base=await realpath(await mkdtemp(path.join(tmpdir(),'studio-linked-')));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const p={home:path.join(base,'home'),index:path.join(base,'home/media-index.json')};
  const root=path.join(base,'film'),file=path.join(root,'Sources/raw.mp4');
  await localMedia(p,{project_id:'p',action:'init',path:root},never);
  await writeFile(file,'original bytes');
  return {base,p,root,file,id:await mediaId(file)};
}

it('finds a linked source by content, wherever it sits in the project folder',async t=>{
  const {p,root,file,id}=await project(t);
  assert.equal(await linkedFile(p,'p',id,[id]),file);
  const renamed=path.join(root,'Audio/other name.mp4');
  await rename(file,renamed);
  assert.equal(await linkedFile(p,'p',id,[id]),renamed);
});

it('leaves unlinked, unbound, moved and changed files to the dialog',async t=>{
  const {base,p,file,id}=await project(t);
  assert.equal(await linkedFile(p,'p',id,[]),null);
  assert.equal(await linkedFile(p,'p',id,undefined),null);
  assert.equal(await linkedFile(p,'unbound',id,[id]),null);
  assert.equal(await linkedFile(p,'p',id,[id]),file);
  // Same name and size, other content: neither the name nor the earlier index entry counts.
  await writeFile(file,'ORIGINAL BYTES');
  assert.equal(await linkedFile(p,'p',id,[id]),null);
  // A link out of the project folder is not a project file.
  await writeFile(path.join(base,'outside.mp4'),'original bytes');
  await rm(file);
  await symlink(path.join(base,'outside.mp4'),file);
  assert.equal(await linkedFile(p,'p',id,[id]),null);
});

it('does not trust an index entry whose hash is wrong',async t=>{
  const {p,file,id}=await project(t);
  const other='local/'+'f'.repeat(64)+'.mp4';
  await linkedFile(p,'p',id,[id]);
  await writeFile(p.index,(await readFile(p.index,'utf8')).replace(id,other));
  assert.equal(await linkedFile(p,'p',other,[other]),null);
  assert.ok(file);
});

it('scans, matches and transcribes a linked original with no dialog, else asks once',async t=>{
  const {p,file,id}=await project(t);
  const media={status:'ok',linkedSources:[id]};
  const find=(project,contentId)=>linkedFile(p,project,contentId,media.linkedSources);
  const used=[],vouched=[];
  const execute=async(cmd,argv,input)=>{
    const spec=JSON.parse(input);
    vouched.push(argv.includes('--verified')?argv.slice(argv.indexOf('--verified')+1).slice(0,2):spec.verified);
    used.push(spec.original??argv.at(-1));
    return Buffer.from(JSON.stringify(spec.original?{content:id,shots:[]}:{contentId:id,mode:'survey'}));
  };
  const scan={project_id:'p',contentId:id,mode:'survey'};
  await scanOriginal(scan,media,never,execute,find);
  const timeline={status:'ok',revision:1,clips:[{id:'c',contentId:id,durationMs:1000,cues:[]}]};
  await screening({project_id:'p',revision:1,mode:'speech',clip_id:'c'},timeline,never,execute,find);
  // Only the edited video is still chosen by hand.
  const asked=[];
  const choose=async(project,why)=>{asked.push(why);return '/chosen.mp4'};
  await matchReference({project_id:'p',contentId:id},media,choose,execute,find);
  assert.deepEqual(asked,['Select the reference edit to compare on this device']);
  assert.deepEqual(used,[file,file,file]);
  // The bytes were just hashed here, so the tools get the exact state of the file that hash belongs to.
  const s=await stat(file,{bigint:true}),stamp=[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':');
  assert.deepEqual(vouched,[stamp,[id,stamp],stamp]);
  await rm(file);
  asked.length=0;
  await scanOriginal(scan,media,choose,execute,find);
  assert.equal(asked.length,1);
  assert.equal(used.at(-1),'/chosen.mp4');
  assert.equal(vouched.at(-1),undefined);
  // A picked file with other content is still refused by the scanner's own hash check.
  await assert.rejects(scanOriginal(scan,media,choose,async()=>Buffer.from('{"contentId":"local/other","mode":"survey"}'),find));
});

const STUDIO='https://studio.example';
/** Screens `revision` of project p; returns what was opened, how often the dialog came up, and the reply. */
async function screen(p,revision,mode='frames',studio=STUDIO){
  let asked=0,opened;
  const out=await screening({project_id:'p',revision,mode,...(mode==='frames'?{times_ms:[0]}:{})},{status:'ok',revision,totalMs:1000,clips:[]},
    async()=>{asked++;return '/picked.mp4'},async(cmd,args)=>{opened=args[args.indexOf('-i')+1];return Buffer.alloc(100)},undefined,
    (project,wanted)=>findExport(p,{project,revision:wanted,studio}));
  const last=out.filter(x=>x.type==='text').at(-1).text;
  return {asked,opened,out,export:last.startsWith('{')?JSON.parse(last).export:undefined};
}
async function rendered(p,root,name,revision,at,extra={}){
  const file=path.join(root,'Exports',name);
  await writeFile(file,'video '+name);
  await recordExport(p,{project:'p',studio:STUDIO,revision,format:'none',file,...extra},()=>Date.parse(at));
  return file;
}

it('opens the one verified export of the requested revision without a dialog and says which it is',async t=>{
  const {base,p,root}=await project(t);
  const file=await rendered(p,root,'none-1.mp4',3,'2026-12-25T01:00:00Z');
  for(const mode of ['frames','blind_viewer']){
    const seen=await screen(p,3,mode);
    assert.deepEqual([seen.asked,seen.opened],[0,file]);
    assert.deepEqual(seen.export,{name:'none-1.mp4',revision:3,completedAt:'2026-12-25T01:00:00.000Z',format:'none',preview:false,verified:true});
    assert.ok(!JSON.stringify(seen.out).includes(base));
    assert.doesNotMatch(JSON.stringify(seen.out),/unverified/);
  }
});

it('takes the newest of several exports of one revision and never one of another',async t=>{
  const {p,root}=await project(t);
  const newest=await rendered(p,root,'b.mp4',3,'2026-12-25T02:00:00Z');
  const older=await rendered(p,root,'a.mp4',3,'2026-12-25T01:00:00Z');
  await rendered(p,root,'c.mp4',4,'2026-12-25T03:00:00Z');
  let seen=await screen(p,3);
  assert.deepEqual([seen.asked,seen.opened,seen.export.name,seen.export.completedAt],[0,newest,'b.mp4','2026-12-25T02:00:00.000Z']);
  // An edited newest file is skipped for the older one that still matches its record.
  await writeFile(newest,'VIDEO b.mp4');
  seen=await screen(p,3);
  assert.deepEqual([seen.asked,seen.opened],[0,older]);
  for(const revision of [2,5]){
    seen=await screen(p,revision);
    assert.deepEqual([seen.asked,seen.opened,seen.export],[1,'/picked.mp4',undefined]);
  }
});

it('asks when an export has no record or no proven revision, is partial, foreign, changed or gone',async t=>{
  const {base,p,root}=await project(t);
  const dialog=async(revision,studio)=>assert.equal((await screen(p,revision,'frames',studio)).asked,1);
  // Made before records existed: the file alone, however it is named, proves nothing.
  await writeFile(path.join(root,'Exports/none-r1.mp4'),'old');
  await dialog(1);
  await rendered(p,root,'unsaved.mp4',undefined,'2026-12-25T01:00:00Z');
  await rendered(p,root,'range.mp4',2,'2026-12-25T01:00:00Z',{partial:true});
  await dialog(1);await dialog(2);
  const file=await rendered(p,root,'good.mp4',3,'2026-12-25T01:00:00Z');
  await dialog(3,'http://localhost:4174');
  assert.equal((await screen(p,3)).asked,0);
  await writeFile(file,'VIDEO good.mp4');
  await dialog(3);
  await rm(file);
  await dialog(3);
  // A link to the same bytes elsewhere is not the recorded file.
  await writeFile(path.join(base,'copy.mp4'),'video good.mp4');
  await symlink(path.join(base,'copy.mp4'),file);
  await dialog(3);
  await assert.rejects(findExport(p,{project:'../p',revision:3,studio:STUDIO}));
});

it('reads a reference edit without a dialog when it is linked too',async t=>{
  const {p,root,file,id}=await project(t);
  const edit=path.join(root,'Sources/their cut.mp4');
  await writeFile(edit,'their cut');
  const reference_contentId=await mediaId(edit),media={status:'ok',linkedSources:[id,reference_contentId]};
  const find=(project,contentId)=>linkedFile(p,project,contentId,media.linkedSources);
  let request;
  const execute=async(cmd,argv,input)=>{request=JSON.parse(input);return Buffer.from(JSON.stringify({content:id,shots:[]}))};
  const args={project_id:'p',contentId:id,reference_contentId};
  const [part]=await matchReference(args,media,never,execute,find);
  assert.deepEqual([request.original,request.edit,request.edit_content],[file,edit,reference_contentId]);
  assert.equal(JSON.parse(part.text).reference,reference_contentId);
  await assert.rejects(matchReference(args,{status:'ok',linkedSources:[id]},never,execute,find),/Invalid source/);
  // Gone: ask, and still hand the expected hash to the matcher so another file is refused.
  await rm(edit);
  await matchReference(args,media,async()=>'/picked.mp4',execute,find);
  assert.deepEqual([request.edit,request.edit_content],['/picked.mp4',reference_contentId]);
});

it('takes an explicit path with the same safety checks and never overwrites',async t=>{
  const {base,p,root,file,id}=await project(t);
  const run=(action,given)=>localMedia(p,{project_id:'p',action,path:given},never);
  assert.deepEqual(await run('link',file),{name:'raw.mp4',contentId:id});
  const outside=path.join(base,'clip.mp4');
  await writeFile(outside,'second');
  await assert.rejects(run('link',outside),/inside this project/);
  await symlink(outside,path.join(root,'Sources/alias.mp4'));
  await assert.rejects(run('link',path.join(root,'Sources/alias.mp4')),/regular file/);
  await mkdir(path.join(root,'folder.mp4'));
  await assert.rejects(run('link',path.join(root,'folder.mp4')),/regular file/);
  if(process.platform!=='win32'){
    execFileSync('mkfifo',[path.join(root,'pipe.mp4')]);
    await assert.rejects(run('link',path.join(root,'pipe.mp4')),/regular file/);
  }
  await writeFile(path.join(base,'notes.txt'),'x');
  await assert.rejects(run('copy',path.join(base,'notes.txt')),/Unsupported/);
  for(const bad of ['clip.mp4','../clip.mp4','',null,7])await assert.rejects(run('copy',bad),/absolute/);
  await assert.rejects(run('copy',path.join(base,'missing.mp4')));
  const copied=await run('copy',outside);
  assert.ok(!JSON.stringify(copied).includes(base));
  await writeFile(outside,'third');
  for(const action of ['copy','move'])await assert.rejects(run(action,outside),{code:'EEXIST'});
  assert.equal(await readFile(path.join(root,'Sources/clip.mp4'),'utf8'),'second');
  assert.equal(await readFile(outside,'utf8'),'third');
  await assert.rejects(localMedia(p,{project_id:'q',action:'bind',path:outside},never),/directory/);
  await assert.rejects(localMedia(p,{project_id:'q',action:'bind',path:'/'},never),/directory/);
  // Without a path the dialog still decides.
  let asked=0;
  await localMedia(p,{project_id:'p',action:'link'},async()=>{asked++;return file});
  assert.equal(asked,1);
});

it('runs a whole local job through the bridge without a dialog and never sends the path to Studio',async t=>{
  const {base,root,file,id}=await project(t);
  const bin=path.join(base,'bin');
  await mkdir(bin);
  // Stands in for the offline Python tools: answers for the requested source.
  await writeFile(path.join(bin,'uv'),'#!/bin/sh\ncat >/dev/null\necho \'{"contentId":"'+id+'","mode":"survey","speech_review":{}}\'\n');
  await chmod(path.join(bin,'uv'),0o755);
  const seen=[];
  const linked=[];
  let newServer=false;
  const server=createServer(async(req,res)=>{
    let body='';
    for await(const c of req)body+=c;
    seen.push(body);
    const {id:rpc,method,params}=JSON.parse(body),{name,arguments:args}=params??{};
    if(method==='tools/list'){
      seen.pop();
      const tool=(name,...fields)=>({name,inputSchema:{type:'object',properties:Object.fromEntries(fields.map(f=>[f,{}]))}});
      res.setHeader('Content-Type','application/json');
      return res.end(JSON.stringify({jsonrpc:'2.0',id:rpc,result:{tools:[tool('timeline_read',...(newServer?['blind_source']:[])),tool('timeline_edit',...(newServer?['heard','note_ids']:[]))]}}));
    }
    if(name==='project_source_register')linked.push(args.contentId);
    const data=name==='media_list'?{status:'ok',linkedSources:linked}
      :name==='timeline_read'?{status:'ok',revision:1,totalMs:1000,clips:[{id:'c',contentId:id,durationMs:1000,cues:[]}]}
      :name==='project_source_register'?{status:'saved',contentId:args.contentId}:{status:'ok'};
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({jsonrpc:'2.0',id:rpc,result:{structuredContent:data,isError:false}}));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url='http://127.0.0.1:'+server.address().port+'/mcp',creds=path.join(base,'credentials.json');
  const login=scope=>writeFile(creds,JSON.stringify({url,resource:url,accessToken:'a',refreshToken:'r',expiresAt:Date.now()+3600_000,scope}));
  const env={PATH:process.env.PATH,NEKO_RENDERER_HOME:process.env.NEKO_RENDERER_HOME,NEKO_LOCAL_PROJECTS:process.env.NEKO_LOCAL_PROJECTS};
  const platform=Object.getOwnPropertyDescriptor(process,'platform');
  t.after(()=>{
    server.close();
    Object.defineProperty(process,'platform',platform);
    for(const [k,v] of Object.entries(env))if(v===undefined)delete process.env[k];else process.env[k]=v;
  });
  Object.defineProperty(process,'platform',{...platform,value:'darwin'});
  Object.assign(process.env,{PATH:bin+path.delimiter+process.env.PATH,NEKO_RENDERER_HOME:path.join(base,'home2'),NEKO_LOCAL_PROJECTS:'1'});
  let asked=0;
  const forward=createForwarder({file:creds,envUrl:undefined,choose:async()=>{asked++;throw Error('cancelled')}});
  const call=async(name,args)=>(await forward({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:{project_id:'p',...args}}}))[0];
  await login('read edit');
  assert.ok((await call('local_project_media',{action:'bind',path:root})).result);
  // Bound but not linked yet: reading is refused before anything opens.
  assert.ok((await call('local_source_scan',{contentId:id,mode:'survey'})).error);
  assert.equal(asked,0);
  const {elapsed_ms,...linkedNow}=JSON.parse((await call('local_project_media',{action:'link',path:file})).result.content[0].text);
  assert.ok(elapsed_ms>=0);
  assert.deepEqual(linkedNow,{name:'raw.mp4',contentId:id,registered:true});
  for(const start_ms of [0,300000,600000])assert.ok((await call('local_source_scan',{contentId:id,mode:'survey',start_ms})).result);
  assert.ok((await call('local_screening',{revision:1,mode:'speech',clip_id:'c'})).result);
  assert.equal(asked,0);
  // A wrong argument comes back with its reason and the time it took.
  const wrong=await call('local_source_scan',{contentId:id,mode:'survey',frames:3});
  assert.equal(wrong.error.data.category,'invalid_argument');assert.match(wrong.error.message,/frames belongs to mode evidence/);assert.ok(wrong.error.data.elapsed_ms>=0);
  // Updated before the server: it takes neither a caption pass nor the flag, so neither is started or kept.
  const tools=async()=>(await forward({jsonrpc:'2.0',id:2,method:'tools/list'}))[0].result.tools.map(x=>x.name);
  assert.ok(!(await tools()).includes('local_captions'));
  const calls=seen.length;
  assert.match((await call('local_captions',{revision:1})).error.message,/update_studio.*nothing was listened to/);
  assert.equal(seen.slice(calls).filter(b=>b.includes('timeline_edit')).length,0);
  await call('skills_resolve',{blind_source:true});await call('edit_compare',{});
  assert.equal(JSON.parse(seen.at(-1)).params.arguments.blind_source,undefined);
  newServer=true;
  assert.ok((await tools()).includes('local_captions'));
  // Blind mode stays on for later calls until it is taken back, also when they leave the flag out.
  const sent=()=>JSON.parse(seen.at(-1)).params.arguments;
  await call('timeline_import',{blind_source:true});await call('edit_compare',{});assert.equal(sent().blind_source,true);
  assert.match((await call('local_screening',{revision:1,mode:'frames',times_ms:[1]})).error.message,/Pass blind_source=false to leave blind mode/);
  // The other local tools go on working, also with the flag the bridge adds.
  assert.ok((await call('local_source_scan',{contentId:id,mode:'survey'})).result);
  // A finished edit stays closed as well, before Studio or a file is asked, and a tool without a project is blind too.
  let quiet=seen.length;
  assert.match((await call('local_reference_match',{contentId:id})).error.message,/blind_source.*finished edit/);
  assert.equal(seen.length,quiet);assert.equal(asked,0);
  await forward({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'settings_read',arguments:{}}});assert.equal(sent().blind_source,true);
  await call('edit_compare',{blind_source:false});await call('edit_compare',{});assert.equal(sent().blind_source,undefined);
  await forward({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'settings_read'}});assert.equal(sent()?.blind_source,undefined);
  // Sent together with the first blind call, on a bridge that has not even asked what the server can do.
  {
    const both=createForwarder({file:creds,envUrl:undefined}),go=(name,args)=>both({jsonrpc:'2.0',id:4,method:'tools/call',params:{name,arguments:{project_id:'p',...args}}});
    quiet=seen.length;
    await Promise.all([go('skills_resolve',{blind_source:true}),go('conversation_read',{}),go('edit_compare',{})]);
    assert.deepEqual(seen.slice(quiet).map(b=>JSON.parse(b).params.arguments.blind_source),[true,true,true]);
  }
  // Every local tool says what it does then, and one that does not is refused.
  const {LOCAL_BLIND,localBlindIssue,finishedFilm}=await import('../local-blind.mjs');
  assert.deepEqual((await tools()).filter(n=>n.startsWith('local_')).sort(),Object.keys(LOCAL_BLIND).sort());
  assert.match(localBlindIssue('local_brand_new'),/not been declared/);
  assert.ok(finishedFilm('/p','/p/Exports/a.mp4')&&!finishedFilm('/p','/p/Sources/a.mp4')&&!finishedFilm('/Exports/p','/Exports/p/a.mp4'));
  await rm(file);
  assert.ok((await call('local_source_scan',{contentId:id,mode:'survey'})).error);
  assert.equal(asked,1);
  // Any agent connection will do, whatever scope string it was saved with.
  for(const scope of ['read',undefined]){
    await login(scope);
    assert.ok((await call('local_project_media',{action:'bind',path:root})).result);
  }
  // For a render connection, or without the local opt-in, the call stops here, path and all.
  const before=seen.length;
  await login('render');
  assert.match((await call('local_project_media',{action:'bind',path:root})).error.message,/Local projects are off/);
  await login('read edit');
  process.env.NEKO_LOCAL_PROJECTS='0';
  assert.match((await call('local_project_media',{action:'bind',path:root})).error.message,/Local projects are off/);
  assert.equal(seen.length,before);
  assert.ok(!seen.join().includes(base));
});
