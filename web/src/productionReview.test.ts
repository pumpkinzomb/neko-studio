import {it,expect} from 'vitest'
import {begin,advance,canProduce} from './productionReview'
const plan={title:'A',goal:'B',scenes:[{id:'a',seconds:5,intent:'opening'}]}
const submitted=advance(begin(plan),{type:'submit',plan,note:'PD'})
const approved=advance(submitted,{type:'approve',note:'yes'})
const print={name:'a.mp4',hash:'a'.repeat(64),seconds:6,edit:'cut'}
const screening=advance(approved,{type:'attach',print})
const finding={id:'a',at:2,note:'OK',verdict:'pass' as const}
it('blocks production before agreement and after reopening',()=>{
 expect(canProduce(submitted)).toBe(false)
 expect(()=>advance(submitted,{type:'attach',print})).toThrow()
 const draft=advance(approved,{type:'return',note:'rewrite'})
 expect(canProduce(draft)).toBe(false)
 expect(advance(draft,{type:'submit',plan,note:'new'}).version).toBe(2)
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
