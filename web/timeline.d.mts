import type {Draft} from './src/manualModel';
export function isReviewCut(p:unknown):boolean;
export function applyTimeline(d:Draft,op:{type:'subtitles';clipId:string;text:string}|{type:'speed';clipId:string;rate:number}|{type:'layerSpeed';index:number;rate:number}|{type:'mask';index:number;mask:import('./src/layerMask').LayerMask|null}|{type:'keyframes';index:number;keys:import('./src/keyframes').MotionKey[]}|{type:'title';text:string;style?:Draft['headingStyle']}|{type:'focus';clipId:string;x:number}|{type:'caption';clipId:string;index:number;text:string}|TimelineEdit):Draft;
type Targets={clipId:string;clipIds?:undefined}|{clipIds:string[];clipId?:undefined};
export type ClipFields=Partial<Omit<import('./src/manualModel').Clip,'path'|'durationMs'>>&{path:string;durationMs:number};
export type TimelineEdit=
 |{type:'clipAdd';clip:ClipFields;index?:number}
 |{type:'clipRemove';clipId:string}
 |{type:'clipMove';clipId:string;index:number}
 |{type:'clipSplit';clipId:string;at:number;newId?:string}
 |{type:'clipTrim';clipId:string;startMs?:number;durationMs?:number}
 |({type:'zoom';zoom:number|null}&Targets)
 |({type:'grade';grade:Grade|null}&Targets)
 |({type:'audio';muted?:boolean;gain?:number}&Targets)
 |{type:'silence';clipId:string;at:number;length:number;on?:boolean;note?:string}
 |{type:'fade';ms:number;audio?:boolean}
 |{type:'markerAdd';id?:string;at:number;label?:string;color?:number}
 |{type:'markerRemove';id:string}
 |{type:'trackAdd';kind:'audio'|'visual'|'text';name?:string}
 |{type:'trackRemove';id:number}
 |{type:'layerAdd';layer:Partial<import('./src/videoLayers').Insert>&{lane:number;path?:string;at:number;duration:number}}
 |{type:'layerRemove';index:number};
export type Grade='warm'|'lift';
export const GRADES:Grade[];
export const MAX_CLIPS:number,MAX_ZOOM:number,MAX_GAIN:number,MAX_FADE_MS:number,MAX_CUES:number;
export function clipLookIssue(c:object):string;
export function draftLookIssue(d:object):string;
export function makeClip(v:ClipFields,n?:number):import('./src/manualModel').Clip;
export function timelineIssues(d:unknown):string[];
export function parseSubtitles(input:string,duration:number,limit?:number):Array<Pick<Cue,'text'|'startMs'|'endMs'|'check'>>;
export function checkTimeline(d:unknown):Draft;
export function arrangeTimeline(clips:Draft['clips']):{starts:number[];total:number;transitions:{type:string;durationMs:number}[]};
export function formatCaptions(d:Draft,format:'srt'|'vtt',clipId?:string):{text:string;cues:number;needs_check:{number:number;atMs:number;reasons:string[]}[]};
export function carryMarkers(before:Draft,after:Draft):Draft;
export function correctedCue<T extends import('./src/captionDirection').Caption>(old:T,next:T):T;
export function pictureLookIssue(v:object):string;
export function shapeIssue(s:unknown):string;
export function deviceIssue(v:unknown):string;
export function sliceClip(c:import('./src/manualModel').Clip,a:number,b:number):import('./src/manualModel').Clip;
export const TEXT_MIN:number;
export const MIN_RATE:number, MAX_RATE:number;
