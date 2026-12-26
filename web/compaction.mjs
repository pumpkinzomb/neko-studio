// When a stretch of work is compressed into a few units of experience, and what is accepted of what a writer
// answers. The writer is the creator's provider or the agent that did the work; this file treats both the same.
// Code writes the fact from the records. The writer adds only a reading of what was off for the viewer, and that
// is stored under a label that says whose reading it is. Nothing here calls a model.
import {createHash} from 'node:crypto';
import {factName,opposite} from './edit-facts.mjs';
import {likeness,samePrint,withoutCaptions} from './memory-core.mjs';
import {factOf,gistOf} from './record-lines.mjs';

// Every value below is set by hand. None is learned and nothing depends on one being right.
/**
 * Records after which a project's backlog is compressed whatever the time. A record of an edit is one modification
 * (every save for one request), so this is about a dozen requests and what the creator did about them.
 */
export const COMPACT_AT=12;
/** Minutes without another record that end a stretch. */
export const GAP=30;
/** Experiences that have piled up before they are merged (a later part). */
export const MERGE_AT=6;
/** Minutes a stretch stays with whoever took it. After that anyone may take it. */
export const CLAIM=60;
/** Characters of an invitation, its ask included. */
export const NOTE_CHARS=600;
/** Hours within which an agent is offered at most one invitation. */
export const SITTING=6;
/** Lines of records one compression reads. */
export const STRETCH=60;
/** Compressions a project gets from the provider in a day. */
export const DAILY=8;
/** Compressions a whole account gets from the provider in a day, however many videos it has. */
export const ACCOUNT_DAILY=24;
/** Minutes a project waits after a provider run failed; doubled with each failure in a row, a day at most. */
export const BACKOFF=5;
/** Minutes since a worker with a key last ran in which the provider counts as being there. */
export const WORKER_FRESH=10;
/** Units one answer may hold. */
export const UNITS=5;
export const CHARACTER_CHARS=400;
export const ASK='Optional. For whoever works with this creator next: what was off for the viewer here, and what did the creator say or ask? Cite the edit you made in answer. Answer in work.memory of a later call.';

/**
 * The records to compress now, oldest first, or null. records: [{at}] after the cursor, oldest first. Due when there
 * are COMPACT_AT of them, or when GAP minutes lie behind some of them: then those before the latest such gap.
 */
export function dueStretch(records,now=Date.now()){
 const gap=GAP*60_000;
 let end=-1;
 for(let i=0;i<records.length;i++)if((records[i+1]?.at??now)-records[i].at>=gap)end=i;
 if(end<0&&records.length>=COMPACT_AT)end=records.length-1;
 return end<0?null:records.slice(0,Math.min(end+1,STRETCH));
}
/** A craft for videos nobody has described yet: the same id for the same matched genre and tone of an account. */
export function craftOf(account,genre='',tone=''){
 const h=createHash('sha1').update('craft\0'+account+'\0'+genre+'\0'+tone).digest('hex');
 return {id:`${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`,name:[genre,tone].filter(Boolean).join(' · ')};
}
const LABELS=['무엇','보러 오는 것','리듬','재료','끌고 가는 것'];
/** Five labelled lines within CHARACTER_CHARS, or '' when it is not that. captions: lines of the film, which never go in. */
export function characterText(text,captions=[]){
 if(typeof text!=='string')return '';
 const lines=withoutCaptions(text,captions).split('\n').map(l=>l.replace(/\s+/g,' ').trim()).filter(l=>l&&!DIGIT.test(l)).slice(0,5);
 if(lines.length<3||!lines.every(l=>LABELS.some(k=>l.startsWith(k+':'))))return '';
 return [...lines.join('\n')].slice(0,CHARACTER_CHARS).join('');
}
export const firstLine=text=>[...String(text??'').split('\n')[0].replace(/^무엇:\s*/,'')].slice(0,80).join('');

const SECRET=/\bhttps?:\/\/\S+|\b[\w.+-]+@[\w-]+\.[\w.]+|(?:^|\s)[~.]?\/[\w./-]{3,}|\b[A-Za-z0-9_-]{24,}\b/g;
/**
 * What a line is built with: the dot between its parts and the names its parts go under. No field a writer fills may
 * hold either, or its text could pass for another part, under a name that is not its own.
 */
