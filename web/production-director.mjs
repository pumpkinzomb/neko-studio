import {skillAllowed} from './pd-specialists.mjs';
// Advisory composition, never an approval, an edit, or a model invocation.
import {resolve,catalog} from './production-skills.mjs';
import {genres,genreIds,genreKey} from './genre-skills.mjs';
import {bareSpeech,unheard} from './caption-state.mjs';

export const modes=genreIds;
// Avoid treating excluded formats as positive evidence for a new production.
function detect(text){
 const value=String(text??'').normalize('NFKC');
 return modes.filter(k=>Array.from(value.matchAll(new RegExp(genres[k].match,'giu'))).some(m=>{
   const before=value.slice(0,m.index),after=value.slice(m.index+m[0].length);
   return !/\b(?:not|without|no)\s+(?:a[n]?\s+)?$/iu.test(before)
     && !/^(?:처럼|는|은|를|을|가|이)?\s*(?:말고|없이|제외|아니라|아닌|빼고)/u.test(after);
 }));
}
export function creatorContext(recent=[],fallback=''){
 const last=[...recent].reverse().find(m=>m.role==='user'&&detect(m.text).length);
 return last?.text||fallback;
}

// Evidence prompts, never a proxy for listening, approval or an edit lock.
export function streamerReview(clips=[],tension=false){
 const candidates=clips.map(c=>{
   // Where the caption pass listened, only a voice without a caption is worth another listen; silence somebody meant never is.
   if(c.heard&&!unheard(c).length){
    const [longest]=bareSpeech(c).sort((a,b)=>(b[1]-b[0])-(a[1]-a[0]));
    return {clipId:c.id,clipOffsetMs:longest?.[0]??0,gapMs:longest?longest[1]-longest[0]:0};
   }
   const meant=(c.quiet??[]).map(q=>[(q.from-c.startMs)/(c.rate??1),(q.to-c.startMs)/(c.rate??1)]);
   const spans=[...c.cues.map(q=>[q.startMs,q.endMs]),...meant].sort((a,b)=>a[0]-b[0]);
   let end=0,gap=0,at=0;
   for(const [a,b] of [...spans,[c.durationMs,c.durationMs]]){
     if(a-end>gap){gap=a-end;at=end}
     end=Math.max(end,b);
   }
   return {clipId:c.id,clipOffsetMs:at,gapMs:gap};
 }).filter(c=>c.gapMs>0).sort((a,b)=>b.gapMs-a.gapMs);
 return {
   situationReview:{source:'Use local_source_scan survey situationWindows when available. Sample quiet gaps too; verify image and sound, not just transcripts.',
     alternatives:'Use source_read(board) for motif links, character hypotheses and alternative orders. Try distinct character and situation edits. What can a viewer anticipate before the speaker notices? Preserve cause, pause and reaction.',
     omissions:'After drafting use source_read with unused_ranges=true, source_id and end_ms. Inspect omitted setup and reaction tails. Never rank fun by loudness.',
     benchmark:'Use an isolated original-only context. Reveal earlier and official cuts only after freezing the draft. Never promote a baseline to a lesson.'},
   discovery:'Log source time, exact line or silent action, setup, reversal, reaction tail and later callback. Compare against rejected moments outside the cut. Rank character beats before progress milestones.',
   edit:'Preserve delivery, hesitation and the breath after a joke. Remove narration of visible actions. Do not move a reaction to another cause.'+(tension?' Before a scare keep the slow part: silence, hesitation and an empty screen are the build, not dead air.':''),
   captions:'Cover intelligible speech in the original words and rhythm. Compare to audio, not ASR alone. A line you are unsure of goes up marked as unsure rather than missing. Never invent inner monologue. Use a distinct aside only for a second joke; never reveal the turn early.',
   playback:'Review at 1x without commentary captions. Cite why each beat lands, shorten or replace weak beats and recheck joins. Report unwatched or unverified parts.',
   listenFirst:candidates.slice(0,5), note:'Clip-relative gaps to audition, not evidence of speech or missing captions. No quota.'
 };
}

