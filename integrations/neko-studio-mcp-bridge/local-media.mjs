import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {open,realpath} from 'node:fs/promises';
import path from 'node:path';
import {bind,projectRoot,ingest} from '../neko-studio-renderer/projects.mjs';
import {findInFolders,fingerprint,MEDIA_ID} from '../neko-studio-renderer/media.mjs';

export const tool={name:'local_project_media',description:'Mac only, local opt-in. Link existing project folder (bind), initialize layout (init), or link/copy/move one source into it. Pass path, an absolute path on this Mac the creator gave or approved, to run without a dialog; omit it for a native selection. link needs a file already inside the project folder; existing files are never overwritten. Linked media automatically registers its contentId for project preview, and later local reads of it need no selection. Never sends disk paths or bytes to Studio.',
  inputSchema:{type:'object',additionalProperties:false,required:['project_id','action'],properties:{
    project_id:{type:'string',pattern:'^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$'},
    action:{type:'string',enum:['bind','init','link','copy','move']},
    path:{type:'string',minLength:1,maxLength:4096,description:'Absolute path on this Mac: a folder for bind/init, a media or subtitle file for link/copy/move. Stays on this device.'}}},
  annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:false}};

export async function select(id,action){
  const folder=['init','bind'].includes(action);
  const prompt='Neko Studio — '+id+' / '+action;
  const cmd='POSIX path of (choose '+(folder?'folder':'file')+' with prompt "'+prompt+'")';
  const {stdout}=await promisify(execFile)('/usr/bin/osascript',['-e',cmd],{timeout:120000});
  return stdout.replace(/\n$/,'');
}

/**
 * A file the creator already linked to this project, found by content hash inside its bound folder.
 * null (unbound, moved, changed, not linked) means: ask with the native dialog instead.
 */
export async function linkedFile(p,id,contentId,linkedSources){
  if(!MEDIA_ID.test(contentId)||!linkedSources?.includes(contentId))return null;
  try{
    const root=await projectRoot(p,id);
    if(!root)return null;
    const file=(await findInFolders([root],new Set([contentId]),{indexFile:p.index})).get(contentId);
    if(!file||await realpath(file)!==file)return null;
    // The index is only a hint: check the bytes (once per process while the file is unchanged).
    const handle=await open(file,'r');
    try{return (await fingerprint(handle,true)).hex===contentId.slice(6,70)?file:null}
    finally{await handle.close()}
  }catch{return null}
}

// A completed file operation must never be repeated just because registration failed.
export async function registerLinked(result,projectId,call){
  if(!result.contentId)return result;
  const {contentId}=result;
  try{
    const [response]=await call({name:'project_source_register',arguments:{project_id:projectId,contentId}});
    const data=response?.result?.structuredContent;
    if(!response?.result?.isError&&data?.contentId===contentId&&['saved','unchanged'].includes(data.status))
      return {...result,registered:true};
  }catch{/* Keep the successful local operation distinct from an uncertain remote write. */}
  return {...result,registered:null,note:'Local file linked. Registration unconfirmed: check media_list linkedSources before using project_source_register. Do not repeat the file operation.'};
}

export async function localMedia(p,args,choose=select){
  const {project_id:id,action,path:given}=args;
  if(typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(id)||
    !tool.inputSchema.properties.action.enum.includes(action))throw Error('Invalid project or action');
  if(given!==undefined&&(typeof given!=='string'||!path.isAbsolute(given)))throw Error('Pass an absolute path');
  const pick=()=>given===undefined?choose(id,action):given;
  if(action==='init'||action==='bind'){
    const dir=await pick();
    await bind(p,id,dir,action==='init');
    return {linked:true,layout:action==='init'};
  }
  const root=await projectRoot(p,id);
  if(!root)throw Error('Link a project folder first');
  return ingest(root,await pick(),action);
}
