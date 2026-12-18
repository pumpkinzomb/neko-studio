// A cable A → B inserts B directly after A. All other cuts keep their order.
export function linkMove(ids:string[],source:string,target:string){
 const a=ids.indexOf(source),b=ids.indexOf(target);
 if(a<0||b<0||a===b||b===a+1)return;
 return {from:b,to:b<a?a:a+1};
}
