import type {Board,Place,Segment} from './CutBoard';
import type {Shot} from './boardThumbs';
import type {Beat,Sheet} from './IdeaSheet';
import {graphCutPoint,traceParts} from './shotGraphTrace';

export type ReactionState = Board['checks']['reactions'][number]['state'];
export type PlanPart = ReturnType<typeof traceParts>[number];
export type PlanScene = {
  beat:Beat; index:number;
  /** Absent while no cut is saved: nothing can be called missing from a cut that does not exist. */
  state?:Board['beats'][number]['state'];
  reused:boolean; parts:PlanPart[]; go?:Place;
  /** Only links the sheet names. unknown: ids it names but has no row for. */
  causes:string[]; unknown:string[]; effects:string[];
  /** The server's own check of a reaction against its cause. */
  check?:Exclude<ReactionState,'ok'>;
};

export function planScenes({design,board}:Sheet):PlanScene[] {
  const known=new Set(design.beats.map(beat=>beat.id));
  const placed=new Map(board?.beats.map(row=>[row.beat,row]));
  const checks=new Map(board?.checks.reactions.map(row=>[row.beat,row.state]));
  return design.beats.map((beat,index)=>{
    const place=placed.get(beat.id),check=checks.get(beat.id),needs=[...new Set(beat.needs??[])];
    return {beat,index,state:place?.state,reused:!!place?.reused,parts:traceParts(board,beat.id),go:place?.go,
      causes:needs.filter(id=>known.has(id)),unknown:needs.filter(id=>!known.has(id)),
      effects:design.beats.filter(row=>row.needs?.includes(beat.id)).map(row=>row.id),
      ...(check&&check!=='ok'?{check}:{})};
  });
}

export const ISSUES=['cause','missing','partial','unlinked','reused'] as const;
export type Issue=typeof ISSUES[number];
/** What is worth a look, by kind, in plan order for scenes and in edit order for cuts. */
export function planIssues(scenes:PlanScene[],segments:Segment[]):Record<Issue,string[]> {
  const beats=(test:(row:PlanScene)=>boolean)=>scenes.filter(test).map(row=>row.beat.id);
  const cuts=(test:(row:Segment)=>boolean)=>segments.filter(test).map(row=>row.clip_id);
  return {cause:beats(row=>!!row.check||!!row.unknown.length),missing:beats(row=>row.state==='out'||row.state==='no_footage'),
    partial:beats(row=>row.state==='partial'),unlinked:cuts(row=>row.state==='unlinked'),reused:cuts(row=>!!row.reuse_of?.length)};
}
/** The one after the current one, and round again from the last. */
export const nextOf=(ids:string[],current?:string)=>ids[(ids.indexOf(current??'')+1)%ids.length];

/** Where a stretch of the cut is, as shares of its whole length. */
export function span(out_ms:number,ms:number,total:number) {
  const from=Math.min(1,Math.max(0,out_ms/total)),to=Math.min(1,Math.max(from,(out_ms+ms)/total));
  return {from,size:to-from,mid:(from+to)/2};
}

export const partKey=(beat:string,place:Place)=>JSON.stringify([beat,place.clip_id,place.out_ms]);
/** Pictures by cut, and by scene for the exact stretch of footage that shows it. */
export function planShots(scenes:PlanScene[],segments:Segment[]):Shot[] {
  return [...segments.map(row=>({clip_id:row.clip_id,path:row.source.path,start_ms:row.source.start_ms,end_ms:row.source.end_ms})),
    ...scenes.flatMap(row=>row.parts.map(part=>{
      const start=graphCutPoint(part.segment,part.out_ms).source_ms;
      return {clip_id:partKey(row.beat.id,part),path:part.segment.source.path,start_ms:start,
        end_ms:Math.min(part.segment.source.end_ms,Math.round(start+part.ms*(part.segment.rate??1)))};
    }))];
}