const FROM_NOTHING=['idea','script','images','generated'];
const methods={
 footage:'Current brief wins. Survey sources → propose a concept and its audience promise → map source ranges, focal subject, sound cue and payoff per beat → derive runtime unless delivery is fixed. Review at 1×, revise and recheck. Never infer signoff.',
 mixed:'Current brief wins. Keep observed footage and planned or generated parts apart: design_save marks each beat observed or planned. Match light, lens, movement and sound at every join between them. Any order. Never infer signoff.',
 partial_edit:'Change only the named part. Read it with its neighbours, compare before and after, keep everything else. No new concept, survey or full plan is needed.',
 ...Object.fromEntries(FROM_NOTHING.map(k=>[k,'Current brief wins. No footage or timeline is needed. Design situations, feelings, planted clues and what the picture and sound do with design_save, in any order; check stills or generated shots with media_evidence once they exist. Never describe a planned shot as seen. Never infer signoff.']))
};
/** An agent's choice of optional genre skills, minus the ones the creator switched off, plus their guidance. */
export function honour(plan,layers={}){
 const all=new Map(catalog(layers).map(s=>[s.id,s])),on=plan.modes.filter(k=>all.get(genreKey(k))?.enabled);
 const {streamerReview:review,...rest}=plan;
 return {...rest,modes:on,...(review&&on.includes('streamer')?{streamerReview:review}:{}),beats:plan.beats.filter(b=>on.includes(b.id)).map(b=>{
  const {personal,project}=all.get(genreKey(b.id));
  return {...b,...(personal?{personal}:{}),...(project?{project}:{})};
 })};
}
export function strategy(intent='',requested,context='',clips=[],start){
 const direct=detect(intent);
 const fallback=detect(context).filter(k=>!genres[k].match.test(intent));
 const selected=requested??(direct.length?direct:fallback);
 const ids=[...new Set(selected)].filter(k=>modes.includes(k));
 return {basis:requested?'explicit':direct.length?'intent':ids.length?'context':'general',
  modes:ids,...(ids.includes('streamer')?{streamerReview:streamerReview(clips,ids.includes('tension'))}:{}),beats:ids.map(id=>({id,plan:genres[id].plan,check:genres[id].check})),
  ...(start?{starting_point:start}:{}),method:methods[start]??methods.footage};
}

/** Which genres a rule names in its own words. [] = any. Items carry `genres` once Studio knows the job. */
export function ruleGenres(rule){
 const tags=[...String(rule??'').matchAll(/\[genre:([a-z-]+)\]/gi)].map(m=>m[1].toLowerCase());
 return tags.includes('all')?[]:tags.length?[...new Set(tags)]:detect(rule??'');
}
/** Kinds of video only. A tone orders what is offered and never leaves anything out. */
export const inGenre=(l,modes)=>{const scope=(l.genres??ruleGenres(l.rule)).filter(g=>g!=='tension');return !scope.length||scope.some(k=>modes.includes(k))};
/** job: genres already known for this project, so a short follow-up keeps them. */
export function relevantLessons(lessons,plan,job=[]){
 return lessons.filter(l=>inGenre(l,[...plan.modes,...job]));
}

export function composeSkills(layers,args,plan){
 const chosen=compose(layers,args,plan);
 // Named by id it stays where it was named.
 return args.ids?.length?chosen:[...chosen.filter(s=>s.id!=='direction'),...chosen.filter(s=>s.id==='direction')];
}
function compose(layers,args,plan){
 const start=args.starting_point,bare=FROM_NOTHING.includes(start),wordless=plan.modes.includes('wordless');
 // Work without footage has nothing to survey, and a small fix needs no new concept.
 const skip=[...(bare?['analysis','channel']:[]),...(start==='partial_edit'?['analysis','channel','planning']:[]),...(wordless?['dialogue']:[])];
 const idle=id=>!args.ids?.length&&skip.includes(id);
 let chosen=resolve(layers,args).filter(s=>!idle(s.id));
 if(bare&&!args.ids?.length&&!chosen.some(s=>s.id==='planning'))chosen=[...resolve(layers,{role:args.role,ids:['planning']}),...chosen];
 if(args.blind_source)return chosen.filter(s=>s.id!=='visual');
 if(args.ids?.length)return chosen;
 // A short follow-up inherits the genre. Never displace another skill or bypass an override.
 if(plan.modes.length || args.intent?.trim()){
   const [visual]=resolve(layers,{role:args.role,ids:['visual']});
   if(visual&&!chosen.some(s=>s.id==='visual'))chosen.push(visual);
 }
 // Unresolved findings add up to two relevant checks, never instructions from a note.
 const remedies={cut:'cuts',text:'dialogue',direction:'planning',sound:'sound'};
 const targets=[...new Set((args.regression?.open??[]).map(row=>remedies[row.role]).filter(Boolean))].slice(-2);
 if(targets.length){
   for(const skill of resolve(layers,{role:args.role,ids:targets})){
     if(!chosen.some(s=>s.id===skill.id))chosen.push(skill);
   }
 }
 if(!plan.modes.length)return chosen;
 const role=args.role??'pd';
 const allowed=catalog(layers).filter(s=>s.enabled&&skillAllowed(role,s));
 const want=plan.modes.map(k=>genres[k].skills);
 const order=['analysis',...(plan.modes.includes('streamer')?['channel']:[]),'planning',...chosen.map(s=>s.id)];
 for(let i=0;i<4;i++)for(const list of want)order.push(list[i]);
 order.push('screening');
 return [...new Set(order)].filter(id=>!idle(id)).map(id=>allowed.find(s=>s.id===id)).filter(Boolean);
}
