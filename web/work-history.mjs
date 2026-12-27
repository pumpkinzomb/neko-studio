// Revision metadata is the durable event stream. Never copy a cut, chat or a
// creator's private notes into another project when reusing a sequence.
export function videoType(value){
  if(typeof value!=='string'||/[\x00-\x1f\x7f]/.test(value))return '';
  const name=value.normalize('NFKC').trim().replace(/\s+/g,' ');
  if(!name||name.length>40||!/[\p{L}\p{N}]/u.test(name)||/^(?:기타|미분류|없음|other|unknown|unclassified|none|null|undefined|n\/a|constructor|prototype|__proto__)$/i.test(name))return '';
  return name;
}
const scopes=['workflow','design','source','benchmark','timeline','alternative','review'];
const tieOrder=['workflow','request','plan','benchmark','source','design','timeline','alternative','review','decision','rollback','withdrawn','rejected','note'];
const fail=(message,statusCode=400)=>{throw Object.assign(Error(message),{statusCode})};
const clean=x=>typeof x==='string'?x.trim().slice(0,600):'';
const alternatives=t=>Array.isArray(t?.rejected)?t.rejected.slice(0,5).map(r=>[clean(r?.option),clean(r?.why)].filter(Boolean).join(' · ')):[];
export async function profile(stores,id,fallback=''){
  const {revision,data}=await stores.edits('workflow').read(id);
  return {revision,type:data.type||fallback,from:data.from,...(data.transition?{transition:data.transition}:{}),steps:data.steps??[]};
}
function isDecisionMessage(m){
  return ['note','assistant'].includes(m.role)&&
    (m.meta?.stage==='proposal'||['proposal','decision','withdrawn','rejected'].includes(m.meta?.kind));
}

// An assigned format or an inherited plan is not evidence of work on this project.
async function hasWork(stores,id){
  for(const scope of ['timeline',...scopes.filter(s=>s!=='workflow'&&s!=='timeline')]){
    if(await stores.edits(scope).version(id))return true;
  }
  const messages=stores.conversations?.();
  if(!messages)return false;
  let cursor=0;
  for(;;){
    const page=await messages.range(id,cursor,100);
    if(page.some(isDecisionMessage))return true;
    if(page.length<100||page.at(-1).id<=cursor)return false;
    cursor=page.at(-1).id;
  }
}

