// Working blind: an editor who should not be influenced sees the footage, the built-in guidance and the cuts
// they made here themselves, and nothing else of the project. This file is the only place that decides it.
// project-tools.mjs asks blindIssue() before a tool runs and sends every reply through blindReply(). Both are
// lists of what is allowed, so a new argument, a new reply field or a new tool stays closed until it is listed.

const COMMON=['status','reason','note','revision','issues','moreIssues','retryAfterSeconds'];
const CUT=['cut_id','cut_label'];
const TIMELINE=['heading','totalMs','fadeOutMs','fadeOutAudio','peakNormalize','clips','overlays','tracks','markers','transitions','version','storyLayout','endingTitle','headingStyle','nextTrack','headingPoint','lanes'];
export const CARRIED=['moved','dropped','held'].flatMap(k=>[k,k+'_more']);
const SAVED=[...CUT,'revisionBefore','work_state','checks','warnings','captions_too_short','notes','clipIds','clip_id','track_id','operation','plan_id','changes','markers_moved',...CARRIED,'marks','caption_pass','dry_run','lines','captionAudit'];
const EDITS=['project_id','cut_id','revision','work'];
const TOOLS={
 projects_list:{args:[],reply:['projects']},
 project_read:{args:['project_id','intent','role','production_modes','starting_point','include_progress'],reply:['mode','id','name','aspectRatio','your_cuts']},
 skills_resolve:{args:['project_id','intent','production_modes','starting_point','role','ids','clip_ids','include_decisions'],reply:['mode','strategy','skills','lessons','missing']},
 source_read:{args:['project_id','board','kind','channel','source_id','start_ms','end_ms','around_id','padding_ms','id','query','offset','limit'],
  reply:['total','items','nextOffset','links','characters','seeds','moreSeeds','alternatives','compare']},
 visual_search:{args:['project_id','subject','detail','also','medium','era','page'],reply:null},
 media_list:{args:['project_id','kind','area','offset','limit'],reply:['total','media','linkedSources','nextOffset']},
 media_link:{args:['project_id','media_id'],reply:['media_id','name','kind','url','expiresInSeconds']},
 media_evidence:{args:['project_id','media_id','start_ms','duration_ms','step_ms','frames','times_ms','speech','language'],reply:null},
 project_source_register:{args:['project_id','contentId'],reply:['contentId']},
 timeline_import:{args:[...EDITS,'cut_label','timeline','validated','production_modes','dry_run'],reply:[...SAVED,...TIMELINE,'validated','summary','strategy']},
 timeline_edit:{args:null,reply:[...SAVED,'summary']},
 // review_role would bring in the proposal, earlier decisions and memory; workflow the history of generated media.
 timeline_read:{args:['project_id','cut_id','detail','captions','offset','edit_plan','blind_viewer','caption_check'],
  reply:[...CUT,...TIMELINE,'checks','continuityChecks','view','facts','total','captions','nextOffset','fix','captionComparison','settled','cutsMs','cues','partial',
   'plan_id','before','after','affected_clips','changes','changed',...CARRIED,'only_clips','untouched_clips','skipped']},
 captions_export:{args:['project_id','cut_id','format','clip_id','revision'],reply:[...CUT,'format','scope','cues','needs_check','text']},
};
export const BLIND_TOOLS=new Set(Object.keys(TOOLS));
/** Every other tool, by name: closed on purpose. A new tool belongs in one of the two lists; until then it is closed. */
export const BLIND_CLOSED=new Set(['footage_search','project_create','settings_read','publish_status','usage_summary','render_jobs_list',
 'conversation_read','conversation_append','work_trace','knowledge_list','knowledge_search','skills_list','skills_history','skills_update','skill_proposals',
 'source_record','design_read','design_save','production_read','production_save','storyboard_status','visual_board_read','visual_board_update',
 'thumbnail_read','thumbnail_asset','thumbnail_save','timeline_history','timeline_read_revision','timeline_restore',
 'edit_compare','edit_review','reference_compare','benchmark_read','benchmark_record','viewer_packet','screening_record','export_review']);
const FINISHED=/^(cut-|final_video)/i;
/**
 * Footage a blind editor may see: what was uploaded and the single shots that were made for this project. Not
 * finished films, wherever they lie, nor boards, stills and notes, which show what somebody decided.
 */
export function blindMedia({file='',name='',kind}){
 if(kind==='document'||FINISHED.test(name))return false;
 return file.startsWith('uploads/')||/\/shots\/\d+\/video\.\w+$/.test(file);
}
const LEAVE=' Pass blind_source=false to leave blind mode; the Mac bridge keeps it on for this project until then.';

/** Why this call cannot run while its caller works blind, or ''. */
export function blindIssue(name,args){
 const tool=TOOLS[name];
 if(!tool)return name+' could show another cut, a note or an earlier decision, so it stays closed while you work blind.'+LEAVE;
 const more=tool.args&&Object.keys(args).filter(k=>k!=='blind_source'&&args[k]!==undefined&&!tool.args.includes(k));
 return more?.length?name+' does not take '+more.join(', ')+' while you work blind: it would show more than your own cut.'+LEAVE:'';
}
const OWN=['cut','captions','caption_review'];
/** The work state of a cut without what the project intended, how other cuts were judged or what earlier videos had. */
export function blindState({revision,cut_id,stages=[],next}){
 return {revision,...(cut_id?{cut_id}:{}),stages:stages.filter(s=>OWN.includes(s.stage)).map(({before,...s})=>s),
  next:next&&OWN.includes(next.stage)?{...next,arguments:{...next.arguments,...(cut_id?{cut_id}:{}),blind_source:true}}:null};
}
/** What of a reply a blind caller gets. */
export function blindReply(name,result){
 const fields=TOOLS[name].reply;
 if(!fields||!result||typeof result!=='object')return result;
 const out=Object.fromEntries(Object.entries(result).filter(([k])=>COMMON.includes(k)||fields.includes(k)));
 return out.work_state?{...out,work_state:blindState(out.work_state)}:out;
}
/** A timeline store that knows only the cut as it is now. Its earlier revisions may be somebody else's cut. */
export const blindStore=db=>({...db,list:async()=>[],
 readRevision:async(id,revision)=>{const now=await db.read(id);return now.revision===revision?now:null}});
