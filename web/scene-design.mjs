// The design of a piece before, beside or without an edit: situations, feelings, planted clues
// and how the picture and sound carry them. It keeps three things apart that are easy to blur:
// what was observed in material, what is planned, and what is only an inference.
// Every check is a note. Nothing here orders the work, demands footage or blocks an edit.
// The idea sheet is the same document with a few optional fields: what a viewer needs per beat, how the
// captions are meant, what is left out, what is still open. No tool reads it as a condition.
import {challenge,decide,hypothesis,samePlan} from './plan-check.mjs';
import {arrangeTimeline} from './timeline.mjs';
import {cardOf,deviceCounts,deviceKinds,deviceLines,placedDevices} from './devices.mjs';
export const starts=['idea','script','images','generated','footage','mixed','partial_edit'];
export const startingPoint={type:'string',enum:starts,description:'What the work starts from. idea, script, images and generated need no source footage or timeline; partial_edit touches only the named part.'};
const text=(maxLength,description)=>({type:'string',minLength:1,maxLength,...(description?{description}:{})});
const id={type:'string',pattern:'[a-zA-Z0-9_-]{1,48}',maxLength:48};
const list=(items,maxItems)=>({type:'array',items,minItems:1,maxItems});
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const ms={type:'integer',minimum:0,maximum:604_800_000};
/** What a beat is in the piece. Written by whoever looked; never worked out from captions or sound. */
export const roles=['space','event','reaction','talk'];
const carriers=['face','body','action','voice','words','sound','music','silence','framing','camera','light','colour','space','prop','edit','text'];

const stamp={by:{type:'string',enum:['creator','told'],description:'Filled in by Studio, like at.'},at:text(40)};

