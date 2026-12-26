// What a creator's earlier videos can tell whoever works on the next one: what happened on videos like this one, in
// meaning, and what was still open when the last job ended. It never says what somebody prefers or what has to be
// done. The second half is what the creator can look at on their own page: the points and the reactions behind each.
import {factLine,opposite} from './edit-facts.mjs';
import {genres} from './genre-skills.mjs';
import {countVideos,foldVideos,inseparable,isRelayed,sideOf,weightOf} from './memory-engine.mjs';

export const EXPERIENCE_CHARS=900;
export const SHORT_CHARS=300;
const NOTE='What happened before, not rules. The current brief wins.';
const cut=(x,n)=>{const t=String(x??'').replace(/\s+/g,' ').trim();return t.length>n?t.slice(0,n-1)+'…':t};
const day=at=>String(at??'').slice(0,10);
/** [Korean, English] of a measured change. */
const words=subject=>factLine(subject).split(' · ');
const nameKind=({genre,tone}={})=>[genre,tone].filter(Boolean).join('/');

// ---------------------------------------------------------------- one item

/** Still the measured sentence, in either language. The creator can limit such a point without wording it. */
const asMeasured=(rule,subject)=>[factLine(subject),...words(subject)].includes(rule);
/** Told as what was measured, and read by it. A sentence the creator wrote is read by its words alone. */
export const isMeasured=i=>!!i.evidence?.subject&&(i.state!=='approved'||asMeasured(i.rule,i.evidence.subject));
const own=s=>['taught','statement'].includes(s.kind);
/** The creator said or wrote this sentence. Nobody else's answer or edit changes what becomes of it. */
export const inOwnWords=i=>!isMeasured(i)&&i.sources.some(s=>!s.void&&!s.old&&own(s));
/** A sentence of the creator, said, written or passed on by an agent as theirs. */
export const inWords=i=>!isMeasured(i)&&(i.state==='approved'||i.sources.some(s=>own(s)||s.kind==='reported'));
/** Whether this is a sentence the creator can only have been told about by an agent. */
export const onlyRelayed=i=>!isMeasured(i)&&!i.sources.some(own);
/**
 * The item for a reader: what it says, and in how many videos the creator went for or against exactly that. An item
 * that began as something taken back is told as the thing itself, so for and against change places.
 */
export function tell(item){
 // The sentence itself is no reaction to it: of a rewritten point, only what came afterwards is counted.
 const written=item.evidence?.written,videos=foldVideos(written?item.sources.filter(s=>s.kind!=='taught'):item.sources),n=countVideos(videos),turned=isMeasured(item)&&item.stance==='avoid';
 const counts=turned?{...n,for:n.against,against:n.for}:n,sides=item.sources.filter(s=>sideOf(s));
 const kinds=[...new Set(videos.filter(v=>!v.silent).map(v=>v.kind))].map(k=>k.split('/').filter(Boolean).join('/')).filter(Boolean);
 return {line:isMeasured(item)?words(item.evidence.subject):[item.rule,item.rule],quoted:!isMeasured(item),counts,kinds,videos,...(written?{written}:{}),
  relayed:!isMeasured(item)&&item.sources.some(s=>!s.void&&isRelayed(s))&&!item.sources.some(own),last:sides.map(s=>s.at).filter(Boolean).sort().at(-1)};
}

// ---------------------------------------------------------------- single reactions

const eventOf=s=>s.event??(s.key.startsWith('hand:')?s.key.split(':').slice(0,3).join(':'):s.key);
/** Which way the creator went on a measured item: the subject that this piece of evidence is for. */
const about=i=>i.evidence?.subject??i.evidence?.was;
const wanted=(item,s)=>(sideOf(s)>0)!==(item.stance==='avoid')?about(item):opposite(about(item));
/** Read from two cuts, also under a sentence the creator wrote later. */
const fromCuts=(i,s)=>isMeasured(i)||!!about(i)&&/:[a-z_]+\.[a-z_]+:[+-](@\d+)?$/.test(s.key);
/**
 * What the creator did, newest first, one row per act: {at, project, genre, tone, what, things: [[ko, en, count]]}.
 * old: also what came before a point was written anew, marked as such. It is shown and counts for nothing.
 */
export function reactionsOf(items,{old=false}={}){
 const by=new Map();
 for(const i of items)for(const x of i.sources){
  const s=old&&x.old?{...x,old:undefined}:x;
  if(!sideOf(s))continue;
  const event=eventOf(s)+(x.old?'@'+x.old:''),what=s.kind,measured=fromCuts(i,s);
  const row=by.get(event)??{event,at:s.at,project:s.project,genre:s.genre,tone:s.tone,what,measured,...(x.old?{old:true}:{}),things:[],ids:[]};
  const text=x.old?i.evidence?.past?.[x.old-1]??'':i.rule;
  if(measured)row.things.push([...words(s.kind==='undone'?opposite(wanted(i,s)):wanted(i,s)),s.count]);
  else if(text)row.things.push(['“'+cut(text,90)+'”','“'+cut(text,90)+'”']);
  row.ids.push(i.id);
  by.set(event,row);
 }
 return [...by.values()].sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:a.event<b.event?-1:1);
}
const ACTS={edited:['직접 고침','changed by hand'],undone:['되돌림','taken back'],chose:['고른 편집본','chose the cut with'],pair:['고친 뒤 최종 승인','signed off after this was fixed'],
 statement:['직접 한 말','the creator said'],taught:['직접 쓴 문장','the creator wrote']};
