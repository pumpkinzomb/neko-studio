import {createHash} from 'node:crypto';
import {readOrigin,originIssue} from '../render-origin.mjs';
import {arrangeTimeline} from '../timeline.mjs';
import {matchCuts} from './retention.mjs';
import {readSessionState} from '../server-lib.mjs';

// The export origin uses the editor's 4 MiB content identifier. Never match
// a video by title, length, file name alone, or current project selection.
function contentId(bytes){
  const hash=createHash('sha256'),block=4*1024*1024;
  for(let i=0;i<bytes.length;i+=block)hash.update(createHash('sha256').update(bytes.subarray(i,i+block)).digest());
  return hash.digest('hex');
}
export function cutReceipts(root,store){
  const project=async id=>(await readSessionState(root)).sessions.find(s=>s.sessionId===id);
  return {
    async verify(projectId,name,video){
      if(!/^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/.test(projectId)||!/^cut-[\w-]{1,80}\.mp4$/.test(name)||!await project(projectId))return;
      const origin=await readOrigin(root,projectId,name);
      if(!origin||origin.hash!==contentId(video))return;
      const {revision,data}=await store().read(projectId);
      if(!revision||originIssue(origin,data))return;
      return {projectId,revision,exportHash:origin.hash};
    },
    async observe(report,receipt){
      const current=await project(receipt.projectId);
      if(!current||report.status!=='available')return;
      const saved=await store().readRevision(receipt.projectId,receipt.revision);
      if(!saved)return;
      const clips=saved.data.clips,{starts,total}=arrangeTimeline(clips);
      const mapped=matchCuts(report,receipt,{projectId:current.sessionId,revision:saved.revision,exportHash:receipt.exportHash,
        durationMs:total,cuts:clips.map((c,i)=>({id:c.id,startMs:starts[i],endMs:starts[i]+c.durationMs}))});
      if(!mapped)return;
      const numbers=new Map(clips.map((c,i)=>[c.id,i+1]));
      return {project:current.projectName,revision:saved.revision,segments:mapped.map(s=>s.cutIds.map(id=>numbers.get(id)))};
    }
  };
}