const ANSWERS=12;
const look=object({framing:text(200),camera:text(200),light:text(200),colour:text(200),space:text(200),motion:text(200),join:text(200)});
export function designSchema(source_id){
 const beat=object({id,state:{type:'string',enum:['observed','planned'],description:'observed: seen or heard in source.source_id. planned: does not exist yet.'},
  situation:text(600,'What happens, as a camera would record it. Put feelings and meanings elsewhere.'),
  source:object({source_id,start_ms:ms,end_ms:ms,evidence:{type:'string',enum:['asr','signal','frame','listened','watched','reported']}},['source_id','evidence']),
  feeling:object({who:text(80),from:text(80),to:text(80),basis:{type:'string',enum:['visible','inferred','intended']},shown_by:list({type:'string',enum:carriers},8),
   other_reading:text(300,'Another reading the same material allows.')},['to','basis']),
  picture:look,sound:text(300),needs:list(id,12),
  viewer:text(300,'What a first-time viewer would miss here, or must know first.'),who:list(text(80),4),
  role:{type:'string',enum:roles,description:'What this beat is, once somebody has looked: space (where we are), event (something happens on screen), reaction (answers an event; name that beat in needs), talk. Leave it out when unknown. Captions and transcripts do not tell which.'},
  peak:{type:'boolean',description:'Kept for the high point; not to be spent earlier.'},
  devices:list(object({kind:{type:'string',enum:deviceKinds},line:text(40),note:text(120)},['kind']),3),
  reason:text(160,'Why this is in the cut.'),deviation:text(200,'Where the cut went another way, and why.'),
  reaction:object({what:{type:'string',enum:['keep','change','drop']},text:text(300),...stamp},['what'])},['id','state','situation']);
 return object({starting_point:startingPoint,purpose:text(400),audience:text(200),promise:text(300),
  beats:list(beat,120),
  inferences:list(object({id,claim:text(400),from:list(id,12),confidence:{type:'string',enum:['low','medium','high']},against:text(300,'What would show this is wrong.')},['id','claim','from','confidence']),60),
  threads:list(object({id,kind:{type:'string',enum:['foreshadowing','contrast','echo','mystery','motif']},plant:list(id,8),payoff:list(id,8),
   first_reading:text(300,'What it seems to be when planted.'),later_reading:text(300,'What it turns out to be.'),left_open:{type:'boolean'}},['id','kind','plant']),40),
  look,avoid:text(400),
  runtime_s:{type:'integer',minimum:5,maximum:3600},
  captions:object({policy:{type:'string',enum:['every_line','where_needed','none']},note:text(200)},['policy']),
  opening:object({kind:{type:'string',enum:['cold_open','title_card','straight']},note:text(200),beat:id},['kind']),
  ending:object({note:text(200),beat:id},['note']),
  left_out:list(object({what:text(200),why:text(200),source:object({source_id,start_ms:ms,end_ms:ms},['source_id'])},['what','why']),30),
  asks:list(object({id,q:text(200),options:list(text(80),4)},['id','q']),3),
  answers:list(object({ask:id,text:text(300),...stamp},['ask','text']),ANSWERS)},['starting_point','beats']);
}
export function designTools(project,read,write,source_id){
 const design=designSchema(source_id);
 return [
  {name:'design_read',title:'Read scene design',hints:read,
   description:'Read the saved design of situations, feelings, planted clues and visual direction, with notes on what is unsupported and, once a cut exists, which beats are in it and flow: the cut in edit order against the sheet (clips no beat covers, footage shown twice, beats only partly in, time per beat role, what was watched as frames, reactions whose cause is missing or later, long talk). flow is facts to look at, not targets. Pass draft alone to check a design without saving. Needs no footage or timeline.',
   inputSchema:object({...project,draft:design},['project_id'])},
  {name:'design_save',title:'Save scene design',hints:write,
   description:'Compare a draft with design_read draft first. Revisit recheck only as an unverified hypothesis for this project. Correct role and needs through patch.beats after checking the source. For observed images cite frame or watched in source. Unseen visual assignments are deferred. Keep uncertain readings in inferences. To record the decision, pass initial (original draft, defaults to previous saved design) and reflection {beat (final id),assumption (weakest claim),counter (cite contrary evidence),alternative,reason,test (what would disprove it)} alongside the final design. Save the whole design at the revision from design_read (0 when none). Use it for a text concept, stills, generated or mixed material, or one part of an existing cut; only starting_point and beats are required and their order is yours. Keep observed beats (with a source) apart from planned ones, and put every reading in inferences with the beats it rests on. It can also be the idea sheet: viewer, devices, captions.policy, left_out and asks are optional like the rest; open asks come back as ask_creator, to be asked in your conversation too. patch changes single rows instead of sending the whole; say also posts the idea to the chat. Notes in the reply never block. Changes no timeline and generates nothing.',
   inputSchema:object({...project,revision:{type:'integer',minimum:0,maximum:2147483646},design,
    initial:design,reflection:object({beat:id,assumption:text(240),counter:text(240),alternative:text(240),reason:text(240),test:text(200)},['beat','counter','alternative','reason','test']),
    patch:{...object({top:{type:'object',properties:{},additionalProperties:true},
     beats:list({type:'object',properties:{id},required:['id'],additionalProperties:true},120),remove:list(id,120)}),
     description:'Instead of design. top and beats take the fields of design; each field given replaces the saved one, null clears it. A beat with a new id goes to the end; remove takes beats out by id. answers are merged by ask.'},
    say:text(2000,'The idea in words, posted as a proposal that points at this version.')},['project_id','revision'])},
 ];
}

