// Studio's editing memory, the parts without a database: how evidence adds up, when two items say
// the same, what an edit turned into, and how much of it fits a prompt. No model is called here and
// nothing depends on which client did the work.
import {shownClip} from './caption-state.mjs';
import {specialists} from './pd-specialists.mjs';
import {genreIds} from './genre-skills.mjs';

export const RECALL_LIMIT=6;
/** Below this an item is kept but not recalled. */
export const FADED=.15;
export const KINDS=['direction','cut','text','sound'];
const ROLE_KIND={editor:'cut',designer:'text',sound:'sound'};
export const kindOf=role=>KINDS.includes(role)?role:ROLE_KIND[role]??'direction';

// ---------------------------------------------------------------- wording

const flat=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/\[genre:[a-z-]+\]/g,' ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const grams=text=>{
 const out=new Set();
 for(const word of flat(text).split(' ')){const w='  '+word+' ';for(let i=0;i+3<=w.length;i++)out.add(w.slice(i,i+3))}
 return out;
};
/** 0..1, the same measure as pg_trgm similarity(). */
export function likeness(a,b){
 const x=grams(a),y=grams(b);
 let both=0;
 for(const g of x)if(y.has(g))both++;
 return both/((x.size+y.size-both)||1);
}
const NO=/하지\s*(?:마|말|않)|지\s*(?:마|말|않)|말고|말\s*것|금지|없이|없애|빼(?:고|줘|라)?(?=\s|$)|(?:^|\s)안\s|\b(?:not|never|no|don'?t|avoid|without|remove|stop)\b/iu;
const numbers=s=>(String(s).match(/\d+(?:\.\d+)?/g)??[]).join();
export const SAME=.55;
/** Close wording is not enough: a negation or another number says something else. */
export const sameAdvice=(a,b,min=SAME)=>numbers(a)===numbers(b)&&NO.test(a)===NO.test(b)&&likeness(a,b)>=min;

/**
 * One line fit to be remembered, or ''. Words quoted from the footage are cut out, and links,
 * markup and anything that looks like a secret are refused.
 */
export function tidyRule(text,max=300){
 const line=String(text??'').normalize('NFC').replace(/["“«「『][^"”»」』]{2,}["”»」』]|(?<![\p{L}\p{N}])['‘][^'’]{2,}['’](?![a-z])/gu,'…').replace(/\s+/g,' ').trim();
 if(flat(line.replaceAll('…','')).length<6)return '';
 if(/https?:|www\.|[<>{}`\0]|\b(?:api[ _-]?key|password|secret|token)\b|비밀번호/i.test(line))return '';
 return line.length>max?line.slice(0,max-1)+'…':line;
}
/** Does this repeat text that came from somewhere else (captions, transcripts, files, research)? */
export function foreign(text,corpus){
 const words=flat(text).split(' ').filter(Boolean),n=5;
 const pieces=words.length<=n?[words.join(' ')]:words.slice(0,words.length-n+1).map((_,i)=>words.slice(i,i+n).join(' '));
 const hay=corpus.map(t=>' '+flat(t)+' ');
 return pieces.some(p=>p&&hay.some(h=>h.includes(' '+p+' ')));
}
const LETTER=/[\p{L}\p{N}]/u,DENSE=/[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u4e00-\u9fff\uac00-\ud7a3]/u;
/**
 * A quote without the captions it repeats, however they are spaced. It looks for whole captions only: what may
 * reach another project is decided by where words come from (memory-forming.mjs), not by this.
 */
export function withoutCaptions(text,lines){
 const source=String(text??'').normalize('NFC'),at=[];
 let plain='';
 for(let i=0;i<source.length;i++)if(LETTER.test(source[i])){plain+=source[i].toLowerCase();at.push(i)}
 const cut=new Uint8Array(source.length);
 for(const line of lines){
  const piece=[...String(line??'').normalize('NFC').toLowerCase()].filter(ch=>LETTER.test(ch)).join('');
  if(piece.length<(DENSE.test(piece)?4:8))continue;
  for(let i=plain.indexOf(piece);i>=0;i=plain.indexOf(piece,i+piece.length))cut.fill(1,at[i],at[i+piece.length-1]+1);
 }
 let out='';
 for(let i=0;i<source.length;i++)if(!cut[i])out+=source[i];else if(!cut[i-1])out+='…';
 return out;
}
const compact=s=>flat(s).replaceAll(' ','');
/** Is one of these the other with captions left out ('…')? Everything around the gap has to be the same and say something by itself. */
export function sameHidden(a,b){
 if(a.includes('…')===b.includes('…'))return false;
 const [part,whole]=a.includes('…')?[a,b]:[b,a],pieces=part.split('…').map(compact),hay=compact(whole);
 if(pieces.join('').length<8||!hay.startsWith(pieces[0])||!hay.endsWith(pieces.at(-1)))return false;
 let at=0;
 return pieces.every(p=>{const i=hay.indexOf(p,at);at=i+p.length;return i>=0});
}
/** Every string inside a stored document. */
export function strings(value,out=[]){
 if(typeof value==='string')out.push(value);
 else if(value&&typeof value==='object')for(const v of Object.values(value))strings(v,out);
 return out;
}

// ---------------------------------------------------------------- strength

/** What one piece of evidence is worth. Who wrote it does not count, how it was checked does. */
export function weigh(s){
 if(s.kind==='taught')return 3;
 if(s.kind==='pair')return (s.proof?3:1)+(s.signed?.5:0);
 if(s.kind==='statement')return 1.5;
 // Reported by a client and not checkable here. It counts once an edit that followed it stayed.
 if(s.kind==='reported')return s.backed?1:.25;
 if(s.kind==='finding')return ({sampled_media:1,watched:1}[s.basis]??.5)*(s.isolation==='separate_context'?1:.7);
 if(s.kind==='choice')return .5;
 return {reversal:.7,dismissed:.8}[s.kind]??0;
}
const round=x=>Math.round(x*1000)/1000;
const n=(stats,k)=>Number(stats?.[k])||0;
/** {strength 0..1, turned}. Points in, so more agreeing evidence always helps and never explodes. */
export function strengthOf({sources=[],stats={},stance='use'}){
 const live=sources.filter(s=>!s.void),proof=live.filter(s=>s.kind!=='contradicted');
 const taught=proof.some(s=>s.kind==='taught'),against=live.length-proof.length;
 const weights=proof.map(weigh).sort((a,b)=>b-a),best=weights.shift()??0;
 const projects=new Set(proof.map(s=>s.project)).size;
 const kept=n(stats,'kept'),reversed=n(stats,'reversed');
 let points=best+Math.min(1.5,.4*weights.reduce((a,b)=>a+b,0))+Math.min(2.4,.8*Math.max(0,projects-1))
  +.6*Math.min(5,kept)-.4*n(stats,'redone')-.8*reversed-1.2*against
  -Math.min(.8,.05*Math.max(0,n(stats,'shown')-n(stats,'used')-5));
 // The idea was tried and taken back. That is worth remembering, the other way round.
 if(!taught&&stance==='use'&&proof.length&&reversed-kept>=1&&points<=.1){
  const p=.8*(reversed-kept);
  return {strength:round(p/(p+2)),turned:true};
 }
 // Something the creator taught is never lost to a quiet spell or one bad edit.
 if(taught)points=Math.max(points,against?.5:1);
 points=Math.max(0,points);
 return {strength:round(points/(points+2)),turned:false};
}
const DAY=86_400_000;
/** Old observations rank lower and are never deleted. Taught ones do not age. */
export function ageFactor(at,taught,now=Date.now()){
 const days=(now-Date.parse(at??0))/DAY;
 return taught||!(days>90)?1:days>365?.6:.8;
}
export const strengthWord=x=>x>=.55?'strong':x>=.33?'moderate':'light';

// ---------------------------------------------------------------- what to look for

/**
 * Search text of a job, from what it is about rather than the last few words. "Go ahead" carries
 * the proposal it accepts; a short follow-up carries what came before it.
 */
export function memoryQuery({request='',proposal='',earlier='',findings=[]}){
 const parts=[],add=(text,weight,max=500)=>{const t=String(text??'').replace(/\s+/g,' ').trim().slice(0,max);if(t)parts.push({text:t,weight})};
 const brief=flat(request).length<40;
 add(request,1);
 if(proposal){
  // Sentence by sentence: one long text would blur what each part asks for.
  const lines=String(proposal).split(/\n+|(?<=[.!?。])\s+/).filter(l=>flat(l).length>5).slice(0,10);
  for(const l of lines)add(l,brief?.95:.7,240);
 }else if(brief)add(earlier,.8);
 for(const f of findings.slice(0,5))add(f,.85,240);
 return parts.slice(0,16);
}
export const queryText=q=>typeof q==='string'?q:(q??[]).map(p=>p.text).join('\n');
export const queryParts=q=>(typeof q==='string'?[{text:q.trim().slice(0,500),weight:1}]:q??[]).filter(p=>p.text?.trim());

// ---------------------------------------------------------------- outcomes

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function pieces(draft){
 const {clips=[],overlays=[],...rest}=draft??{},out=new Map([['order',clips.map(c=>c.id)]]);
 // Captions are judged apart from the cut they sit on: adding or checking lines undoes no choice of footage.
 for(const c of clips){
  const {cues=[],...rest}=shownClip(c);
  out.set('clip:'+c.id,rest);
  if(cues.length)out.set('cues:'+c.id,cues);
 }
 overlays.forEach((o,i)=>out.set('overlay:'+i,o));
 for(const [k,v] of Object.entries(rest))out.set(k,v);
 return out;
}
/** The same piece of footage under the same id. Imported cuts may number their clips alike. */
const end=c=>c.startMs+c.durationMs*(c.rate??1);
const stands=(c,list)=>list.some(x=>x.id===c.id&&(x.path===undefined||c.path===undefined||x.path===c.path&&(x.startMs===undefined||x.startMs<end(c)&&end(x)>c.startMs)));
/** Another cut stands where this one was. That says nothing about the edit: neither kept nor taken back. */
function replaced(before,after,now){
 const [b,a,c]=[before,after,now].map(d=>d?.clips??[]);
 const touched=a.filter(x=>!b.some(y=>same(shownClip(x),shownClip(y)))),mine=touched.length?touched:a;
 return mine.length>0&&c.length>0&&mine.filter(x=>!stands(x,c)).length>mine.length/2&&c.filter(x=>!stands(x,a)&&!stands(x,b)).length>c.length/2;
}
/** kept, reversed, redone or replaced: what became of the parts an edit changed. null when it changed nothing. */
export function outcomeOf(before,after,now){
 if(replaced(before,after,now))return 'replaced';
 const [b,a,c]=[before,after,now].map(pieces);
 const changed=[...new Set([...b.keys(),...a.keys()])].filter(k=>!same(b.get(k),a.get(k)));
 if(!changed.length)return null;
 // Lines added around the ones an edit wrote leave those lines standing.
 const holds=(k,then)=>same(c.get(k),then)||k.startsWith('cues:')&&!!then&&(said=>then.every(q=>said.has(q.text)))(new Set(c.get(k)?.map(x=>x.text)));
 const share=ok=>changed.filter(ok).length/changed.length;
 return share(k=>same(c.get(k),b.get(k)))>=.6?'reversed':share(k=>holds(k,a.get(k)))>=.6?'kept':'redone';
}
/** Choices a finished cut settled on. Only what can be read off without judging. */
export function traitsOf(draft){
 const clips=draft?.clips??[],out={};
 if(clips.length>=3){
  const counts={};
  for(const c of clips)if(c.grade)counts[c.grade]=(counts[c.grade]??0)+1;
  const [top]=Object.entries(counts).sort((a,b)=>b[1]-a[1]);
  if(top&&top[1]/clips.length>=.6)out.grade=top[0];
 }
 if(draft?.fadeOutMs)out.ending=draft.fadeOutAudio?'fade to black with sound':'fade to black';
 return out;
}

// ---------------------------------------------------------------- what agents may add along the way

const id={type:'string',minLength:1,maxLength:36};
export const ROLES=['pd',...specialists];
/**
 * One optional field on tools an agent calls anyway. Leaving it out costs nothing: what was done
 * and how it turned out is read from the calls themselves.
 */
export const workNotes={type:'object',additionalProperties:false,
 description:'Optional, no extra call needed. For whoever continues this video: role you act as, why, rejected options, next intention. used: memory ids that shaped this. said: lasting preferences the creator stated, in their words. pairs: answers to memory_question. model: your model name.',
 properties:{role:{type:'string',enum:ROLES},why:{type:'string',maxLength:400},next:{type:'string',maxLength:300},
  rejected:{type:'array',maxItems:3,items:{type:'object',additionalProperties:false,properties:{option:{type:'string',minLength:1,maxLength:200},why:{type:'string',maxLength:200}},required:['option']}},
  used:{type:'array',maxItems:12,items:id},
  said:{type:'array',maxItems:3,items:{type:'object',additionalProperties:false,properties:{quote:{type:'string',minLength:4,maxLength:300},
   role:{type:'string',enum:KINDS},stance:{type:'string',enum:['use','avoid']},against:id},required:['quote']}},
  pairs:{type:'array',maxItems:3,items:{type:'object',additionalProperties:false,properties:{a:id,b:id,answer:{type:'string',enum:['same','different','conflict']}},required:['a','b','answer']}},
  model:{type:'string',maxLength:60}}};
/** The same shape from a model's JSON answer. Bad entries are dropped, not repaired. */
export function readNotes(v){
 if(!v||typeof v!=='object'||Array.isArray(v))return {used:[],said:[],pairs:[],rejected:[]};
 const list=(x,max)=>Array.isArray(x)?x.slice(0,max):[],ok=x=>typeof x==='string'&&x.length>0&&x.length<=36;
 const used=list(v.used,12).filter(ok);
 const said=list(v.said,3).filter(s=>typeof s?.quote==='string'&&s.quote.trim().length>=4&&s.quote.length<=300)
  .map(s=>({quote:s.quote.trim(),...(KINDS.includes(s.role)?{role:s.role}:{}),...(['use','avoid'].includes(s.stance)?{stance:s.stance}:{}),...(ok(s.against)?{against:s.against}:{})}));
 const pairs=list(v.pairs,3).filter(p=>ok(p?.a)&&ok(p.b)&&['same','different','conflict'].includes(p.answer)).map(({a,b,answer})=>({a,b,answer}));
 const text=(x,max)=>typeof x==='string'&&x.trim()?x.replace(/\s+/g,' ').trim().slice(0,max):undefined;
 const rejected=list(v.rejected,3).map(r=>({option:text(r?.option,200),why:text(r?.why,200)})).filter(r=>r.option);
 return JSON.parse(JSON.stringify({role:ROLES.includes(v.role)?v.role:undefined,why:text(v.why,400),next:text(v.next,300),model:text(v.model,60),used,said,pairs,rejected}));
}
/** Only words the creator really typed in this message. */
export const spoken=(said,text)=>{const hay=flat(text);return (said??[]).filter(s=>flat(s.quote).length>=6&&hay.includes(flat(s.quote)))};
export const knownGenres=list=>[...new Set(list??[])].filter(g=>genreIds.includes(g));

// ---------------------------------------------------------------- fitting a prompt

const guided=s=>s.personal||s.project||s.learned?.length;
const slim=({triggers,enabled,...s})=>JSON.parse(JSON.stringify(s));
/**
 * Whole skills within `budget` characters. The creator's own and learned guidance goes in first,
 * then full skills in order. One that does not fit is listed by name, never cut or dropped.
 * {skills, leftOut}: leftOut lost its built-in text, or everything but its name.
 */
export function fitSkills(skills,budget=12_000){
 const full=skills.map(slim),rank=full.map((s,i)=>({i,first:guided(s)?0:s.id==='screening'?1:2})).sort((a,b)=>a.first-b.first||a.i-b.i).map(x=>x.i);
 const name=s=>({id:s.id,version:s.version,hash:s.hash,name:s.name,left_out:true});
 const short=s=>guided(s)?{...name(s),...(s.personal?{personal:s.personal}:{}),...(s.project?{project:s.project}:{}),...(s.learned?.length?{learned:s.learned}:{})}:name(s);
 const out=full.map(name),size=()=>JSON.stringify(out).length;
 for(const make of [short,s=>s])for(const i of rank){
  const was=out[i];
  out[i]=make(full[i]);
  if(size()>budget)out[i]=was;
 }
 return {skills:out,leftOut:out.filter(s=>s.left_out).map(s=>s.id)};
}
