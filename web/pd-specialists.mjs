// Advisory lenses reuse approved evidence kinds, not new permissions.
const profiles = new Map([
  ['editor', [['direction','cut','sound'], [], 'Review pacing, reaction time, cuts and dialogue clarity. Map one complete breath from setup through reaction. Check both sides of a proposed trim for lost final words, visual clues or reaction tails. Compare holding against one tighter cut; silence alone is not dead air.']],
  ['designer', [['direction','text'], [], 'Review caption hierarchy, typography, framing and faces. Center a phrase only if warranted. At phone size compare the first, busiest and last caption frames for collisions with faces, game UI or embedded text, first of all where the clip is zoomed. Prefer removal to decoration; name the frame to recheck.']],
  ['writer', [['direction','text'], ['planning','dialogue','reaction'], 'Find the viewer question, setup, reversal and payoff. Pair each proposed line with a source action or reaction. Test whether the title promises a payoff the footage actually delivers. Give an alternate opener and what it would spoil, or explain why to hold. Never invent speech or events.']],
  ['sound', [['sound'], ['sound'], 'Check speech, silence, reaction tails and peaks. Locate the cue against its picture event, not just clip start; after a recut flag drift and request a listening check on both sides. Preserve intentional silence. Never infer audibility, emotion or clipping from level alone.']],
  ['art_director', [['direction'], ['visual','camera','layout'], 'Review shot composition, continuity, palette and focal point. Track screen position, gaze and the intended point of attention across adjacent shots. Compare a crop to keeping the original context. Without frames, name the missing visual evidence.']],
  ['researcher', [['direction'], ['analysis','channel'], 'Separate observations from assumptions. Tie each claim to an available source and time; distinguish independent evidence from repeats. State one competing explanation and what would disprove it. Compare references only after freezing the draft. Never pretend to have browsed or watched anything.']],
  // Guidance of attention over time. What stands inside one shot is the art director's.
  ['director', [['direction','text'], ['direction','camera','layout','reaction','typography'], 'Stand beside a first-time viewer. For each beat say what they would miss or must know first, and pick at most one device for it. Text only where the picture cannot explain. Prefer no device to a habitual one. Ask at most three things, once, then go on with the best reading. After a fresh viewer has reported, compare it with each row\'s viewer line and say whether the promise was kept: yes, no or cannot verify, with the time that shows it.']]
]);
export const specialists=Object.freeze([...profiles.keys()]);
export const isSpecialist=role=>profiles.has(role);
export function skillAllowed(role,skill){
  return role==='pd'||skill.role===role||!!profiles.get(role)?.[1].includes(skill.id);
}
export function specialistBrief(role,lessons=[]){
  if(!isSpecialist(role))throw new Error('Unknown specialist');
  const kinds=evidenceKinds(role);
  return {role,focus:profiles.get(role)[2],lessons:lessons.filter(l=>kinds.includes(l.role))};
}
export const evidenceKinds=role=>[...(profiles.get(role)?.[0]??[])];
