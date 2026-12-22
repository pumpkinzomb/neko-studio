import {it,expect} from 'vitest'
import {viewerCheck,printKey} from '../viewer-check.mjs'
import type {Draft} from './manualModel'
import {defaultOutput} from './outputSettings'

const scene=(ms:number,y:number):Draft=>({version:1,heading:'',clips:[{id:'gate',name:'gate',path:'uploads/a.mp4',startMs:8020,durationMs:5000,fit:true,focusX:.5,cues:[{text:'인사만 하면 되는데',startMs:0,endMs:ms,point:{x:.5,y},typography:{size:64}}]}]})
it('flags the rushed offset title but keeps the longer centered one for human playback',()=>{
 expect(viewerCheck(scene(1460,.32)).attention[0].reasons).toEqual(['reading','placement'])
 const report=viewerCheck(scene(3600,.5))
 expect(report.requiresPlayback).toBe(true)
 expect(report.attention[0].reasons).toEqual([])
 expect(report.attention[0].start).toBe(0)
})
it('uses timeline rather than source time and flags a blink between different captions',()=>{
 const d=scene(4900,.5)
 d.clips.push({...scene(2000,.5).clips[0],id:'next',cues:[{startMs:0,endMs:2000,text:'다시'}]})
 expect(viewerCheck(d).attention[1]).toMatchObject({start:5000,reasons:['flash']})
 expect(printKey(d,defaultOutput)).not.toEqual(printKey(d,{...defaultOutput,quality:'high'}))
 expect(printKey(d,defaultOutput)).toEqual(printKey({...d,clips:[...d.clips]},defaultOutput))
})
