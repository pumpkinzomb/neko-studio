// The design of a piece before, beside or without an edit: situations, feelings, planted clues
// and how the picture and sound carry them. It keeps three things apart that are easy to blur:
// what was observed in material, what is planned, and what is only an inference.
// Every check is a note. Nothing here orders the work, demands footage or blocks an edit.
export const starts=['idea','script','images','generated','footage','mixed','partial_edit'];
export const startingPoint={type:'string',enum:starts,description:'What the work starts from. idea, script, images and generated need no source footage or timeline; partial_edit touches only the named part.'};
const text=(maxLength,description)=>({type:'string',minLength:1,maxLength,...(description?{description}:{})});
const id={type:'string',pattern:'[a-zA-Z0-9_-]{1,48}',maxLength:48};
const list=(items,maxItems)=>({type:'array',items,minItems:1,maxItems});
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const ms={type:'integer',minimum:0,maximum:604_800_000};
const carriers=['face','body','action','voice','words','sound','music','silence','framing','camera','light','colour','space','prop','edit','text'];

const look=object({framing:text(200),camera:text(200),light:text(200),colour:text(200),space:text(200),motion:text(200),join:text(200)});
export function designSchema(source_id){
 const beat=object({id,state:{type:'string',enum:['observed','planned'],description:'observed: seen or heard in source.source_id. planned: does not exist yet.'},
  situation:text(600,'What happens, as a camera would record it. Put feelings and meanings elsewhere.'),
  source:object({source_id,start_ms:ms,end_ms:ms,evidence:{type:'string',enum:['asr','signal','frame','listened','watched','reported']}},['source_id','evidence']),
  feeling:object({who:text(80),from:text(80),to:text(80),basis:{type:'string',enum:['visible','inferred','intended']},shown_by:list({type:'string',enum:carriers},8),
   other_reading:text(300,'Another reading the same material allows.')},['to','basis']),
  picture:look,sound:text(300),needs:list(id,12)},['id','state','situation']);
 return object({starting_point:startingPoint,purpose:text(400),audience:text(200),promise:text(300),
  beats:list(beat,120),
  inferences:list(object({id,claim:text(400),from:list(id,12),confidence:{type:'string',enum:['low','medium','high']},against:text(300,'What would show this is wrong.')},['id','claim','from','confidence']),60),
  threads:list(object({id,kind:{type:'string',enum:['foreshadowing','contrast','echo','mystery','motif']},plant:list(id,8),payoff:list(id,8),
   first_reading:text(300,'What it seems to be when planted.'),later_reading:text(300,'What it turns out to be.'),left_open:{type:'boolean'}},['id','kind','plant']),40),
  look,avoid:text(400)},['starting_point','beats']);
}
export function designTools(project,read,write,source_id){
 const design=designSchema(source_id);
 return [
  {name:'design_read',title:'Read scene design',scope:'read',hints:read,
   description:'Read the saved design of situations, feelings, planted clues and visual direction, with notes on what is unsupported. Pass draft alone to check a design without saving. Needs no footage or timeline.',
   inputSchema:object({...project,draft:design},['project_id'])},
  {name:'design_save',title:'Save scene design',scope:'edit',hints:write,
   description:'Save the whole design at the revision from design_read (0 when none). Use it for a text concept, stills, generated or mixed material, or one part of an existing cut; only starting_point and beats are required and their order is yours. Keep observed beats (with a source) apart from planned ones, and put every reading in inferences with the beats it rests on. Notes in the reply never block. Changes no timeline and generates nothing.',
   inputSchema:object({...project,revision:{type:'integer',minimum:0,maximum:2147483646},design},['project_id','revision','design'])},
 ];
}

