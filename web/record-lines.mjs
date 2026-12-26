// The records of a stretch of work, as lines a writer can read and as the fact code writes from them. Pure: it
// gets records (db/experiences.mjs makes them from the edit log, the chat and the renders) and returns text.
// Two wordings of the same fact: `factOf` keeps the values, as evidence underneath; `gistOf` says what happened in
// words and direction only, which is what an agent or the creator is shown. Numbers are material, not the memory.
import {factLine,factName} from './edit-facts.mjs';

const ko=subject=>factLine(subject).split(' · ')[0];
const sec=ms=>(Math.round(ms/100)/10).toFixed(1)+'초';
const cut=(text,max)=>{const s=String(text??'').replace(/\s+/g,' ').trim();return [...s].length>max?[...s].slice(0,max-1).join('')+'…':s};
const KINDS={trim:'길이',captions:'자막',framing:'화면',grade:'색',sound:'소리',speed:'속도',order:'순서',added:'클립 추가',removed:'클립 뺌',other:'그 밖'};
const speech=x=>x?.speech===true?'말 있음':x?.speech===false||x?.quiet?'말 없음':'';
const withSpeech=x=>x?.speech===true?'말 있는 ':x?.speech===false||x?.quiet?'말 없는 ':'';
const num=x=>Math.round(x*100)/100;
/** What one clip was and is, values only: "1.2초→4.1초, 확대 1→1.8". */
function values(p){
 if(!p.was)return '추가 '+sec(p.is.durationMs);
 if(!p.is)return '뺌 '+sec(p.was.durationMs);
 const out=[],both=k=>p.was[k]!==p.is[k];
 if(both('durationMs'))out.push(sec(p.was.durationMs)+'→'+sec(p.is.durationMs));
 if(both('zoom'))out.push('확대 '+num(p.was.zoom??1)+'→'+num(p.is.zoom??1));
 if(both('rate'))out.push('속도 '+num(p.was.rate??1)+'→'+num(p.is.rate??1));
 if(both('gain')||both('muted'))out.push('소리 '+(p.was.muted?0:p.was.gain??100)+'→'+(p.is.muted?0:p.is.gain??100));
 if(both('cues'))out.push('자막 '+p.was.cues+'→'+p.is.cues+'개');
 return out.join(', ');
}
const partFact=p=>{const v=values(p);return v&&withSpeech(p.is??p.was)+'클립 '+v};
/** The clip between its neighbours: [앞: 말 있음 5.0초] → [c9 말 없음 1.2초→4.1초] → [뒤: 말 있음 3.2초]. */
function partLine(p){
 const side=(x,name)=>x?`[${name}: ${[speech(x),sec(x.durationMs)].filter(Boolean).join(' ')}] `:'';
 return (side(p.before,'앞')&&side(p.before,'앞')+'→ ')+`[${p.clip} ${[speech(p.is??p.was),values(p)||'바뀜'].filter(Boolean).join(' ')}]`+(p.after?' → '+side(p.after,'뒤').trim():'');
}
const kindWords=kinds=>Object.keys(kinds??{}).map(k=>KINDS[k]??KINDS.other).filter((x,i,l)=>l.indexOf(x)===i);
const subjects=r=>(r.facts??[]).map(f=>ko(f.subject));
/** Old → new for up to `most` clips, then the measured things in words. */
export function changes(r,most=8){
 const parts=(r.parts??[]).slice(0,most).map(partLine),more=(r.parts?.length??0)-parts.length,words=subjects(r);
 return [...parts,...(more>0?['외 '+more+'개 클립']:[]),...(words.length?['('+words.join(', ')+')']:!parts.length&&kindWords(r.kinds).length?['('+kindWords(r.kinds).join(', ')+' 바뀜)']:[])].join(' ')||'(잰 변화 없음)';
}
const WHO={agent:'에이전트가 함',pd:'AI PD가 함',tool:'도구가 저장함'};
/** One line per record. most: clips shown; content: lines about what was in the changed clips. */
export function recordLine(r,{most=8}={}){
 const head='['+r.id+'] ';
 if(r.kind==='t')return head+'('+(r.context?'앞서 정리됨 · ':'')+WHO[r.maker]+(r.client?' · '+cut(r.client,30):'')+(r.undo?' · 되돌림':'')+')'+(r.asked?' 요청: '+cut(r.asked,60):'')+(r.why?' 이유: '+cut(r.why,60):'')+` r${r.before}→r${r.revision}${r.saves>1?', 저장 '+r.saves+'번':''}: `+changes(r,most);
 if(r.kind==='h')return head+(r.what==='undone'?'(제작자가 되돌림)':'(제작자가 편집기에서 직접 바꿈)')+` r${r.first-1}→r${r.last}: `+changes(r,most);
 if(r.kind==='c')return head+'(제작자가 이 편집본을 골라 렌더함)';
 if(r.kind==='m')return head+'(제작자가 말함'+(r.seen?.clip_id?', '+r.seen.clip_id+' 클립 '+sec(r.seen.at_ms??0)+'를 보던 중':'')+') '+cut(r.text,300);
 return head+'(렌더)';
}
const WORDS={ko:{pd:'AI PD',tool:'도구',agent:'에이전트',undone:'제작자가 되돌림',hand:'제작자가 직접',said:'제작자',spoke:'제작자가 말함',picked:'제작자가 이 편집본을 골라 렌더',render:'렌더',edit:'편집',changed:' 바꿈'},
 en:{pd:'AI PD',tool:'a tool',agent:'the agent',undone:'the creator took it back',hand:'the creator by hand',said:'the creator',spoke:'the creator said something',picked:'the creator rendered this version',render:'render',edit:'the edit',changed:' changed'}};
