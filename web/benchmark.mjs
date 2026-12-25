// Blind comparison of two finished files. The judge sees x and y, never which is newer, which
// skills made them or what they were for. Before and after must share every condition but the one
// under test. Kept in its own store: no brief, chat memory, lesson or skill proposal reads it.
import {randomInt} from 'node:crypto';
import {benchmarkId,covered,packetId} from './media-evidence.mjs';

const text=(maxLength,description)=>({type:'string',minLength:1,maxLength,...(description?{description}:{})});
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const ms={type:'integer',minimum:0,maximum:86_400_000};
const label={type:'string',enum:['x','y']};
export const roles=['before','after','reference','prior'];
export const criteria=['story','clarity','attention','feeling','picture','pacing','sound'];
const conditionKeys=['brief','source_ids','agent','effort','skills'];
const entry=(mediaId,sourceId)=>object({role:{type:'string',enum:roles},name:{type:'string',pattern:'^cut-[\\w-]{1,80}\\.mp4$',maxLength:90},media_id:mediaId,cut_id:{type:'string',pattern:'k-[0-9a-f]{12}',maxLength:14,description:'The kept cut (edit_compare) this file shows. Fills approach and source_ids when left out.'},
 conditions:object({approach:text(240,'Editing approach, e.g. reaction first or slow build.'),brief:text(1000,'The task exactly as given.'),source_ids:{type:'array',maxItems:40,items:sourceId},agent:text(120,'Model or person.'),
  effort:text(120,'Budget: rounds, time or tools.'),skills:text(200,'Skill versions or set.')},['brief','agent','effort','skills'])},['role','conditions']);
export function benchmarkTools(project,read,write,mediaId,sourceId){
 return [
  {name:'benchmark_read',title:'Read blind benchmarks',hints:read,
   description:'List blind comparisons. Until a run is revealed only its state is shown, never which file is which. Results are for evaluation only: not lessons, preferences or approval.',
   inputSchema:object({...project,run_id:benchmarkId},['project_id'])},
  {name:'benchmark_record',title:'Run a blind benchmark',hints:write,
   description:'At the revision from benchmark_read (0 when none). create: two entries, each a server export (name) or project video (media_id) with its conditions, and varied = the one condition under test. To compare alternate cuts use varied=approach with the same nonempty source_ids, brief, agent, effort and skills, and a different approach on each side. Use prior for different footage. before/after must match in every other condition and in output format. Roles reference (someone else\'s edit) and prior (an earlier weak version) are allowed for evaluation, but are marked not comparable. '+
    'judge: run_id, packets from viewer_packet(run_id,label) for BOTH labels over the same windows (their frames then sit at the same times), and votes {criterion, choice x|y|even|cannot_tell, seen:[{label,start_ms,end_ms,text}]}. Judge in a fresh context that knows neither the files nor the task. For each verdict except cannot_tell, cite a sampled moment from each label. Sound cannot be judged from levels. '+
    'reveal: ends judging and shows which was which. remove: run_id.',
   inputSchema:object({...project,revision:{type:'integer',minimum:0,maximum:2147483646},action:{type:'string',enum:['create','judge','reveal','remove']},
    entries:{type:'array',minItems:2,maxItems:2,items:entry(mediaId,sourceId)},varied:{type:'string',enum:['agent','effort','skills','approach']},
    run_id:benchmarkId,packets:{type:'array',minItems:2,maxItems:20,items:packetId},
    votes:{type:'array',minItems:1,maxItems:criteria.length,items:object({criterion:{type:'string',enum:criteria},choice:{type:'string',enum:['x','y','even','cannot_tell']},
     seen:{type:'array',maxItems:12,items:object({label,start_ms:ms,end_ms:ms,text:text(300)},['label','start_ms','end_ms','text'])}},['criterion','choice'])},
    standalone:object({x:{type:'string',enum:['weak','adequate','strong']},y:{type:'string',enum:['weak','adequate','strong']}},['x','y'])},
    ['project_id','revision','action'])},
 ];
}
export const benchmarkFields={create:[['entries','varied'],[]],judge:[['run_id','packets','votes'],['standalone']],reveal:[['run_id'],[]],remove:[['run_id'],[]]};

