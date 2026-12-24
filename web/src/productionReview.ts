import {adoptable,coversScenes,effectivePhase,reviewPhase} from '../review-state.mjs'
export type SceneBrief={id:string;seconds:number;intent:string}
export type Brief={title:string;goal:string;scenes:SceneBrief[]}
export type Finding={issue?:string;id:string;role?:ReviewRole;at:number;note:string;verdict:'pass'|'revise'|'hold'}
export type Evidence=Record<'title_promise'|'scene_continuity'|'reading_and_placement'|'exit_and_reaction',string>
type Print={timelineRevision?:number;output?:import('./outputSettings').OutputSettings;name:string;hash:string;seconds:number;edit:string}
export type Phase='draft'|'review'|'approved'|'screening'|'revise'|'verified'|'complete'
type Log={adopt?:string[];evidence?:Evidence;phase:Phase;version:number;date:string;note:string;plan?:Brief;print?:Print;findings?:Finding[]}
export type Book={phase:Phase;version:number;plan:Brief;log:Log[];print?:Print}
type Action={type:'submit';plan:Brief;note:string}|{type:'approve'|'return';note:string}|{type:'finish';note:string;adopt?:string[]}|{type:'attach';print:Print}|{type:'review';findings:Finding[];note:string;evidence?:Evidence}
export const begin=(plan:Brief):Book=>({phase:'draft',version:0,plan,log:[]})
export const canProduce=(b:Book)=>b.version>0
export function advance(b:Book,a:Action):Book{
 const ensure=(valid:unknown)=>{if(!valid)throw Error('invalid review transition')}
 const record=(phase:Phase,note:string,extra:Partial<Log>={}):Book=>{
  ensure(note.trim()&&note.length<=4000)
  const version=b.version+Number(phase==='review')
  return {phase,version,plan:extra.plan??b.plan,print:phase==='review'||phase==='draft'?undefined:extra.print??b.print,
    log:[...b.log,{phase,version,date:new Date().toISOString(),note,...extra}]}
 }
 switch(a.type){
 case 'submit':{
  const {title,goal,scenes}=a.plan
  ensure(title.trim()&&goal.trim()&&scenes.length>0&&scenes.length<=200&&new Set(scenes.map(x=>x.id)).size===scenes.length)
  ensure(scenes.every(s=>s.id.trim()&&s.intent.trim()&&Number.isFinite(s.seconds)&&s.seconds>0))
  return record('review',a.note,{plan:structuredClone(a.plan)})
 }
 case 'approve':ensure(b.phase==='review');return record('approved',a.note)
 case 'return':ensure(b.version>0);return record('draft',a.note)
 case 'attach':{
  const p=a.print
  ensure(canProduce(b)&&p.name.trim()&&p.edit&&/^[0-9a-f]{64}$/.test(p.hash)&&Number.isFinite(p.seconds)&&p.seconds>0)
  ensure(b.phase!=='revise'||p.hash!==b.print?.hash)
  ensure(!b.log.some(x=>x.print?.hash===p.hash&&x.print.edit!==p.edit))
  return record('screening',p.name,{print:{...p}})
 }
 case 'review':{
  ensure(effectivePhase(b)==='screening'&&b.print)
  const list=a.findings
  if((b.print?.timelineRevision||a.evidence)&&list.some(f=>f.verdict==='pass')){
   ensure(a.evidence&&(['title_promise','scene_continuity','reading_and_placement','exit_and_reaction'] as const).every(k=>a.evidence?.[k]?.trim()&&a.evidence[k].length<=1000))
  }
  ensure(coversScenes(b.plan.scenes,list))
  ensure(list.every(f=>(f.role===undefined||Object.hasOwn(reviewRoles,f.role))&&Number.isFinite(f.at)&&f.at>=0&&f.at<b.print!.seconds&&f.note.trim()&&['pass','revise','hold'].includes(f.verdict)))
  return record(reviewPhase(b,b.print,list,a.evidence),a.note,{findings:structuredClone(list),...(a.evidence?{evidence:structuredClone(a.evidence)}:{})})
 }
 case 'finish':{
  ensure(effectivePhase(b)==='verified')
  const ready=adoptable(b),adopt=a.adopt??[]
  ensure(adopt.every(k=>ready.has(k)))
  return record('complete',a.note,adopt.length?{adopt:[...new Set(adopt)]}:{})
 }
 }
}
export async function editDigest(edit:string){
 const data=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(edit))
 return Array.from(new Uint8Array(data),v=>v.toString(16).padStart(2,'0')).join('')
}

