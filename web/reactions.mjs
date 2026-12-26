// What a creator did with a result, read from the saved cuts. Only kinds, directions and counts leave this file;
// no caption, no name and no note does. A reaction is a flag: it says that something happened, not how much it matters.
import {cutFacts,editFacts,factName} from './edit-facts.mjs';
import {clipDifferences} from './edit-review.mjs';
import {stands} from './memory-core.mjs';

/** Most of the clips are not the ones from before: another cut, which says nothing about single choices. */
export function swapped(before,after){
 const [b,a]=[before?.clips??[],after?.clips??[]];
 return b.length>0&&a.length>0&&a.filter(c=>!stands(c,b)).length>a.length/2;
}
/** What an edit changed, as subjects with a direction. Nothing for a first cut or another whole cut. */
export const subjectsOf=(before,after)=>!before?.clips?.length||!after||swapped(before,after)?[]:editFacts(before,after).slice(0,12);
/** How many clips it touched, by kind of change: {captions: 5, trim: 2}. */
export function changeKinds(before,after){
 const out={};
 if(before&&after)for(const {fields} of clipDifferences(before,after))for(const f of fields)out[f]=(out[f]??0)+1;
 return out;
}

/**
 * Stretches of revisions the creator saved in the editor: [{first, last, at, base}], oldest first. base: what the
 * first one was made from, when agents had saved something since. breaks: times at which a new stretch begins, because
 * the creator rewrote or removed a point there and only what they do afterwards is news.
 * revisions: [{revision, made, created_at, base}] in order. spans: [[before, after]] of ledger lines. `not`: revisions that
 * brought another version back. Revisions from before saves were marked count when no ledger line covers them and
 * agents had already worked here, the inference continuity.mjs makes for "changed outside the record".
 */
export function handRuns(revisions,{spans=[],not=new Set(),breaks=[]}={}){
 const covered=new Set(),start=Math.min(...spans.map(s=>s[1]));
 for(const [from,to] of spans)for(let r=from+1;r<=to;r++)covered.add(r);
 const hand=r=>!not.has(r.revision)&&(r.made==='hand'||r.made==='before'&&!covered.has(r.revision)&&r.revision>start);
 const runs=[];
 for(const r of revisions){
  if(!hand(r))continue;
  const last=runs.at(-1);
  const cut=last&&breaks.some(b=>b>=Date.parse(last.at)&&b<Date.parse(r.created_at));
  if(last?.last===r.revision-1&&!cut)Object.assign(last,{last:r.revision,at:r.created_at});
  else runs.push({first:r.revision,last:r.revision,at:r.created_at,...(Number.isSafeInteger(r.base)&&r.base>0&&r.base<r.revision-1?{base:r.base}:{})});
 }
 return runs;
}
/**
 * The flag for one such stretch. Going back to a cut that was already there is an undo, whichever button did it.
 * from: the cut the creator had in front of them when agents saved others since. What they changed on it is theirs;
 * that the later edits went with it is one act on all of those together, so they are in `back`.
 */
export function handReaction(run,before,after,{returned=false,from}={}){
 const own=from?subjectsOf(from,after):subjectsOf(before,after),known=new Set(own.map(f=>factName(f.subject)));
 const dropped=returned?own:from?subjectsOf(before,from).filter(f=>!known.has(factName(f.subject))):[],facts=returned||!from?own:[...own,...dropped];
 return {what:returned||!own.length&&dropped.length?'undone':'edited',...(dropped.length?{back:dropped.map(f=>f.subject)}:{}),on:facts.map(f=>f.subject),at:run.at,seen:'cut',ref:'r'+(run.first-1)+'→r'+run.last,counts:Object.fromEntries(facts.map(f=>[f.subject,f.count])),kinds:changeKinds(before,after)};
}
/**
 * The version the creator went with: the one in their latest render, when they had opened it or the other one
 * themselves. {revision, at, over: [last revision of each version it was picked over]}, or null. An agent that
 * switches or keeps versions decides nothing, and a creator who never opened the other one did not choose.
 * turns: open-version.mjs. renders: [{revision, at}].
 */
export function pickOf({turns=[],active,renders=[]}){
 const last=renders.filter(r=>Number.isSafeInteger(r.revision)).sort((a,b)=>a.at<b.at?-1:1).at(-1);
 if(!last||!turns.length)return null;
 const parts=[...turns,{at:Infinity,from:active?.id}].map((t,i,all)=>({id:t.from??'r'+(all[i-1]?.at??1),from:all[i-1]?.at??1,to:t.at-1,opened:!!all[i-1]?.hand||!!t.hand}));
 const chosen=parts.find(p=>last.revision>=p.from&&last.revision<=p.to);
 if(!chosen?.opened)return null;
 const over=new Map(parts.filter(p=>p.opened&&p.id!==chosen.id&&p.from<last.revision).map(p=>[p.id,p.to]));
 return over.size?{...last,over:[...over.values()]}:null;
}
/** What the chosen cut has that every other one it was picked over has not, and how many things differed at all. */
export function pickFacts(chosen,others){
 const lists=others.map(o=>swapped(o,chosen)?cutFacts(o,chosen):editFacts(o,chosen)),names=new Set(lists.flat().map(f=>factName(f.subject)));
 return {facts:(lists[0]??[]).filter(f=>lists.every(l=>l.some(x=>x.subject===f.subject))),differ:names.size};
}
/** One flag per thing that happened: a stretch that grew replaces what was noted about its beginning. */
export function addReaction(list,flag){
 const same=x=>x.what===flag.what&&x.ref===flag.ref||['edited','undone'].includes(x.what)&&['edited','undone'].includes(flag.what)&&x.ref.split('→')[0]===flag.ref.split('→')[0];
 return [...(list??[]).filter(x=>!same(x)),flag].slice(-20);
}
export const sided=list=>(list??[]).some(r=>r.on?.length);
