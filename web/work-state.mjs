import {exposureWindows} from './editorial-review.mjs';
// Where the work on a cut stands and what would help next. One shape for every stage and every client,
// read from what the work already left behind: nothing is ticked off, nothing is asked for, and no tool
// looks at this before it runs. An agent that goes its own way gets the same facts in the same words again.
import {isDeepStrictEqual as same} from 'node:util';
import {arrangeTimeline} from './timeline.mjs';
import {captionFacts,flaggedCues,minus,shownClip,unheard} from './caption-state.mjs';
import {bound} from './review-state.mjs';
import {beatsOutside,openAsks,questionLines} from './scene-design.mjs';

const clock=ms=>{const s=Math.max(0,Math.round(ms/1000));return (s>=3600?Math.floor(s/3600)+':'+String(Math.floor(s%3600/60)).padStart(2,'0'):Math.floor(s/60))+':'+String(s%60).padStart(2,'0')};
const short=(x,n)=>{const t=String(x??'').replace(/\s+/g,' ').trim();return t.length>n?t.slice(0,n-1)+'…':t};
const count=(n,one,many=one+'s')=>n+' '+(n===1?one:many);
const join=spans=>{const out=[];for(const [a,b] of spans){const last=out.at(-1);if(last&&a<=last[1])last[1]=Math.max(last[1],b);else out.push([a,b])}return out};
const ranges=(spans,n=3)=>join(spans).slice(0,n).map(([a,b])=>clock(a)+'-'+clock(b)).join(', ')+(join(spans).length>n?' and '+(join(spans).length-n)+' more':'');

// ---------------------------------------------------------------- planning

