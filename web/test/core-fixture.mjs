// A small Studio with synthetic media for the video core tests. No provider, no real project.
import {execFileSync} from 'node:child_process';
import {copyFileSync,mkdtempSync} from 'node:fs';
import {copyFile,mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createLocalStores} from '../local-stores.mjs';
import {createProjectTools} from '../project-tools.mjs';
import {createMediaInspector} from '../media-evidence.mjs';
import {cutDigest} from '../render-origin.mjs';
import {editDigest} from '../edit-review.mjs';
import {arrangeTimeline} from '../timeline.mjs';
import {mediaId} from '../render-jobs.mjs';

const repo=fileURLToPath(new URL('../../',import.meta.url));
const works=(cmd,...args)=>{try{execFileSync(cmd,args,{stdio:'ignore'});return true}catch{return false}};
export const canDecode=works('ffmpeg','-version')&&works('ffprobe','-version')&&works('python3','--version');
export const canMatch=canDecode&&works('python3','-c','import numpy');
export const inspectorEnv={PATH:process.env.PATH,PYTHONPATH:repo,PYTHONDONTWRITEBYTECODE:'1'};
const output={fps:25,resolution:720,quality:'standard'};
export const endpoint={baseUrl:'https://llm.example/v1',apiKey:'sk-test',model:'test-model'};

// One encode per distinct film in a test file; every project gets its own copy.
let reel;const made=new Map();
/** Colours in order, two seconds each, silent until `sound` seconds (never when undefined). */
export function film(file,colours,sound,rate=25){
 const key=JSON.stringify([colours,sound,rate]);
 if(!made.has(key)){
  reel??=mkdtempSync(path.join(tmpdir(),'video-core-reel-'));
  const target=path.join(reel,made.size+'.mp4');
  encode(target,colours,sound,rate);made.set(key,target);
 }
 copyFileSync(made.get(key),file);
}
/** 400 s without words where everything happens late: a 200 ms flash at 330 s, a figure at 350 s, a tone from 380 s. `earlier` moves it all. */
export function lateFilm(earlier=0){
 const key='late'+earlier,at=t=>t-earlier;
 if(!made.has(key)){
  reel??=mkdtempSync(path.join(tmpdir(),'video-core-reel-'));
  const target=path.join(reel,key+'.mp4');
  execFileSync('ffmpeg',['-v','error','-nostdin','-y','-f','lavfi','-i','color=gray:s=160x90:r=25:d=400','-f','lavfi','-i','sine=440:r=8000:d=400','-filter_complex',
   `[0]drawbox=c=white:t=fill:enable='between(t,${at(329.99)},${at(330.19)})',drawbox=x=60:y=30:w=30:h=40:c=black:t=fill:enable='gte(t,${at(349.99)})'[v];[1]volume='if(lt(t,${at(380)}),0,1)':eval=frame[a]`,
   '-map','[v]','-map','[a]','-c:v','mpeg4','-g','250','-c:a','aac',target]);
  made.set(key,target);
 }
 return made.get(key);
}
export const dropFilms=async()=>{if(reel)await rm(reel,{recursive:true,force:true});reel=undefined;made.clear()};
function encode(file,colours,sound,rate){
 const seconds=colours.length*2;
 const args=colours.flatMap(c=>['-f','lavfi','-i',`color=${c}:s=160x90:r=${rate}:d=2`]);
 const graph=colours.map((_,i)=>`[${i}]`).join('')+`concat=n=${colours.length}[v]`+
  (sound===undefined?'':`;[${colours.length}]volume='if(lt(t,${sound}),0,1)':eval=frame[a]`);
 execFileSync('ffmpeg',['-v','error','-nostdin','-y',...args,...(sound===undefined?[]:['-f','lavfi','-i',`sine=440:d=${seconds}`]),
  '-filter_complex',graph,'-map','[v]',...(sound===undefined?[]:['-map','[a]']),'-c:v','mpeg4','-c:a','aac',file]);
}
export const cut=(heading,...lengths)=>({version:1,heading,clips:lengths.map((durationMs,i)=>({id:'c'+(i+1),path:'uploads/raw.mp4',name:'n',startMs:i*20_000,durationMs,fit:true,focusX:.5,cues:[]}))});

export async function studio({timeline=true,services={},memory,projects=['p1','p2']}={}){
 const home=await mkdtemp(path.join(tmpdir(),'video-core-'));
 for(const p of projects)for(const d of ['uploads','exports','.render-origins'])await mkdir(path.join(home,'.working_dir',p,d),{recursive:true});
 await mkdir(path.join(home,'.vimax'));
 await writeFile(path.join(home,'.vimax','sessions.json'),JSON.stringify({sessions:Object.fromEntries(projects.map(p=>[p,{session_id:p,project_name:'Secret title '+p}]))}));
 const local=createLocalStores(home),stores={...local,...(memory?{pdMemory:()=>memory}:{})};
 const inspectMedia=createMediaInspector({python:()=>({command:'python3',args:[]}),env:inspectorEnv});
 const all={...(canDecode?{inspectMedia:(...a)=>inspectMedia(home,...a)}:{}),...services};
 const tools=createProjectTools({home,stores,services:all});
 const ctx={projects:null,scopes:['read','edit'],source:'mcp',author:'Agent'};
 if(timeline)local.edits('timeline').save('p1',0,timeline===true?cut('Secret heading',4000,2000):timeline);
 return {home,stores,services:all,tools,ctx,at:(p,...f)=>path.join(home,'.working_dir',p,...f),
  call:(name,args={},who={})=>tools.call(name,{project_id:'p1',...args},{...ctx,...who}),
  /** Writes an export and the record that it is a full render of this draft. */
  async exported(name,colours,sound,draft,project='p1',extra={}){
   const file=path.join(home,'.working_dir',project,'exports',name);
   if(typeof colours==='string')await copyFile(colours,file);else film(file,colours,sound);
   const hash=(await mediaId(file)).slice(6,70),print={...output,...extra};
   await writeFile(path.join(home,'.working_dir',project,'.render-origins',name+'.json'),JSON.stringify({version:1,project,hash,output:print,
    edit:editDigest(draft,print),cut:cutDigest({...draft,transitions:arrangeTimeline(draft.clips).transitions})}));
   return file;
  },
  async done(){local.close();await rm(home,{recursive:true,force:true})}};
}
/** Fake model answering from a script. Functions see the request body. */
export function scripted(...answers){
 const requests=[];
 return {requests,fetchImpl:async(url,init)=>{
  const body=JSON.parse(init.body);requests.push(body);
  let answer=answers.shift();
  if(typeof answer==='function')answer=answer(body);
  if(answer instanceof Response)return answer;
  return Response.json({choices:[{message:{content:JSON.stringify(answer)}}],usage:{prompt_tokens:1,completion_tokens:1}});
 }};
}
export const imagesIn=body=>body.messages.flatMap(m=>Array.isArray(m.content)?m.content.filter(x=>x.type==='image_url'):[]);