const invalid=reason=>({status:'invalid',reason});
const SEEN=['frame','watched'],HEARD=['listened','watched'];
/** {status:'ok', notes, summary} or the reason the design contradicts itself. known: ids of project media. */
export function checkDesign(design,known){
 const {beats,inferences=[],threads=[],left_out=[],opening,ending}=design,by=new Map(beats.map((b,i)=>[b.id,{...b,index:i}]));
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
  if(b.viewer&&s?.evidence==='asr')note('not_seen',b.id,'What the viewer needs is written from a transcript. Look at the frames to be sure.');
  if(b.role==='reaction'&&!b.needs)note('reaction_no_cause',b.id,'A reaction without the picture it answers. Name that beat in needs, or leave it if the cause is not in the piece.');
  if(b.role&&b.role!=='talk'&&s&&!SEEN.includes(s.evidence))note('role_not_seen',b.id,'Called '+b.role+' from '+s.evidence+' alone. Look at the frames to be sure.');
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
 // The fields of the sheet only ever earn a note.
 for(const [ref,part] of Object.entries({opening,ending}))if(part?.beat&&!by.has(part.beat))note('no_such_beat',ref,'It names '+part.beat+', which is not a beat of this design.');
 left_out.forEach((o,i)=>{if(o.source&&known&&!known.has(o.source.source_id))note('unknown_source','left_out['+i+']','That source is not in this project.')});
 return {status:'ok',notes:notes.slice(0,60),summary:{starting_point:design.starting_point,beats:beats.length,observed:beats.filter(b=>b.state==='observed').length,
  planned:beats.filter(b=>b.state==='planned').length,inferences:inferences.length,threads:threads.length,without_words:!beats.some(b=>b.feeling?.shown_by?.some(c=>['words','voice'].includes(c)))}};
}
export async function readDesign(db,id,{draft},known){
 const {revision,data}=await db.read(id);
 const {_trial,_hypothesis,...sheet}=data??{};
 const recheck=_trial?hypothesis(_trial):_hypothesis;
 const prior=recheck?{recheck}:{};
 if(draft){
  const {status,...check}=checkDesign(draft,known);
  return {status,...(status==='ok'?{revision,challenge:challenge(draft),...prior}:{}),...check};
 }
 if(!revision)return {status:'ok',revision:0,design:null};
 const {status,...check}=checkDesign(sheet);
 return {status:'ok',revision,challenge:challenge(sheet),...prior,design:sheet,...(_trial?{decision:_trial}:{}),...check,...questions(data),devices:deviceLines()};
}

// ---------------------------------------------------------------- the design beside the cut

/** Original time a clip shows, and whether a beat's footage is in it: the same overlap the memory engine uses. */
const shows=c=>[c.startMs,c.startMs+c.durationMs*(c.rate??1)];
const holds=({source:s},c,media)=>{
 const [from,to]=shows(c);
 return [c.path,media(c.path)].includes(s.source_id)&&(s.start_ms===undefined||s.start_ms<to&&s.end_ms>from);
};
const sourced=design=>design.beats.filter(b=>b.source);
/** Beats with footage of which no clip shows anything. Beats without footage cannot be looked up this way. */
export const beatsOutside=(design,clips,media=x=>x)=>sourced(design).filter(b=>!clips.some(c=>holds(b,c,media))).map(b=>b.id);
export const openAsks=design=>(design.asks??[]).filter(a=>!design.answers?.some(x=>x.ask===a.id)).map(a=>a.id);
/** What the creator tapped or wrote in Studio, as one line each, for an agent that asked the same in its own conversation. */
export const answeredAsks=design=>(design.asks??[]).flatMap(a=>{const x=design.answers?.find(x=>x.ask===a.id&&x.by==='creator');return x?[a.id+' '+a.q+' = '+x.text]:[]});
const HOW='Put these same questions to the creator in your own conversation as well, and record what they say with design_save patch.top.answers [{ask,text}] (merged by ask); whichever side answers first closes the question on both.';
/** A question is one thing with one answer: Studio shows it on the card, and whoever talks with the creator asks it there. */
export function questions(design){
 const ids=openAsks(design),answered=answeredAsks(design);
 return {...(ids.length?{ask_creator:{questions:design.asks.filter(a=>ids.includes(a.id)),how:HOW}}:{}),...(answered.length?{answered}:{})};
}
/** The same in few characters, for a reply that comes with every edit. */
export function questionLines(design,revision){
 const {ask_creator:ask,answered}=questions(design);
 return {...(ask?{ask_creator:{questions:ask.questions.map(a=>a.id+' '+a.q+(a.options?' ('+a.options.join(' / ')+')':'')),record:'design_save'+(revision?' revision '+revision:'')+' patch.top.answers'}}:{}),...(answered?{answered}:{})};
}
const LISTED=20;
// ---------------------------------------------------------------- the cut in edit order, beside the sheet

