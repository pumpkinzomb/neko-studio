import type {Clip} from './src/manualModel';
import type {Draft} from './src/manualModel';
export function rewireCuts(draft:Draft,ids:string[],from:string,to:string,lengthMs:number|null):Draft;
export function reviewCuts(clips:Clip[],ids:string[]):{rows:{id:string;at:number;end:number;captionIssues:number;gaps:{start:number;end:number}[]}[];joins:{before:string;after:string;at:number;flags:string[]}[]};
export type Step={id:string;kind:'source'|'frame'|'video'|'clip';mediaId?:string;shot?:string;clipId?:string;index?:number;at?:number;duration?:number;sourceAt?:number};
export type Workflow={nodes:Step[];edges:{source:string;target:string;role:string}[];totalMs:number};
export function editWorkflow(clips:Clip[],versions?:unknown[],identify?:(path:string)=>string):Workflow;
export function impactedCuts(graph:Workflow,id:string):Step[];
