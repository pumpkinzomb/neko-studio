import type {Clip} from './manualModel';

export function insertionPoint(starts:number[],end:number,ms:number){
  const after=starts.findIndex((start,i)=>ms<(start+(starts[i+1]??end))/2);
  return after<0?starts.length:after;
}
export function offlineSources(missing:string[],clips:Clip[]){
  const byPath=new Map<string,{count:number;name:string}>();
  for(const clip of clips){
    const found=byPath.get(clip.path);
    if(found)found.count++;
    else byPath.set(clip.path,{count:1,name:clip.name});
  }
  return missing.map(path=>{
    const source=byPath.get(path);
    const label=source?.name.match(/\.[a-z0-9]{2,5}$/i)?source.name:undefined;
    return {path,count:source?.count??0,label:label??path.slice(6,14)+'…'+path.slice(path.lastIndexOf('.'))};
  });
}
