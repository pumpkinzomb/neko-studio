import type {Draft} from './src/manualModel';
export function applyTimeline(d:Draft,op:{type:'subtitles';clipId:string;text:string}|{type:'speed';clipId:string;rate:number}|{type:'layerSpeed';index:number;rate:number}|{type:'mask';index:number;mask:import('./src/layerMask').LayerMask|null}|{type:'keyframes';index:number;keys:import('./src/keyframes').MotionKey[]}|{type:'title';text:string;style?:Draft['headingStyle']}|{type:'focus';clipId:string;x:number}|{type:'caption';clipId:string;index:number;text:string}):Draft;
export function checkTimeline(d:unknown):Draft;
export function arrangeTimeline(clips:Draft['clips']):{starts:number[];total:number;transitions:{type:string;durationMs:number}[]};
export function formatCaptions(d:Draft,format:'srt'|'vtt',clipId?:string):{text:string;cues:number};
export const MIN_RATE:number, MAX_RATE:number;
