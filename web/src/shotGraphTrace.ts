import type {Board, Segment} from './CutBoard';
import {arrangement, type Clip} from './manualModel';

export type CutPoint = {clip_id: string; path: string; source_ms: number};

/** Match both the saved cut ID and its footage. The draft can have moved, trimmed or replaced it. */
export function graphCutPoint(segment: Segment, at: number): CutPoint {
  return {clip_id: segment.clip_id, path: segment.source.path,
    source_ms: Math.round(segment.source.start_ms + (at - segment.out_ms) * (segment.rate ?? 1))};
}

export function graphCutPosition(clips: Clip[], point: CutPoint, starts = arrangement(clips).starts) {
  const matches = clips.flatMap((clip, index) => clip.id === point.clip_id ? [{clip, index}] : []);
  if (matches.length !== 1) return undefined;
  const {clip, index} = matches[0];
  const offset = (point.source_ms - clip.startMs) / (clip.rate ?? 1);
  const at=starts[index]+offset;
  return clip.path === point.path && offset >= 0 && offset < clip.durationMs && at < (starts[index+1]??Infinity) ? at : undefined;
}

export function traceParts(board: Board | undefined, beat: string) {
  const byId = new Map(board?.segments.map(segment => [segment.clip_id, segment]));
  return (board?.beats.find(row => row.beat === beat)?.parts ?? []).flatMap(part => {
    const segment = byId.get(part.clip_id);
    return segment?.beats.some(row => row.beat === beat && row.out_ms === part.out_ms) ? [{...part, segment}] : [];
  });
}