export const reviewRoles={
 direction:['연출','Direction'],cut:['편집','Editing'],text:['자막·구도','Captions & framing'],sound:['음향','Sound'],
} as const
export type ReviewRole=keyof typeof reviewRoles
export const reviewChecks={
 direction:['지금 봐야 할 표정이나 대사가 충분히 남았나?','Does the key line or reaction have room to land?'],
 cut:['컷 앞뒤의 호흡과 시선이 자연스럽게 이어지나?','Do pauses and eyelines work across the cut?'],
 text:['중요한 말이 먼저 읽히고 필요한 표정이 보이나?','Can you read the key phrase and still see the reaction that matters?'],
 sound:['대사가 묻히거나 치찰음·피크·싱크 변화가 들리나?','Is speech masked, harsh, clipped or out of sync?'],
} as const

// Only a current screening can seed a draft. Never forward file names, paths or the whole log.
export function revisionDraft(b:Book,edit:string,id:string,ko:boolean,index?:number){
 const review=b.log.at(-1)
 if(!b.print||b.print.edit!==edit||!review||review.version!==b.version||!['revise','screening'].includes(b.phase)||review.phase!==b.phase)return ''
 const f=review.findings?.find((r,i)=>r.id===id&&r.verdict!=='pass'&&(index===undefined||i===index))
 const scene=b.plan.scenes.findIndex(s=>s.id===id)
 if(!f||scene<0)return ''
 const role=f.role&&Object.hasOwn(reviewRoles,f.role)?f.role:'direction'
 const text=ko?'시사 메모 기반 제안만 해줘. 직접 봤다고 가정하지 말고, 통과한 장면은 유지해.':'Use only the screening notes. Do not imply you saw the video. Keep approved scenes unchanged.'
 const task=f.verdict==='hold'
  ?(ko?'보류: 필요한 확인 질문만 해줘.':'Hold: ask only for the missing evidence.')
  :(ko?'수정: 장면 의도에 맞는 최소 수정안 A와 대안 B, 각각의 재시사 기준을 제안해줘. 적용하지 마.':'Revise: propose a minimal fix A and alternative B with re-screening checks. Do not apply.')
 return [text,'v'+b.version+' · #'+(scene+1)+' · '+f.at.toFixed(3)+'s · '+reviewRoles[role][ko?0:1],
  (ko?'의도: ':'Intent: ')+b.plan.scenes[scene].intent.slice(0,240),
  (ko?'관찰: ':'Observation: ')+f.note.slice(0,600),task].join('\n')
}

// Bind feedback to its actual print. A re-cut may change timing, so the old
// time is a reference, never an automatic seek on the new video.
export function previousFixes(b:Book){
 const fixes=new Map<string,Finding>()
 if(b.phase!=='screening'||!b.print)return fixes
 let prior:Finding[]|undefined
 for(let i=b.log.length-1;i>=0;i--){
  const item=b.log[i]
  if(item.version!==b.version)break
  if(item.findings&&!prior)prior=item.findings
  if(item.print){
   if(item.print.hash!==b.print.hash&&prior){
    for(const f of prior)if(f.verdict!=='pass')fixes.set(f.id,f)
    break
   }
   prior=undefined
  }
 }
 return fixes
}
