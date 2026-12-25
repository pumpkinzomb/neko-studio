// Which edit a server export was rendered from. A video file cannot say this itself, so it is
// written down when the file is made and checked again, byte for byte, before the file is linked.
import {createHash} from 'node:crypto';
import {lstat,mkdir,readFile,realpath,rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {arrangeTimeline} from './timeline.mjs';
import {printKey} from './viewer-check.mjs';
import {mediaId} from './render-jobs.mjs';
import {captionFacts} from './caption-state.mjs';

const HASH=/^[a-f0-9]{64}$/;
// Hidden, so it is neither listed as a project file nor reachable as an upload name.
const FOLDER='.render-origins';
const sha=value=>createHash('sha256').update(value).digest('hex');
const number=(v,fallback)=>v??fallback;

/** The parts of a job the server can derive from a saved draft on its own, whatever the browser claims. */
export function cutDigest({clips,transitions,heading,peakNormalize,fadeOutMs,fadeOutAudio}){
 return sha(JSON.stringify([clips.map(c=>[c.path,c.startMs,c.durationMs,number(c.rate,1),c.fit===true,number(c.focusX,.5),number(c.zoom,1),
   c.grade??'',c.muted===true,number(c.gain,100),(c.cues??[]).map(q=>[q.startMs,q.endMs,q.text])]),
  transitions.map(t=>[t.type,t.durationMs]),heading??'',peakNormalize===true,fadeOutMs??0,!!fadeOutMs&&fadeOutAudio===true]));
}
const draftCut=d=>cutDigest({...d,transitions:arrangeTimeline(d.clips).transitions});

/** '' when the job covers the whole timeline in its original ratio, otherwise why it does not. */
export function jobScope({preview,look,music,normalize}){
 if(preview||look?.renderRange!==undefined)return 'partial';
 return look?.style!=='plain'||music!==undefined||normalize===true?'other_format':'';
}
const settings=o=>({fps:o?.fps??30,resolution:o?.resolution??1080,quality:o?.quality??'standard'});

export function originOf(job,hash){
 const scope=jobScope(job),edit=HASH.test(job.origin?.edit??'')?job.origin.edit:undefined;
 return {version:1,project:job.sessionId,hash,output:settings(job.look?.output),captions:captionFacts(job.shots),createdAt:new Date().toISOString(),
  ...(scope?{scope}:{cut:cutDigest({...job.look,clips:job.shots,transitions:job.transitions}),...(edit?{edit}:{})})};
}
/** What a render shows of the footage; captions and sound can be restyled per platform. */
const footage=shots=>JSON.stringify(shots.map(s=>[s.path,s.startMs,s.durationMs,number(s.rate,1)]));
/**
 * The saved revision a job on the creator's own computer was made from, or null when that is not proven:
 * unsaved edits, another version, or a changed soundtrack. `claim` is the editor's digest of its draft.
 */
export function renderedRevision(job,claim,{revision,data}={}){
 if(!revision||!data||!HASH.test(claim?.edit??'')||job.music!==undefined||job.normalize===true)return null;
 if(claim.edit!==sha(printKey(data,settings(job.look?.output)))||footage(job.shots)!==footage(data.clips))return null;
 return job.look?.style!=='plain'||cutDigest({...job.look,clips:job.shots,transitions:job.transitions})===draftCut(data)?revision:null;
}
const base=async(root,id)=>path.join(await realpath(root),'.working_dir',id);
export async function saveOrigin(root,job,name,file){
 const folder=path.join(await base(root,job.sessionId),FOLDER);
 await mkdir(folder,{recursive:true,mode:0o700});
 if(await realpath(folder)!==folder)throw Error('Invalid record folder');
 const target=path.join(folder,name+'.json');
 await writeFile(target+'.tmp',JSON.stringify(originOf(job,(await mediaId(file)).slice(6,70))),{mode:0o600});
 await rename(target+'.tmp',target);
}
export async function readOrigin(root,id,name){
 try{
  const file=path.join(await base(root,id),FOLDER,name+'.json'),stat=await lstat(file);
  if(!stat.isFile()||stat.size>4096||await realpath(file)!==file)return null;
  const o=JSON.parse(await readFile(file,'utf8'));
  return o?.version===1&&o.project===id&&HASH.test(o.hash)&&o.output?o:null;
 }catch{return null}
}

/**
 * '' when this export is a full render of exactly this saved draft. Anything else stays unlinked:
 * no_record (made before records, or elsewhere), partial, other_format, other_version.
 */
export function originIssue(origin,draft){
 if(!origin)return 'no_record';
 if(origin.scope)return origin.scope;
 if(!origin.edit)return 'no_record';
 return origin.edit===sha(printKey(draft,origin.output))&&origin.cut===draftCut(draft)?'':'other_version';
}
