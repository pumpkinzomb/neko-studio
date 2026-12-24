// How an existing edit used the same original as ours. Evidence for a comparison, not a recipe:
// nothing here is stored, ranked or turned into a rule, and picture matching never explains why.
import {execFile} from 'node:child_process';
import {lstat,realpath} from 'node:fs/promises';
import path from 'node:path';

const ms={type:'integer',minimum:0,maximum:604_800_000};
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const shot=object({start_ms:ms,end_ms:ms,source_start_ms:ms,source_end_ms:ms,likeness:{type:'number',minimum:0,maximum:1.01},loose_ms:ms,
 unplaced:{type:'string',enum:['too_short','no_detail','outside_window','not_found','several_places']}},['start_ms','end_ms']);
export function referenceTools(project,read,mediaId,sourceId){
 return [{name:'reference_compare',title:'Compare with a reference edit',scope:'read',hints:read,
  description:'Compare how a reference edit and the saved cut use the SAME original. Pass original with reference_media_id (both project files), or original with shots from local_reference_match for files on the creator\'s device. Up to 1800000 ms of original per call from start_ms; follow next_start_ms. Returns the original time of each reference shot, ranges both use, only the reference or only this cut uses, order and shot lengths. unplaced is unknown, not proof of new material. Evaluation only: do not copy it as a rule, a lesson or a project preference, and keep it away from blind work.',
  inputSchema:object({...project,original:sourceId,reference_media_id:mediaId,shots:{type:'array',minItems:1,maxItems:400,items:shot},start_ms:ms,
   duration_ms:{type:'integer',minimum:1000,maximum:1_800_000}},['project_id','original'])}];
}

/** match(root, project, originalPath, editPath, window) -> {status:'ok', result} | {status, reason}. */
export function createReferenceMatcher({python,env}){
 let busy=false;
 return async(root,id,files,window)=>{
  const full=[];
  try{
   const base=path.join(await realpath(root),'.working_dir',id);
   for(const relative of files){
    const file=path.join(base,relative);
    if(!file.startsWith(base+path.sep)||!(await lstat(file)).isFile()||await realpath(file)!==file)return {status:'invalid',reason:'file'};
    full.push(file);
   }
  }catch{return {status:'not_found',reason:'file'}}
  if(busy)return {status:'busy',reason:'busy',retryAfterSeconds:30};
  busy=true;
  try{
   const py=python();
   const result=await new Promise((resolve,reject)=>{
    const child=execFile(py.command,[...py.args,'-m','agent_runtime.reference_match'],{cwd:root,env,timeout:230_000,maxBuffer:4*1024*1024},
     (error,stdout)=>{try{resolve(JSON.parse(stdout))}catch{reject(error??Error('output'))}});
    child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({original:full[0],edit:full[1],...window}));
   });
   return result.error?{status:'invalid',reason:String(result.error).slice(0,200)}:{status:'ok',result};
  }catch{return {status:'failed',reason:'decode'}}
  finally{busy=false}
 };
}

const union=ranges=>{
 const out=[];
 for(const [a,b] of [...ranges].filter(([a,b])=>b>a).sort((x,y)=>x[0]-y[0])){
  const last=out.at(-1);
  if(last&&a<=last[1])last[1]=Math.max(last[1],b);else out.push([a,b]);
 }
 return out;
};
const both=(a,b)=>union(a.flatMap(x=>b.map(y=>[Math.max(x[0],y[0]),Math.min(x[1],y[1])])));
const without=(a,b)=>a.flatMap(([from,to])=>{
 const out=[];let at=from;
 for(const [x,y] of b){if(y<=at||x>=to)continue;if(x>at)out.push([at,x]);at=Math.max(at,y)}
 if(at<to)out.push([at,to]);
 return out;
});
const total=r=>r.reduce((n,[a,b])=>n+b-a,0);
const side=ranges=>({total_ms:total(ranges),count:ranges.length,ranges:ranges.slice(0,60).map(([start_ms,end_ms])=>({start_ms,end_ms}))});
const pace=lengths=>{
 const s=[...lengths].sort((a,b)=>a-b);
 return s.length?{shots:s.length,shortest_ms:s[0],median_ms:s[Math.floor(s.length/2)],longest_ms:s.at(-1)}:{shots:0};
};
const jumps=starts=>starts.slice(1).filter((t,i)=>t<starts[i]).length;

/** clips: this cut's clips on the same original. Differences below `slack` are measurement noise. */
export function compareUse(shots,clips,slack=400){
 const placed=shots.filter(s=>s.source_start_ms!==undefined);
 const theirs=union(placed.map(s=>[s.source_start_ms,s.source_end_ms]));
 const reference={...pace(shots.map(s=>s.end_ms-s.start_ms)),placed:placed.length,unplaced:shots.length-placed.length,uses:side(theirs),jumps_back:jumps(placed.map(s=>s.source_start_ms))};
 if(!clips?.length)return {reference,cut:null};
 const used=clips.map(c=>[c.startMs??0,(c.startMs??0)+Math.round(c.durationMs*(c.rate??1))]),ours=union(used);
 const real=r=>r.filter(([a,b])=>b-a>slack);
 return {reference,cut:{...pace(clips.map(c=>c.durationMs)),uses:side(ours),jumps_back:jumps(used.map(u=>u[0]))},
  shared:side(real(both(theirs,ours))),only_reference:side(real(without(theirs,ours))),only_cut:side(real(without(ours,theirs)))};
}
export function shotIssue(shots){
 return shots.some(s=>s.end_ms<=s.start_ms||(s.source_start_ms===undefined)!==(s.source_end_ms===undefined)||s.source_end_ms<=s.source_start_ms||
  (s.source_start_ms===undefined)===(s.unplaced===undefined))?'Pass the shots exactly as local_reference_match returned them':'';
}
