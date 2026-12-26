import {createInterface} from 'node:readline';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {lstat, mkdir, realpath} from 'node:fs/promises';
import path from 'node:path';
import {resolveArtifactPath} from './server-lib.mjs';
import {renderedRevision,saveOrigin} from './render-origin.mjs';
import {validCamera, GRADES, MAX_CLIPS, MAX_CUES, MIN_RATE, MAX_RATE} from './timeline.mjs';

import {captionFacts} from './caption-state.mjs';
import {generatedAsset} from './asset-paths.mjs';
const standardMedia = /^exports\/cut-[\w-]+\.mp4$|^(?:production\/vimax\/scene_\d+\/shots\/\d+\/(?:first_frame|last_frame|video)|uploads\/[^/\\]+)\.(?:png|webp|jpe?g|gif|mp4|webm|mov|m4v)$/i;
// local: false = server files only (/api/cut), true = content ids only (/api/local-render),
// 'mixed' = either, for jobs rendered on the user's PC (render-jobs.mjs).
// Server renders (/api/cut) run on the Studio host, so they keep a lower cap.
// Device renders (local and PC jobs) follow the timeline cap (timeline.mjs MAX_CLIPS).
export const SERVER_SHOTS = 500;
export const DEVICE_SHOTS = MAX_CLIPS;
const GRADE_NAMES = new Set(GRADES);
/** Optional per-shot look (zoom, grade, mute, gain) and the end fade, as read by cut_render.py. */
function lookValid(shots, look) {
  if (look?.fadeOutMs !== undefined && (!Number.isInteger(look.fadeOutMs) || look.fadeOutMs < 100 || look.fadeOutMs > 10000)) return false;
  if (look?.peakNormalize !== undefined && typeof look.peakNormalize !== 'boolean') return false;
  if (look?.fadeOutAudio !== undefined && typeof look.fadeOutAudio !== 'boolean') return false;
  return shots.every((s) => validCamera(s.camera) && (s.zoom === undefined || Number.isFinite(s.zoom) && s.zoom >= 1 && s.zoom <= 4) &&
    (s.grade === undefined || GRADE_NAMES.has(s.grade)) && (s.muted === undefined || typeof s.muted === 'boolean') &&
    (s.gain === undefined || Number.isInteger(s.gain) && s.gain >= 0 && s.gain <= 200));
}
export const allowed={test:p=>standardMedia.test(p)||generatedAsset(p)};
const pathRule = (local) => local === 'mixed' ? {test: (p) => allowed.test(p) || localPath.test(p)} : local ? localPath : allowed;
// job.music replaces the cut's sound with the audio of one track from startMs (cut_render._final_pass,
// MOV/MP4 demuxer only). Server exports take a project upload; PC renders may also use a device content id.
export const serverMusic = /^uploads\/[^/\\]+\.(?:mp4|mov)$/i;
export const deviceMusic = /^local\/[a-f0-9]{64}\.(?:mp4|mov|m4v|m4a)$/;
export function validMusic(music, local=false) {
  if (music === undefined) return true;
  if (!music || typeof music !== 'object' || Array.isArray(music) || Object.keys(music).some(k => k !== 'path' && k !== 'startMs')) return false;
  const {path: p, startMs} = music;
  const rule = local === 'mixed' ? (v) => serverMusic.test(v) || deviceMusic.test(v) : local ? (v) => deviceMusic.test(v) : (v) => serverMusic.test(v);
  return typeof p === 'string' && rule(p) && Number.isInteger(startMs) && startMs >= 0 && startMs <= 86400000;
}
export function validateCut({shots, transitions, sessionId, portrait, preview, look, music}, local=false) {
  if (!validMusic(music, local)) return false;
  if (look?.previewResolution !== undefined &&
      (!preview || ![360, 540, 720, 1080].includes(look.previewResolution))) return false;
  if (look?.renderRange !== undefined) {
    const {startFrame, endFrame} = look.renderRange ?? {};
    if (!Number.isSafeInteger(startFrame) || !Number.isSafeInteger(endFrame) ||
        startFrame < 0 || endFrame <= startFrame || endFrame > 3600 * 60) return false;
  }
  const settings = look?.output;
  if (settings !== undefined && (!settings || typeof settings !== 'object' || Array.isArray(settings))) return false;
  const {resolution=1080,fps=30,quality='standard'} = settings ?? {};
  if (![720,1080,1440,2160].includes(resolution) || ![24,25,30,50,60].includes(fps) ||
      !['compact','standard','high'].includes(quality)) return false;
  if (typeof sessionId !== 'string' || !/^[\w-]{1,96}$/.test(sessionId) || typeof portrait !== 'boolean' || typeof preview !== 'boolean'
    || !Array.isArray(shots) || shots.length < 1 || shots.length > (local ? DEVICE_SHOTS : SERVER_SHOTS) || !Array.isArray(transitions) || transitions.length !== shots.length - 1) return false;
  const limit=look?.style==='plain'?3600000:300000;
  if(look?.timelineMs!=null&&(!Number.isSafeInteger(look.timelineMs)||look.timelineMs<1||look.timelineMs>limit))return false;
  let total = 0;
  for (const s of shots) {
    if (!s || typeof s.path !== 'string' || !pathRule(local).test(s.path) || s.path.includes('\0') ||
        !Number.isInteger(s.durationMs) || s.durationMs < 100 || s.durationMs > (look?.style==='plain'||look?.style==='social'?limit:60000) ||
        (s.rate!==undefined&&(!Number.isFinite(s.rate)||s.rate<MIN_RATE||s.rate>MAX_RATE)) || !Number.isInteger(s.startMs) || s.startMs < 0 || s.startMs > 86400000 ||
        !Array.isArray(s.cues) || s.cues.length > MAX_CUES || s.cues.some(c => !c || !Number.isInteger(c.startMs) || !Number.isInteger(c.endMs) ||
          c.startMs < 0 || c.endMs <= c.startMs || c.endMs > s.durationMs || typeof c.text !== 'string' || !c.text.trim() || c.text.length > 500)) return false;
    total += s.durationMs;
  }
  if (!lookValid(shots, look)) return false;
  return total <= limit && transitions.every((t,i) => t && (t.type === 'cut' ? t.durationMs === 0 :
    ['black','wipeleft','slideright','dissolve'].includes(t.type) && Number.isInteger(t.durationMs) &&
      t.durationMs >= 100 && t.durationMs <= Math.min(1500,shots[i].durationMs/2,shots[i+1].durationMs/2)));
}

