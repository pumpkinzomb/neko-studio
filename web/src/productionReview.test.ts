import {it,expect} from 'vitest'
import {begin,advance,canProduce,revisionDraft,previousFixes} from './productionReview'
const plan={title:'A',goal:'B',scenes:[{id:'a',seconds:5,intent:'opening'}]}
const submitted=advance(begin(plan),{type:'submit',plan,note:'PD'})
const approved=advance(submitted,{type:'approve',note:'yes'})
const print={name:'a.mp4',hash:'a'.repeat(64),seconds:6,edit:'cut'}
const screening=advance(approved,{type:'attach',print})
const finding={id:'a',at:2,note:'OK',verdict:'pass' as const}
it('allows screening without a separate approval, including reopened plans',()=>{
 expect(canProduce(submitted)).toBe(true)
 expect(advance(submitted,{type:'attach',print}).phase).toBe('screening')
 const draft=advance(approved,{type:'return',note:'rewrite'})
 expect(canProduce(draft)).toBe(true)
 expect(advance(draft,{type:'submit',plan,note:'new'}).version).toBe(2)
})
it('keeps a missed role open and lets the same screening resolve it without another edit',()=>{
 const rejected=advance(screening,{type:'review',note:'cut',findings:[{...finding,role:'cut',verdict:'revise'}]})
 const revised=advance(rejected,{type:'attach',print:{...print,hash:'b'.repeat(64),edit:'second'}})
 const partial=advance(revised,{type:'review',note:'other',findings:[finding]})
 expect(partial.phase).toBe('screening')
 expect(()=>advance({...partial,phase:'verified'},{type:'finish',note:'stale'})).toThrow()
 const fixed=advance(partial,{type:'review',note:'verified cut',findings:[{...finding,role:'cut'}]})
 expect(advance(fixed,{type:'finish',note:'ok'}).phase).toBe('complete')
})
it('requires every scene and a valid screening time',()=>{
 for(const findings of [[],[{...finding,at:6}],[{...finding,id:'b'}]])expect(()=>advance(screening,{type:'review',findings,note:'check'})).toThrow()
 const verified=advance(screening,{type:'review',findings:[finding],note:'check'})
 expect(advance(verified,{type:'finish',note:'done'}).phase).toBe('complete')
})
it('cannot sign off a hold, reuse a rejected print or relabel it',()=>{
 for(const verdict of ['hold','revise'] as const){
 const next=advance(screening,{type:'review',findings:[{...finding,verdict}],note:'wait'})
 expect(()=>advance(next,{type:'finish',note:'done'})).toThrow()
 expect(()=>advance(next,{type:'attach',print:{...print,edit:'other'}})).toThrow()
 if(verdict==='revise')expect(()=>advance(next,{type:'attach',print})).toThrow()
 }
})

it('routes a current revision to PD without sharing file details or reviving stale checks',()=>{
 const findings=[{...finding,verdict:'revise' as const,role:'sound' as const,note:'harsh consonants'}]
 const b=advance(screening,{type:'review',findings,note:'fix'})
 const prompt=revisionDraft(b,'cut','a',false)
 for(const fragment of ['Sound','harsh consonants','2.000s','alternative B','opening'])expect(prompt).toContain(fragment)
 expect(prompt).not.toContain(print.name)
 expect(revisionDraft(b,'other','a',false)).toBe('')
 const next=advance(b,{type:'attach',print:{...print,hash:'b'.repeat(64)}})
 expect(revisionDraft(next,'cut','a',false)).toBe('')
 expect(previousFixes(next).get('a')?.note).toBe('harsh consonants')
 expect(previousFixes(screening).size).toBe(0)
 expect(previousFixes({...next,version:2}).size).toBe(0)
})
it('separates missing evidence from fixes and ignores passes',()=>{
 for(const verdict of ['pass','hold'] as const){
  const b=advance(screening,{type:'review',findings:[{...finding,verdict}],note:'look'})
  const draft=revisionDraft(b,'cut','a',true)
  if(verdict==='pass')expect(draft).toBe('')
  else {expect(draft).toContain('확인 질문');expect(draft).not.toContain('수정안 A')}
 }
})
it('keeps a needed change open when the same film comes back under a new plan or after a return to draft',()=>{
 const rejected=advance(screening,{type:'review',note:'cut',findings:[{...finding,role:'cut',verdict:'revise'}]})
 const replanned=advance(rejected,{type:'submit',plan:{...plan,scenes:[{...plan.scenes[0],id:'other'}]},note:'new plan'})
 const returned=advance(rejected,{type:'return',note:'rethink'})
 for(const [book,id] of [[replanned,'other'],[returned,'a']] as const){
  const same=advance(advance(book,{type:'attach',print}),{type:'review',note:'fine now',findings:[{...finding,id}]})
  expect(same.phase).toBe('screening')
  expect(()=>advance(same,{type:'finish',note:'done'})).toThrow()
  // Another cut is judged on its own.
  const next=advance(advance(book,{type:'attach',print:{...print,hash:'b'.repeat(64),edit:'second'}}),{type:'review',note:'ok',findings:[{...finding,id}]})
  expect(next.phase).toBe('verified')
 }
})
it('brings a finding back with the cut it was made on, also after another cut passed',()=>{
 const seen=(b:ReturnType<typeof begin>,id='a')=>advance(b,{type:'review',note:'ok',findings:[{...finding,id,role:'cut'}]})
 const rejected=advance(screening,{type:'review',note:'cut',findings:[{...finding,role:'cut',verdict:'revise'}]}),other={...print,hash:'b'.repeat(64),edit:'second'}
 const fixed=seen(advance(rejected,{type:'attach',print:other}))
 expect(fixed.phase).toBe('verified')
 expect(seen(advance(fixed,{type:'attach',print})).phase).toBe('screening')
 // The change made after that settles it again.
 expect(seen(advance(seen(advance(fixed,{type:'attach',print})),{type:'attach',print:other})).phase).toBe('verified')
})
