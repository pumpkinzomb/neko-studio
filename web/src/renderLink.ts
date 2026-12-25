import type {OutputSettings} from './outputSettings';
import type {RenderCheck} from './alternativeState';
import {editDigest,type Book} from './productionReview';
import {printKey} from '../viewer-check.mjs';
import type {Draft} from './manualModel';
import {stable} from './editCompare';

export type LinkIssue='no_record'|'partial'|'other_format'|'other_version';
export type ExportLink={name:string;createdAt:string;linkable:boolean;issue?:LinkIssue;hash?:string;output?:OutputSettings;edit?:string};
export type LinkView={revision:number;review_revision:number;exports:ExportLink[];renders:RenderCheck[];available:{render_check:boolean;print_attach:boolean}};
export type LinkProblem=LinkIssue|'unsaved_changes'|'changed_file'|'unavailable'|'not_shared'|'paused'|'restore_first'|'different'|'conflict'|'busy'|'rejected'|'failed';

const url=(route:string,id:string)=>'/api/'+route+'?session='+encodeURIComponent(id);
export const exportUrl=(id:string,name:string)=>'/api/artifact?session='+encodeURIComponent(id)+'&path='+encodeURIComponent('exports/'+name);

async function read<T>(address:string):Promise<T|undefined>{
 const res=await fetch(address,{cache:'no-store'});
 return res.ok?await res.json():undefined;
}
const post=(address:string,body:unknown)=>fetch(address,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

/** Exports and render checks of the saved cut; undefined when nothing is saved on the server yet. */
export async function readLinks(id:string){
 const view=await read<LinkView&{status:string}>(url('edit-review',id)).catch(()=>undefined);
 return view?.status==='ok'?view:undefined;
}

function problemOf(status:number,data:{status?:string;code?:string}|null):LinkProblem{
 if(data?.code)return data.code as LinkProblem;
 if(data?.status==='busy')return 'busy';
 if(data?.status==='forbidden')return 'paused';
 if(data?.status==='unavailable')return 'unavailable';
 if(status===409)return 'conflict';
 return data?.status==='invalid'?'rejected':'failed';
}

/**
 * Links a server export as the print to screen. The review history goes to the account first,
 * because the server appends the link to its own copy; the local copy is then replaced by that.
 * The server decides whether the file belongs to the saved cut. A device file is never sent.
 */
export async function linkExport(id:string,book:Book,name:string,draft:Draft):Promise<{book:Book}|{problem:LinkProblem}>{
 try{
  const memory=url('pd-memory',id);
  const [remote,view]=await Promise.all([read<{revision:number;paused:boolean;book:Book|null}>(memory),readLinks(id)]);
  if(!remote)return {problem:'unavailable'};
  if(!view?.revision)return {problem:'not_shared'};
  if(remote.paused)return {problem:'paused'};
  const known=remote.book?.log.length??0;
  if(remote.book&&stable(remote.book.log)!==stable(book.log.slice(0,known)))
   return {problem:stable(book.log)===stable(remote.book.log.slice(0,book.log.length))?'restore_first':'different'};
  let revision=remote.revision;
  if(book.log.length>known){
   const res=await post(memory,{type:'sync',revision,compact:true,...(known?{offset:known,book:{...book,log:book.log.slice(known)}}:{book})});
   if(!res.ok)return {problem:res.status===409?'conflict':'rejected'};
   revision=(await res.json()).revision;
  }
  const output=view.exports.find(e=>e.name===name)?.output;
  const res=await post('/api/edit-review',{session:id,action:'print_attach',review_revision:view.review_revision,revision:view.revision,memory_revision:revision,name,
   ...(output?{edit_digest:await editDigest(printKey(draft,output))}:{})});
  const data=await res.json().catch(()=>null);
  if(!res.ok||!['saved','unchanged'].includes(data?.status))return {problem:problemOf(res.status,data)};
  const next=(await read<{book:Book|null}>(memory))?.book;
  return next?{book:next}:{problem:'failed'};
 }catch{return {problem:'failed'}}
}

/** Compares the file with the cut it was linked to. Returns '' or the reason it did not run. */
export async function checkRender(id:string,name:string,revision:number):Promise<LinkProblem|''>{
 try{
  const view=await readLinks(id);
  if(!view?.revision)return 'not_shared';
  const res=await post('/api/edit-review',{session:id,action:'render_check',review_revision:view.review_revision,name,revision});
  return res.ok?'':problemOf(res.status,await res.json().catch(()=>null));
 }catch{return 'failed'}
}
