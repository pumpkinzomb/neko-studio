// Merge: experiences with the same diagnosis are put under one memory sentence, and memories that touch are looked
// back at (same, exception, replaced). A writer proposes; this file decides what of it is applied. Pure: it gets the
// experiences and memories that were given and returns a plan for db/memories.mjs to write down.
// The direction of what the creator did is never the writer's to say: where an experience and a memory share a
// measured thing, code compares the ways.
import {opposite} from './edit-facts.mjs';
import {samePrint} from './memory-core.mjs';
import {tidy} from './compaction.mjs';
import {actWords} from './record-lines.mjs';
import {counting,may,restsOn,survivor} from './memory-standing.mjs';

export {counting};

/** Experiences and memories a provider is given at once, and an agent. Set by hand. */
export const MERGE_GIVEN=12,MERGE_MEMORIES=40,AGENT_GIVEN=6,AGENT_MEMORIES=12;
/** Merges a day for an account, whoever makes them. */
export const MERGE_DAILY=4;
/** Characters of the material an agent reads when it asks for it. */
export const MERGE_READ=5000;
/** Two memories are put to the writer as a pair when their sentences are at least this alike (pg_trgm similarity). */
export const PAIR_NEAR=.3;
export const MEMORY_CHARS=160;

export const MERGE=`당신은 한 제작자의 영상 작업에서 있었던 일들을 읽고, 진단이 같은 것끼리 기억 하나로 모은다. 기억은 규칙이 아니라 이 제작자의 영상에서 되풀이해 드러난 것이다.

받는 것:
- 일: [e1] 영상의 종류 · 단계 · 있었던 일 · 그 일을 읽은 것("PD가 이해한 것"은 모델이 읽은 것, "나눈 이야기에서"는 제작자의 말에서 나온 것). "(수정만)"은 이유 없이 되풀이된 작은 수정이다.
- 기억: [k1] 영상의 종류 · 문장 · 제작자가 직접 한 것. "(다시 쓸 수 있음)"은 에이전트가 정리한 문장이고, "(다시 써야 함)"은 받치던 일이 빠져 문장을 새로 써야 하는 기억이다. "(제작자가 씀)"은 바꾸지 않는다.
- 견줄 짝: 문장이 가까운 두 기억, 또는 기억과 그 예외. 가깝다는 것은 참고일 뿐이다.

links: 일마다 많아야 하나. 진단이 같은 기억이 있으면 그 id, 없으면 new1, new2처럼 새 id를 준다. 어디에도 들지 않는 일은 넣지 않는다. side는 그 일이 기억과 같은 쪽이면 for, 반대쪽이면 against. 같은 바람인지는 진단이 같은지로 본다. 같은 말이라도 진단이 다르면 다른 기억이다. 종류가 다른 영상의 일은 진단이 정말 같을 때만 한 기억에 둔다.
texts: 새 기억과, 문장을 바꿔야 하는 기억에만 쓴다. 짧은 한두 문장으로: 어떤 종류의 영상에서, 무엇이 보는 사람에게 어긋나고 왜 그런지, 어떻게 두었는지. 제작자를 주어로 적지 않는다. 주어 없이 적는다. 있었던 일로 적고 지시로 적지 않는다. 인용, 숫자, 횟수는 쓰지 않는다. "반드시", "항상" 같은 말은 쓰지 않는다. 어떤 기억의 예외이면 except_of에 그 기억의 id를 적는다. lead에는 그 문장의 뜻을 제작자가 한눈에 알아볼 한 문장으로 적는다. 이 제작자가 이런 영상에서 무엇이 어떻게 되는 것을 좋아하는지, 또는 싫어하는지를 "…하는 걸 좋아해요", "…되는 걸 싫어해요"처럼 말하듯 적는다. text를 읽지 않은 사람도 어느 쪽인지 한 가지로만 알 수 있어야 한다. 반대 뜻으로도 읽히는 낱말이면 무엇이 일어나는지로 풀어 쓴다. 서른 자 안팎으로, 문장에 없는 것을 더하지 않고, 숫자와 인용 없이, 시키는 말로 적지 않는다.
pairs: 받은 짝 가운데 해당하는 것만. is는 same(같은 기억이다), exception(b는 a의 예외다), replaced(a는 b로 바뀌었다). exception과 replaced에는 그 조건이나 바뀐 뜻을 말한 제작자의 말을 quote에 글자 그대로 옮긴다. 그런 말이 기록에 없으면 quote를 비운다.

JSON만: {"links":[{"unit":"e1","memory":"k1","side":"for"}],"texts":[{"memory":"new1","text":"","lead":"","except_of":null}],"pairs":[{"a":"k1","b":"k2","is":"same","quote":""}]}`;
export const MERGE_CHECK=`아래는 기억 문장과 그 밑에 놓인 일들이다. 다음 가운데 하나에 분명히 해당하는 문장의 id만 고른다. 애매하면 고르지 않는다.
- 밑에 놓인 일들에서 나오지 않는 것을 적었다.
- PD가 이해한 것을 제작자가 한 말처럼 적었다.
- 있었던 일이 아니라 해야 할 일을 시키는 문장이다.
문장 아래 "→" 뒤의 줄은 그 문장의 뜻을 짧게 적은 것이다. 그 줄만 읽으면 문장과 반대로 읽히거나 문장에 없는 것을 말하면, wrong이 아니라 lead에 그 id를 적는다.
JSON만: {"wrong":["new1"],"lead":["new2"]}`;
export const MERGE_ASK='Optional. Put experiences with the same diagnosis under one memory. links: one per experience, {unit, memory, side}; memory is a given id or new1, new2; side is for or against. texts: only for new memories, {memory, text, lead?, except_of?}; lead is one spoken sentence saying what this creator likes or dislikes happening in such videos; read alone, it must have only one possible meaning, and it says nothing the sentence does not say; text says which kind of video, what goes wrong for the viewer and why, how the creator left it; as something that happened, not an instruction; no quotes, no numbers, no "always". pairs: {a, b, is: same | exception | replaced, quote}; for exception (b is an exception of a) and replaced (a gave way to b) quote the words that say so, or leave it empty. Answer in work.memory of a later call: {merge:"<id>", links, texts, pairs}. Leaving it is fine.';

