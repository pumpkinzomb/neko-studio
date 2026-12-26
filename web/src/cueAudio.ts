import type {Fx} from './manualModel';

// Same sine, peak and linear fade as edit_layers.py and render-core.
// The playhead is in output milliseconds, already adjusted for source speed.
export function cuePlayer(effects:Fx[],context:AudioContext){
 const sounds=effects.filter(f=>f.kind==='bell'||f.kind==='pop');
 const active=new Set<OscillatorNode>();
 const master=context.createGain();
 master.connect(context.destination);
 let last=-1;
 function stop(){
   for(const node of active)node.stop();
   active.clear();
 }
 function tick(ms:number,level:number,speed:number){
   master.gain.value=level;
   if(ms<last||ms-last>250)stop();
   for(const f of sounds){
     const length=Math.min(f.duration,f.kind==='bell'?350:105);
     const left=length-(ms-f.at);
     if((ms>=last&&f.at<=last)||ms<f.at||left<=0||!level||speed<=0||context.state!=='running')continue;
     const node=context.createOscillator(),gain=context.createGain();
     const start=context.currentTime,end=start+left/1000/speed;
     node.frequency.value=f.kind==='bell'?1318:480;
     gain.gain.setValueAtTime(.125*left/length,start);
     gain.gain.linearRampToValueAtTime(0,end);
     node.connect(gain).connect(master);
     active.add(node);
     node.onended=()=>active.delete(node);
     node.start(start);
     node.stop(end);
   }
   if(context.state==='running')last=ms;
 }
 return {tick,stop(){stop();master.disconnect()}};
}