const canonical=v=>JSON.stringify(Array.isArray(v)?[...new Set(v)].sort():v.normalize('NFC').trim().replace(/\s+/g,' '));
export function conditionIssues([a,b],varied){
 return [...conditionKeys,'approach'].filter(k=>k!==varied&&canonical(a.conditions[k]??'')!==canonical(b.conditions[k]??''));
}
/** files: per entry {file, key, duration_ms, output}. Returns {run} or {reason}. */
export function createRun(id,entries,varied,files,stamp){
 const kinds=entries.map(e=>e.role).sort().join('+');
 if(entries[0].role===entries[1].role)return {reason:'Give the two entries different roles'};
 if(files[0].key===files[1].key||files[0].hash&&files[0].hash===files[1].hash)return {reason:'Both entries are the same file'};
 if(varied==='approach'&&entries.some(e=>!e.conditions.approach?.trim()||!e.conditions.source_ids?.length))return {reason:'Both cuts need approach and source_ids'};
 const unequal=conditionIssues(entries,varied);
 const [a,b]=files.map(f=>f.output&&JSON.stringify([f.output.fps,f.output.resolution,f.output.quality]));
 if(a!==b||!a)unequal.push('output');
 if(kinds==='after+before'){
  if(unequal.length)return {reason:'Before and after differ in more than '+varied+': '+unequal.join(', ')};
  if(canonical(entries[0].conditions[varied])===canonical(entries[1].conditions[varied]))return {reason:'Nothing varies: '+varied+' is the same on both sides'};
 }
 const flip=randomInt(2)===1,order=flip?[1,0]:[0,1];
 return {run:{id,varied,comparable:kinds==='after+before',unequal,judgments:[],revealed:false,...stamp,
  sides:Object.fromEntries(order.map((n,i)=>['xy'[i],{role:entries[n].role,conditions:entries[n].conditions,file:files[n].file,key:files[n].key,...(files[n].cut?{cut:files[n].cut}:{}),duration_ms:files[n].duration_ms}]))}};
}

/** packets: read back from the server's own record. Returns {judgment} or {reason}. */
export function judge(run,packets,votes,standalone){
 const of=side=>packets.filter(p=>p.key===run.sides[side].key).sort((a,b)=>a.start_ms-b.start_ms);
 const sides={x:of('x'),y:of('y')};
 if(!sides.x.length||!sides.y.length||sides.x.length+sides.y.length!==packets.length)return {reason:'Use packets of both labels of this run'};
 // The same exposure on both sides, except where one file has already ended.
 for(const [mine,other] of [['x','y'],['y','x']])for(const p of sides[mine]){
  if(p.start_ms>=run.sides[other].duration_ms)continue;
  const twin=sides[other].find(q=>q.start_ms===p.start_ms);
  if(!twin||Math.min(p.end_ms,twin.total_ms)!==Math.min(twin.end_ms,p.total_ms))return {reason:'Both labels need the same windows'};
  // A seek can yield no picture on just one side. Compare what was actually delivered.
  const end=Math.min(p.end_ms,twin.end_ms),shared=q=>q.frames_ms.filter(t=>t>=p.start_ms&&t<end);
  const actual=shared(p);
  if(!actual.length||JSON.stringify(actual)!==JSON.stringify(shared(twin))||
    JSON.stringify(p.planned_ms)!==JSON.stringify(twin.planned_ms))
    return {reason:'Both labels need the same frame times. Take viewer_packet with run_id for each.'};
 }
 if(new Set(votes.map(v=>v.criterion)).size!==votes.length)return {reason:'Vote once per criterion'};
 for(const v of votes){
  if(v.choice==='cannot_tell')continue;
  if(v.criterion==='sound')return {reason:'Nobody listened: sound stays cannot_tell'};
  if(!v.seen?.length)return {reason:v.criterion+': cite what was seen'};
  if(v.seen.some(s=>s.end_ms<=s.start_ms||!covered(s,sides[s.label])))return {reason:v.criterion+': cites a moment no sample showed'};
  if(!['x','y'].every(label=>v.seen.some(s=>s.label===label&&s.text?.trim())))
    return {reason:v.criterion+': cite observations from both labels or choose cannot_tell'};
 }
 return {judgment:{votes,...(standalone?{standalone}:{}),windows:sides.x.map(p=>[p.start_ms,p.end_ms])}};
}
export function runView(run){
 const {sides,judgments,...info}=run;
 if(!run.revealed)return {id:run.id,state:'blind',judgments:judgments.length,createdAt:run.createdAt};
 const role=l=>sides[l].role;
 const tally=Object.fromEntries(criteria.flatMap(c=>{
  const votes=judgments.flatMap(j=>j.votes.filter(v=>v.criterion===c));
  if(!votes.length)return [];
  return [[c,{[role('x')]:votes.filter(v=>v.choice==='x').length,[role('y')]:votes.filter(v=>v.choice==='y').length,
   even:votes.filter(v=>v.choice==='even').length,cannot_tell:votes.filter(v=>v.choice==='cannot_tell').length}]];
 }));
 return {...info,state:'revealed',use:'evaluation_only',labels:{x:role('x'),y:role('y')},
  entries:Object.fromEntries(Object.values(sides).map(s=>[s.role,{conditions:s.conditions,duration_ms:s.duration_ms}])),tally,judgments,
  note:(run.comparable?'Same conditions except '+run.varied+'. ':'Conditions differ ('+(run.unequal.join(', ')||run.varied)+'): this shows distance, not what caused it. ')+
   judgments.length+' judgment(s) from samples. A preference is not a standard of quality; never a lesson or approval.'};
}
