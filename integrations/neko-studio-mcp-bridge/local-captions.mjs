// Captions for a whole saved cut, listened to on this Mac in small windows. Each call works for about a
// minute and says how far it got; finished windows are kept on this device, so the next call, another
// client or a stopped one goes on from there. Only the finished words travel to Studio, in one save.
import {run} from './local-review.mjs';
import {cacheFor} from './local-source.mjs';
import {invalid,LocalError} from './local-errors.mjs';
import {verifiedStamp} from '../neko-studio-renderer/media.mjs';

const cut={type:'string',pattern:'^k-[0-9a-f]{12}$',maxLength:14,description:'A kept alternative cut instead of the current one.'};
export const captionsTool={
 name:'local_captions',
 description:'Mac. Puts every spoken line of a saved cut up as captions: listens offline to all footage nobody has listened to yet, writes the words with their timing, marks doubtful lines with the reason (low confidence, game sound over the voice, another language, numbers, text already in the picture) and saves once as a new revision. Editing may go on meanwhile: lines land where the cut shows that footage by then. When the idea sheet asks for captions only where needed, or none, the lines are kept as notes and nothing is put up; the reply says so and how to put chosen ones up. Captions that exist keep their words; the ones that sound different are marked. status working means call it again with the same arguments: it goes on where it stopped. status saved carries what is left to check. Linked sources only, no dialog, no upload of sound or pictures.',
 inputSchema:{type:'object',additionalProperties:false,required:['project_id','revision'],properties:{
  project_id:{type:'string',pattern:'^[a-zA-Z0-9][a-zA-Z0-9-]{0,95}$'},revision:{type:'integer',minimum:1},cut_id:cut,blind_source:{type:'boolean'},
  clip_ids:{type:'array',minItems:1,maxItems:500,items:{type:'string',maxLength:150},description:'Only these clips. Default: the whole cut.'},
  language:{type:'string',pattern:'^(auto|[a-z]{2,3})$',description:'auto (default, per window) or the Whisper code of the speaker\'s language.'}}},
 annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false}
};
const STILL=/\.(png|jpe?g|gif|webp)$/i;
/** What nobody listened to yet, per clip on source ms. Same rule as web/caption-state.mjs unheard(). */
export function unheardRanges(clip){
 const from=clip.startMs,to=clip.startMs+Math.round(clip.durationMs*(clip.rate??1)),h=clip.heard;
 if(clip.muted||clip.gain===0||STILL.test(clip.contentId??''))return [];
 if(!h||h.to<=from||h.from>=to)return [[from,to]];
 return [[from,Math.min(to,h.from)],[Math.max(from,h.to),to]].filter(([a,b])=>b-a>=120);
}
/** Captioned before, but its pictures were never searched for text: one of them under each caption, source ms. */
export function unreadPictures(clip){
 if(clip.heard?.screen!=='unread'||clip.muted||clip.gain===0||STILL.test(clip.contentId??''))return null;
 const rate=clip.rate??1,times=[];
 for(const t of (clip.cues??[]).map(q=>clip.startMs+Math.round((q.startMs+q.endMs)/2*rate)).sort((a,b)=>a-b))if(!times.length||t-times.at(-1)>=2500)times.push(t);
 return {clip_id:clip.id,from_ms:clip.startMs,to_ms:clip.startMs+Math.round(clip.durationMs*rate),times_ms:times};
}
// A busy Mac gets smaller windows for the rest of this session, so one of them always fits a call.
const slow=new Set();

