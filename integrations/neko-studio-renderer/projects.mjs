import path from 'node:path';
import {mkdir,realpath,stat,readFile,copyFile,link,unlink,lstat,constants} from 'node:fs/promises';
import {mediaId,MEDIA_EXT,writePrivateJson} from './media.mjs';

export const layout=['Sources','Audio','Graphics','Subtitles','Exports','Cache'];
function file(p,id){
  if(typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(id))throw Error('Invalid project id');
  return path.join(p.home,'projects',id+'.json');
}
async function child(root,name){
  const target=path.join(root,name);
  await mkdir(target).catch(e=>{if(e.code!=='EEXIST')throw e});
  if((await realpath(target))!==target||!(await stat(target)).isDirectory())throw Error('Unsafe project subfolder');
  return target;
}
export async function projectRoot(p,id){
  const config=file(p,id);
  const value=await readFile(config,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e});
  if(value===undefined)return null;
  const {root}=JSON.parse(value);
  if(!path.isAbsolute(root)||await realpath(root)!==root||!(await stat(root)).isDirectory())throw Error('Project folder unavailable');
  return root;
}
export async function bind(p,id,dir,create=false){
  const config=file(p,id);
  if(create)await mkdir(dir,{recursive:true});
  const root=await realpath(dir);
  if(root===path.parse(root).root||!(await stat(root)).isDirectory())throw Error('Select a project directory');
  const old=await projectRoot(p,id);
  if(old&&old!==root)throw Error('Unlink the old project folder first');
  if(create)for(const name of layout)await child(root,name);
  await mkdir(path.dirname(config),{recursive:true,mode:0o700});
  await writePrivateJson(config,{root});
  return root;
}
export async function resolveProject(p,id,defaults){
  const root=id&&await projectRoot(p,id);
  if(!root)return {folders:defaults};
  return {folders:[root],projectRoot:root};
}
export async function unbind(p,id){await unlink(file(p,id))}
export async function ingest(root,src,mode){
  if(!root||!['link','copy','move'].includes(mode))throw Error('Choose link, copy or move');
  if(!(await lstat(src)).isFile())throw Error('Expected regular file');
  const source=await realpath(src);
  if(!MEDIA_EXT.test(source)&&!/[.](srt|vtt)$/i.test(source))throw Error('Unsupported media');
  const folder=/[.](srt|vtt)$/i.test(source)?'Subtitles':/[.](mp3|wav|aac|m4a|ogg|flac)$/i.test(source)?'Audio':/[.](png|jpe?g|webp|gif)$/i.test(source)?'Graphics':'Sources';
  let target=source;
  if(mode==='link'){
    if(!source.startsWith(root+path.sep))throw Error('Link requires a file inside this project');
  }else{
    target=path.join(await child(root,folder),path.basename(source));
    if(target!==source){
      if(mode==='copy')await copyFile(source,target,constants.COPYFILE_EXCL);
      else{
        // Same filesystem only. Never replace an existing destination.
        await link(source,target);
        await unlink(source);
      }
    }
  }
  return {name:path.basename(target),contentId:MEDIA_EXT.test(target)?await mediaId(target):null};
}
export async function exportsDir(root){return child(root,'Exports')}
