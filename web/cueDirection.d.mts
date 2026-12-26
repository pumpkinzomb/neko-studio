import type {Caption} from './src/captionDirection';
export const recipes:Record<string,{ko:string;en:string}>;
export const lookSize:Record<'dialogue'|'emphasis'|'aside',number>;
export function cueSize(q:Pick<Caption,'point'|'typography'|'direction'>):number;
export function recipeOf(q:Caption):string;
export function styleCue(q:Caption,k:string):Caption;
