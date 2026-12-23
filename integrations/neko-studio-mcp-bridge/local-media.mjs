import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {bind,projectRoot,ingest} from '../neko-studio-renderer/projects.mjs';

export const tool={name:'local_project_media',description:'Mac only. Requires a native user selection. Link existing project folder, initialize layout, or choose one source to link/copy/move. Linked media automatically registers its contentId for project preview. Never sends disk paths or bytes.',
  inputSchema:{type:'object',additionalProperties:false,required:['project_id','action'],properties:{
    project_id:{type:'string',pattern:'^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$'},
    action:{type:'string',enum:['bind','init','link','copy','move']}}},
  annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:false}};

export async function select(id,action){
  const folder=['init','bind'].includes(action);
  const prompt='Neko Studio — '+id+' / '+action;
  const cmd='POSIX path of (choose '+(folder?'folder':'file')+' with prompt "'+prompt+'")';
  const {stdout}=await promisify(execFile)('/usr/bin/osascript',['-e',cmd],{timeout:120000});
  return stdout.replace(/\n$/,'');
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
  const {project_id:id,action}=args;
  if(typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(id)||
    !tool.inputSchema.properties.action.enum.includes(action))throw Error('Invalid project or action');
  if(action==='init'||action==='bind'){
    const dir=await choose(id,action);
    await bind(p,id,dir,action==='init');
    return {linked:true,layout:action==='init'};
  }
  const root=await projectRoot(p,id);
  if(!root)throw Error('Link a project folder first');
  return ingest(root,await choose(id,action),action);
}