export async function catalog(stores,sessions){
  const projects=[],types=new Set();
  // Only this account's visible sessions contribute names. Keep a custom
  // type available for creation even before its first project has work.
  for(const s of sessions){
    const {type,revision,from}=await profile(stores,s.sessionId,s.videoType);
    if(type)types.add(type);
    if(await hasWork(stores,s.sessionId))
      projects.push({id:s.sessionId,name:s.projectName,updated:s.updatedAt,type,revision,from});
  }
  projects.sort((a,b)=>String(b.updated).localeCompare(String(a.updated)));
  return {projects,types:[...types]};
}
// Project one event per saved change. A reply and a ledger row are evidence
// for a change, never independent changes. Never link by text or proximity.
export async function history(stores,id){
  const events=[],messages=new Map(),byMessage=new Map(),cuts=new Map(),byId=new Map();
  const conversation=stores.conversations?.();
  if(conversation){
    let cursor=0;
    for(;;){
      const page=await conversation.range(id,cursor,100);
      for(const m of page)messages.set(m.id,m);
      if(page.length<100||page.at(-1).id<=cursor)break;
      cursor=page.at(-1).id;
    }
  }
  function add(e){
    events.push(e);byId.set(e.id,e);
    return e;
  }
  function attach(e,d={}){
    if(d.planning)e.research=d.planning;
    if(d.review){e.review=d.review;e.why=clean(d.review.reason)}
    const request=messages.get(d.requestId);
    if(request?.role==='user'){
      e.requestId=request.id;
      e.request=clean(request.text);
    }else if(d.request&&!e.request)e.reportedRequest=clean(d.request);
    const prior=messages.get(d.proposalId);
    if(prior&&(prior.meta?.kind==='proposal'||prior.meta?.stage==='proposal'))e.proposal='msg-'+prior.id;
    for(const key of ['actor','why','next','tool','operation'])if(d[key]&&!e[key])e[key]=clean(d[key]);
    if(d.rejected?.length&&!e.rejected?.length)e.rejected=alternatives(d);
    if(Number.isSafeInteger(d.restoredFrom)&&d.restoredFrom>0&&d.restoredFrom<e.revision){
      e.stage='rollback';e.restoredFrom=d.restoredFrom;
    }
    if(d.base>0&&d.base<e.revision-1)e.base=d.base;
  }
  for(const stage of scopes){
    const db=stores.edits(stage);
    let before=null;
    for(;;){
      const page=await db.list(id,{before,limit:100,evidence:true});
      for(const r of page){
        const e=add({id:stage+'-'+r.revision,stage,at:r.createdAt,revision:r.revision,text:clean(r.heading),clips:r.clips});
        if(stage==='timeline'){
          cuts.set(r.revision,e);
          e.before=r.revision-1;
        }
        attach(e,r.decision);
      }
      if(page.length<100)break;
      before=page.at(-1).revision;
    }
  }
  for(const m of messages.values()){
    const meta=m.meta??{},kind=meta.kind;
    // A creator marking a beat and its matching sheet save form one decision.
    if(m.role==='user'&&meta.sheet?.revision){
      const sheet=byId.get('design-'+meta.sheet.revision);
      if(sheet){
        sheet.requestId=m.id;sheet.request=clean(m.text);sheet.actor=m.author;
        sheet.operation=meta.sheet.what;sheet.beat=meta.sheet.beat;
      }
      continue;
    }
    const linked=cuts.get(meta.revisionAfter);
    if(!isDecisionMessage(m)&&!(linked&&(m.role==='assistant'||m.role==='note'&&kind==='restore')))continue;
    let e;
    if(linked&&(m.role==='assistant'||kind==='restore')){
      e=linked;
      if(kind==='restore')attach(e,{restoredFrom:meta.restoredFrom});
      if(m.role==='assistant')e.reportId=m.id;
    }else if(kind==='proposal'||meta.stage==='proposal'){
      e=meta.sheet&&byId.get('design-'+meta.sheet);
      if(e){byId.delete(e.id);e.id='msg-'+m.id;byId.set(e.id,e);e.stage='plan'}
      else e=add({id:'msg-'+m.id,at:m.createdAt,stage:'plan'});
      e.baseRevision=meta.baseRevision;
      e.text=clean(m.text);
    }else if(['decision','withdrawn','rejected'].includes(kind)){
      e=add({id:'msg-'+m.id,at:m.createdAt,stage:kind,text:clean(m.text)});
    }else continue;
    if(meta.research)e.research=meta.research;
    e.messageId=m.id;
    byMessage.set(m.id,e);
    attach(e,{actor:m.author,...meta.workflow});
  }
  const traces=await stores.pdMemory?.().ledger(id,{limit:200})??[];
  for(const t of traces){
    if(t.tool==='consult')continue;
    const e=byMessage.get(t.message_id)??cuts.get(t.revision_after);
    if(!e)continue;
    attach(e,{actor:t.role||t.source,why:t.why,next:t.next,tool:t.tool,rejected:t.rejected,request:t.request});
    if(t.outcome)e.outcome=t.outcome;
  }
  const {data:review}=await stores.edits('review').read(id);
  for(const cut of review.cuts??[]){
    const parent=byId.get(cut.at?.scope+'-'+cut.at?.revision);
    if(parent)(parent.cuts??=[]).push(clean(cut.label));
  }
  // Keep exact revision order on ties. Never infer consent from a later save.
  events.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)||
    (a.before!=null&&b.before!=null?a.revision-b.revision:0)||
    (a.messageId&&b.messageId?a.messageId-b.messageId:0)||
    tieOrder.indexOf(a.stage)-tieOrder.indexOf(b.stage)||(a.revision??0)-(b.revision??0));
  for(const e of events){
    if(e.proposal){
      const proposal=byId.get(e.proposal);
      if(proposal&&proposal!==e)(proposal.followups??=[]).push(e.id);
      else delete e.proposal;
    }
    if(e.restoredFrom){
      for(let i=e.restoredFrom+1;i<e.revision;i++){
        const prior=cuts.get(i);
        if(prior&&!prior.revertedBy)prior.revertedBy=e.id;
      }
    }
    if(e.before!=null&&e.clips!=null){
      const count=cuts.get(e.before)?.clips;
      if(count!=null)e.delta=e.clips-count;
    }
  }
  for(const e of events){
    if(e.stage!=='plan'||!e.followups)continue;
    const changes=e.followups.map(key=>byId.get(key));
    const last=changes.at(-1);
    if(['withdrawn','rejected'].includes(last.stage))e.disposition=last.stage;
    else if(last.stage==='plan')e.disposition='revised';
    else if(last.revertedBy)e.disposition='reverted';
  }
  return events;
}

