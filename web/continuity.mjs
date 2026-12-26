// What a cold agent needs to carry this video on: the agreed idea, what each role did and why, what
// is open, and what was meant to come next. A view, not a store: it is read from the work ledger,
// the conversation, the review trail, the screening history and the plans, and every line is
// checked against the cut as it is now. Both sides of a change of mind stay, in order.
import {createHash} from 'node:crypto';
import {shownClip} from './caption-state.mjs';
import {closed,findingView} from './review-trail.mjs';
import {bound,effectivePhase,unresolved} from './review-state.mjs';

export const BRIEF_CHARS=3500;
const clip=(x,n)=>{const t=String(x??'').replace(/\s+/g,' ').trim();return t.length>n?t.slice(0,n-1)+'…':t};
const digest=c=>createHash('sha256').update(JSON.stringify(shownClip(c))).digest('hex').slice(0,16);
const KIND_ROLE={cut:'editor',text:'designer',sound:'sound',direction:'pd'};
const by=t=>[t.client,t.model].filter(Boolean).join(' · ');
const isEdit=t=>t.revision_after!=null;

/** Is what this entry did still in the cut? */
function stateOf(t,cut,later){
 if(t.outcome==='reversed')return {state:'taken_back'};
 if(!t.parts)return {state:t.revision_after===cut.revision?'current':'unchecked'};
 const now=new Map((cut.data?.clips??[]).map(c=>[c.id,digest(c)]));
 const gone=t.parts.filter(p=>p.removed?now.has(p.clip):now.get(p.clip)!==p.digest).map(p=>p.clip);
 if(!gone.length)return {state:'current'};
 const next=later.filter(x=>x.parts?.some(p=>gone.includes(p.clip))).map(x=>'t'+x.id);
 return {state:gone.length===t.parts.length?'changed_since':'partly_changed',clips_changed:gone.slice(0,4),...(next.length?{changed_by:next.slice(-3)}:{})};
}
/** One ledger line for a reader. full: with memory, skills and ranges, for work_trace. */
export function entryView(t,{cut,later=[],media,full}){
 const parts=(t.parts??[]).slice(0,full?12:2).map(p=>p.removed?{clip_id:p.clip,removed:true}:{clip_id:p.clip,...(p.path?{source:media(p.path)}:{}),from_ms:p.from,to_ms:p.to});
 return {id:'t'+t.id,role:t.role,by:by(t),at:t.at,did:t.operations.length?t.operations.join(', '):t.tool,
  ...(t.why?{why:clip(t.why,full?600:220)}:t.request?{asked:clip(t.request,full?300:160)}:{}),
  ...(isEdit(t)?{revision:t.revision_after,...stateOf(t,cut,later)}:{}),...(parts.length?{ranges:parts}:{}),
  ...(full?{revision_before:t.revision_before??undefined,request:t.request||undefined,next:t.next||undefined,rejected:t.rejected,outcome:t.outcome??undefined,memory:{shown:t.shown,used:t.used},skills:t.skills,left_out:t.left_out,message_id:t.message_id??undefined}:{})};
}

/**
 * cut {revision,data}; ledger newest first; messages oldest first; doc: the review document;
 * book: the screening history. role narrows everything but the shared idea to one craft.
 */
