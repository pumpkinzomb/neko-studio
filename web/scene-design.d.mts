import type {Board} from './src/CutBoard';
/** Every clip of the cut in edit order beside the sheet, or null without a cut. For the Studio page only. */
export function sheetBoard(design:unknown,cut?:{revision?:number;data?:unknown},media?:(path:string)=>string):Board|null;