/** What kind of act it was, in words. */
export const sayAct=(row,ko=false)=>(ACTS[row.what]??ACTS.statement)[ko?0:1];
const times=([, ,n],ko,view)=>!(n>1)?'':view?(ko?`, ${n}곳`:`, ${n} places`):` (${n})`;
export const sayThings=(row,ko=false,view=false)=>row.things.slice(0,3).map(t=>t[ko?0:1]+times(t,ko,view)).join(view?' · ':', ')+(row.things.length>3?(ko?` 외 ${row.things.length-3}개`:` and ${row.things.length-3} more`):'');

// ---------------------------------------------------------------- what the creator can look at

// The creator reads about their own videos here, so it speaks to them. Agents get the wording above.
const YOU={edited:'you changed',undone:'you took back',chose:'you chose the cut with',pair:'you signed off after this was fixed',statement:'you said',taught:'you wrote'};
const viewAct=row=>[sayAct(row,true),YOU[row.what]??YOU.statement];
/** "영상 3편 중 2편, 1편은 다르게": the numbers of sayCounts(), without making a vote of them. */
export function viewCounts({for:yes,against:no,both,quiet}){
 const all=yes+no+both+quiet;
 if(!yes&&!no&&!both)return ['눈에 띄었고, 아직 반응 없음','noticed, no reaction yet'];
 const ko=[],en=[],lead=(n,k,e)=>{ko.push(all===1?'영상 1편'+k:`영상 ${all}편 중 ${n}편${k}`);en.push((all===1?'1 video':`${n} of ${all} videos`)+e)};
 if(yes)lead(yes,'','');else if(no)lead(no,'은 다르게',' went the other way');else lead(both,'은 양쪽 다',' went both ways');
 if(yes&&no){ko.push(no+'편은 다르게');en.push(no+' went the other way')}
 if(both&&(yes||no)){ko.push(both+'편은 양쪽 다');en.push(both+' went both ways')}
 if(quiet){ko.push(quiet+'편은 말 없이');en.push(quiet+' without a word')}
 return [ko.join(', '),en.join(', ')];
}
const TONES={tension:['긴장','tense'],comedy:['코미디','funny'],emotion:['감성','emotional'],information:['정보','informative'],action:['액션','action']};
/** [Korean, English] of a kind of video, for people. */
const sayKind=({genre,tone}={})=>[0,1].map(k=>[genre&&(k?genre[0].toUpperCase()+genre.slice(1):genres[genre]?.name.split(' · ')[0]??genre),tone&&(TONES[tone]?.[k]??tone)].filter(Boolean).join(k?', ':' '));
/**
 * Everything Studio has noted about this creator that this project sees, each with the reactions it comes from.
 * {weighed, noticed, flat}: `noticed` has no reaction yet. `scope` is how far a point reaches, whatever its row says:
 * what formed by itself reaches every video. `written`: the creator wrote the sentence then. flat: the order says nothing at the moment, so the newest come first.
 */
export function learnedView(items,{kind={},engine={},project,now=Date.now()}={}){
 const opt={...engine,now},flat=engine.health?.state==='flat',mixed=new Set(inseparable(items).flat().map(i=>i.id));
 const rows=items.map(item=>{
  const t=tell(item),acts=reactionsOf([item],{old:true}).filter(r=>!t.written||r.old||r.what!=='taught'),since=t.counts.for+t.counts.against+t.counts.both>0;
  const wide=item.state==='formed'&&(item.evidence?.subject||['creator','choice'].includes(item.origin)||item.sources.some(s=>s.kind==='taught'&&!s.void));
  return {weight:Math.abs(weightOf(t.videos,kind,opt)),last:t.last??'',row:{id:item.id,line:t.line,quoted:t.quoted,shared:item.project_id!==project,counts:t.written&&!since?['','']:viewCounts(t.counts),scope:wide?'creator':item.scope??'project',...(item.evidence?.ids?.length?{before:item.evidence.ids}:{}),...(t.written?{written:day(t.written)}:{}),
   kinds:[...new Map(t.videos.filter(v=>!v.silent).map(v=>{const [genre,tone]=v.kind.split('/');return [v.kind,sayKind({genre,tone})]})).values()].filter(x=>x[0]),
   ...(t.relayed?{relayed:true}:{}),...(mixed.has(item.id)?{mixed:true}:{}),
   reactions:acts.map(r=>({at:day(r.at),project:r.project,act:viewAct(r),...((r.measured||r.old)&&r.things.length?{thing:[sayThings(r,true,true),sayThings(r,false,true)]}:{}),...(r.old?{old:true}:{})}))}};
 }).sort((a,b)=>(flat?0:b.weight-a.weight)||(a.last<b.last?1:a.last>b.last?-1:a.row.id<b.row.id?-1:1)).map(r=>r.row);
 const told=r=>r.written||r.reactions.length;
 return {weighed:rows.filter(told),noticed:rows.filter(r=>!told(r)).map(({reactions,...r})=>r),...(flat?{flat:true}:{})};
}