const SEEN_BY=['frame','watched'];
/** A talk that runs this long without anything else is said, as a length. Nothing is asked of it. */
export const LONG_TALK_MS=60_000;
/** Length of the union of [a,z) pairs. */
const span=pairs=>{
 let total=0,end=-Infinity;
 for(const [a,z] of [...pairs].sort((x,y)=>x[0]-y[0])){if(z<=end)continue;total+=z-Math.max(a,end);end=z}
 return total;
};
/**
 * Every clip of the cut in edit order with the rows of the sheet it shows, for the Studio page. Unlike sheetFacts it
 * lists everything, so it is never sent to an agent as it is.
 * A clip's ms is how far it moves the cut on (its length less the overlap of a join), so the lengths add up to the
 * whole exactly once; source times are original footage, out_ms is always a place in the cut.
 */
export function sheetBoard(design,{revision=0,data}={},media=x=>x){
 const clips=revision?data?.clips??[]:[];
 if(!clips.length)return null;
 const {starts,total}=arrangeTimeline(clips),rows=sourced(design),order=new Map(design.beats.map((b,i)=>[b.id,i])),round=Math.round;
 const parts=new Map(rows.map(b=>[b.id,[]]));
 const segments=clips.map((c,i)=>{
  const [from,to]=shows(c),rate=c.rate??1,at=starts[i],ms=(starts[i+1]??total)-at,end=at+ms,source_id=media(c.path);
  // Places in the cut, cut off where the next clip has taken over.
  const held=rows.filter(b=>holds(b,c,media)).map(b=>{
   const s=b.source,a=Math.max(from,s.start_ms??from),z=Math.min(to,s.end_ms??to),out=at+(a-from)/rate,till=Math.min(end,at+(z-from)/rate);
   const part={beat:b.id,clip_id:c.id,out_ms:round(out),ms:round((z-a)/rate),from:a,to:z,out,till};
   parts.get(b.id).push(part);
   return {b,...part};
  });
  // Each stretch between two edges belongs to the rows that cover it, so two rows on the same footage count once.
  const edges=[...new Set([at,end,...held.flatMap(p=>[p.out,p.till])])].filter(x=>x>=at&&x<=end).sort((a,b)=>a-b);
  const tally={covered:0,watched:0,role:{}};
  for(let k=0;k+1<edges.length;k++){
   const a=edges[k],z=edges[k+1],on=held.filter(p=>p.out<z&&p.till>a),named=[...new Set(on.flatMap(p=>p.b.role?[p.b.role]:[]))];
   if(!on.length)continue;
   tally.covered+=z-a;
   if(on.some(p=>SEEN_BY.includes(p.b.source.evidence)))tally.watched+=z-a;
   const role=named.length>1?'mixed':named[0]??'unknown';
   tally.role[role]=(tally.role[role]??0)+z-a;
  }
  const again=clips.flatMap((x,j)=>j<i&&media(x.path)===source_id&&shows(x)[0]<to&&shows(x)[1]>from?[{clip_id:x.id,out_ms:starts[j]}]:[]);
  const named=Object.keys(tally.role).filter(r=>r!=='unknown');
  return {clip_id:c.id,...(c.name?{name:c.name}:{}),index:i,out_ms:at,ms,...(ms!==c.durationMs?{shown_ms:c.durationMs}:{}),
   source:{source_id,path:c.path,start_ms:round(from),end_ms:round(to)},...(rate!==1?{rate}:{}),
   state:!held.length?'unlinked':tally.covered<ms-1?'partial':'linked',
   beats:held.sort((x,y)=>x.out-y.out||order.get(x.beat)-order.get(y.beat)).map(({beat,out_ms,ms})=>({beat,out_ms,ms})),
   covered_ms:round(tally.covered),watched_ms:round(tally.watched),role_ms:Object.fromEntries(Object.entries(tally.role).map(([k,v])=>[k,round(v)])),
   ...(named.length===1&&!tally.role.unknown&&tally.covered>=ms-1?{role:named[0]}:{}),
   ...(again.length?{reuse_of:again}:{})};
 });
 const seg=new Map(segments.map(s=>[s.clip_id,s]));
 for(const s of segments)for(const first of s.reuse_of??[])(seg.get(first.clip_id).reused_at??=[]).push({clip_id:s.clip_id,out_ms:s.out_ms});
 // The ending is the last time its row is seen; everything else is found where it first appears.
 const beats=design.beats.map(b=>{
  const all=parts.get(b.id)??[],s=b.source,timed=s?.start_ms!==undefined;
  const go=design.ending?.beat===b.id?all.at(-1):all[0],covered=timed?span(all.map(p=>[p.from,p.to])):0;
  const twice=all.some((p,i)=>all.some((q,j)=>j>i&&p.from<q.to&&q.from<p.to));
  return {beat:b.id,state:!s?'no_footage':!all.length?'out':timed&&covered<s.end_ms-s.start_ms-1?'partial':'in',
   parts:all.map(({clip_id,out_ms,ms})=>({clip_id,out_ms,ms})),...(go?{go:{clip_id:go.clip_id,out_ms:go.out_ms}}:{}),
   ...(timed&&all.length?{source_ms:s.end_ms-s.start_ms,covered_ms:round(covered)}:{}),...(twice?{reused:true}:{})};
 });
 const sum=(list,f)=>round(list.reduce((n,x)=>n+f(x),0)),of=state=>{const list=segments.filter(s=>s.state===state);return {clips:list.length,ms:sum(list,s=>s.ms)}};
 const repeats=segments.filter(s=>s.reuse_of),placed=new Map(beats.map(b=>[b.beat,b]));
 const role_ms={};
 for(const s of segments){for(const [k,v] of Object.entries(s.role_ms))role_ms[k]=(role_ms[k]??0)+v;if(s.ms>s.covered_ms)role_ms.unlinked=(role_ms.unlinked??0)+s.ms-s.covered_ms}
 // A reaction and the picture it answers, by where both really are in the cut.
 const reactions=design.beats.filter(b=>b.role==='reaction').map(b=>{
  const me=placed.get(b.id).go,causes=(b.needs??[]).filter(k=>placed.has(k)).map(k=>({beat:k,...(placed.get(k).parts[0]?{clip_id:placed.get(k).parts[0].clip_id,out_ms:placed.get(k).parts[0].out_ms}:{})}));
  const shown=causes.filter(c=>c.out_ms!==undefined);
  return {beat:b.id,...(me?{out_ms:me.out_ms}:{}),causes,
   state:!causes.length?'no_cause':!me?'not_in_cut':!shown.length?'cause_not_in_cut':shown.every(c=>c.out_ms>me.out_ms)?'cause_after':'ok'};
 });
 // Clips in a row that are talk from end to end.
 const talk=[];
 let run;
 for(const s of segments){
  if(s.role!=='talk'){run=undefined;continue}
  if(run){run.ms+=s.ms;run.clips++}else talk.push(run={clip_id:s.clip_id,out_ms:s.out_ms,ms:s.ms,clips:1});
 }
 const watched=sum(segments,s=>s.watched_ms),covered=sum(segments,s=>s.covered_ms);
 return {timeline_revision:revision,total_ms:total,segments,beats,
  totals:{clips:segments.length,linked:of('linked'),partial:of('partial'),unlinked:of('unlinked'),reused:{clips:repeats.length,ms:sum(repeats,s=>s.ms)}},
  checks:{role_ms,evidence:{watched_ms:watched,not_watched_ms:covered-watched,no_row_ms:round(total)-covered},
   reactions,talk_runs:talk.filter(t=>t.ms>=LONG_TALK_MS),longest_talk_ms:Math.max(0,...talk.map(t=>t.ms)),
   beats_out:beats.filter(b=>b.state==='out').map(b=>b.beat),beats_partial:beats.filter(b=>b.state==='partial').map(b=>b.beat),
   beats_without_role:design.beats.filter(b=>!b.role).length}};
}
/** The same for an agent in a role, short: counts, and at most LISTED places each. Facts to look at, no targets. */
export function flowFacts(board){
 if(!board)return undefined;
 const {totals,checks:c,segments}=board,few=list=>list.slice(0,LISTED),odd=c.reactions.filter(r=>r.state!=='ok');
 const reused=segments.filter(s=>s.reuse_of).map(s=>({clip_id:s.clip_id,out_ms:s.out_ms,ms:s.ms,first_at_ms:s.reuse_of[0].out_ms}));
 return {total_ms:board.total_ms,...totals,
  ...(reused.length?{reused_at:few(reused)}:{}),...(c.beats_partial.length?{beats_partly_in_cut:few(c.beats_partial)}:{}),
  role_ms:c.role_ms,...(c.beats_without_role?{beats_without_role:c.beats_without_role}:{}),evidence:c.evidence,
  ...(odd.length?{reactions_to_check:few(odd).map(({beat,out_ms,state})=>({beat,...(out_ms===undefined?{}:{out_ms}),state}))}:{}),
  ...(c.talk_runs.length?{long_talk:few(c.talk_runs)}:{}),
  how:'ms are places and lengths in the cut. role_ms counts only what a beat\'s role says; unknown and unlinked were not classified, and captions say nothing about either. watched_ms is footage a beat saw as frames; a transcript is not a viewing. Nothing here is a quota.'};
}

