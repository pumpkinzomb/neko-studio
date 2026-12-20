import {analyze,type MusicMap} from './musicMap';

export function analyzeInBackground(samples:Float32Array,rate:number,signal:AbortSignal):Promise<MusicMap>{
 return new Promise((resolve,reject)=>{
  if(signal.aborted){reject(signal.reason);return}
  let worker:Worker;
  try{worker=new Worker(new URL('./audioAnalysis.worker.ts',import.meta.url),{type:'module'})}
  catch{resolve(analyze(samples,rate));return}
  const close=()=>{signal.removeEventListener('abort',abort);worker.terminate()};
  const abort=()=>{close();reject(signal.reason)};
  signal.addEventListener('abort',abort,{once:true});
  worker.onmessage=e=>{close();resolve(e.data)};
  worker.onerror=()=>{close();resolve(analyze(samples,rate))};
  // AudioBuffer owns the original channel. Transfer a private copy only.
  const copy=samples.slice();
  worker.postMessage({samples:copy,rate},[copy.buffer]);
 });
}
