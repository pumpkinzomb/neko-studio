// A finding is one observed moment, not a whole scene. Two complaints in the
// same scene and role stay separate until each one is retested.
export const issueKey=(f,print)=>JSON.stringify([f.id,f.role??'direction',Math.round((f.at??0)*1000),String(print?.hash??'').slice(0,12)]);
const NEAR=.5; // seconds: the same moment, allowing for a hand-placed marker

// Which open issues does this finding talk about? An explicit `issue` always wins.
// Without one, a nearby time or a single open issue is unambiguous; anything else is not.
function matching(open,f){
  if(f.issue!==undefined)return open.has(f.issue)?[f.issue]:[];
  const role=f.role??'direction';
  const rows=[...open].filter(([,o])=>o.finding.id===f.id&&(o.finding.role??'direction')===role);
  const near=rows.filter(([,o])=>Math.abs((o.finding.at??0)-(f.at??0))<=NEAR);
  if(near.length===1)return [near[0][0]];
  return f.verdict==='pass'&&!near.length&&rows.length===1?[rows[0][0]]:[];
}

const sameMoment=(a,b)=>a.id===b.id&&(a.role??'direction')===(b.role??'direction')&&Math.abs((a.at??0)-(b.at??0))<=NEAR;

/** Applies one log item to the open issues and to `closed`, the issues verified by a later render. */
export function step(open,closed,item,print,index){
  if(item.plan||item.phase==='draft'){
    // A new plan starts with a clean list, but it does not fix a film: see rebase().
    open.held=new Map([...open.held??[],...open]);
    if(item.plan)open.scenes=new Set(item.plan.scenes?.map(s=>s.id));
    open.clear();closed.clear();
  }
  // Every finding of one review is judged against the state before that review.
  const before=new Map(open);
  for(const f of item.findings??[]){
    if(f.verdict==='hold')continue;
    const keys=matching(before,f);
    if(f.verdict==='revise'){
      for(const k of keys)open.delete(k);
      open.set(issueKey(f,print),{finding:f,print,index});
      // It failed again, so the earlier pass proves nothing any more.
      for(const [k,c] of closed)if(sameMoment(c.finding,f))closed.delete(k);
      continue;
    }
    for(const k of keys){
      const old=open.get(k);
      if(!old||!retested(old.print,print,item.evidence))continue;
      open.delete(k);
      // Settled by another cut. Restoring the one it was found on brings it back.
      (open.held??=new Map()).set(k,old);
      closed.set(k,{key:k,before:old,finding:f,print,index,evidence:item.evidence});
    }
  }
}
// Never use the display limit here.
export function track(open,item,print){
  step(open,new Map(),item,print);
  return open.size;
}

/** Tied to a stored timeline revision by the server, not merely attached in a browser. */
export const bound=print=>!!print?.timelineRevision&&!!print.output;

/** The same film, or another file of the same saved cut. */
const sameCut=(a,b)=>!!a&&!!b&&(a.hash===b.hash||a.edit!==undefined&&a.edit===b.edit||a.timelineRevision!=null&&a.timelineRevision===b.timelineRevision);
/**
 * A film was attached. What was found on this very cut under an earlier plan is open again: a new plan or a
 * return to draft changes nothing in the picture. Findings on other cuts stay behind with their plan.
 * Linking the very file a finding was made on also gives that finding a server baseline: same bytes, same
 * picture. It closes nothing. Findings from any other browser-only file keep their own print.
 */
export function rebase(open,print){
  // One whose scene the new plan no longer has could never be passed, so it steps aside for another cut and
  // comes back with its own.
  for(const [k,o] of open)if(o.carried&&!sameCut(o.print,print)&&!open.scenes?.has(o.finding.id)){open.delete(k);(open.held??=new Map()).set(k,o)}
  for(const [k,o] of open.held??[])if(sameCut(o.print,print)){open.held.delete(k);open.set(k,{...o,carried:true})}
  if(!bound(print))return;
  for(const [k,o] of open)if(o.print?.hash===print.hash&&!bound(o.print))open.set(k,{...o,print});
}
/** Findings from before log entry `since` that were made on the very cut that is attached now. */
export const stillOpen=(book,since)=>[...unresolved(book).values()].filter(o=>o.index<since&&sameCut(o.print,book.print));

/**
 * May a pass on `next` settle a finding made on `old`? From a browser-only print it may, as the
 * reviewer's judgement, so sign-off is never stuck. It is no proof of a fix: see `proven`.
 */
export function retested(old,next,evidence){
  if(!old||!next||old.hash===next.hash||old.edit===next.edit)return false;
  if(old.timelineRevision==null)return true;
  return !!evidence&&next.timelineRevision>old.timelineRevision&&
    ['fps','resolution','quality'].every(k=>old.output?.[k]===next.output?.[k]);
}

/** Open issues and verified fixes of the current plan version, with what an earlier plan left open on this cut. */
export function replay(book){
  const open=new Map(),closed=new Map();
  let print;
  for(const [i,item] of (book?.log??[]).entries()){
    if(item.plan||item.phase==='draft')print=undefined;
    if(item.print){print=item.print;rebase(open,print)}
    step(open,closed,item,print,i);
  }
  // Nothing has been recorded under this plan version yet.
  if(book?.log?.length&&book.log.at(-1).version!==book.version){open.clear();closed.clear()}
  return {open,closed};
}
export const unresolved=book=>replay(book).open;

/** Both sides are server-linked renders of different saved cuts. Without that, before and after cannot be compared. */
export const proven=c=>!!c?.evidence&&bound(c.before.print)&&bound(c.print);
/** Findings a later render settled, with written playback evidence. */
export const settled=book=>new Map([...replay(book).closed].filter(([,c])=>c.evidence));
/** The settled ones that prove a fix. Offered, never adopted by itself. */
export const adoptable=book=>new Map([...settled(book)].filter(([,c])=>proven(c)));

/**
 * What the recorded render checks say about one attached print. Only the latest check of
 * that exact file counts, so an older pass cannot outlive a later doubt, and a pass for
 * another file, revision or alternative proves nothing here.
 */
export function renderProof(renders,print){
  if(!bound(print))return 'unbound';
  const last=(renders??[]).filter(r=>r.hash===print.hash).at(-1);
  if(!last)return 'missing';
  if(last.verdict==='fail')return 'fail';
  return last.verdict==='pass'&&last.identity==='attached_print'&&!last.variant_id&&last.revision===print.timelineRevision?'pass':'unverified';
}

export function reviewPhase(book,print,findings,evidence){
  if(findings.some(f=>f.verdict==='revise'))return 'revise';
  if(!findings.length||findings.some(f=>f.verdict!=='pass'))return 'screening';
  return track(unresolved(book),{findings,evidence},print)?'screening':'verified';
}

/** At least one finding per planned scene, more when a scene has several moments. */
export function coversScenes(scenes,rows){
  const ids=new Set(scenes.map(s=>s.id)),seen=new Set();
  for(const f of rows){
    const key=JSON.stringify([f.id,f.role??'direction',f.at,f.issue??null]);
    if(!ids.has(f.id)||seen.has(key))return false;
    seen.add(key);
  }
  return rows.length<=400&&[...ids].every(id=>rows.some(f=>f.id===id));
}

// Reopen old false positives without rewriting immutable review logs.
export function effectivePhase(book){
  if(['verified','complete'].includes(book?.phase)&&unresolved(book).size)return 'screening';
  return book?.phase;
}