export function continuityBrief({cut,ledger=[],messages=[],summary='',doc={},book=null,design=null,production=null,role,media=x=>x,budget=BRIEF_CHARS}){
 const mine=x=>!role||x===role,edits=ledger.filter(isEdit),spoken=t=>isEdit(t)||t.why||t.rejected?.length||t.operations.some(o=>['proposal','decision'].includes(o));
 // ---- the idea
 const proposals=[...messages].reverse().filter(m=>m.meta?.stage==='proposal');
 const [agreed,...before]=proposals.map(m=>({message_id:m.id,by:m.author,at:m.createdAt,on_revision:m.meta.baseRevision,text:clip(m.text,600)}));
 const plan=book?.plan,idea=JSON.parse(JSON.stringify({title:clip(plan?.title||production?.title||cut.data?.heading,100)||undefined,goal:clip(plan?.goal||design?.purpose||production?.idea,240)||undefined,
  promise:clip(design?.promise,200)||undefined,avoid:clip(design?.avoid||production?.avoid,160)||undefined}));
 if(agreed){
  const since=edits.filter(t=>t.revision_after>agreed.on_revision);
  idea.latest_proposal={...agreed,state:cut.revision<=agreed.on_revision?'not_started':since.length?'edited_since':'cut_changed_since'};
 }
 // ---- what was decided and done
 const lines=ledger.filter(spoken).map(t=>({t,view:entryView(t,{cut,media,later:edits.filter(x=>x.id>t.id)})}));
 const own=lines.filter(l=>mine(l.t.role)),others=role?lines.filter(l=>!mine(l.t.role)).slice(0,2):[];
 const decisions=[...own.slice(0,role?7:8),...others].map(l=>l.view);
 // A different hand on the same clip: say so, and leave both lines standing.
 for(const l of [...own.slice(0,8),...others])if(l.t.parts?.length){
  const over=edits.filter(x=>x.id<l.t.id&&(x.client!==l.t.client||x.role!==l.t.role)&&x.parts?.some(p=>l.t.parts.some(q=>q.clip===p.clip)));
  if(over.length)l.view.revisits=over.slice(0,3).map(x=>'t'+x.id);
 }
 const rejected=ledger.filter(t=>mine(t.role)).flatMap(t=>(t.rejected??[]).map(r=>({id:'t'+t.id,role:t.role,option:clip(r.option,160),...(r.why?{why:clip(r.why,160)}:{})}))).slice(0,4);
 const alternatives=(doc.variants??[]).slice(-3).map(v=>({id:v.id,label:clip(v.label,80),on_revision:v.revision,...(v.note?{note:clip(v.note,120)}:{})}));
 // ---- what is open
 const notes=cut.revision?(doc.findings??[]).map(f=>findingView(f,cut.data)).filter(f=>!closed(f.state)):[];
 const raised=new Map((doc.findings??[]).map(f=>[f.id,f.author]));
 const open=[...notes.map(f=>({id:f.id,role:f.role,state:f.state,issue:clip(f.issue,180),...(f.change?{change:clip(f.change,120)}:{}),...(f.clip_id?{clip_id:f.clip_id}:{}),raised_by:raised.get(f.id),on_revision:f.found.revision,seen:f.found.basis})),
  ...(book?[...unresolved(book).values()].map(({finding:f,print})=>({role:KIND_ROLE[f.role??'direction'],state:'open',issue:clip(f.note,180),at_seconds:f.at,raised_by:'screening',on_revision:print?.timelineRevision??null})):[])]
  .filter(f=>mine(f.role)||role==='pd').slice(0,6);
 // ---- what was meant to come next
 const next=[],roles=new Set();
 for(const t of ledger)if(t.next&&mine(t.role)&&!roles.has(t.role)){
  roles.add(t.role);
  const followed=edits.filter(x=>x.id>t.id);
  next.push({id:'t'+t.id,role:t.role,by:by(t),intends:clip(t.next,240),on_revision:t.revision_after??undefined,state:followed.length?'check_edits_since':'pending',...(followed.length?{edits_since:followed.slice(0,3).map(x=>'t'+x.id)}:{})});
 }
 const asked=ledger.find(t=>t.request&&mine(t.role)),answered=asked&&(isEdit(asked)||edits.some(x=>x.id>asked.id));
 if(asked&&!answered&&!next.some(x=>x.state==='pending'))next.push({id:'t'+asked.id,role:asked.role,by:by(asked),intends:'Asked for, no edit since: '+clip(asked.request,200),state:'pending'});
 const beats=(design?.beats??[]).filter(b=>b.state==='planned');
 // ---- what was really checked
 const prints=(book?.log??[]).filter(x=>x.findings).length&&bound(book.print)?{revision:book.print.timelineRevision,result:effectivePhase(book)}:undefined;
 const viewer=(doc.viewers??[]).filter(v=>v.basis!=='caption_timing').at(-1),render=(doc.renders??[]).filter(r=>r.revision).at(-1);
 const checked=JSON.parse(JSON.stringify({played:prints??(viewer?.basis==='watched'?{revision:viewer.revision}:undefined),sampled:viewer?.basis==='sampled_media'?{revision:viewer.revision}:undefined,render_check:render?{revision:render.revision,verdict:render.verdict}:undefined}));
 const seen=Object.values(checked).some(c=>c.revision===cut.revision);
 const last=Math.max(0,...edits.map(t=>t.revision_after));
 const reactions=messages.filter(m=>m.role==='user').slice(-3).reverse().map(m=>({message_id:m.id,at:m.createdAt,text:clip(m.text,200)}));
 const said=ledger.flatMap(t=>(t.notes?.said??[]).filter(s=>s.quote).map(s=>({id:'t'+t.id,text:clip(s.quote,200),reported_by:t.source==='pd'?undefined:by(t)})));
 const out={role:role??'all',idea,
  now:{revision:cut.revision,clips:cut.data?.clips?.length??0,this_cut:!cut.revision?'no_cut':seen?'checked':'planned_only_not_played',checked,...(edits.length&&cut.revision>last?{changed_outside_record:{from:last+1,to:cut.revision,note:'Usually the creator by hand. Keep it.'}}:{})},
  ...(role?{}:{summary:clip(summary,400)}),
  next,open,decisions,rejected,creator:[...said.slice(0,2),...reactions],alternatives,
  planned_beats:beats.slice(0,4).map(b=>({id:b.id,situation:clip(b.situation,120)})),earlier_proposals:before.slice(0,2).map(({text,...p})=>({...p,text:clip(text,140)})),
  ...(role?{}:{roles:Object.fromEntries([...new Set(lines.map(l=>l.t.role))].map(r=>[r,lines.filter(l=>l.t.role===r).length]))}),
  more:'work_trace with role or trace_ids opens entries. skills_resolve with role gives that craft\'s record.'};
 for(const k of Object.keys(out))if(out[k]===''||Array.isArray(out[k])&&!out[k].length)delete out[k];
 // Least useful goes first. The idea, the state of the cut, the next step and one of each stay.
 const size=()=>JSON.stringify(out).length;
 const lists=['earlier_proposals','planned_beats','alternatives','rejected','creator','decisions','open','next'];
 let cutShort=false;
 for(const least of [1,0])for(const k of lists)while(size()>budget&&(out[k]?.length??0)>(['decisions','open','next'].includes(k)?Math.max(1,least*3):least)){out[k].pop();cutShort=true}
 for(const k of lists)if(out[k]&&!out[k].length)delete out[k];
 if(size()>budget&&idea.latest_proposal){idea.latest_proposal.text=clip(idea.latest_proposal.text,240);cutShort=true}
 if(size()>budget)delete out.summary;
 while(size()>budget&&lists.some(k=>out[k]?.length>1)){const k=lists.find(k=>out[k]?.length>1);out[k].pop();cutShort=true}
 return cutShort?{...out,shortened:true}:out;
}
