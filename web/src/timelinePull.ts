// Both the displayed edit and the persisted browser draft must still match the server baseline.
export function canPull(rev:number|undefined,next:number,baseline:string,current:string,stored:string|null){
 return rev!==undefined&&rev>0&&next>rev&&!!baseline&&baseline===current&&current===stored;
}