/** What a reader can compare, worked out from the records as they are now and never stored. */
export function sheetFacts(design,{revision=0,data}={},media=x=>x){
 const clips=revision?data?.clips??[]:[],open=openAsks(design),policy=design.captions?.policy;
 const asks=open.length?{open_asks:open}:{},named=new Set(design.beats.flatMap(b=>(b.devices??[]).map(v=>v.kind)));
 const cards=named.size?{cards:deviceKinds.filter(k=>named.has(k)).map(cardOf)}:{};
 if(!clips.length)return {...(policy?{captions:{policy}}:{}),...asks,...cards};
 const {starts,total}=arrangeTimeline(clips),beats=sourced(design),cues=clips.reduce((n,c)=>n+(c.cues?.length??0),0);
 const part=(b,c,i)=>{
  const [from,to]=shows(c),s=b.source,a=Math.max(from,s.start_ms??from),z=Math.min(to,s.end_ms??to),rate=c.rate??1;
  return {clip_id:c.id,out_ms:Math.round(starts[i]+(a-from)/rate),ms:Math.round((z-a)/rate)};
 };
 const placed=placedDevices(data);
 /** What the row asked for beside what carries its id. One placed device answers one planned one of its kind. */
 const beside=b=>{
  const own=placed.filter(v=>v.beat===b.id),left=own.map(v=>v.kind),open=(b.devices??[]).map(v=>v.kind).filter(k=>{const i=left.indexOf(k);if(i<0)return true;left.splice(i,1);return false});
  return {...(own.length?{devices_placed:own.map(({device_id,kind,out_ms})=>({device_id,kind,out_ms}))}:{}),...(open.length?{planned_not_placed:open}:{})};
 };
 const link=beats.map(b=>{const all=clips.flatMap((c,i)=>holds(b,c,media)?[part(b,c,i)]:[]);return {beat:b.id,in_cut:all.slice(0,LISTED),...(all.length>LISTED?{more:all.length-LISTED}:{}),...beside(b)}});
 // A row without footage, such as a title card, is only found through its devices.
 const without_footage=design.beats.filter(b=>!b.source).map(b=>({beat:b.id,...beside(b)})).filter(b=>b.devices_placed||b.planned_not_placed),devices=deviceCounts(data);
 const bare=clips.flatMap((c,i)=>beats.some(b=>holds(b,c,media))?[]:[{clip_id:c.id,out_ms:starts[i],ms:c.durationMs}]);
 return {timeline_revision:revision,link,not_in_cut:link.filter(l=>!l.in_cut.length).map(l=>l.beat),
  cut_without_beat:bare.slice(0,LISTED),...(bare.length>LISTED?{cut_without_beat_total:bare.length}:{}),
  ...(without_footage.length?{without_footage}:{}),...(Object.keys(devices).length?{devices_in_cut:devices}:{}),...cards,
  flow:flowFacts(sheetBoard(design,{revision,data},media)),
  captions:{...(policy?{policy}:{}),cues,per_minute:total?Math.round(cues/(total/60_000)*10)/10:0},...asks,
  review:'Compare what a fresh viewer reported with each row\'s viewer line; say where the promise was or was not kept, with times.'};
}

