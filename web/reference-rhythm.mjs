// Measure public video-only renditions. Never use an audio/muxed fallback,
// a supplied URL, browser cookies, a project directory or a provider call.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const run=promisify(execFile);
const env={LANG:'en_US.UTF-8',PATH:process.platform==='darwin'?[process.env.PATH,'/opt/homebrew/bin','/usr/local/bin'].filter(Boolean).join(':'):process.env.PATH};
const fps=8,width=96,height=54,size=width*height,maxSeconds=900;
const round=x=>Math.round(x*100)/100;
const median=values=>{
  const sorted=values.slice().sort((a,b)=>a-b),i=Math.floor(sorted.length/2);
  return sorted.length?round((sorted[i]+sorted[sorted.length-1-i])/2):null;
};
function delta(a,b){
 let sum=0;
 for(let i=0;i<size;i++)sum+=Math.abs(a[i]-b[i]);
 return sum/size;
}
export function measureFrames(bytes){
 const count=Math.floor(bytes.length/size);
 if(count<fps||count>maxSeconds*fps||bytes.length%size)throw Error('duration');
 const frame=i=>bytes.subarray(i*size,(i+1)*size);
 const changes=[0],light=[],detail=[];
 for(let i=0;i<count;i++){
   const a=frame(i);
   if(i)changes.push(delta(a,frame(i-1)));
   let luminance=0,edges=0;
   for(let j=0;j<size;j++){
     luminance+=a[j];
     if(j%width&&Math.abs(a[j]-a[j-1])>25)edges++;
   }
   light.push(luminance/size);detail.push(edges/size);
 }
 const cuts=[];
 for(let i=1;i<count-1;i++){
   // A sustained pan is not a cut. Require an isolated spike above the
   // neighbourhood, and reject a flash that returns to the prior picture.
   const nearby=changes.slice(Math.max(1,i-5),i).concat(changes.slice(i+1,i+6));
   if(changes[i]<22||changes[i]<2.5*(median(nearby)??0)+7||
      changes[i]<changes[i-1]||changes[i]<changes[i+1]||
      (i>1&&delta(frame(i-2),frame(i))<changes[i]*.52)||
      delta(frame(i-1),frame(i+1))<changes[i]*.52)continue;
   if(i-(cuts.at(-1)??-10)<2)continue;
   cuts.push(i);
 }
 const bounds=[0,...cuts,count],shots=bounds.slice(1).map((end,i)=>({start:bounds[i],end,length:(end-bounds[i])/fps}));
 const sections=['opening','middle','ending'].map((part,i)=>{
   const start=Math.floor(i*count/3),end=Math.floor((i+1)*count/3);
   const hits=cuts.filter(t=>t>=start&&t<end).length;
   return {part,from:round(start/fps),to:round(end/fps),cuts:hits,cutsPerMinute:round(hits*60*fps/(end-start)),
     brightness:Math.round(median(light.slice(start,end))),visualChange:median(changes.slice(start+1,end))};
 });
 // Keep an inspectable, small sample of distinct shots, not raw frames.
 const sample=new Set([0,shots.length-1,shots.reduce((best,s,i)=>s.length>shots[best].length?i:best,0)]);
 for(let i=1;i<5;i++)sample.add(Math.floor(i*shots.length/5));
 const scenes=[...sample].sort((a,b)=>a-b).map(i=>{
   const {start,end}=shots[i];
   return {from:round(start/fps),to:round(end/fps),brightness:Math.round(median(light.slice(start,end))),
     edgeFraction:median(detail.slice(start,end)),visualChange:median(changes.slice(start+1,end))};
 });
 return {basis:'sampled_picture',fps,seconds:round(count/fps),cuts:cuts.length,
   medianShotSeconds:median(shots.map(s=>s.length)),longestShotSeconds:round(Math.max(...shots.map(s=>s.length))),
   firstCuts:cuts.slice(0,8).map(i=>round(i/fps)),sections,scenes};
}

export async function analyzeVideo(file){
 const {stdout}=await run('ffmpeg',['-nostdin','-v','error','-threads','2','-protocol_whitelist','file,pipe',
   '-format_whitelist','mov,matroska,webm','-i',file,'-map','0:v:0','-an','-sn','-dn',
   '-vf','fps='+fps+',scale='+width+':'+height+':flags=area,format=gray',
   '-frames:v',String(maxSeconds*fps+1),'-f','rawvideo','pipe:1'],
   {env,encoding:'buffer',maxBuffer:size*(maxSeconds*fps+2),timeout:14000,killSignal:'SIGKILL'});
 return measureFrames(stdout);
}

let active=0;
export async function inspectCandidate(id){
 if(!/^[\w-]{11}$/.test(id))return {basis:'unavailable',reason:'invalid_id'};
 if(active>=3)return {basis:'unavailable',reason:'busy'};
 active++;
 let dir;
 try{
   dir=await mkdtemp(join(tmpdir(),'studio-rhythm-'));
   const file=join(dir,'reference.mp4');
   await run('yt-dlp',['--ignore-config','--js-runtimes','node','--no-plugin-dirs','--no-cache-dir','--no-playlist','--no-warnings','--no-progress',
     '--socket-timeout','5','--retries','0','--max-filesize','40M','--match-filter','!is_live & duration <= '+maxSeconds,
     '--fixup','never','-f','bv[acodec=none][height<=240][protocol=https]/bv[acodec=none][height<=360][protocol=https]/bv[acodec=none][height<=480][protocol=https]',
     '-o',file,'--','https://www.youtube.com/watch?v='+id],{cwd:dir,env,timeout:24000,maxBuffer:32768,killSignal:'SIGKILL'});
   const saved=await stat(file).catch(()=>null);
   if(!saved||saved.size>40*1024*1024)return {basis:'unavailable',reason:'outside_limits'};
   return await analyzeVideo(file);
 }catch(e){return {basis:'unavailable',reason:e.code==='ENOENT'?'missing_tool':e.killed?'timeout':'video_unavailable'}}
 finally{active--;if(dir)await rm(dir,{force:true,recursive:true})}
}

export function shortlist(items,query){
 const terms=[...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))];
 const scored=items.filter(r=>r.purpose==='comparable_search').map(r=>{
   const title=r.title.toLowerCase(),excerpt=String(r.excerpt||'').toLowerCase();
   const score=terms.reduce((n,w)=>n+(title.includes(w)?3:excerpt.includes(w)?1:0),0);
   return {r,score};
 }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score);
 if(!scored.length)return [];
 // Keep a single strong match rather than filling the quota with weak hits.
 return scored.filter(x=>x.score>=scored[0].score*.5).slice(0,3).map(x=>x.r);
}