/** What has been said about this video, wherever it was said, and whether the cut still fits it. */
export function intentState({revision,data,book,production,design,design_revision,messages=[],rejected=[],media=x=>x}){
 const proposal=[...messages].reverse().find(m=>m.meta?.stage==='proposal'),plan=book?.plan;
 // A screening attached without a plan gets a stand-in one. That is not something anybody intended.
 const stated=plan&&!(plan.scenes?.length===1&&plan.scenes[0].id==='full')?plan:null;
 const goal=stated?.goal||production?.idea||production?.synopsis||design?.promise||design?.purpose||'';
 const scenes=stated?.scenes??production?.scenes??design?.beats??[];
 const planned=stated?Math.round(stated.scenes.reduce((n,s)=>n+s.seconds,0)*1000):production?.targetSeconds?production.targetSeconds*1000:design?.runtime_s?design.runtime_s*1000:0;
 const left=design?.avoid||design?.left_out?.length||production?.avoid||rejected.length;
 if(!goal&&!scenes.length&&!proposal)return {stage:'intent',state:'none',detail:'nothing written down yet about the viewer question, beat order, runtime or what is left out'};
 // A proposal is prose; it may well name all of these, so only what the structured plans lack is listed.
 const missing=proposal?[]:[!goal&&'viewer question',!scenes.length&&'beat order',!planned&&'target runtime',!left&&'what is left out'].filter(Boolean);
 const detail=[short(goal||proposal?.text,100)],total=revision?arrangeTimeline(data.clips).total:0;
 if(planned&&total)detail.push('planned '+clock(planned)+', the cut runs '+clock(total));
 const names=new Set((data?.markers??[]).map(m=>m.label.trim().toLowerCase()).filter(Boolean));
 const beats=scenes.map(s=>s.title||s.id).filter(Boolean),found=beats.filter(b=>names.has(String(b).toLowerCase()));
 // Only when markers use the names of the plan can a missing one mean anything. A design says itself where its beats lie.
 const sheet=design?.beats?.length?design:null,lost=found.length&&!sheet?beats.filter(b=>!found.includes(b)):[];
 if(lost.length)detail.push('planned beats without a marker: '+lost.slice(0,4).map(b=>short(b,40)).join(', '));
 const drifted=planned&&total&&Math.abs(planned-total)>Math.max(15_000,planned*.25)||lost.length>0;
 if(missing.length)detail.push('not stated: '+missing.join(', '));
 if(sheet)detail.push(...sheetLine(sheet,design_revision,revision?data.clips:[],media));
 if(proposal&&revision>proposal.meta.baseRevision)detail.push('proposed at r'+proposal.meta.baseRevision+', the cut is at r'+revision);
 return {stage:'intent',state:drifted?'stale':missing.length?'partial':'done',detail:detail.filter(Boolean).join(' · ')};
}
const POLICY={every_line:'every line',where_needed:'only where needed',none:'none'};
/** The idea sheet beside the cut, in numbers. It never decides the state of the stage or what comes next. */
function sheetLine(design,at,clips,media){
 const out=clips.length?beatsOutside(design,clips,media).length:0,open=openAsks(design).length,policy=POLICY[design.captions?.policy];
 const cues=clips.reduce((n,c)=>n+(c.cues?.length??0),0);
 return ['sheet'+(at?' r'+at:'')+' · '+count(design.beats.length,'beat')+(out?', '+out+' not in the cut':''),
  policy&&'captions: '+policy+(clips.length?', the cut has '+cues:''),open&&count(open,'question')+' open'].filter(Boolean);
}
/** The same start as a sheet, from what somebody saw in the footage. null when nobody noted a picture or sound yet. */
export function draftSheet({observations=[]}){
 const seen=observations.filter(o=>o.kind==='observation'&&o.channel!=='speech');
 if(!seen.length)return null;
 const order=[...new Set(seen.map(o=>o.source_id))];
 seen.sort((a,b)=>order.indexOf(a.source_id)-order.indexOf(b.source_id)||a.start_ms-b.start_ms);
 // Spread over the footage, so that the end of a long one is in it too.
 const rows=8,step=Math.max(1,seen.length/rows),picked=new Set(Array.from({length:Math.min(rows,seen.length)},(_,i)=>seen[Math.floor(i*step)]));
 const place=({source_id,start_ms,end_ms})=>({source_id,start_ms,end_ms}),out=seen.filter(o=>!picked.has(o)).slice(0,3);
 return {starting_point:'footage',promise:'…',beats:[...picked].map((o,i)=>({id:'b'+(i+1),state:'observed',situation:short(o.text,120),source:{...place(o),evidence:o.evidence},viewer:'…'})),
  ...(out.length?{left_out:out.map(o=>({what:short(o.text,80),why:'…',source:place(o)}))}:{})};
}
/** A first wording from what is on record, for whoever wants to start from it. Facts only; the idea stays open. */
export function draftIntent({revision,data,observations=[],media=x=>x}){
 const lines=['Viewer question: …'];
 if(revision){
  const {total}=arrangeTimeline(data.clips),marks=(data.markers??[]).filter(m=>m.label).sort((a,b)=>a.at-b.at);
  // Never the captions: this text is meant to be sent, and what people say in the film is not an idea about it.
  const beats=marks.length?marks.map(m=>clock(m.at)+' '+short(m.label,40)):[];
  const step=Math.max(1,Math.ceil(beats.length/6));
  lines.push('Beats in the cut now: '+(beats.filter((_,i)=>i%step===0).slice(0,6).join(' → ')||'…'),'Runtime now '+clock(total));
 }
 const used=o=>(data?.clips??[]).some(c=>media(c.path)===o.source_id&&c.startMs<o.end_ms&&c.startMs+Math.round(c.durationMs*(c.rate??1))>o.start_ms);
 const seen=observations.filter(o=>o.kind==='observation'&&o.channel!=='speech'),out=seen.filter(o=>!used(o));
 if(!revision&&seen.length)lines.push('Seen in the footage: '+seen.slice(0,5).map(o=>clock(o.start_ms)+' '+short(o.text,50)).join(' → '));
 lines.push('Left out: '+(revision&&out.length?out.slice(0,3).map(o=>short(o.text,50)).join('; ')+' (why?)':'…'));
 return lines.join('\n');
}

// ---------------------------------------------------------------- looking and listening

/**
 * What of the current cut somebody played, saw in sampled frames, or only read as data. A look at an
 * earlier revision counts for the clips that are still the same and still follow the same clip.
 * looks: [{revision, how:'watched'|'sampled', windows?:[[from,to]], data}], data being that revision's cut.
 */
