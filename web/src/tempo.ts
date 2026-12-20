import type {Point} from './musicMap';
export type TempoSearch=(points:Point[],weight:number)=>{bpm:number;best:number};
export async function rustTempo(bytes:ArrayBuffer):Promise<TempoSearch>{
 const {instance}=await WebAssembly.instantiate(bytes);
 const api=instance.exports as unknown as {pairs:()=>number;tempo:(n:number,w:number)=>number;score:()=>number;memory:WebAssembly.Memory};
 const base=api.pairs();
 return (points,weight)=>{
  const values=new Float64Array(api.memory.buffer,base,points.length*2);
  for(let i=0;i<points.length;i++){values[i*2]=points[i].time;values[i*2+1]=points[i].power}
  return {bpm:api.tempo(points.length,weight),best:api.score()};
 };
}
