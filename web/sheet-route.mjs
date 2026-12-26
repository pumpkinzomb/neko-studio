// The idea sheet for the Studio page. Reading and saving are the calls every client makes (design_read, design_save);
// this only turns a tap on a row into a patch, and keeps the creator's own short line in the conversation.
// No model is called here and nothing waits for an answer.
import {sameOriginJson} from './director.mjs';

const WHATS=['drop','change','keep'];
/** What the creator did to a row, as one short line of their own. The scene is named by its words; the id stays in meta. */
export const sheetLine=({beat,scene,what,text},en)=>{
 const name=String(scene??'').replace(/\s+/g,' ').trim(),short=name.length>40?name.slice(0,39)+'…':name;
 const of=short?(en?`"${short}"`:`"${short}" 장면`):(en?`scene ${beat}`:`${beat} 장면`);
 return en
  ?{drop:`Sheet: left out ${of}`,change:`Sheet: ${of} to change: ${text}`,keep:`Sheet: put ${of} back`}[what]
  :{drop:`시트에서 ${of}을 뺌`,change:`시트 ${of} 고칠 점: ${text}`,keep:`시트에 ${of}을 다시 넣음`}[what];
};

/** One reaction to a row, or one answer to a question. null when it is neither. */
export function sheetPatch({beat,what,ask,text}){
 const said=typeof text==='string'?text.trim():'';
 if(typeof ask==='string'&&said)return {top:{answers:[{ask,text:said}]}};
 if(typeof beat!=='string'||!WHATS.includes(what)||what==='change'&&!said)return null;
 return {beats:[{id:beat,reaction:{what,...(what==='change'?{text:said}:{})}}]};
}
const view=({revision,design,link=[],not_in_cut=[],captions,board,notes})=>({revision,design,link,not_in_cut,...(captions?{captions}:{}),...(board?{board}:{}),...(notes?.length?{notes}:{})});
const code=r=>({ok:200,saved:200,conflict:409,not_found:404,invalid:400})[r.status]??500;

/** tools: createProjectTools(). readBody(request, limit) and send(response, status, data) as in server.mjs. */
export function createSheetRoute({tools,readBody,send}){
 const call=(id,name,args={})=>tools.call(name,{...args,project_id:id},{source:'studio',author:'Studio'});
 return async(request,response,url)=>{
  response.setHeader('Cache-Control','private, no-store');
  if(request.method==='GET'){
   const found=await call(url.searchParams.get('session')??'','design_read');
   return send(response,code(found),found.status==='ok'?view(found):{status:found.status});
  }
  if(request.method!=='POST')return send(response,405,{status:'method'});
  if(!sameOriginJson(request.headers,url.origin)||request.headers.origin!==url.origin)return send(response,403,{status:'origin'});
  let body;
  try{body=JSON.parse((await readBody(request,8192)).toString())}catch{return send(response,400,{status:'invalid'})}
  const patch=body&&typeof body==='object'&&typeof body.session==='string'?sheetPatch(body):null;
  if(!patch)return send(response,400,{status:'invalid'});
  const saved=await call(body.session,'design_save',{revision:body.revision,patch});
  if(saved.status!=='saved')return send(response,code(saved),saved);
  // The mark is saved by now. A line that could not be kept is no reason to call it failed.
  let message,after;
  const said=patch.beats?.[0];
  if(said){
   const {id:beat,reaction:{what,text}}=said;
   try{
    after=await call(body.session,'design_read');
    const row=after.design?.beats?.find(b=>b.id===beat),scene=row?.situation||row?.title;
    const {sessionId}=await tools.project(body.session);
    message=await tools.conversation(db=>db.append(sessionId,{role:'user',author:'Studio',text:sheetLine({beat,scene,what,text},body.lang==='en'),meta:{sheet:{revision:saved.revision,beat,what}}}));
   }catch{console.warn('The sheet was saved; its chat line was not')}
  }
  return send(response,200,{status:'saved',...view(after??await call(body.session,'design_read')),...(message?{message}:{})});
 };
}
