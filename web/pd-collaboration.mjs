// Only model/client decisions, never a classification of the creator's wording.
export const intents=['discuss','clarify','review','implement','direct','adjust'];
/** A mark the creator left on a row of the idea sheet. It says something about the proposal and does not replace it. */
export const sheetMark=m=>m.role==='user'&&!!m.meta?.sheet;
/** What the creator wrote with such a mark. A tap says which row and what became of it, and no words of theirs. */
export const sheetSaid=m=>m.meta?.sheet?.what==='change'?String(m.text??'').split(': ').slice(1).join(': '):'';
export function collaboration(recent,revision,intent){
 const last=recent.slice().reverse().find(m=>m.role==='assistant'||m.role==='user'&&!sheetMark(m)||m.meta?.kind==='proposal');
 const proposal=last?.meta?.stage==='proposal'&&
   (last.role==='assistant'||last.role==='note'&&last.meta.kind==='proposal')?last:null;
 let phase=intents.includes(intent)?intent:'interpret';
 if(phase==='implement'&&!proposal)phase='clarify';
 if(phase==='implement'&&proposal.meta.baseRevision!==revision)phase='reconfirm';
 return {phase,revision,discussionOnly:!['implement','direct','adjust'].includes(phase),
   ...(proposal?{proposal:{id:proposal.id,text:proposal.text,baseRevision:proposal.meta.baseRevision}}:{}),
   guidance:guide[phase],afterEdit:'Report actual saved changes and timestamps, invite scene-specific feedback in Review, then revise only the requested parts. Never claim playback or approval.'};
}
const guide={
 discuss:'Inspect available material first. Ask only missing concept/content questions. When enough is known, propose title promise, opening → turns → payoff, visuals, sound and estimated length with reasons. Discuss before editing. No approval button.',
 implement:'Apply the latest discussed proposal to the matching revision. Respect user corrections; identify missing sources rather than inventing them.',
 reconfirm:'Timeline changed since the proposal. Explain the difference and refresh the proposal before applying.',
 clarify:'No current proposal to apply. Acknowledge or clarify what to proceed with; do not invent a plan.',
 adjust:'Use the referenced playhead, clip or cue. Change only the requested detail; no new planning round.',
 direct:'The creator delegated execution. Plan internally and proceed with available sources without an approval round.',
 review:'Review only. Do not edit.',
 interpret:'Infer the current intent from the full dialogue, not keywords. Distinguish discussion, concerns and requests to change the proposal from actual instructions to edit. Never treat praise or stored material as permission.'
};