export async function renderCut(root, data, python, env, progress=()=>{}) {
  const {sessionId,portrait,preview,transitions} = data;
  const base = path.join(await realpath(root), '.working_dir', sessionId);
  if (await realpath(base) !== base) throw Error('Unexpected project location');
  const shots = await Promise.all(data.shots.map(async ({path:rel,startMs,durationMs,cues,fit,focusX,rate,zoom,camera,grade,muted,gain}) => {
    const file = resolveArtifactPath(root, sessionId, rel);
    if (await realpath(file) !== path.join(base,rel) || !(await lstat(file)).isFile()) throw Error('Invalid source');
    return {path:file,startMs,durationMs,rate,cues,fit:fit===true,focusX:focusX??0.5,zoom,camera,grade,muted,gain};
  }));
  let music;
  if (data.music) {
    const {path:rel, startMs} = data.music;
    if (!validMusic(data.music)) throw Error('Invalid music');
    const file = resolveArtifactPath(root, sessionId, rel);
    if (await realpath(file) !== path.join(base,rel) || !(await lstat(file)).isFile()) throw Error('Invalid music');
    music = {path:file,startMs};
  }
  const folder = path.join(base,'exports');
  try { await mkdir(folder); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  if (await realpath(folder) !== folder) throw Error('Invalid export folder');
  const name = (preview ? 'preview-' : 'cut-') + randomUUID() + '.mp4';
  const output = path.join(folder,name);
  await new Promise((resolve,reject) => {
    const proc = execFile(python.command, [...python.args,'-m','agent_runtime.cut_job'],
      {cwd:root, env, timeout: 900000, maxBuffer: 262144}, err => err ? reject(err) : resolve());
    createInterface({input:proc.stdout}).on('line',line=>{
      if(/^\d+$/.test(line)&&Number(line)<=shots.length)progress(Number(line));
    });
    proc.stdin.on('error',reject);
    proc.stdin.end(JSON.stringify({shots,transitions,output,portrait,preview,music,look:data.look,normalize:data.normalize===true}));
  });
  if (!(await lstat(output)).size) throw Error('Empty export');
  // A missing record only means the file cannot be linked to a saved edit; the export itself is fine.
  if (!preview) await saveOrigin(root, data, name, output).catch(() => {});
  return {url:'/api/artifact?session='+encodeURIComponent(sessionId)+'&path='+encodeURIComponent('exports/'+name),name};
}

export const localPath = /^local\/[a-f0-9]{64}\.(mp4|mov|webm|m4v|png|jpe?g|gif|webp)$/;
export function localAllowed(req,host,platform=process.platform,env=process.env){
  const loopback=['localhost','127.0.0.1','::1'];
  return platform==='darwin' && !env.NEKO_SOCKET && !env.NEKO_DOMAIN &&
    loopback.includes(host) && loopback.includes(req.socket.remoteAddress) &&
    /^((localhost|127\.0\.0\.1|\[::1\])(:\d+)?)$/.test(req.headers.host) &&
    !Object.keys(req.headers).some(k=>k==='forwarded'||k.startsWith('x-forwarded-'));
}

function selectOriginals(){
  // Static JXA: never interpolate browser input into the OS dialog.
  const script = `const app = Application.currentApplication();
    app.includeStandardAdditions = true;
    JSON.stringify(app.chooseFile({withPrompt:"Neko Studio: 편집에 사용한 원본을 모두 선택하세요",multipleSelectionsAllowed:true}).map(f=>f.toString()))`;
  return new Promise((resolve,reject)=>execFile('/usr/bin/osascript',['-l','JavaScript','-e',script],
    {timeout:120000},(err,out)=>{
      try { if(err)throw err; resolve(JSON.parse(out)); }catch(e){reject(e)}
    }));
}

/**
 * Notes which saved revision a render on this Mac came from (integrations/neko-studio-renderer/exports.mjs).
 * Call it before rendering, while the saved draft is the one being rendered; call the result with the file name.
 */
export async function localRecorder(root,data,readDraft,studio,p){
  const revision=await Promise.resolve(readDraft(data.sessionId)).then(saved=>renderedRevision(data,data.origin,saved)).catch(()=>null);
  return async name=>{
    // Only a source checkout on the creator's Mac renders locally, so the renderer folder is loaded on demand.
    const {recordExport}=await import('../integrations/neko-studio-renderer/exports.mjs');
    const {paths}=await import('../integrations/neko-studio-renderer/renderer.mjs');
    return recordExport(p??paths(),{project:data.sessionId,studio,revision,captions:captionFacts(data.shots),partial:data.look?.renderRange!==undefined,
      preview:data.preview,format:data.look?.style==='plain'?'none':'social',file:path.join(root,'.working_dir',data.sessionId,'exports',name)});
  };
}

export function createLocalRenderer(choose=selectOriginals){
  const grants=new Map();
  return async (root,data,python,env)=>{
    if(!validateCut(data,true)||data.music)throw Error('Invalid local edit');
    const {sessionId,preview,handle,origin,...rest}=data;
    const base=path.join(await realpath(root),'.working_dir',sessionId);
    if(await realpath(base)!==base)throw Error('Invalid project');
    const folder=path.join(base,'exports');
    await mkdir(folder,{recursive:true});
    if(await realpath(folder)!==folder)throw Error('Invalid output');
    const name=(preview?'preview-':'cut-')+randomUUID()+'.mp4';
    const output=path.join(folder,name);
    const now=Date.now();
    for(const [key,v] of grants)if(v.until<=now)grants.delete(key);
    const cached=grants.get(handle);
    const reuse=cached?.base===base;
    const files=reuse?cached.files:await choose();
    if(!Array.isArray(files)||!files.length||files.length>500)throw Error('Missing files');
    const payload={files,output,preview,recipe:{version:rest.look?.peakNormalize?3:rest.look?.renderRange?2:1,job:{...rest,sessionId,preview}}};
    await new Promise((resolve,reject)=>{
      const proc=execFile(python.command,[...python.args,'-m','agent_runtime.local_render','--stdio'],
        {cwd:root,env,timeout:900000,maxBuffer:262144},err=>err?reject(err):resolve());
      proc.stdin.on('error',reject);
      proc.stdin.end(JSON.stringify(payload));
    });
    if(!(await lstat(output)).size)throw Error('Empty output');
    const token=reuse?handle:randomUUID();
    if(!reuse&&grants.size>=32)grants.delete(grants.keys().next().value);
    grants.set(token,{base,files,until:Date.now()+1800000});
    return {handle:token,name,url:'/api/artifact?session='+encodeURIComponent(sessionId)+'&path='+encodeURIComponent('exports/'+name)};
  };
}