const NAMES=/(?:제작자의 말(?:과 [^:：·]{0,16})?에서|나눈 이야기(?:와 [^:：·]{0,16})?에서|연결한 AI가 [^:：·]{0,12}|PD가 이해한 것|AI가 한 편집|제작자가 한 말|제작자가 직접|제작자가 되돌림|제작자가 말함|제작자|에이전트가 전한 말|에이전트가 가져온 것|에이전트|AI PD|도구|해석|creator|agent|reading)\s*[:：]/gi;
export const tidy=(x,max,captions)=>typeof x==='string'?[...withoutCaptions(x.replace(SECRET,' '),captions).replace(/[·•|]/g,',').replace(NAMES,' ').replace(/[:：]/g,' ').replace(/\s+/g,' ').replace(/(?:\s*,)+/g,',').replace(/^[\s,]+|[\s,]+$/g,'')].slice(0,max).join(''):'';
/** A reading holds no number and no quotation: it may not carry a value or somebody's words back in. */
const DIGIT=/[0-9０-９]/;
/** A sentence that carried a value was about the value: it goes whole, so no reading is left with a hole in it. */
/** A reading says what was off for the viewer. A sentence that reports what the creator or an agent did is the record's to tell, and goes. */
const about=x=>(x.match(/[^.!?。]+[.!?。]*/g)??[]).filter(part=>!/^\s*(?:제작자|에이전트|AI PD|the creator|the agent)(?:는|은|가|이|도)?\s/i.test(part)).join('').trim();
export const plain=x=>(x.match(/[^.!?。]+[.!?。]*/g)??[]).filter(part=>!DIGIT.test(part)).join('').replace(/["'“”‘’«»「」『』]/g,'').replace(/\s+/g,' ').trim();
/**
 * What is stored of a writer's answer: rows for pd_experiences, at most UNITS. A unit that cites nothing of the
 * stretch is dropped; everything else is cut to fit, never refused.
 * stretch: {records, context} as db/experiences.mjs builds them. writer: 'provider' | 'agent'. grant: the connection
 * of the answer. objected: indexes the check call named. prints: of removed wishes. print: text → its print.
 * captions: lines of the film. craft: {id, name}. media: the stretch holds a viewing by this writer.
 * named: indexes of units with nothing about their clips whose reason, the check call said, the creator's own words name.
 */
export function acceptUnits(units,stretch,{writer,client='',grant='',objected=new Set(),named=new Set(),prints=[],print=()=>[],captions=[],craft={id:null,name:''},media=false,unchecked=false}={}){
 const known=new Map([...stretch.records,...stretch.context??[]].map(r=>[r.id,r])),out=[],tallies=new Set(),lang=langOf(stretch);
 const spent=x=>{const p=print(x);return !!x&&p.length>0&&prints.some(g=>samePrint(g,p))};
 for(const [index,u] of (Array.isArray(units)?units:[]).entries()){
  if(out.length>=UNITS)break;
  if(!u||typeof u!=='object'||!Array.isArray(u.from))continue;
  const ids=[...new Set(u.from.map(x=>String(x).replace(/^\[|\]$/g,'')))],cited=ids.map(id=>known.get(id)).filter(Boolean).sort((a,b)=>a.at-b.at);
  // An id that names no record (a clip's id taken for one, say) is left out; what the unit rests on is the records it did name.
  if(!cited.length||!cited.some(r=>!r.context))continue;
  const edits=cited.filter(r=>r.kind==='t'),hands=cited.filter(r=>r.kind==='h'||r.kind==='c'),words=cited.filter(r=>r.kind==='m'&&(!r.sheet||r.sheet.said)),taps=cited.filter(r=>r.kind==='m'&&!words.includes(r));
  // What happened is what the creator did or said. A model that reads an edit nobody answered is only guessing at it.
  if(writer==='provider'&&!hands.length&&!words.length&&!taps.length)continue;
  // A telling is taken only from whoever made the edits it is about.
  const own=writer==='agent'&&!!grant&&edits.every(r=>r.grant===grant);
  const text=(x,max)=>{const t=tidy(x,max,captions);return spent(t)?'':t};
  // Numbers are what a unit rests on, not what it says: a telling or a place worded with one is not kept in those words.
  let off=about(plain(text(u.off,200))),told=own?plain(text(u.told,200)):'',brought=own?plain(text(u.brought,200)):'';
  const place=tidy(u.situation,120,captions),situation=DIGIT.test(place)||spent(place)?'':place,tally=u.tally===true;
  if(tally)off='';
  // The measured things the creator's hand changed, and which way. For a telling: where the agent's own edits left
  // each thing, when they all went one way.
  let acts=hands.flatMap(r=>(r.on??[]).map(subject=>({subject,n:r.counts?.[subject]??1})));
  if(!hands.length&&told&&off){
   const ways=new Map();
   for(const r of edits)for(const f of r.facts??[]){const name=factName(f.subject),w=ways.get(name);ways.set(name,w===undefined||w===f.subject?f.subject:null)}
   acts=[...ways.values()].filter(Boolean).map(subject=>({subject,n:1}));
  }
  acts=acts.filter((a,i,l)=>l.findIndex(b=>b.subject===a.subject)===i&&!l.some(b=>b.subject===opposite(a.subject))).slice(0,6);
  const looked=writer==='agent'&&media?'media':cited.some(r=>r.content)?'notes':'numbers';
  // Drawn from the creator's words only when a second reader went over it: what an agent makes of them is its own reading.
  let reading=words.length&&off&&!objected.has(index)&&writer==='provider'?'creator':told?'told':off?'model':'none';
  // Numbers alone show that something changed, not what was off: no reading is kept from them.
  if(reading==='model'&&looked==='numbers'&&!words.length){off='';reading='none'}
  // Nothing says what is in the clips: a reading stays only where the creator's own words name what was off, and a
  // second reader said that they do. From the request alone it would be a guess, and an empty reading is better.
  if(writer==='provider'&&off&&looked==='numbers'&&!(words.length&&named.has(index)&&!unchecked)){off='';reading='none'}
  // Nothing the creator said and nothing measured that their hand moved: there is nothing here to read.
  if(writer==='provider'&&off&&!words.length&&!acts.length&&!hands.some(r=>r.devices?.length)){off='';reading='none'}
  // Only a reading travels with the creator's words: a message alone stays in its own video.
  const backing=hands.length?'hand':words.length&&off?'words':told&&off&&edits.length?'told':'none';
  if(tally){const key=acts[0]?.subject??'';if(tallies.has(key))continue;tallies.add(key)}
  const stage=stageOf(cited),name=craft.name??'';
  out.push({situation,fact:factOf(cited,{lang}),gist:gistOf(cited,{lang}),lang,acts,off_text:off,told,brought,reading,looked,once:u.once===true,tally,backing,stage,
   generic:[...situation].length<12||likeness(situation,name+' '+stage)>=.8,craft:craft.id,craft_name:name,writer,client,state:unchecked?'unchecked':'live',at:Math.max(...cited.map(r=>r.at)),
   records:cited.map(r=>({id:r.id,...(r.revision?{revision:r.revision}:{}),...(r.first?{first:r.first,last:r.last}:{}),...(r.trace?{trace:r.trace}:{}),...(r.message?{message:r.message}:{}),...(r.sheet?.said&&r.sheet.revision?{sheet:{revision:r.sheet.revision,beat:r.sheet.beat}}:{}),...(r.context?{context:true}:{})}))});
 }
 return out;
}
/** What moves when a device comes or goes, whoever's work it is. */
const BY_DEVICE=['layers.count','sound.tracks','framing.zoom'];
/**
 * The role an experience is kept under. What the creator's hand did to a device is the director's, whoever put it
 * there, unless that hand moved other things as well; then, and without a hand, the role the work was done in comes first.
 */
function stageOf(cited){
 const devices=cited.some(r=>r.devices?.length),hands=cited.filter(r=>r.kind==='h');
 const only=hands.some(r=>r.devices?.length)&&hands.every(r=>(r.on??[]).every(s=>BY_DEVICE.includes(factName(s))));
 return only?'director':cited.find(r=>r.role)?.role||(devices?'director':'');
}
/** The language of a stretch's line: the creator's, as far as their messages and their video's own lines show. */
export const langOf=stretch=>{const said=(stretch.records??[]).filter(r=>r.kind==='m').map(r=>r.text).join(' ')||(stretch.captions??[]).join(' ');return !said||/[가-힣]/.test(said)?'ko':'en'};
/**
 * Units made by code for what the creator did by hand, and with `words` also said, that no accepted unit cites: the
 * fact and nothing else. A hand that moved nothing measured is left out.
 */
export function codeUnits(stretch,accepted,{craft={id:null,name:''},words=false}={}){
 const cited=new Set(accepted.flatMap(u=>u.records.map(r=>r.id))),lang=langOf(stretch),out=[];
 for(const r of stretch.records){
  if(cited.has(r.id)||!(r.kind==='h'&&(r.on?.length||r.devices?.length)||r.kind==='c'||words&&r.kind==='m'))continue;
  const from=[...(stretch.context??[]).filter(c=>c.id===r.answers),...stretch.records.filter(x=>x.id===r.answers),r];
  const acts=(r.on??[]).map(subject=>({subject,n:r.counts?.[subject]??1})).filter((a,i,l)=>!l.some(b=>b.subject===opposite(a.subject))).slice(0,6);
  out.push({situation:'',fact:factOf(from,{lang}),gist:gistOf(from,{lang}),lang,acts,off_text:'',told:'',brought:'',reading:'none',looked:'numbers',once:false,tally:false,backing:r.kind==='m'?'none':'hand',stage:r.devices?.length?stageOf(from):'',generic:true,
   craft:craft.id,craft_name:craft.name??'',writer:'code',client:'',state:'live',at:r.at,
   records:from.map(x=>({id:x.id,...(x.revision?{revision:x.revision}:{}),...(x.first?{first:x.first,last:x.last}:{}),...(x.trace?{trace:x.trace}:{}),...(x.message?{message:x.message}:{}),...(x.context?{context:true}:{})}))});
 }
 return out;
}
const day=at=>new Date(at).toISOString().slice(0,10);
const SAY={ko:{creator:'나눈 이야기에서',both:'나눈 이야기와 영상에서',told:'연결한 AI가 전한 말',model:'PD가 이해한 것',brought:'연결한 AI가 찾아온 자료',here:'이 영상',once:'한 번',elsewhere:'이런 영상에서는 아직 없음'},
 en:{creator:'from what the creator said',both:'from what the creator said and what is in the video',told:'passed on by an agent',model:'a reading',brought:'brought by an agent',here:'this video',once:'once',elsewhere:'not yet in videos like this'}};
/** The name a reading goes under: whose it is and what it was drawn from. */
export const labelOf=e=>{const say=SAY[e.lang==='en'?'en':'ko'];return !e.off_text?'':e.reading==='creator'?e.looked==='notes'?say.both:say.creator:say.model};
const clip=(text,max)=>{const s=[...text];return s.length>max?s.slice(0,max-1).join('')+'…':text};
/**
 * One experience as an agent reads it: where, when, what happened in words, then the reading under its name. In the
 * creator's language. here: this video. elsewhere: it comes from another craft than the one at hand. The place is
 * shown in another video only when the creator's model wrote it: what an agent calls a place stays where it was said.
 * Cut from the end, so the fact stays.
 */
export function hereLine(e,{here=false,elsewhere=false,max=240}={}){
 const say=SAY[e.lang==='en'?'en':'ko'],place=here||e.writer==='provider'?e.situation:'';
 const head=[[clip(e.craft_name,30),place].filter(Boolean).join(', '),day(e.at)+', '+(here?say.here:say.once),e.gist].filter(Boolean).join(' · ');
 const said=[e.told&&say.told+': '+e.told,e.off_text&&labelOf(e)+': '+e.off_text,e.brought&&say.brought+': '+e.brought].filter(Boolean).join(' · '),end=elsewhere?' · '+say.elsewhere:'';
 return clip([head,said].filter(Boolean).join(' · '),max-[...end].length)+end;
}