// A brief contains decisions and consequences only. Full source evidence
// stays in the original project and can be opened with work_trace.
export function decisionBrief(events,limit=6){
  return events.filter(e=>e.proposal||e.why||e.revertedBy||['plan','decision','withdrawn','rejected','rollback'].includes(e.stage))
    .slice(-limit).map(e=>({id:e.id,stage:e.stage,proposal:e.proposal,disposition:e.disposition,change:e.text?.slice(0,160)||e.operation,
      reason:e.why!==e.text?e.why?.slice(0,160):undefined,before:e.before,revision:e.revision,restoredFrom:e.restoredFrom,revertedBy:e.revertedBy,
      alternatives:e.rejected?.slice(0,2).map(s=>s.slice(0,100)),next:e.next?.slice(0,100)}));
}
export function sequence(events){
  const steps=[];
  for(const e of events){
    if(e.revertedBy||e.disposition||['workflow','note','request','rollback','withdrawn','rejected'].includes(e.stage)||steps.at(-1)===e.stage)continue;
    steps.push(e.stage);
  }
  return steps;
}
// Resolve by ID on every read. Never copy a creator's words into another project.
export async function transitionEvidence(stores,sessions,ref){
  if(!ref||!sessions.some(s=>s.sessionId===ref.source))return;
  if((await stores.pdMemory?.().read(ref.source))?.paused)return;
  const events=await history(stores,ref.source);
  const e=events.find(x=>x.messageId===ref.decision);
  if(!e||!['decision','withdrawn','rejected'].includes(e.stage)||!(e.request||e.reportedRequest)||!e.why||!e.next)return;
  return {source:ref.source,decision:e.messageId,creator:e.request,reported:e.reportedRequest,
    reason:e.why,next:e.next,proposal:e.proposal,change:e.text};
}

export async function prepare(stores,sessions,type,from){
  type=videoType(type);
  if(!type)fail('영상 유형을 선택하거나 새 유형을 입력해 줘. / Video type required.');
  if(!from)return {type,steps:[],heading:type};
  const source=sessions.find(s=>s.sessionId===from);
  if(!source)fail('Project unavailable',404);
  if((await profile(stores,from,source.videoType)).type!==type)fail('Project type changed',409);
  const steps=sequence(await history(stores,from));
  if(!steps.length)fail('No recorded steps',409);
  return {type,from,steps,heading:type+' · '+source.projectName};
}
export async function classify(stores,id,type,revision){
  type=videoType(type);
  if(!type)fail('영상 유형을 선택하거나 새 유형을 입력해 줘. / Video type required.');
  const current=await profile(stores,id);
  if(current.revision!==revision)fail('Refresh history',409);
  await stores.edits('workflow').save(id,revision,{type,heading:type,steps:current.steps,from:current.from,transition:current.transition});
  return profile(stores,id);
}

// A failed metadata save must never cause the caller to create the project twice.
export async function initialize(stores,id,draft){
  if(!draft)return {};
  try{
    await stores.edits('workflow').save(id,0,draft);
    return {workflow:{type:draft.type,steps:draft.steps}};
  }catch{return {workflowWarning:true}}
}