/** call(tool,args) -> structured result of Studio. find(project,contentId) -> linked file or null. */
export async function captionCut(args,{call,find,execute=run,seconds=70}){
 const {project_id,revision,cut_id,clip_ids,language='auto',blind_source}=args,scope={project_id,...(cut_id?{cut_id}:{}),...(blind_source?{blind_source}:{})};
 if(typeof project_id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,95}$/.test(project_id))throw invalid('project_id is missing or malformed.');
 if(!/^(auto|[a-z]{2,3})$/.test(language))throw invalid('language must be auto or a Whisper language code such as ko, en or ja.');
 const t=await call('timeline_read',{...scope,detail:'full'});
 if(t.status!=='ok')throw invalid(t.reason??'No timeline is saved for this project yet.');
 if(t.revision<revision)throw invalid('revision '+revision+' is not saved yet. The cut is at revision '+t.revision+'.');
 // Somebody may go on editing while this Mac listens. What there is to hear is read from the cut as it is now;
 // the revision goes along as given, so Studio knows what was changed on purpose since.
 const unknown=clip_ids?.find(id=>!t.clips.some(c=>c.id===id));
 if(unknown&&t.revision===revision)throw invalid('clip_ids: '+unknown+' is not in this revision.');
 const footage=new Map(t.clips.map(c=>[c.id,c.contentId]));
 const todo=t.clips.filter(c=>!clip_ids||clip_ids.includes(c.id)).map(c=>({c,ranges:unheardRanges(c),pictures:unreadPictures(c)})).filter(x=>x.ranges.length||x.pictures);
 if(!todo.length)return {status:'unchanged',revision:t.revision,note:'Every clip with sound was already listened to.',...(t.work_state?{work_state:t.work_state}:{})};
 const sources=new Map(),unreachable=[];
 for(const {c,ranges,pictures} of todo){
  if(!sources.has(c.contentId??c.mediaId)){
   const file=c.contentId?await find(project_id,c.contentId):null;
   sources.set(c.contentId??c.mediaId,file?{path:file,content:c.contentId,verified:await verifiedStamp(file,c.contentId)??undefined,ranges:[]}:null);
  }
  const s=sources.get(c.contentId??c.mediaId);
  if(s){s.ranges.push(...ranges.map(([from_ms,to_ms])=>({clip_id:c.id,from_ms,to_ms})));if(pictures)(s.screen??=[]).push(pictures)}else unreachable.push(c.id);
 }
 const here=[...sources.values()].filter(Boolean);
 const away=unreachable.length?{not_on_this_mac:{clips:unreachable.length,clip_ids:unreachable.slice(0,50),note:'Their files are not linked in the project folder of this Mac. Link them with local_project_media, or send words from any recogniser with timeline_edit caption_pass.'}}:{};
 if(!here.length)throw new LocalError('not_found','None of these clips has its file in the project folder of this Mac. Link the originals with local_project_media, or send words from any recogniser with timeline_edit caption_pass.');
 const again={tool:'local_captions',arguments:{...args}};
 let out;
 try{
  out=JSON.parse((await execute('uv',['run','--offline','--no-project','--python','3.12','--with','faster-whisper','python','-B','-m','agent_runtime.caption_pass'],
   JSON.stringify({sources:here,language,seconds,cache:cacheFor(project_id),window_ms:slow.has(project_id)?8000:24000}),170_000)).toString());
 }catch(error){
  // Windows finished before the stop are kept, so this is slow progress rather than a failure, once.
  if(error?.killed&&!slow.has(project_id)){slow.add(project_id);return {status:'working',revision,note:'This Mac is very busy. Going on with smaller windows; what is finished is kept.',next:again}}
  throw error;
 }
 if(out.error)throw Object.assign(Error('pass'),{stdout:JSON.stringify(out)});
 if(out.slowest_window_s>60)slow.add(project_id);
 const all=out.listened_ms+out.remaining_ms;
 if(out.remaining_ms){
  const left=out.windows_new?Math.round(out.remaining_ms/24000*out.slowest_window_s):undefined;
  return {status:'working',revision,progress:{listened_ms:out.listened_ms,total_ms:all,share:Math.round(out.listened_ms/all*100)/100},...(left?{about_seconds_left:left}:{}),...away,next:again};
 }
 if(out.screen_text==='later')return {status:'working',revision,note:'Every word is heard. Reading the text in the picture, so no caption covers it; what is read is kept.',...away,next:again};
 const unread=out.heard.some(h=>h.words.length&&!h.screen_text)||out.screen_text==='unavailable';
 // A clip whose pictures were tried again without luck stays as it is, for the next time.
 const heard=out.heard.filter(h=>h.speech||h.words.length||h.screen_text);
 const later=unread?{screen_text_note:'The text in the picture could not be read this time, so captions may cover some of it. The words are complete. local_captions reads only what is missing when it is called again, for example when this Mac is less busy.'}:{};
 if(!heard.length)return {status:'unchanged',revision,screen_text:out.screen_text,...later,...away};
 const saved=await call('timeline_edit',{...scope,revision,operation:'caption_pass',...(clip_ids?{clip_ids}:{}),heard:heard.map(h=>({...h,source_id:footage.get(h.clip_id)}))});
 return {...saved,listened_ms:all,model:out.model,screen_text:out.screen_text,...later,...away,
  // Only when somebody saves faster than Studio can place the lines.
  ...(saved.status==='conflict'?{note:'The cut kept changing. Call again; the finished parts are kept on this Mac.',next:again}:{})};
}

