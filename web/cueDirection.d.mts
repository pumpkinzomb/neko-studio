import type {Caption} from './src/captionDirection';
export const recipes:Record<string,{ko:string;en:string}>;
export function recipeOf(q:Caption):string;
export function styleCue(q:Caption,k:string):Caption;
