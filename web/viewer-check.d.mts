import type {Draft} from './src/manualModel';
import type {OutputSettings} from './src/outputSettings';
export function printKey(draft:Draft,output:OutputSettings):string;
export function viewerCheck(draft:Draft):{total:number;cueCount:number;attentionCount:number;attention:Array<{clip:string;index:number;start:number;end:number;visible:number;target:number;reasons:string[];text:string;title:boolean}>;checks:string[];requiresPlayback:true};