export function reviewCoverage(data,looks){
 const {starts}=arrangeTimeline(data.clips),how=data.clips.map(()=>undefined),before=data.clips.map(()=>false);
 for(const look of looks){
  const old=look.data;
  if(!old?.clips)continue;
  const at=arrangeTimeline(old.clips).starts,then=new Map(old.clips.map((c,i)=>[c.id,{clip:shownClip(c),left:old.clips[i-1]?.id,from:at[i],to:at[i]+c.durationMs}]));
  data.clips.forEach((c,i)=>{
   const p=then.get(c.id);
   if(!p)return;
   if(look.windows){
    const covered=look.windows.reduce((n,[a,b])=>n+Math.max(0,Math.min(b,p.to)-Math.max(a,p.from)),0);
    if(covered<(p.to-p.from)*.5)return;
   }
   before[i]=true;
   if(!same(p.clip,shownClip(c))||p.left!==data.clips[i-1]?.id)return;
   if(how[i]!=='watched')how[i]=look.how;
  });
 }
 const spans=want=>data.clips.flatMap((c,i)=>want(i)?[[starts[i],starts[i]+c.durationMs]]:[]);
 const n=k=>how.filter(h=>h===k).length;
 return {clips:data.clips.length,watched:n('watched'),sampled:n('sampled'),unseen:how.filter(h=>!h).length,
  // After a first look only what is new or different is worth another one.
  changed:looks.length?spans(i=>!how[i]):[],unseen_spans:spans(i=>!how[i])};
}
/** Every record that says a render of some revision was looked at, newest first, without the cuts themselves. */
export function looksOf(doc,book){
 const out=[];
 const print=book?.print,seen=(book?.log??[]).some(l=>l.findings&&(l.version===book.version));
 if(bound(print)&&seen)out.push({revision:print.timelineRevision,how:'watched'});
 for(const v of doc?.viewers??[]){
  if(v.basis==='watched')out.push({revision:v.revision,how:'watched'});
  if(v.basis==='sampled_media'&&v.coverage)out.push({revision:v.revision,how:'sampled',windows:invert(v.coverage.uncovered_ms,v.coverage.total_ms)});
 }
 for(const f of doc?.findings??[])if(f.basis==='watched')out.push({revision:f.revision,how:'watched',windows:f.at_ms===undefined?undefined:[[Math.max(0,f.at_ms-5000),f.at_ms+5000]]});
 return out.sort((a,b)=>b.revision-a.revision);
}
function invert(holes=[],end=0){
 const out=[];let at=0;
 for(const [a,b] of [...holes].sort((x,y)=>x[0]-y[0])){if(a>at)out.push([at,a]);at=Math.max(at,b)}
 if(end>at)out.push([at,end]);
 return out;
}

// ---------------------------------------------------------------- all stages

/**
 * Everything is optional input; a stage whose records could not be read is 'unknown', never a fault.
 * small: the request is one adjustment or delegated outright, so no sheet is suggested.
 * cut_id: set when this describes a kept alternative rather than the current cut.
 */