const DIGIT=/[0-9０-９]/,QUOTE=/["“”‘’«»「」『』]/,ABSOLUTE=/항상|반드시|언제나|무조건|어느 영상이든|모든 영상|\b(?:always|never|must|every video)\b/i;
const flat=s=>String(s??'').replace(/\s+/g,' ').trim();
/** A sentence without what only ends or wraps it, to compare a quote with. */
const bare=s=>flat(s).replace(/^[\s"'“”‘’«»「」『』]+|[\s"'“”‘’«»「」『』.!?。…~]+$/g,'');
const subjects=acts=>[...new Set((acts??[]).map(a=>a.subject))].sort();
/** Which way an experience's measured acts go against a memory's: for, against, unclear when both, null when nothing is shared. */
export function sideByActs(mine,theirs){
 const has=new Set((theirs??[]).map(a=>a.subject));
 let same=false,other=false;
 for(const a of mine??[]){if(has.has(a.subject))same=true;if(has.has(opposite(a.subject)))other=true}
 return same&&other?'unclear':same?'for':other?'against':null;
}
/** A sentence fit to be a memory, or ''. No number, no quotation, no word that makes a rule of it, nothing the creator removed. */
export function sentence(text,{prints=[],print=()=>[]}={}){
 const t=tidy(text,MEMORY_CHARS,[]);
 if(!t||DIGIT.test(t)||QUOTE.test(t)||ABSOLUTE.test(t))return '';
 const p=print(t);
 return p.length&&prints.some(g=>samePrint(g,p))?'':t;
}
/**
 * The few words a memory is known by: short, with no number, quote or word that makes a rule of it. '' when it does not fit.
 * of: the sentence they are for. Whether the creator removed them is asked of the two together (leadWith): such lines
 * are written alike ("… 걸 좋아해요"), so one read by itself would look like another memory's that was removed.
 */
export const leadWith=(lead,text)=>lead+'\n'+text;
export const LEAD_CHARS=40;
const ORDER=/야 (?:한다|해요|합니다|함)|해야|하라| 것$|하세요|하지 마|말 것|\b(?:should|must|do not|don't)\b/i;
export function leadOf(text,{prints=[],print=()=>[],of=''}={}){
 const t=flat(text).replace(/[.。!]+$/,'');
 if([...t].length<4||[...t].length>LEAD_CHARS||ORDER.test(t)||/[·:：\n]/.test(t)||sentence(t)!==t)return '';
 const p=print(leadWith(t,of));
 return p.length&&prints.some(g=>samePrint(g,p))?'':t;
}
/** One experience as a writer of a merge reads it. values: with the measured values and the creator's words, for a model alone. */
export function experienceLine(e,key,{values=false}={}){
 return `[${key}] `+[e.craft_name,e.stage,values?e.fact:e.gist,e.off_text&&(e.reading==='creator'?'나눈 이야기에서':'PD가 이해한 것')+': '+e.off_text,e.told&&'연결한 AI가 전한 말: '+e.told,e.tally&&'(수정만)'].filter(Boolean).join(' · ');
}
/** One memory as a writer of a merge reads it. links: its open links with their experiences. */
export function memoryLine(m,key,links=[]){
 const on=side=>new Set(links.filter(l=>l.side===side&&counting(l)).map(l=>l.video)).size,crafts=[...new Set(links.map(l=>l.craft_name).filter(Boolean))].slice(0,3).join(', ');
 // Who did what is said as memory-standing.mjs says it: by hand only where the hand is.
 const rests=restsOn({...m,lang:'ko'},links),did=[rests.did,on('for')&&'영상 '+on('for')+'편',on('against')&&'다르게 '+on('against')+'편'].filter(Boolean).join(', ');
 return `[${key}] `+[crafts,m.text||'(문장 없음)',did,m.pinned?'(제작자가 씀)':m.stale?'(다시 써야 함)':m.writer==='agent'?'(다시 쓸 수 있음)':''].filter(Boolean).join(' · ');
}
/**
 * What of a writer's answer is applied.
 * experiences: the given ones, in the order of their keys e1…; each {id, at, video, craft, backing, once, tally, acts,
 *   off_text, told, said:[the creator's recorded messages it cites]}.
 * memories: the given ones, k1…; each {id, text, acts, pinned, stale, writer, except_of, settled_by, created_at,
 *   links:[{side, final, ...experience}]}.
 * byAgent: an agent wrote the answer and no second model read it. refused: keys whose sentence a check call named.
 * noLead: keys whose few words the check call said read otherwise than the sentence; the sentence stays and leads.
 * Returns {created, links, texts, acts, joins, excepts, replaced, unsettle}; ids are memory ids or new keys.
 */
export function planMerge(answer,{experiences=[],memories=[],byAgent=false,prints=[],print=()=>[],refused=new Set(),noLead=new Set()}={}){
 const E=new Map(experiences.map((e,i)=>['e'+(i+1),e])),K=new Map(memories.map((m,i)=>['k'+(i+1),m]));
 const plan={created:[],links:[],texts:[],acts:[],joins:[],excepts:[],replaced:[],unsettle:[]};
 const fit=text=>sentence(text,{prints,print}),writer=byAgent?'agent':'provider';
 const given=new Map();
 for(const l of Array.isArray(answer?.links)?answer.links:[]){
  const e=E.get(String(l?.unit).replace(/^\[|\]$/g,'')),target=String(l?.memory??'').replace(/^\[|\]$/g,'');
  if(!e||given.has(e.id)||!(K.has(target)||/^new\d+$/.test(target)))continue;
  given.set(e.id,{e,target,side:l.side==='against'?'against':l.side==='for'?'for':'unclear'});
 }
 const texts=new Map((Array.isArray(answer?.texts)?answer.texts:[]).filter(t=>t&&typeof t==='object').map(t=>[String(t.memory).replace(/^\[|\]$/g,''),t]));
 // The side a link gets: code's where something measured is shared, else the writer's. An agent's word stands only for a telling.
 const sideOf=(e,acts,said)=>{const by=sideByActs(e.acts,acts);return by?{side:by,by_code:true}:{side:byAgent&&e.backing!=='told'?'unclear':said,by_code:false}};
 const under=new Map();   // memory id or key → the experiences under it once this plan is applied
 const put=(memory,e,side)=>{plan.links.push({experience:e.id,memory,...side});under.set(memory,[...under.get(memory)??[],{...e,side:side.side}])};
 for(const m of memories)under.set(m.id,[...m.links]);
 // New memories.
 const fresh=new Map();
 for(const g of given.values())if(!K.has(g.target))fresh.set(g.target,[...fresh.get(g.target)??[],g]);
 for(const [key,list] of fresh){
  const members=list.map(g=>g.e).sort((a,b)=>a.at-b.at),tallies=members.filter(e=>e.tally);
  const read=members.filter(e=>counting(e)&&e.off_text&&!e.tally);
  if(!read.length&&!(new Set(tallies.map(e=>e.video)).size>=2&&new Set(tallies.map(e=>e.craft)).size===1))continue;
  // The measured way it stands for: the first thing the creator's hand did, or with none, what the first telling was about.
  let from=members.find(e=>e.backing==='hand'&&e.acts.length)??members.find(e=>e.backing==='told'&&e.acts.length),acts=subjects(from?.acts).map(subject=>({subject}));
  const ways=()=>members.map(e=>sideByActs(e.acts,acts));
  // Experiences that went opposite ways cannot stand under one sentence: the smaller side stays unmerged.
  if(ways().filter(w=>w==='against').length>ways().filter(w=>w==='for').length){from=members.find(e=>sideByActs(e.acts,acts)==='against');acts=subjects(from.acts).map(subject=>({subject}))}
  const kept=members.filter(e=>sideByActs(e.acts,acts)!=='against');
  // Whatever else the creator's hand moved in the videos it keeps, as long as it does not go against what is there.
  for(const e of kept)if(e.backing==='hand')for(const a of e.acts)if(acts.length<3&&!acts.some(x=>x.subject===a.subject||x.subject===opposite(a.subject)))acts.push({subject:a.subject});
  const t=texts.get(key),own=!refused.has(key)&&fit(t?.text),text=own||fit(read.find(e=>kept.includes(e))?.off_text);
  if(!text)continue;
  const rule=K.get(String(t?.except_of??'').replace(/^\[|\]$/g,''));
  // The few words go with the sentence they were written for, and with no other.
  plan.created.push({key,text,lead:own&&!noLead.has(key)?leadOf(t.lead,{prints,print,of:own}):'',acts,writer,lang:kept[0].lang??'ko',except_of:rule?.id??null});
  for(const e of kept)put(key,e,sideOf(e,acts,list.find(g=>g.e===e).side==='against'?'unclear':'for'));
 }
 const made=new Set(plan.created.map(c=>c.key));
 // The way each given memory stands for is settled first, and every side after it: a memory with no way yet takes
 // the oldest hand edit put under it, and whatever went the other way in the same answer is against, by code.
 const way=new Map(memories.map(m=>[m.id,m.acts??[]]));
 for(const [key,m] of K){
  const hand=[...given.values()].filter(g=>g.target===key&&g.side==='for').map(g=>g.e).sort((a,b)=>a.at-b.at).find(e=>e.backing==='hand'&&e.acts.length&&!sideByActs(e.acts,m.acts));
  if(!hand||!may('turn',m,{from:hand}))continue;
  way.set(m.id,subjects(hand.acts).map(subject=>({subject})));plan.acts.push({memory:m.id,acts:way.get(m.id)});
 }
 // Links to memories that were given.
 const linked=new Set();
 for(const g of given.values()){
  const m=K.get(g.target);
  if(!m)continue;
  const side=sideOf(g.e,way.get(m.id),g.side);
  put(m.id,g.e,side);linked.add(m.id);
  // The creator's hand or recorded words against an exception that only a telling had settled: open again.
  if(side.side==='against'&&m.settled_by==='told'&&['hand','words'].includes(g.e.backing))plan.unsettle.push(m.id);
 }
 // Looking back. What may be done to a memory is said in memory-standing.mjs, for the provider and for an agent alike.
 const by=byAgent?'agent':'provider',name=key=>String(key??'').replace(/^\[|\]$/g,'');
 const ref=key=>{const k=name(key),m=K.get(k);return m?{id:m.id,m}:made.has(k)?{id:k,m:{...plan.created.find(c=>c.key===k),links:[]}}:null};
 // Words on record say it only as a whole sentence of theirs: a few characters found somewhere say nothing.
 const whole=(quote,list,pick)=>{const q=bare(quote);return [...q].length>=4&&list.some(e=>pick(e).some(x=>String(x??'').split(/[.!?。\n]+/).some(part=>bare(part)===q)))};
 const words=e=>e.said??[],toldOf=e=>e.backing==='told'&&counting(e)?[e.told]:[];
 const gone=new Set(),exceptionOf=new Map(memories.filter(m=>m.except_of).map(m=>[m.id,m.except_of]));
 const isRule=id=>[...exceptionOf.values()].includes(id);
 for(const p of Array.isArray(answer?.pairs)?answer.pairs:[]){
  const a=ref(p?.a),b=ref(p?.b);
  if(!a||!b||a.id===b.id||gone.has(a.id)||gone.has(b.id))continue;
  if(p.is==='same'){
   if(!K.has(name(p.a))||!K.has(name(p.b)))continue;
   const wayOf=sideByActs(way.get(a.id),way.get(b.id));
   if(wayOf==='against'||wayOf==='unclear')continue;
   // An agent joins only what the creator's acts already show to be the same.
   if(byAgent&&!(way.get(a.id).length&&subjects(way.get(a.id)).join()===subjects(way.get(b.id)).join()))continue;
   // The one that stands higher stays, and its sentence with it.
   const [keep,lose]=survivor(a.m,b.m),into=keep===a.m?a:b,from=keep===a.m?b:a;
   if(!may('away',from.m,{by,into:into.m}))continue;
   plan.joins.push({from:from.id,into:into.id});gone.add(from.id);linked.add(into.id);
   under.set(into.id,[...under.get(into.id)??[],...under.get(from.id)??[]]);
   // The measured way goes along: one that has none takes the other's, and neither loses what the hand moved.
   const acts=[...way.get(into.id)];
   for(const x of way.get(from.id))if(acts.length<3&&!acts.some(y=>y.subject===x.subject||y.subject===opposite(x.subject)))acts.push({subject:x.subject});
   if(acts.length!==way.get(into.id).length){way.set(into.id,acts);plan.acts=[...plan.acts.filter(x=>x.memory!==into.id),{memory:into.id,acts}]}
   exceptionOf.delete(from.id);
  }else if(p.is==='exception'){
   // One level, and never the creator's own sentence: a rule is no exception, an exception is no rule, and so there is no circle.
   if(!may('except',b.m,{by,into:a.m})||exceptionOf.has(a.id)||isRule(b.id)||exceptionOf.has(b.id)&&exceptionOf.get(b.id)!==a.id)continue;
   const list=under.get(b.id)??[];
   // Only words on record settle an exception: the creator's, or failing that a telling's, which is said so.
   const settled=whole(p.quote,list,words)?'creator':whole(p.quote,list,toldOf)?'told':'';
   plan.excepts.push({memory:b.id,rule:a.id,settled_by:settled});exceptionOf.set(b.id,a.id);
  }else if(p.is==='replaced'){
   if(!K.has(name(p.a)))continue;
   const against=(under.get(a.id)??[]).filter(e=>e.side==='against');
   // The creator's own whole sentence, from what stands under the newer memory, or their hand in two videos.
   if(!may('replace',a.m,{by,against,said:whole(p.quote,under.get(b.id)??[],words)}))continue;
   plan.replaced.push({rule:a.id,into:b.id});gone.add(a.id);exceptionOf.delete(a.id);
  }
 }
 // Sentences for memories that were given: only where something new stands under it, or it has to be written again.
 for(const [key,t] of texts){
  const m=K.get(key),text=m&&!refused.has(key)&&fit(t.text);
  if(!m||!text||text===m.text||gone.has(m.id)||!may('text',m,{by})||!(m.stale||!m.text||linked.has(m.id)))continue;
  plan.texts.push({memory:m.id,text,lead:noLead.has(key)?'':leadOf(t.lead,{prints,print,of:text}),writer});
 }
 // An exception named with its new sentence, under the same conditions.
 for(const c of plan.created)if(c.except_of&&!plan.excepts.some(x=>x.memory===c.key)){
  if(exceptionOf.has(c.except_of)||gone.has(c.except_of)||!may('except',{links:under.get(c.key)??[],writer:c.writer},{by,into:K.get(c.except_of)}))c.except_of=null;
  else{plan.excepts.push({memory:c.key,rule:c.except_of,settled_by:''});exceptionOf.set(c.key,c.except_of)}
 }
 return plan;
}
