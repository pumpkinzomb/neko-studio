// Which kept cut the timeline holds, and which one a save belongs to. The timeline is one list of revisions
// that different cuts take turns in. The review document remembers every turn, so content that comes from an
// earlier turn (an undone "open", a draft from before a switch) goes back to its own cut and never into the
// one that happens to be open.
import {isDeepStrictEqual} from 'node:util';
import {randomBytes} from 'node:crypto';
import {cutsOf,freeLabel} from './cut-alternatives.mjs';

const TURNS=100;
/** From revision `at` the timeline holds something else. `from` is the kept cut it held until then. hand: the creator did it. */
export const turned=(doc,at,from,hand)=>({...doc,
  turns:[...(doc.turns??[]),{at,...(from?{from:from.id,rev:from.rev}:{}),...(hand?{hand:true}:{})}].slice(-TURNS)});
/** The same when another kept cut was opened: the cut before it was put aside, not edited back or replaced. */
export const switched=(doc,at,from,hand)=>({...turned(doc,at,from,hand),switches:[...(doc.switches??[]),at].slice(-TURNS)});
export const openedAt=doc=>doc?.turns?.at(-1)?.at;

/** The document once the kept cut that is open has been put away as it is at `revision`, and that cut. */
export function putAway(doc,revision){
  const {active,...rest}=doc,open=cutsOf(doc).find(c=>c.id===active?.id);
  if(!open)return {rest,kept:undefined};
  if(active.since===revision)return {rest,kept:open};
  const kept={...open,at:{scope:'timeline',revision},rev:open.rev+1,updatedAt:new Date().toISOString()};
  return {rest:{...rest,cuts:doc.cuts.map(c=>c===open?kept:c)},kept};
}
/** What a kept cut holds now. The one that is open on the timeline is whatever the timeline says. */
export async function cutData(stores,id,doc,cut){
  if(!cut)return null;
  const timeline=stores.edits('timeline');
  if(doc.active?.id===cut.id)return timeline.read(id);
  const row=await (cut.at.scope==='timeline'?timeline:stores.edits('alternative')).readRevision(id,cut.at.revision);
  return row&&{revision:cut.rev,data:row.data};
}
/**
 * The same for whatever is on the timeline before a kept cut takes its place: a cut without a name gets one, so
 * nothing leaves the list. `current` is {revision, data} of the timeline.
 */
export async function putAside(stores,id,doc,{revision,data},author='Studio'){
  const {rest,kept}=putAway(doc,revision);
  if(kept||!revision)return {rest,kept};
  for(const c of cutsOf(doc))if(isDeepStrictEqual((await cutData(stores,id,doc,c))?.data,data))return {rest,kept:c};
  // One over the limit rather than losing what is on the timeline.
  const made={id:'k-'+randomBytes(6).toString('hex'),label:freeLabel(doc,'Cut at r'+revision),at:{scope:'timeline',revision},rev:1,author,createdAt:new Date().toISOString()};
  return {rest:{...rest,cuts:[...cutsOf(rest),made]},kept:made};
}
/** The cut that content made from revision `base` belongs to, or undefined when that is not known for sure. */
export function ownerOf(doc,base){
  if(base===undefined)return undefined;
  const turn=doc.turns?.find(t=>t.at>base);
  if(!turn)return cutsOf(doc).find(c=>c.id===doc.active?.id);
  // Only what the cut held last is surely its own, and only while nobody has worked on it since.
  const cut=turn.at===base+1&&cutsOf(doc).find(c=>c.id===turn.from);
  return cut&&(cut.rev===turn.rev||cut.id===doc.active?.id)?cut:undefined;
}

/**
 * Saves what a browser holds. `base` is the revision its content was made from. When that is another cut than
 * the open one, the open one is put away unchanged first and the cut the content belongs to is open again; when
 * nobody can say whose it is, it becomes a cut without a name. Both documents are written together or not at all.
 */
export async function saveOpen(stores,id,revision,data,base){
  const timeline=stores.edits('timeline');
  for(let tries=0;;tries++){
    const review=await stores.edits('review').read(id),doc=review.data??{};
    const owner=ownerOf(doc,base),active=cutsOf(doc).find(c=>c.id===doc.active?.id);
    if(owner?.id===active?.id)return {...await timeline.save(id,revision,data,{hand:true,base}),opened_at:openedAt(doc)};
    // A timeline without a name that is about to give way to a kept cut is read at the revision this save replaces.
    const now=active?{revision}:await timeline.readRevision(id,revision);
    if(!now)return {...await timeline.save(id,revision,data,{hand:true,base}),opened_at:openedAt(doc)};
    const {rest,kept}=await putAside(stores,id,doc,now);
    const next={...switched(rest,revision+1,kept,true),...(owner?{active:{id:owner.id,since:0}}:{})};
    try{return {...await timeline.saveWith(id,revision,data,{scope:'review',revision:review.revision,data:next}),opened_at:revision+1}}
    catch(error){if(error?.code!=='EDIT_COMPANION_CONFLICT'||tries>4)throw error}
  }
}
