// Advisory composition, never an approval, an edit, or a model invocation.
import {resolve,catalog} from './production-skills.mjs';

const profiles={
 montage:[/뮤직\s*비디오|매시업|음악.{0,16}(맞|매치|몽타주|편집)|영화.{0,12}(음악|노래|가사)|music video|mashup|music montage|\bmv\b/iu,
  'sound cuts camera typography','Map song sections and lyric turns to changes of image or emotion; vary cut density.',
  'Check actual transients, lyric meaning and sustained shots. Do not cut on every beat.'],
 film:[/생성형.{0,12}(영상|영화|단편)|ai\s*(영화|단편|film)|generative film|text.to.video/iu,
  'camera layout cuts sound','Build a shot bible: cast, wardrobe, props, lens, screen direction and light. Plan missing shots separately from available footage.',
  'Compare adjacent frames for identity, gaze, movement and lighting drift. Never claim ungenerated assets exist.'],
 commercial:[/광고|브랜드\s*필름|제품\s*홍보|commercial|product promo|\bad\b/iu,
  'layout typography camera sound','Set audience, brand promise and proof. Plan the product reveal and intended action.',
  'Check product legibility, supported claims and whether the closing action fits the brief.'],
 streamer:[/스트리머|생방송|게임\s*방송|streamer|livestream|트위치|치지직/iu,
  'reaction dialogue cuts typography','Find chat setup, choice, hesitation, reaction and payoff. Keep clues that let viewers play along.',
  'Could a new viewer explain the rule change? Distinguish chat from spoken lines and hold the reaction.'],
 entertainment:[/예능|토크쇼|버라이어티|variety show|talk show/iu,
  'dialogue reaction typography cuts','Map relationships and setups to callbacks. Let the listener or a pause carry the joke.',
  'Check speaker attribution, comic timing and whether captions spoil the reply.'],
 documentary:[/다큐|해설\s*영상|documentary|explainer/iu,
  'analysis layout dialogue sound','Tie each claim to evidence and one visual focus. Separate archive, inference and reconstruction.',
  'Check sourcing, chronology, map labels and whether narration outruns the image.'],
 short:[/쇼츠|릴스|틱톡|\bshorts\b|\breels?\b|tiktok/iu,
  'layout typography cuts','Make the first image readable on mobile. Choose a payoff that works without prior context.',
  'Check the actual delivery crop and UI safe areas. Do not force a loop or a fixed runtime.']
};
export const modes=Object.keys(profiles);
// Avoid treating excluded formats as positive evidence for a new production.
function detect(text){
 const value=String(text??'').normalize('NFKC');
 return modes.filter(k=>Array.from(value.matchAll(new RegExp(profiles[k][0],'giu'))).some(m=>{
   const before=value.slice(0,m.index),after=value.slice(m.index+m[0].length);
   return !/\b(?:not|without|no)\s+(?:a[n]?\s+)?$/iu.test(before)
     && !/^(?:처럼|는|은|를|을|가|이)?\s*(?:말고|없이|제외|아니라|아닌|빼고)/u.test(after);
 }));
}
export function strategy(intent='',requested,context=''){
 const direct=detect(intent);
 const fallback=detect(context).filter(k=>!profiles[k][0].test(intent));
 const selected=requested??(direct.length?direct:fallback);
 const ids=[...new Set(selected)].filter(k=>modes.includes(k));
 return {basis:requested?'explicit':direct.length?'intent':ids.length?'context':'general',
  modes:ids,beats:ids.map(id=>({id,plan:profiles[id][2],check:profiles[id][3]})),
  method:'Current brief wins. Survey sources → propose a concept and its audience promise → map source ranges, focal subject, sound cue and payoff per beat → derive runtime unless delivery is fixed. Review at 1×, revise and recheck. Never infer signoff.'};
}

export function relevantLessons(lessons,plan){
 return lessons.filter(l=>{
   const tags=[...String(l.rule??'').matchAll(/\[genre:([a-z-]+)\]/gi)].map(m=>m[1].toLowerCase());
   const scope=tags.length?tags:detect(l.rule??'');
   return !scope.length||scope.includes('all')||scope.some(k=>plan.modes.includes(k));
 });
}

export function composeSkills(layers,args,plan){
 const chosen=resolve(layers,args);
 if(args.ids?.length||!plan.modes.length)return chosen;
 const role=args.role??'pd';
 const allowed=catalog(layers).filter(s=>s.enabled&&(role==='pd'||s.role===role));
 const want=plan.modes.map(k=>profiles[k][1].split(' '));
 const order=['analysis',...(plan.modes.includes('streamer')?['channel']:[]),'planning',...chosen.map(s=>s.id)];
 for(let i=0;i<4;i++)for(const list of want)order.push(list[i]);
 order.push('screening');
 return [...new Set(order)].map(id=>allowed.find(s=>s.id===id)).filter(Boolean);
}
