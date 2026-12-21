import {it,expect} from 'vitest'
import {renderToStaticMarkup} from 'react-dom/server'
import {linkLabel,ReviewClips} from './ReviewClips'
import {arrangement} from './manualModel'
import {reviewPosition} from './cutSeed'

const path='local/'+'a'.repeat(64)+'.mp4'
const clips=[7560,30510,38420,21630,27850,11970,14050,11730].map((durationMs,i)=>({
 id:'edited-'+i,name:'Clip '+(i+1),path,fit:true,focusX:.5,startMs:200000-i*1000,durationMs,cues:[]
}))
const {starts,total}=arrangement(clips)
const render=(state:'checking'|'unknown',connected=false)=>renderToStaticMarkup(
 <ReviewClips clips={clips} starts={starts} assets={connected?[{path,name:'original',kind:'video',url:'blob:test',updatedAt:'',size:20}]:[]}
 index={3} issues={{[path]:state}} ko={false} clock={String} jump={()=>{}}/>)
it('shows the eight independent edit intervals, not the planned shot count or source offsets',()=>{
 expect(starts).toEqual([0,7560,38070,76490,98120,125970,137940,151990])
 expect(total).toBe(163720)
 const html=render('checking',true)
 expect(html.match(/<button/g)).toHaveLength(8)
 expect(html).toContain('aria-current="true"')
 expect(html).not.toContain('Connecting source')
 for(const [i,start] of starts.entries()){
  expect(html).toContain('<small>'+start+'</small>')
  expect(reviewPosition(clips,starts,undefined,start,total)).toBe(starts[i])
 }
})
it('never labels a pending source as missing or changed',()=>{
 expect(linkLabel(undefined,true)).toBe('원본 연결 중…')
 expect(render('checking')).toContain('Connecting source')
 expect(render('checking')).not.toContain('Check source connection')
 expect(render('unknown')).toContain('Check source connection')
 expect(linkLabel('changed',true)).toContain('변경')
 expect(linkLabel('missing',true)).toContain('찾을 수 없')
})
