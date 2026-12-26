import {comicTitle,storyCue,storyTitle,endingAt} from './storyStyle';
import type {Typography} from './Typography';
import {trackView,timelineLength} from './independentTracks';
import {isStill,outputItems,type Track} from './tracks';
import {defaultOutput,type OutputSettings} from './outputSettings';
import {sliceInserts,videoLayers,type Insert} from './videoLayers';
import type {Caption} from './captionDirection';
import {safeInsets} from './safeArea/safeModel';
import {MAX_CLIPS} from '../timeline.mjs';
/** Server renders (/api/cut) cost the Studio host; device renders follow the timeline cap. Same as SERVER_SHOTS in cut-route.mjs. */
export const SERVER_CLIPS=500;
export const platforms={none:'None',shorts:'YouTube Shorts',reels:'Instagram Reels',tiktok:'TikTok'};
export type Target=keyof typeof platforms;
export type CameraMove={kind:'push'|'pull'|'snap'|'pan'|'tilt';sourceMs:number;spanMs:number;from?:number};
export type Clip={camera?:CameraMove;heard?:{from:number;to:number;speech:[number,number][]};quiet?:{from:number;to:number;note?:string}[];zoom?:number;grade?:import('../timeline.mjs').Grade;muted?:boolean;gain?:number;rate?:number;credit?:string;pan?:{x:number;y:number};inserts?:Insert[];fx?:Fx[];join?:Transition&{to:string};id:string;name:string;path:string;startMs:number;durationMs:number;fit:boolean;focusX:number;cues:Caption[]};
export type Draft={peakNormalize?:boolean;fadeOutMs?:number;fadeOutAudio?:boolean;markers?:{id:string;at:number;label:string;color:number}[];storyLayout?:'mint'|'comic';endingTitle?:string;headingStyle?:Typography;overlays?:Insert[];tracks?:Track[];nextTrack?:number;headingPoint?:{x:number;y:number;size?:number};lanes?:number[];version:1;heading:string;clips:Clip[]};
// Both trim and split cut the same scene-relative tracks. Negative start reveals earlier footage.
export function sliceScene(x:Clip,a:number,b:number):Clip {
 const fx=x.fx?.filter(f=>f.at<b&&f.at+f.duration>a&&(f.kind==='image'||f.kind==='badge'||f.at>=a))
   .map(f=>({...f,at:Math.max(0,f.at-a),duration:Math.min(f.at+f.duration,b)-Math.max(a,f.at)}));
 const cues=x.cues.filter(c=>c.startMs<b&&c.endMs>a)
   .map(c=>({...c,startMs:Math.max(0,c.startMs-a),endMs:Math.min(b,c.endMs)-a}));
 return {...x,inserts:sliceInserts(x.inserts,a,b),startMs:x.startMs+Math.round(a*(x.rate??1)),durationMs:b-a,fx,cues};
}
export function splitClip(x:Clip,t:number){
 if(t<100||x.durationMs-t<100)throw Error('Short clip');
 return [{...sliceScene(x,0,t),join:undefined},{...sliceScene(x,t,x.durationMs),id:crypto.randomUUID()}];
}
export function makeJob(sessionId:string,d:Draft,target:Target,output:OutputSettings=defaultOutput,aspect=16/9){
 if(d.clips.some(c=>c.cues.some((q,i)=>q.startMs<0||q.startMs>=q.endMs||c.cues.some((other,j)=>i!==j&&q.startMs<other.endMs&&q.endMs>other.startMs))))throw Error('Check caption timing / 자막 시간 겹침');
 const length=timelineLength(d),limit=target==='none'?3600000:target==='shorts'?180000:300000;
 if(!d.clips.length||d.clips.length>MAX_CLIPS)throw Error('1–'+MAX_CLIPS+' scenes');
 if(length>limit)throw Error(platforms[target]+' · '+(limit/1000)+'s max · trim '+Math.ceil((length-limit)/1000)+'s / '+Math.ceil((length-limit)/1000)+'초 줄여 주세요');
 if(d.heading.split('\n').length>2||d.clips.some(x=>x.startMs<0||x.durationMs<100||x.durationMs>limit||x.cues.some(c=>!c.text.trim()||c.endMs>x.durationMs)))throw Error('Check title (2 lines), duration (≥0.1s) and captions');
 const story=d.storyLayout&&target!=='none';
 const comic=d.storyLayout==='comic';
 const layout=story?{story:{comic,credits:d.clips.map(c=>c.credit??''),ending:d.endingTitle??'',at:Math.round(endingAt(length))},
   headingStyle:{...(comic?comicTitle:storyTitle),...d.headingStyle},headingPoint:d.headingPoint??{x:.5,y:comic?.143:.162}}:{};
 return {sessionId,portrait:target!=='none'||aspect<1,preview:false,normalize:false,look:{...(d.peakNormalize?{peakNormalize:true}:{}),output,timelineMs:length,sourceAspect:target==='none'?aspect:undefined,framing:d.clips.map(c=>c.pan??null),...(d.fadeOutMs?{fadeOutMs:d.fadeOutMs,...(d.fadeOutAudio?{fadeOutAudio:true}:{})}:{}),style:target==='none'?'plain':'social',layers:[...(d.overlays?outputItems(trackView(d)).map(v=>({...v,timeline:true})):d.tracks||d.clips.some(c=>c.inserts?.some(v=>isStill(v.path)))?outputItems(d):videoLayers(d.clips)),...layersFor(d.clips)],heading:d.heading,headingPoint:d.headingPoint,headingStyle:d.headingStyle,...layout,safe:target==='none'?{top:.05,bottom:.05,left:.04,right:.04}:safeInsets(target)},shots:story?d.clips.map(c=>({...c,fit:false,cues:c.cues.map(q=>{const cue=storyCue(q,comic);return comic&&q.reaction?{...cue,typography:{...cue.typography,reaction:q.reaction}}:cue})})):d.clips,transitions:arrangement(d.clips).transitions};
}
import {clampTransition, type Transition} from './cut/cutModel';
export type Fx={kind:'bell'|'pop'|'image'|'badge';label?:string;at:number;duration:number;path?:string;position?:'top'|'bottom'|'center'};
export function arrangement(clips:Clip[]){
 const transitions=clips.slice(1).map((next,i)=>clampTransition(clips[i].join?.to===next.id?clips[i].join:undefined,clips[i].durationMs,next.durationMs));
 let total=0;
 const starts=clips.map((c,i)=>{const at=total;total+=c.durationMs-(transitions[i]?.durationMs||0);return at});
 return {starts,total,transitions};
}
export function layersFor(clips:Clip[]){
 return clips.flatMap((c,shot)=>(c.fx||[]).filter(x=>x.at>=0&&x.at<c.durationMs).map(x=>({...x,shot,duration:Math.min(x.duration,c.durationMs-x.at)})));
}
