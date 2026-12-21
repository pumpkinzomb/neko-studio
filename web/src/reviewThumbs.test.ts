import {it,expect,vi} from 'vitest'
import {thumbKey,cacheThumbs,readThumbs} from './reviewThumbs'
import type {Clip} from './manualModel'
it('isolates review frames by project, content and time, and tolerates blocked storage',()=>{
 let value=''
 vi.stubGlobal('sessionStorage',{getItem:()=>value,setItem:(_:string,s:string)=>{value=s}})
 try{
  const c={path:'local/'+'a'.repeat(64)+'.mp4',startMs:0,durationMs:2000} as Clip
  const id=thumbKey('p',c), jpeg='data:image/jpeg;base64,YQ=='
  expect(id).toBeTruthy()
  expect(thumbKey('p',{...c,path:'uploads/a.mp4'})).toBe('')
  cacheThumbs([[id,jpeg],['',jpeg],['x','blob:local']])
  expect(readThumbs()).toEqual({[id]:jpeg})
  for(const other of [thumbKey('q',c),thumbKey('p',{...c,startMs:500}),thumbKey('p',{...c,path:c.path.replace('a'.repeat(64),'b'.repeat(64))})])expect(readThumbs()[other]).toBeUndefined()
  vi.stubGlobal('sessionStorage',{getItem(){throw Error('blocked')},setItem(){throw Error('quota')}})
  cacheThumbs([[id,jpeg]])
  expect(readThumbs()).toEqual({})
 }finally{vi.unstubAllGlobals()}
})