/** Marked captions, listened to once more and on their own, with a stronger model when this Mac has one. */
export async function checkFlagged(args,{call,find,execute=run}){
 const {project_id,revision,cut_id,clip_id,offset_ms,language='auto',blind_source}=args,scope={project_id,...(cut_id?{cut_id}:{}),...(blind_source?{blind_source}:{})};
 if(offset_ms!==undefined)throw invalid('flagged=true pages by itself; leave offset_ms out.');
 const list=await call('timeline_read',{...scope,captions:'needs_check'});
 if(list.status!=='ok')throw invalid(list.reason??'No timeline is saved for this project yet.');
 if(list.revision!==revision)throw invalid('revision '+revision+' is not the saved one. The cut is at revision '+list.revision+'.');
 // A note means somebody listened and it stays unclear.
 const open=list.captions.filter(q=>!q.note&&(!clip_id||q.clip_id===clip_id)),batch=open.slice(0,24);
 if(!batch.length)return {status:'ok',revision,captions:[],note:'No marked caption is waiting for a check'+(clip_id?' in this clip.':'.')};
 const t=await call('timeline_read',{...scope,detail:'full'}),clips=new Map(t.clips.map(c=>[c.id,c])),sources=new Map(),missing=[];
 for(const q of batch){
  const id=clips.get(q.clip_id)?.contentId;
  if(id&&!sources.has(id)){const file=await find(project_id,id);sources.set(id,file&&{path:file,content:id,verified:await verifiedStamp(file,id)??undefined,cues:[]})}
  const s=sources.get(id);
  if(s)s.cues.push({clip_id:q.clip_id,cue_index:q.cue_index,start_ms:q.sourceMs,end_ms:q.sourceEndMs,text:q.text});else missing.push(q);
 }
 const here=[...sources.values()].filter(Boolean);
 if(!here.length)throw new LocalError('not_found','The files of these clips are not linked in the project folder of this Mac.');
 const out=JSON.parse((await execute('uv',['run','--offline','--no-project','--python','3.12','--with','faster-whisper','python','-B','-m','agent_runtime.caption_check'],
  JSON.stringify({sources:here,language,seconds:80}),170_000)).toString());
 if(out.error)throw Object.assign(Error('check'),{stdout:JSON.stringify(out)});
 const key=q=>q.clip_id+'\n'+q.cue_index,heard=new Map(out.lines.map(l=>[key(l),l])),done=batch.filter(q=>heard.has(key(q)));
 const compared=done.length?await call('timeline_read',{...scope,caption_check:{revision,lines:done.map(q=>({clip_id:q.clip_id,cue_index:q.cue_index,heard:heard.get(key(q)).heard}))}}):{captionComparison:[]};
 const result=new Map((compared.captionComparison??[]).map(r=>[key(r),r.result]));
 return {status:'ok',revision,model:out.model,checked:done.length,left:open.length-done.length,
  captions:done.map(q=>({clip_id:q.clip_id,cue_index:q.cue_index,atMs:q.atMs,sourceMs:q.sourceMs,sourceEndMs:q.sourceEndMs,text:q.text,reasons:q.reasons,heard_now:heard.get(key(q)).heard,confidence:heard.get(key(q)).confidence,result:result.get(key(q))})),
  ...(compared.settled?{settled:compared.settled}:{}),...(missing.length?{not_on_this_mac:missing.length}:{}),
  next:{tool:'timeline_edit',arguments:{...scope,revision,operation:'caption_direct',lines:compared.settled?.lines??[]},
   then:'lines clears the ones that match. Add a corrected text where heard_now is right, or check with a note where it stays unclear. To hear one yourself: local_source_scan mode=audio at its sourceMs. Then call this again for the rest.'}};
}
