export type SceneBrief={id:string;seconds:number;intent:string}
export type Brief={title:string;goal:string;scenes:SceneBrief[]}
export type Finding={id:string;at:number;note:string;verdict:'pass'|'revise'|'hold'}
type Print={name:string;hash:string;seconds:number;edit:string}
export type Phase='draft'|'review'|'approved'|'screening'|'revise'|'verified'|'complete'
type Log={phase:Phase;version:number;date:string;note:string;plan?:Brief;print?:Print;findings?:Finding[]}
export type Book={phase:Phase;version:number;plan:Brief;log:Log[];print?:Print}
type Action={type:'submit';plan:Brief;note:string}|{type:'approve'|'return'|'finish';note:string}|{type:'attach';print:Print}|{type:'review';findings:Finding[];note:string}
export const begin=(plan:Brief):Book=>({phase:'draft',version:0,plan,log:[]})
export const canProduce=(b:Book)=>['approved','screening','revise','verified','complete'].includes(b.phase)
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
  ensure(b.phase==='screening'&&b.print)
  const list=a.findings
  ensure(list.length===b.plan.scenes.length&&b.plan.scenes.every(s=>list.some(f=>f.id===s.id)))
  ensure(list.every(f=>Number.isFinite(f.at)&&f.at>=0&&f.at<b.print!.seconds&&f.note.trim()&&['pass','revise','hold'].includes(f.verdict)))
  return record(list.every(f=>f.verdict==='pass')?'verified':list.some(f=>f.verdict==='revise')?'revise':'screening',a.note,{findings:structuredClone(list)})
 }
 case 'finish':ensure(b.phase==='verified');return record('complete',a.note)
 }
}
export async function editDigest(edit:string){
 const data=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(edit))
 return Array.from(new Uint8Array(data),v=>v.toString(16).padStart(2,'0')).join('')
}
