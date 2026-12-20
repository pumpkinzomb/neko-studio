// Times are seconds. A pulse is an estimate, never an instruction to move a cut.
export type Point={time:number;power:number}
export type MusicMap={bpm:number|null;confidence:number;hits:Point[];energy:number[];wave:Float32Array;duration:number}
export function analyze(samples:Float32Array,rate:number,search?:import('./tempo').TempoSearch):MusicMap{
 const hop=Math.max(1,Math.round(rate/100)),step=hop/rate,n=Math.floor(samples.length/hop)
 const flux=new Float64Array(n),energy:number[]=[]
 const wave=new Float32Array(n*2)
 let bass=0,mid=0,prev=[0,0,0],block=0
 const low=1-Math.exp(-2*Math.PI*160/rate),hi=1-Math.exp(-2*Math.PI*2400/rate)
 for(let i=0;i<n;i++){
  let l=0,m=0,h=0
  for(let j=i*hop;j<(i+1)*hop;j++){
   const s=samples[j];wave[2*i]=Math.min(wave[2*i],s);wave[2*i+1]=Math.max(wave[2*i+1],s);bass+=low*(s-bass);mid+=hi*(s-mid)
   l+=bass*bass;m+=(mid-bass)**2;h+=(s-mid)**2;block+=s*s
  }
  const b=[l,m,h].map(v=>Math.log1p(5000*v/hop))
  flux[i]=b.reduce((v,x,k)=>v+Math.max(0,x-prev[k])*(k===0?1.5:1),0);prev=b
  if(i%10===9){energy.push(Math.sqrt(block/(10*hop)));block=0}
 }
 const max=energy.reduce((a,b)=>Math.max(a,b),0)||1
 const hits:Point[]=[]
 for(let i=2;i<n-2;i++){
  if(flux[i]<.38||flux[i]<flux[i-1]||flux[i]<=flux[i+1])continue
  let sum=0;const start=Math.max(0,i-20),end=Math.min(n,i+21)
  for(let j=start;j<end;j++)sum+=flux[j]
  const power=flux[i]-1.55*sum/(end-start)
  if(power<.28)continue
  const last=hits.at(-1),time=i*step
  if(last&&time-last.time<.095){if(last.power<power)hits[hits.length-1]={time,power}}
  else hits.push({time,power})
 }
 const top=hits.reduce((a,b)=>Math.max(a,b.power),0)||1
 for(const h of hits)h.power/=top
 // Periodic concentration plus its first harmonic; prefer the slower pulse for near ties.
 let best=0,bpm=0
 const strong=hits.filter(h=>h.power>.1), weight=strong.reduce((s,h)=>s+h.power,0)||1
 if(n*step>=6&&strong.length>=7){
  if(search&&strong.length<=8192)({best,bpm}=search(strong,weight));
  else for(let k=700;k<=1800;k++){
   let x=0,y=0,u=0,v=0
   for(const h of strong){
    const a=h.time*k*Math.PI/300,c=Math.cos(a),s=Math.sin(a)
    x+=h.power*c;y+=h.power*s;u+=h.power*(2*c*c-1);v+=h.power*2*s*c
   }
   const score=(Math.hypot(x,y)+.48*Math.hypot(u,v))/weight
   if(score>best){best=score;bpm=k/10}
  }
 }
 return {wave,bpm:best>.19?bpm:null,confidence:Math.min(1,best),hits,energy:energy.map(x=>x/max),duration:samples.length/rate}
}
export function near(map:MusicMap,time:number,radius=.32){
 return map.hits.filter(h=>Math.abs(h.time-time)<=radius).sort((a,b)=>(b.power-.65*Math.abs(b.time-time))-(a.power-.65*Math.abs(a.time-time)))[0]
}
export type Cue={time:number;kind:'in'|'out'|'talk'|'resume'|'hit'}
export function mixLevel(at:number,cues:Cue[],duration:number){
 let start=0,end=duration,duck=1,quiet=-1
 for(const c of cues){
  if(c.kind==='in')start=c.time
  if(c.kind==='out')end=c.time
  if(c.kind==='talk')quiet=c.time
  if(c.kind==='resume'&&quiet>=0){
   duck=Math.min(duck,1-.76*Math.max(0,Math.min(1,(at-quiet+.22)/.22,(c.time+.42-at)/.42)));quiet=-1
  }
 }
 if(quiet>=0)duck=Math.min(duck,1-.76*Math.max(0,Math.min(1,(at-quiet+.22)/.22)))
 return duck*Math.max(0,Math.min(1,(at-start)/.35,(end-at)/.75))
}
export function addCue(list:Cue[],c:Cue){
 return [...list.filter(p=>p.kind!==c.kind||(['hit','talk','resume'].includes(c.kind)&&Math.abs(c.time-p.time)>.04)),c].sort((a,b)=>a.time-b.time)
}