const invalid=reason=>({status:'invalid',reason});
const SEEN=['frame','watched'],HEARD=['listened','watched'];
/** {status:'ok', notes, summary} or the reason the design contradicts itself. known: ids of project media. */
export function checkDesign(design,known){
 const {beats,inferences=[],threads=[]}=design,by=new Map(beats.map((b,i)=>[b.id,{...b,index:i}]));
 const ids=[...beats,...inferences,...threads].map(x=>x.id);
 if(new Set(ids).size!==ids.length)return invalid('Use one id once');
 const notes=[],note=(code,ref,say)=>notes.push({code,ref,say});
 for(const b of beats){
  const s=b.source;
  if(b.state==='planned'&&s)return invalid(b.id+': a planned beat has no evidence yet');
  if(b.state==='observed'&&!s)return invalid(b.id+': an observed beat names its source');
  if(s){
   if((s.start_ms===undefined)!==(s.end_ms===undefined)||s.end_ms<=s.start_ms)return invalid(b.id+': give both source times or none (a still)');
   if(known&&!known.has(s.source_id))return invalid(b.id+': unknown source in this project');
   if(s.evidence==='reported')note('hearsay',b.id,'Reported by someone, not checked in the material.');
  }
  for(const need of b.needs??[]){
   const cause=by.get(need);
   if(!cause||need===b.id)return invalid(b.id+': unknown beat '+need);
   if(cause.index>by.get(b.id).index)note('cause_later',b.id,'It depends on '+need+', which comes later. Fine if withheld on purpose.');
  }
  const f=b.feeling;
  if(!f)continue;
  if(b.state==='planned'&&f.basis!=='intended')return invalid(b.id+': a feeling in a planned beat is intended, not seen');
  if(f.basis==='visible'){
   const heard=f.shown_by?.some(c=>['voice','words','sound','music','silence'].includes(c));
   if(!f.shown_by)note('no_carrier',b.id,'Say what shows this feeling.');
   else if(!SEEN.includes(s.evidence)&&!(heard&&HEARD.includes(s.evidence)))
    note('not_seen',b.id,'Marked visible, but the evidence is '+s.evidence+'. Look at the frames or listen, or call it inferred.');
  }else if(f.basis==='intended'&&!f.shown_by)note('told_only',b.id,'Nothing on screen or in the sound carries this feeling yet.');
  else if(f.shown_by?.every(c=>['words','text'].includes(c)))note('told_only',b.id,'Only words carry this feeling. It is lost without them.');
 }
 for(const n of inferences){
  if(n.from.some(k=>!by.has(k)))return invalid(n.id+': an inference rests on beats of this design');
  if(n.from.every(k=>by.get(k).state==='planned'))note('intention',n.id,'Rests on planned beats only: an intention, not a finding.');
  if(n.confidence==='high'&&!n.against)note('untested',n.id,'High confidence without saying what would disprove it.');
 }
 for(const t of threads){
  const all=[...t.plant,...t.payoff??[]];
  if(all.some(k=>!by.has(k)))return invalid(t.id+': unknown beat');
  if(t.payoff?.some(k=>t.plant.includes(k)))return invalid(t.id+': plant and payoff are different beats');
  if(!t.payoff){if(!t.left_open&&t.kind!=='motif')note('unpaid',t.id,'Planted and never paid off. Mark left_open if that is the point.')}
  else if(Math.min(...t.payoff.map(k=>by.get(k).index))<Math.min(...t.plant.map(k=>by.get(k).index)))note('answer_first',t.id,'The payoff comes before anything was planted.');
  if(t.kind==='foreshadowing'&&!t.first_reading)note('plain_sight',t.id,'Say what the clue seems to be at first, so it does not announce itself.');
 }
 return {status:'ok',notes:notes.slice(0,60),summary:{starting_point:design.starting_point,beats:beats.length,observed:beats.filter(b=>b.state==='observed').length,
  planned:beats.filter(b=>b.state==='planned').length,inferences:inferences.length,threads:threads.length,without_words:!beats.some(b=>b.feeling?.shown_by?.some(c=>['words','voice'].includes(c)))}};
}
export async function readDesign(db,id,{draft},known){
 if(draft){const {status,...check}=checkDesign(draft,known);return {status,...check}}
 const {revision,data}=await db.read(id);
 if(!revision)return {status:'ok',revision:0,design:null};
 const {status,...check}=checkDesign(data);
 return {status:'ok',revision,design:data,...check};
}
export async function saveDesign(db,id,{revision,design},known){
 const {status,...check}=checkDesign(design,known);
 if(status!=='ok')return {status,...check};
 try{return {status:'saved',revision:(await db.save(id,revision,design)).revision,...check}}
 catch(error){
  if(error?.statusCode===409)return {status:'conflict',revision:error.currentRevision??(await db.read(id)).revision};
  if(error?.statusCode===413)return invalid('The design is too large');
  throw error;
 }
}