// ---------------------------------------------------------------- saving

const given=(old,fields)=>{const out={...old};for(const [k,v] of Object.entries(fields))if(v===null)delete out[k];else out[k]=v;return out};
/**
 * The answers sent now, and those on record whose question is still the one that was answered. An id used again for
 * another question is a new question. When the list is full, the oldest answers to questions no longer asked go.
 */
function keepAnswers(next,before,sent){
 const q=(d,id)=>d.asks?.find?.(a=>a?.id===id)?.q,now=new Set(sent.map(a=>a?.ask));
 const old=(before.answers??[]).filter(a=>now.has(a.ask)||q(next,a.ask)===undefined||q(next,a.ask)===q(before,a.ask));
 const all=[...new Map([...old,...sent].map(a=>[a?.ask,a])).values()];
 let over=all.length-ANSWERS;
 const kept=all.filter(a=>over<=0||now.has(a?.ask)||q(next,a.ask)!==undefined||(over--,false));
 if(kept.length)next.answers=kept;else delete next.answers;
}
/** {design} with single rows changed, or {reason}. Fields are checked afterwards, on the whole. */
export function patchDesign(design,{top={},beats=[],remove=[]}){
 if(Object.hasOwn(top,'beats'))return {reason:'patch.beats changes beats, not patch.top'};
 const rows=new Map((design.beats??[]).map(b=>[b.id,b]));
 for(const id of remove)if(!rows.delete(id))return {reason:'patch.remove: no beat '+id};
 for(const b of beats){
  if(!rows.has(b.id)&&!(b.state&&b.situation))return {reason:'patch.beats: no beat '+b.id+' yet; a new one has state and situation'};
  rows.set(b.id,given(rows.get(b.id),b));
 }
 const next=given(design,top);
 // One answer at a time comes in; the others stay.
 if(top.answers===undefined||Array.isArray(top.answers))keepAnswers(next,design,top.answers??[]);
 return {design:{...next,beats:[...rows.values()]}};
}
/** Who reacted is known from the call, never from what was sent. What was already on record keeps its name. */
function stamped(design,before,by,at){
 const sign=(now,old)=>{const {by:_,at:__,...said}=now;return old&&old.what===said.what&&old.text===said.text?{...said,by:old.by,at:old.at}:{...said,by,at}};
 return {...design,beats:design.beats.map(b=>b.reaction?{...b,reaction:sign(b.reaction,before.beats?.find(x=>x.id===b.id)?.reaction)}:b),
  ...(design.answers?{answers:design.answers.map(a=>sign(a,before.answers?.find(x=>x.ask===a.ask)))}:{})};
}
/** known(design): ids of project media. issue(design): why the whole does not fit the schema, or null. by: who is calling. */
export async function saveDesign(db,id,{revision,design,patch,initial,reflection},{known,issue,by='told',actor='agent',timelineRevision}){
 if(!design===!patch)return invalid('Pass design, or patch to change single rows');
 const before=await db.read(id);
 const {_trial:previous,_hypothesis:earlier,...prior}=before.data??{};
 if(before.revision!==revision)return {status:'conflict',revision:before.revision};
 if(patch){
  const next=patchDesign(prior,patch),reason=next.reason??issue(next.design);
  if(reason)return invalid(reason);
  design=next.design;
 }
 // A whole sheet sent without an answer that was given meanwhile does not open that question again.
 else{
  const old=before.data??{},open=openAsks(design),lost=(old.answers??[]).filter(a=>open.includes(a.ask)&&old.asks?.find(x=>x.id===a.ask)?.q===design.asks.find(x=>x.id===a.ask).q);
  if(lost.length)design={...design,answers:[...design.answers??[],...lost].slice(-ANSWERS)};
 }
 // A rewrite keeps omitted marks and cannot impersonate a mark the creator already made.
 if(by!=='creator'&&prior.beats){
  const marks=new Map(prior.beats.filter(b=>b.reaction?.by==='creator').map(b=>[b.id,b.reaction]));
  design={...design,beats:design.beats.map(b=>!b.reaction&&marks.has(b.id)?{...b,reaction:marks.get(b.id)}:b)};
 }
 design=stamped(design,prior,by,new Date().toISOString());
 // A proposed visual classification cannot turn a transcript into a sighting. Preserve legacy
 // annotations on unrelated edits. Explicitly planned roles are intentions and need no footage.
 const media=await known(design);
 const submitted=checkDesign(design,media);
 if(submitted.status!=='ok')return submitted;
 const deferred=[];
 const unseen=b=>b?.state==='observed'&&!SEEN.includes(b.source?.evidence);
 const byId=new Map(design.beats.map(b=>[b.id,b]));
 design.beats=design.beats.map(b=>{
  const old=prior.beats?.find(x=>x.id===b.id);
  const sameSource=old?.source?.source_id===b.source?.source_id&&old?.source?.start_ms===b.source?.start_ms&&old?.source?.end_ms===b.source?.end_ms;
  const changed=!sameSource||b.role!==old?.role||JSON.stringify(b.needs)!==JSON.stringify(old?.needs);
  const weakRole=unseen(b)&&b.role&&!(b.role==='talk'&&b.source.evidence==='listened');
  const weakLink=b.needs&&(unseen(b)||b.needs.some(id=>unseen(byId.get(id))));
  if(!changed||(!weakRole&&!weakLink))return b;
  deferred.push({beat:b.id,role:b.role,needs:b.needs,reason:'Check the image at both ends before assigning visual roles or causes. Use inferences for guesses.'});
  const {role,needs,...rest}=b;
  // Keep a supported role even if its proposed cause still needs checking.
  const keepRole=weakRole?(sameSource&&old?.role):role;
  const keepNeeds=weakLink?(sameSource&&old?.needs?.every(id=>byId.has(id))&&old.needs):needs;
  return {...rest,...(keepRole?{role:keepRole}:{}),...(keepNeeds?{needs:keepNeeds}:{})};
 });
 const {status,...check}=deferred.length?checkDesign(design,media):submitted;
 if(status!=='ok')return {status,...check};
 let trial=previous&&samePlan(prior,design)?previous:undefined;
 if(trial&&by!=='creator'&&design.beats.find(b=>b.id===trial.beat)?.reaction?.by==='told'){
  const {feedback,...withoutFeedback}=trial;
  trial=withoutFeedback;
 }
 if(reflection){
  const draft=initial??prior;
  if(!draft.beats||checkDesign(draft,await known(draft)).status!=='ok')return invalid('Use a valid initial design');
  trial=decide(draft,design,reflection,await timelineRevision(),actor,prior);
  if(trial)trial.design_revision=revision+1;
  if(!trial)return invalid('Name an active draft and a final beat');
 }
 if(trial&&by==='creator'){
  const mark=patch?.beats?.find(b=>b.id===trial.beat)?.reaction;
  if(mark)trial={...trial,feedback:{what:mark.what,revision:await timelineRevision()}};
 }
 const recheck=previous?hypothesis(previous):earlier;
 if(trial)design={...design,_trial:trial};
 else if(recheck)design={...design,_hypothesis:recheck};
 const {ask_creator}=by==='creator'?{}:questions(design);
 try{return {status:'saved',revision:(await db.save(id,revision,design)).revision,...(ask_creator?{ask_creator}:{}),...(deferred.length?{deferred}:{}),challenge:challenge(design),...(trial?{decision:trial}:{}),...check}}
 catch(error){
  if(error?.statusCode===409)return {status:'conflict',revision:error.currentRevision??(await db.read(id)).revision};
  if(error?.statusCode===413)return invalid('The design is too large');
  throw error;
 }
}
