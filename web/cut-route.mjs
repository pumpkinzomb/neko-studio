import {createInterface} from 'node:readline';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {lstat, mkdir, realpath} from 'node:fs/promises';
import path from 'node:path';
import {resolveArtifactPath} from './server-lib.mjs';

const allowed = /^(?:production\/vimax\/scene_\d+\/shots\/\d+\/(?:first_frame|last_frame|video)|uploads\/[^/\\]+)\.(?:png|webp|jpe?g|gif|mp4|webm|mov|m4v)$/i;
export function validateCut({shots, transitions, sessionId, portrait, preview, look}) {
  const settings = look?.output;
  if (settings !== undefined && (!settings || typeof settings !== 'object' || Array.isArray(settings))) return false;
  const {resolution=1080,fps=30,quality='standard'} = settings ?? {};
  if (![720,1080,1440,2160].includes(resolution) || ![24,25,30,50,60].includes(fps) ||
      !['compact','standard','high'].includes(quality)) return false;
  if (typeof sessionId !== 'string' || !/^[\w-]{1,96}$/.test(sessionId) || typeof portrait !== 'boolean' || typeof preview !== 'boolean'
    || !Array.isArray(shots) || shots.length < 1 || shots.length > 40 || !Array.isArray(transitions) || transitions.length !== shots.length - 1) return false;
  const limit=look?.style==='plain'?3600000:300000;
  if(look?.timelineMs!=null&&(!Number.isSafeInteger(look.timelineMs)||look.timelineMs<1||look.timelineMs>limit))return false;
  let total = 0;
  for (const s of shots) {
    if (!s || typeof s.path !== 'string' || !allowed.test(s.path) || s.path.includes('\0') ||
        !Number.isInteger(s.durationMs) || s.durationMs < 100 || s.durationMs > (look?.style==='plain'||look?.style==='social'?limit:60000) ||
        !Number.isInteger(s.startMs) || s.startMs < 0 || s.startMs > 86400000 ||
        !Array.isArray(s.cues) || s.cues.length > 100 || s.cues.some(c => !c || !Number.isInteger(c.startMs) || !Number.isInteger(c.endMs) ||
          c.startMs < 0 || c.endMs <= c.startMs || c.endMs > s.durationMs || typeof c.text !== 'string' || !c.text.trim() || c.text.length > 500)) return false;
    total += s.durationMs;
  }
  return total <= limit && transitions.every((t,i) => t && (t.type === 'cut' ? t.durationMs === 0 :
    ['black','wipeleft','slideright','dissolve'].includes(t.type) && Number.isInteger(t.durationMs) &&
      t.durationMs >= 100 && t.durationMs <= Math.min(1500,shots[i].durationMs/2,shots[i+1].durationMs/2)));
}

export async function renderCut(root, data, python, env, progress=()=>{}) {
  const {sessionId,portrait,preview,transitions} = data;
  const base = path.join(await realpath(root), '.working_dir', sessionId);
  if (await realpath(base) !== base) throw Error('Unexpected project location');
  const shots = await Promise.all(data.shots.map(async ({path:rel,startMs,durationMs,cues,fit,focusX}) => {
    const file = resolveArtifactPath(root, sessionId, rel);
    if (await realpath(file) !== path.join(base,rel) || !(await lstat(file)).isFile()) throw Error('Invalid source');
    return {path:file,startMs,durationMs,cues,fit:fit===true,focusX:focusX??0.5};
  }));
  let music;
  if (data.music) {
    const {path:rel, startMs} = data.music;
    if (typeof rel !== 'string' || !allowed.test(rel) || !rel.startsWith('uploads/') || !/\.(mp4|mov)$/i.test(rel)
        || !Number.isInteger(startMs) || startMs < 0 || startMs > 86400000) throw Error('Invalid music');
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
  return {url:'/api/artifact?session='+encodeURIComponent(sessionId)+'&path='+encodeURIComponent('exports/'+name),name};
}