export function workState({project_id,cut_id,revision=0,data,book,doc,production,design,design_revision,small,messages,rejected,observations,listened={},linked,cover,looks=[],exports:files,jobs,before={},media=x=>x}){
 const stages=[],offers={},base={project_id,...(cut_id?{cut_id}:{})},add=(stage,state,detail)=>stages.push({stage,state,detail});
 const clips=revision?data?.clips??[]:[];
 // ---- footage
 const sources=[...new Set([...(linked??[]),...clips.map(c=>media(c.path))])].filter(id=>!/\.(png|jpe?g|gif|webp|mp3|wav|aac|m4a|ogg|flac)$/i.test(id));
 const noted=new Set((observations??[]).filter(o=>o.kind==='observation').map(o=>o.source_id)),open=sources.filter(s=>!noted.has(s));
 if(!observations)add('source_analysis','unknown','no source notes could be read');
 else if(!sources.length)add('source_analysis','none','no footage linked');
 else add('source_analysis',!open.length?'done':noted.size?'partial':'none',(sources.length-open.length)+' of '+count(sources.length,'source')+' with saved observations');
 const local=open.find(s=>s.startsWith('local/'));
 if(local)offers.source_analysis={why:'saved observations let anyone find moments again without scanning',tool:'local_source_scan',arguments:{project_id,contentId:local,mode:'survey',start_ms:0},then:'source_record keeps what you saw'};
 // ---- intent
 const intent=intentState({revision,data,book,production,design,design_revision,messages,rejected,media});
 stages.push(intent);
 const sheet=intent.state==='none'&&!revision&&!small?draftSheet({observations}):null;
 if(sheet)offers.intent={why:'whoever cuts next can see what each moment is for, and what a viewer needs there',tool:'design_save',arguments:{project_id,revision:design_revision??0,design:sheet},then:'the rows are only a start from the notes; change them freely, or tell the idea in words with conversation_append'};
 else if(intent.state==='none')offers.intent={why:'whoever edits or reviews next can hold the cut against an idea',tool:'conversation_append',arguments:{project_id,kind:'proposal',revision,text:draftIntent({revision,data,observations,media})},then:'the text is only a start from the records; reword it freely'};
 // ---- cut
 if(!clips.length)add('cut','none','no timeline saved');
 else add('cut','done','r'+revision+' · '+count(clips.length,'clip')+' · '+clock(arrangeTimeline(clips).total));
 if(clips.length){
  // ---- captions
  // Where the sheet wants fewer captions, what was heard is kept as notes. That footage was listened to as well.
  const policy=['where_needed','none'].includes(design?.captions?.policy)?design.captions.policy:null;
  const notes=policy?(observations??[]).filter(o=>/^h-/.test(o.id)):[],said=new Set(notes.map(o=>o.source_id+'\n'+o.text));
  const f=captionFacts(clips),todo=policy?clips.filter(c=>minus(unheard(c),listened[media(c.path)]??[]).some(([a,b])=>b-a>=120)).length:f.clips_with_sound-f.clips_listened;
  // A caption chosen from the notes is what was heard.
  if(notes.length)f.not_compared_with_audio-=clips.reduce((n,c)=>n+(unheard(c).length?c.cues.filter(q=>said.has(media(c.path)+'\n'+q.text)).length:0),0);
  if(f.not_compared_with_audio<0)f.not_compared_with_audio=0;
  const flagged=flaggedCues(clips).filter(q=>!q.note);
  const bare=f.speech_without_caption;
  const heardClips=f.clips_with_sound-todo;
  add('captions',!f.clips_with_sound||!todo&&!bare?'done':heardClips||f.cues?'partial':'none',
   (f.clips_with_sound?heardClips+' of '+count(f.clips_with_sound,'clip')+' with sound listened to':'no clip has sound')+' · '+count(f.cues,'caption')+(bare?' · '+count(bare,'stretch','stretches')+' of speech without a caption':'')+(notes.length?' · '+count(notes.length,'heard line')+' kept as notes':''));
  if(todo)offers.captions={why:policy?'keeps what is said as notes to choose from; the sheet asks for '+(policy==='none'?'no captions':'captions only where needed')+', so nothing is put up':'puts every spoken line up, doubtful ones marked',tool:'local_captions',arguments:{...base,revision},
   then:'without the Mac tools: timeline_edit caption_pass with words from your own recogniser'};
  // ---- caption review
  const looked=f.needs_check-flagged.length;
  add('caption_review',!f.cues?'none':flagged.length||f.not_compared_with_audio?'partial':'done',!f.cues?'no captions':
   [flagged.length?count(flagged.length,'caption')+' marked as unsure':'no caption marked as unsure',looked&&count(looked,'caption')+' still unsure after a check',f.not_compared_with_audio&&count(f.not_compared_with_audio,'caption')+' not compared with audio'].filter(Boolean).join(' · '));
  if(flagged.length)offers.caption_review={why:'listens to the marked captions again and proposes corrections',tool:'local_screening',arguments:{...base,revision,mode:'dialogue',flagged:true},
   then:'timeline_read captions=needs_check lists them; timeline_edit caption_direct corrects a line or clears its mark with check:null'};
  // ---- screening
  const seen=reviewCoverage(data,looks),all=seen.clips,last=looks[0];
  const parts=[seen.watched&&'reported watched at 1×: '+seen.watched+' of '+count(all,'clip'),seen.sampled&&'seen in sampled frames only: '+count(seen.sampled,'clip'),
   last&&seen.unseen&&'changed or new since the last look (r'+last.revision+'): '+ranges(seen.changed),!last&&'nobody has watched or sampled a render; only the edit data was checked'].filter(Boolean);
  const verdict=book?.phase==='revise'&&book.print?.timelineRevision===revision?' · notes from that screening ask for changes':'';
  add('screening',seen.watched===all?'done':last&&!seen.watched&&!seen.sampled?'stale':last?'partial':'none',parts.join(' · ')+verdict);
  // ---- render and cover
  const file=files?.find(e=>e.linkable),job=jobs?.find(j=>j.status==='done'&&j.revision===revision);
  const older=files?.length||jobs?.some(j=>j.status==='done');
  add('render',file||job||book?.print?.timelineRevision===revision?'done':older?'stale':files||jobs?'none':'unknown',
   file?file.name+' shows this cut':job?'rendered on the creator\'s computer from this cut':book?.print?.timelineRevision===revision?'a render of this cut is attached':older?'finished renders show an earlier or other version':'no render of this cut found');
  if(seen.unseen){
   const [from,to]=join(last?seen.changed:seen.unseen_spans)[0],length=Math.min(300_000,to-from),why=last?'the part that changed since the last look':'the opening decides who stays, and nobody has looked at the picture yet';
   offers.screening=file&&!cut_id?{why,tool:'viewer_packet',arguments:{project_id,name:file.name,start_ms:from,duration_ms:Math.max(1000,length)},then:'edit_review viewer_record or finding_save keeps what was seen'}
    :{why,tool:'local_screening',arguments:{...base,revision,mode:'frames',times_ms:[...new Set(Array.from({length:6},(_,i)=>Math.round(from+length*(i+.5)/6)))]},then:'needs a render of r'+revision+' on this Mac, which the creator exports; edit_review finding_save keeps what was seen'};
   const gap=exposureWindows(data).find(g=>seen.unseen_spans.some(([a,b])=>a<g.endMs&&b>g.startMs));
   if(gap&&!cut_id){
    const offer=offers.screening;
    offer.why='Possible '+gap.exposedMs+' ms base shot at '+gap.startMs+' ms. Check the composite against nearby dialogue before signoff.';
    if(offer.tool==='viewer_packet'){
     offer.arguments.start_ms=Math.max(0,gap.startMs-500);
     offer.arguments.duration_ms=1500;
    }else offer.arguments.times_ms=gap.times_ms;
   }
   if(cut_id)delete offers.screening.arguments.cut_id;
  }
  if(!cut_id&&cover){
   const has=cover.layers?.length,stale=has&&cover.timeline_revision!=null&&cover.timeline_revision!==revision;
   add('thumbnail',!has?'none':stale?'stale':cover.timeline_revision==null?'partial':'done',!has?'no thumbnail':stale?'made for r'+cover.timeline_revision+', the cut is at r'+revision:cover.timeline_revision==null?'not tied to a cut':'made for this cut');
   if(stale)offers.thumbnail={why:'shows whether the moment on the cover is still in the cut',tool:'thumbnail_read',arguments:{project_id},then:'thumbnail_save with timeline_revision '+revision+' records that it still fits'};
  }
 }
 // Where something is still open, whether it was the same at the end of the video before. An addition, never a task.
 for(const s of stages)if(before[s.stage]&&(s.state!=='done'||s.stage==='cut'))s.before=before[s.stage];
 // Planning and looking are the two ends that help most; between them, words a viewer reads.
 const order=clips.length?['captions','caption_review','intent','screening','thumbnail','source_analysis']:['source_analysis','intent'];
 const first=order.find(k=>offers[k]),next=first?{stage:first,...offers[first]}:null;
 const word=s=>s.stage.replace('_',' ')+': '+s.detail;
 return {state:{revision,...(cut_id?{cut_id}:{}),line:stages.filter(s=>['captions','caption_review','intent','screening'].includes(s.stage)).map(word).join('; ')+(next?' — next: '+next.tool:''),stages,next,...(design?.beats?.length?questionLines(design,design_revision):{})},offers};
}