// ---------------------------------------------------------------- how a job ended

const LEFT={
 clips_without_captions:['captions',r=>[`소리 있는 클립 ${r.of}개 중 ${r.n}개에 자막 없음 (편집 데이터로 셈)`,`${r.n} of ${r.of} clips with sound had no captions (counted from the edit data)`]],
 speech_without_caption:['captions',r=>[`자막 없는 말 ${r.n}곳`,`${r.n} ${r.n===1?'stretch':'stretches'} of speech had no caption`]],
 captions_too_short:['caption_review',r=>[`읽기에 짧은 자막 ${r.n}개`,`${r.n} ${r.n===1?'caption was':'captions were'} shown for less time than it takes to read`]],
 captions_unsure:['caption_review',r=>[`살펴볼 자막 ${r.n}개`,`${r.n} ${r.n===1?'caption was':'captions were'} still marked as unsure`]],
 notes_open:['screening',r=>[`열린 검토 메모 ${r.n}개`,`${r.n} review ${r.n===1?'note was':'notes were'} still open`]],
 not_watched:['screening',()=>['마지막 편집본을 본 기록 없음','no record of anybody watching the last version']],
};
export const sayLeft=(row,ko=false)=>LEFT[row.what]?.[1](row)[ko?0:1]??'';
const SHORT={clips_without_captions:['자막 없는 클립','clips without captions'],speech_without_caption:['자막 없는 말','speech without a caption'],captions_too_short:['읽기에 짧은 자막','captions too short to read'],captions_unsure:['살펴볼 자막','captions marked as unsure']};
/** What this cut has open that the last video ended with as well: [Korean, English], or null. Only what a cut itself shows. */
export function alsoOpen(last,now){
 const both=now.flatMap(r=>{const then=last?.find(x=>x.what===r.what);return then&&SHORT[r.what]?[{r,then}]:[]});
 return both.length?[0,1].map(k=>both.map(({r,then})=>SHORT[r.what][k]+(k?` (${r.n} here, ${then.n} then)`:` (지금 ${r.n}, 그때 ${then.n})`)).join(k?', ':' · ')):null;
}
/** What a cut still has open, as counts of the edit data and of records. No wording of a note or a caption. */
export function leftOpen({captions,short=0,notes=0,watched}){
 return [{what:'clips_without_captions',n:captions?.clips_without_captions??0,of:captions?.clips_with_sound},{what:'speech_without_caption',n:captions?.speech_without_caption??0},
  {what:'captions_too_short',n:short},{what:'captions_unsure',n:(captions?.needs_check??0)-(captions?.noted??0)},{what:'notes_open',n:notes},{what:'not_watched',n:watched?0:1}].filter(r=>r.n>0);
}

// ---------------------------------------------------------------- the block

const size=x=>JSON.stringify(x).length;
/**
 * {block, here, page, before} for one job. here: experiences and memories of videos like this one, each {line}.
 * page: the lines of the role's page. last: {genre, tone, at, left_open} of the job before.
 */
export function experience({last,limit=EXPERIENCE_CHARS,here:found=[],page=[]}){
 const open=(last?.left_open??[]).map(r=>sayLeft(r)).filter(Boolean),when=last&&[nameKind(last),day(last.at)].filter(Boolean).join(', ');
 // One of each in turn until it is full, so a long history never pushes out how the last job ended.
 const block={here:[],role_page:[],last_job:{when,still_open:[]},note:NOTE};
 const lists=[[found.map(h=>h.retest&&limit>=EXPERIENCE_CHARS?h.line+' · '+h.retest:h.line),block.here],[open,block.last_job.still_open],[page.map(p=>p.line),block.role_page]];
 for(let i=0;i<8;i++)for(const [from,to] of lists)if(from[i]!==undefined&&to.length===i){to.push(from[i]);if(size(block)>limit)to.pop()}
 const filled=lists.some(([,to])=>to.length);
 for(const k of ['here','role_page'])if(!block[k].length)delete block[k];
 if(!block.last_job.still_open.length)delete block.last_job;
 return {block:filled?block:null,here:found.slice(0,block.here?.length??0),page:page.slice(0,block.role_page?.length??0),before:beforeOf({last,when})};
}
/** One line per stage of the work state: what the last job left open there. work-state.mjs shows it where the stage is not done. */
function beforeOf({last,when}){
 const out={};
 for(const r of last?.left_open??[]){const stage=LEFT[r.what]?.[0];if(stage)out[stage]??='the last video ('+when+') ended with this: '+sayLeft(r)}
 return out;
}
