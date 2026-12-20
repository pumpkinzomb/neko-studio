import {analyze} from './musicMap';
import {rustTempo} from './tempo';
const engine=fetch(new URL('./tempo.wasm',import.meta.url)).then(r=>r.arrayBuffer()).then(rustTempo).catch(()=>undefined);
self.onmessage=async({data}:{data:{samples:Float32Array;rate:number}})=>{
 const map=analyze(data.samples,data.rate,await engine);
 self.postMessage(map,{transfer:[map.wave.buffer]});
};