const words=lang=>WORDS[lang==='en'?'en':'ko'];
const who=(r,w)=>r.kind==='t'?r.maker==='pd'?w.pd:r.maker==='tool'?w.tool:w.agent:r.what==='undone'?w.undone:w.hand;
const named=(r,lang)=>(r.facts??[]).map(f=>factLine(f.subject).split(' · ')[lang==='en'?1:0]);
/**
 * The fact of a unit, from the records it cites in the order they happened, with the values. When it is too long the
 * creator's acts stay and what agents did is shortened first.
 */
export function factOf(records,{max=300,lang='ko'}={}){
 const w=words(lang);
 const say=(r,most)=>r.kind==='m'?w.said+': "'+cut(r.text,120)+'"':r.kind==='c'?w.picked:r.kind==='r'?w.render:
  who(r,w)+': '+((r.parts??[]).slice(0,most).map(partFact).filter(Boolean).join(', ')||named(r,lang).join(', ')||(kindWords(r.kinds).join(', ')||w.edit)+w.changed);
 for(const [mine,theirs] of [[3,3],[3,1],[2,1],[1,1],[1,0]]){
  const text=records.map(r=>r.kind==='t'?theirs?say(r,theirs):who(r,w)+': '+w.edit:say(r,mine)).join('. ');
  if([...text].length<=max)return text;
 }
 return cut(records.filter(r=>r.kind!=='t').map(r=>say(r,1)).join('. '),max);
}
/**
 * The same in words and direction only: what a line shows. No value, and none of the creator's words either: what they
 * said is what a reading is drawn from and stays underneath, in the fact.
 */
export function gistOf(records,{max=160,lang='ko'}={}){
 const w=words(lang);
 const say=r=>r.kind==='m'?w.spoke:r.kind==='c'?w.picked:r.kind==='r'?w.render:who(r,w)+': '+(named(r,lang).join(', ')||(kindWords(r.kinds).join(', ')||w.edit)+w.changed);
 const acts=records.filter(r=>r.kind!=='m');
 return cut([...new Set((acts.length?acts:records).map(say))].join('. '),max);
}
/** Measured things and the way they went, in words: "컷 길이를 더 길게". For the creator's page. */
export const actWords=acts=>(acts??[]).map(a=>ko(a.subject));
export {factName};
