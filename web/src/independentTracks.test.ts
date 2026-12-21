import {expect,it} from 'vitest';
import {independent,trackView,applyTrackView} from './independentTracks';
import {makeJob,splitClip,type Draft} from './manualModel';
import {place} from './laneEdit';
import {trimTo} from './trimModel';
const old:Draft={version:1,heading:'',clips:[15000,17000,13000,19000,14000].map((durationMs,i)=>({
 id:String(i),name:'Scene',path:'uploads/base.mp4',durationMs,startMs:0,fit:true,focusX:.5,cues:[],
 inserts:i===4?[]:[{at:i===0?10533:0,lane:2,path:'uploads/episode101.mp4',sourceMs:[0,4467,21467,34467][i],
 duration:[4467,17000,13000,16800][i],size:40,x:8,y:32,opacity:100}]
}))};
it('recovers one continuous source without changing the saved draft',()=>{
 const d=independent(old);
 expect(d.overlays).toMatchObject([{at:10533,duration:51267,sourceMs:0}]);
 expect(old.clips[0].inserts![0].duration).toBe(4467);
 expect(independent(d)).toBe(d);
 const other=structuredClone(old);
 other.clips[1].inserts![0].x=9;
 expect(independent(other).overlays).toHaveLength(3);
});
it('keeps absolute timing across main scene splits and reordering, exports one layer',()=>{
 const d=independent(old);
 const clips=[...d.clips.slice(1).reverse(),...splitClip(d.clips[0],12000)];
 const result=makeJob('p',{...d,clips},'shorts');
 expect(result.look.layers).toMatchObject([{shot:0,timeline:true,at:10533,duration:51267,sourceMs:0}]);
});
it('moves and trims a single overlay past 60 seconds without changing main scenes',()=>{
 const d=independent(old);
 const moved=place(trackView(d),{id:'timeline',lane:2,slot:0},2,5000);
 if(typeof moved==='string')throw Error(moved);
 const trimmed=trimTo(moved.draft,{index:0,track:2,slot:0,edge:'out'},72000)!;
 const next=applyTrackView(d,trimmed.draft);
 expect(next.clips).toBe(d.clips);
 expect(next.overlays).toMatchObject([{at:5000,duration:67000,sourceMs:0}]);
});

it('keeps full length on drop and extends the timeline; templates never silently truncate',()=>{
 const d=independent({...old,lanes:[2],overlays:[]});
 const placed=place(trackView(d),{path:'uploads/episode101.mp4',duration:498649},2,10000);
 if(typeof placed==='string')throw Error(placed);
 const next=applyTrackView(d,placed.draft);
 expect(next.overlays).toMatchObject([{at:10000,duration:498649,x:50,y:50,size:100}]);
 expect(trackView(next).clips[0].durationMs).toBe(508649);
 expect(makeJob('p',next,'none')).toMatchObject({portrait:false,look:{sourceAspect:16/9,timelineMs:508649}});
 expect(()=>makeJob('p',next,'shorts')).toThrow(/trim 329s/);
 expect(place(trackView(next),{path:'uploads/b.mp4',duration:20000},2,0)).toBe('occupied');
});
