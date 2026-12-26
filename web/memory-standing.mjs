// What stands above what in memory, said once. Every path that writes, changes or shows a memory goes through here:
// a merge by the provider or by an agent, the look-back inside it, the line an agent reads, the role page, the
// creator's own page and the material a writer is given.
//
//   1. The creator's own sentence never changes and never disappears, whatever a writer says about it.
//   2. What the creator's hand did stands above their recorded words, and those above anything an agent passed on.
//      A telling never replaces, turns or joins away what the hand made.
//   3. Every shown line says who it rests on, and "by hand" only for what a hand unit under the memory holds.
//
// Pure. What the creator removed stays removed: db/gone.mjs.
import {labelOf} from './compaction.mjs';
import {actWords} from './record-lines.mjs';

export const counting=e=>['hand','words','told'].includes(e.backing)&&!e.once;
/** The creator's own sentence, their hand, their recorded words, an agent's telling, nothing. */
export const OWN=4,HAND=3,WORDS=2,TOLD=1,NOTHING=0;
const WORDING={
 ko:{own:'제작자가 씀',agent:'연결한 AI가 정리함',told:'연결한 AI가 전한 말',model:'PD가 이해한 것',did:'제작자가 직접',agentDid:'AI가 한 편집'},
 en:{own:'written by the creator',agent:'put together by an agent',told:'passed on by an agent',model:'a reading',did:'the creator, by hand',agentDid:'edits an agent made'}};
const wordsOf=m=>WORDING[m?.lang==='en'?'en':'ko'];

/**
 * What stands under a memory. links: its open links with their experiences ({side, backing, once, video, acts}).
 * Under a sentence the creator wrote, what stood there before they wrote it still says where it comes from.
 */
export function basisOf(memory,links=memory?.links??[]){
 const mine=links.filter(l=>counting(l)&&(l.side==='for'||memory?.pinned&&l.side==='before'));
 const videos=backing=>new Set(mine.filter(l=>l.backing===backing).map(l=>l.video)).size;
 return {hand:videos('hand'),words:videos('words'),told:videos('told'),reasons:mine,
  handActs:new Set(mine.filter(l=>l.backing==='hand').flatMap(l=>(l.acts??[]).map(a=>a.subject)))};
}
/** How high a memory stands: OWN … NOTHING. */
export function standingOf(memory,links=memory?.links??[]){
 if(memory?.pinned||memory?.writer==='creator')return OWN;
 const b=basisOf(memory,links);
 return b.hand?HAND:b.words?WORDS:b.told?TOLD:NOTHING;
}
/**
 * Who a memory rests on, for every line that shows it.
 * label: whose sentence or reading it is. did: what was done, "by hand" only for what the hand did; what only an
 * agent's own edits did is said to be the agent's. hand: the creator's hand is under it.
 */
export function restsOn(memory,links=memory?.links??[]){
 const say=wordsOf(memory),b=basisOf(memory,links),reasons=b.reasons.filter(l=>l.side==='for');
 // An agent's sentence is never under the creator's name, whatever stands under it. A sentence is "from what the
 // creator said" only where every reading under it is, and nothing an agent passed on stands beside them.
 const read=reasons.filter(l=>l.off_text),fromCreator=read.length&&read.every(l=>l.reading==='creator')?read[0]:null;
 // kind: the same in a word, for a page that says it in its own words: own · agent · told · words · both (words and what is in the clip) · reading.
 const kind=standingOf(memory,links)===OWN?'own':memory.writer==='agent'?'agent':reasons.length&&reasons.every(l=>l.backing==='told')?'told':fromCreator&&!b.told?fromCreator.looked==='notes'?'both':'words':'reading';
 const label=kind==='own'?say.own:kind==='agent'?say.agent:kind==='told'?say.told:kind==='reading'?say.model:labelOf({...fromCreator,lang:memory.lang})||say.model;
 const acts=memory.acts??[],byHand=acts.filter(a=>b.handActs.has(a.subject)),other=acts.filter(a=>!b.handActs.has(a.subject));
 const did=[byHand.length&&say.did+': '+actWords(byHand).join(', '),other.length&&say.agentDid+': '+actWords(other).join(', ')].filter(Boolean).join(' · ');
 return {label,kind,did,hand:b.hand>0,byHand:actWords(byHand).join(', '),byAgent:actWords(other).join(', '),basis:b};
}
/** Of two memories that are the same, the one that stays: the higher standing, then the older. */
export function survivor(a,b){
 const [ra,rb]=[standingOf(a),standingOf(b)];
 if(ra!==rb)return ra>rb?[a,b]:[b,a];
 return new Date(b.created_at)<new Date(a.created_at)?[b,a]:[a,b];
}
/**
 * May a writer do this to a memory? Only the creator may do anything to their own sentence.
 * what: 'text' a new sentence · 'except' call it an exception of another (into: that other) · 'away' join it into another, so its
 *   sentence goes · 'replace' end it for another · 'turn' set the measured way it stands for.
 * by: 'provider' | 'agent'. against: experiences that would stand against it. said: the creator's own whole
 * sentence says it. into: the memory it would go into. from: the experience its way would be taken from.
 */
export function may(what,memory,{by='provider',against=[],said=false,into,from}={}){
 const rank=standingOf(memory);
 if(rank===OWN)return false;
 if(what==='text')return by!=='agent'||memory.writer==='agent'||!!memory.stale;
 // An exception sits inside its rule on the creator's page: only inside one that stands at least as high.
 if(what==='except')return !into||standingOf(into)>=rank;
 // Its sentence goes: only into one that stands at least as high.
 if(what==='away')return !!into&&standingOf(into)>=rank;
 if(what==='replace'){
  // What an agent passed on is no evidence against anything, and an agent's word ends nothing the hand made.
  if(by==='agent'&&rank>=HAND)return false;
  const backings=rank>=HAND?['hand']:['hand','words'];
  return said||new Set(against.filter(e=>counting(e)&&backings.includes(e.backing)).map(e=>e.video)).size>=2;
 }
 // Its way is the hand's. With no hand under it yet, the first hand that comes says it; a telling only while nothing else does.
 if(what==='turn')return from?.backing==='hand'?rank<HAND:from?.backing==='told'&&rank<=TOLD&&!(memory.acts??[]).length;
 return false;
}