export function mainAccents(map:MusicMap){
 const best=new Map<number,Point>()
 for(const hit of map.hits){
  const slot=Math.floor(hit.time/1.5)
  if(hit.power>=.18 && hit.power>(best.get(slot)?.power??0))best.set(slot,hit)
 }
 return [...best.values()].filter((h,i,list)=>!(i&&h.time-list[i-1].time<.28&&h.power<=list[i-1].power)&&!(list[i+1]&&list[i+1].time-h.time<.28&&h.power<list[i+1].power))
}
export function wavePath(wave:Float32Array,from:number,span:number,columns=800,enhance=false){
 let path=''
 for(let x=0;x<columns;x++){
  const a=Math.max(0,Math.floor(100*(from+x*span/columns)))
  const b=Math.min(wave.length/2,Math.ceil(100*(from+(x+1)*span/columns)))
  if(a>=b)continue
  let l=0,r=0
  for(let j=a;j<b;j++){l=Math.min(l,wave[j*2]);r=Math.max(r,wave[j*2+1])}
  // Display-only compression makes quiet dialogue visible; silence stays flat.
  if(enhance){
   l=-Math.min(1,Math.sqrt(-l)*1.22);
   r=Math.min(1,Math.sqrt(r)*1.22);
  }
  path+='M'+x+' '+(32-r*29).toFixed(1)+'V'+(32-l*29).toFixed(1)
 }
 return path
}
export function checkCues(cues:Cue[]){
 const start=cues.find(c=>c.kind==='in')?.time??0,end=cues.find(c=>c.kind==='out')?.time??Infinity
 if(start>=end)return 'range'
 let open=false
 for(const c of cues){
  if(c.kind==='talk'||c.kind==='resume'){
   if((c.kind==='talk')===open)return 'order'
   open=!open
  }
 }
 return open?'open':'ok'
}

// Same 10 ms bins and source window as the timeline (sample peaks, not true peaks).
export function sourcePeak(wave:Float32Array,from:number,span:number){
 const end=Math.min(wave.length/2,Math.ceil((from+span)*100));
 let peak=0;
 for(let i=Math.max(0,Math.floor(from*100));i<end;i++)peak=Math.max(peak,-wave[2*i],wave[2*i+1]);
 return peak;
}
export function peakGain(peak:number,target:number){
 if(!Number.isFinite(peak)||peak<=0||!Number.isFinite(target))return null;
 // Insert gain is stored as an integer percent. Never round above the target.
 return Math.max(0,Math.min(100,Math.floor(100*10**(target/20)/peak)));
}
export const dbLabel=(peak:number)=>peak>0?(peak>1?'+':'')+(20*Math.log10(peak)).toFixed(1)+' dBFS':'−∞ dBFS';
const amber=10**(-3/20);
export function peakWave(wave:Float32Array,from:number,span:number,columns:number,gain:number,muted:boolean){
 let body='',tips='',near='';
 const scale=muted?1:gain/100;
 for(let x=0;x<columns;x++){
  const a=Math.max(0,Math.floor(100*(from+x*span/columns)));
  const b=Math.min(wave.length/2,Math.ceil(100*(from+(x+1)*span/columns)));
  if(a>=b)continue;
  let neg=0,pos=0;
  for(let j=a;j<b;j++){neg=Math.max(neg,-wave[2*j]);pos=Math.max(pos,wave[2*j+1])}
  neg*=scale;pos*=scale;
  const height=(v:number)=>23*Math.min(muted?1:amber,v);
  const excess=(v:number)=>Math.min(9,1+45*(v-1));
  if(!muted&&pos>amber)near+='M'+x+' '+(33-23*amber).toFixed(1)+'V'+(33-23*Math.min(pos,1)).toFixed(1);
  if(!muted&&neg>amber)near+='M'+x+' '+(33+23*amber).toFixed(1)+'V'+(33+23*Math.min(neg,1)).toFixed(1);
  body+='M'+x+' '+(33-height(pos)).toFixed(1)+'V'+(33+height(neg)).toFixed(1);
  if(!muted&&pos>1)tips+='M'+x+' 10V'+(10-excess(pos)).toFixed(1);
  if(!muted&&neg>1)tips+='M'+x+' 56V'+(56+excess(neg)).toFixed(1);
 }
 return {body,tips,near};
}
