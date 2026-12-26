// What was heard in the footage, kept as notes instead of captions: one line per phrase in the source notebook
// (source-intelligence.mjs), where source_read finds it and timeline_edit caption_pass note_ids puts it up. Beside
// the lines the notebook holds `heard`, which stretches of a source were listened to, so silence is known as well.
import {createHash} from 'node:crypto';
import {EDIT_STORE_MAX_BYTES} from './edit-store.mjs';
import {minus} from './caption-state.mjs';
import {heardLines,mainLanguage,stretch} from './caption-pass.mjs';

const noteId=(...what)=>'h-'+createHash('sha256').update(what.join('\n')).digest('hex').slice(0,12);
const isLine=r=>r?.kind==='observation'&&/^h-[0-9a-f]{12}$/.test(r.id);
const union=spans=>{const out=[];for(const [a,b] of [...spans].sort((x,y)=>x[0]-y[0])){const last=out.at(-1);if(last&&a<=last[1])last[1]=Math.max(last[1],b);else out.push([a,b])}return out};

/** heard: entries that all name their source_id. Only stretches nobody has listened to yet add anything. dry: works it out and saves nothing. */
export async function keepHeard(db,id,heard,{dry=false}={}){
 const main=mainLanguage(heard);
 for(let tries=0;;tries++){
  const {revision,data}=await db.read(id),items=[...data?.items??[]],have=new Set(items.map(r=>r.id)),listened={...data?.heard},lines=[];
  let fresh=0;
  for(const h of [...heard].sort((a,b)=>a.from_ms-b.from_ms)){
   if(!h.words.length&&!h.speech)continue; // only pictures were read
   const before=listened[h.source_id]??[];
   for(const [a,b] of minus([[h.from_ms,h.to_ms]],before)){
    fresh+=b-a;
    for(const {a:start_ms,b:end_ms,text,reasons,confidence,screen_text} of heardLines(stretch(h,a,b),main)){
     const row={id:noteId(h.source_id,start_ms,text),kind:'observation',channel:'speech',evidence:'asr',source_id:h.source_id,start_ms,end_ms,text,
      ...(reasons.length?{check:{reasons,...(confidence===undefined?{}:{confidence})}}:{}),...(screen_text.length?{screen_text}:{})};
     if(!have.has(row.id)){have.add(row.id);lines.push(row)}
    }
   }
   listened[h.source_id]=union([...before,[h.from_ms,h.to_ms]]);
  }
  if(!fresh)return {status:'unchanged',lines:[]};
  const next={...data,items:[...items,...lines],heard:listened};
  if(Buffer.byteLength(JSON.stringify(next))>EDIT_STORE_MAX_BYTES)return {status:'invalid',reason:'The source notes are full, so what was heard could not be kept'};
  if(dry)return {status:'valid',lines};
  try{return {status:'saved',revision:(await db.save(id,revision,next)).revision,lines}}
  // Somebody else saved a note meanwhile. Lines of ours are new rows, so they go beside it.
  catch(error){if(error?.statusCode!==409||tries>4)throw error}
 }
}
/** The kept lines with these ids as entries caption_pass can place, or the ids nobody kept a line under. */
export function chosenLines(items=[],ids){
 const rows=new Map(items.filter(isLine).map(r=>[r.id,r])),wanted=[...new Set(ids)],unknown=wanted.filter(k=>!rows.has(k));
 return unknown.length?{unknown}:{entries:wanted.map(k=>rows.get(k)).map(r=>({note_id:r.id,source_id:r.source_id,from_ms:r.start_ms,to_ms:r.end_ms,
  words:[{start_ms:r.start_ms,end_ms:r.end_ms,text:r.text.slice(0,500),confidence:r.check?.confidence,reasons:r.check?.reasons}],...(r.screen_text?{screen_text:r.screen_text}:{})}))};
}
