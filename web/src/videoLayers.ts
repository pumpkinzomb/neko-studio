import {rebaseKeys,type MotionKey} from './keyframes';
import type {Typography} from './Typography';
import type {Clip} from './manualModel';

/** Percent of the source picture. */
export type Crop={x:number;y:number;w:number;h:number};
/** Width per 1000 of the video's width, drawn inside the picture edge. */
export type Frame={width:number;color:string};

/** Drawn, not a file. Rules and meaning of the numbers: shapeIssue in timeline.mjs. */
export type Shape={kind:'arrow'|'ring'|'box';angle?:number;color:string;weight?:number;fill?:number};
/** Which of the director's devices something belongs to (devices.mjs). */
export type DeviceRef={id:string;kind:string;beat?:string;note?:string;anchor?:{clip_id:string;source_ms:number};was?:Record<string,unknown>};

// Positions are fractions of the free space, not of the source resolution.
export type Insert = {
  sourceAudio?:boolean; // absent on legacy silent video overlays
  rate?:number;
  mask?:import('./layerMask').LayerMask; keyframes?:MotionKey[]; typography?:Typography;
  crop?:Crop; frame?:Frame; shape?:Shape; device?:DeviceRef;
  lane: number; label?:string; gain?:number; path: string; at: number; duration: number; sourceMs: number;
  x: number; y: number; size: number; opacity: number; hidden?: boolean;
};

export function sliceInserts(items: Insert[] = [], start: number, end: number) {
  return items.flatMap(item => {
    const first = Math.max(start, item.at);
    const last = Math.min(end, item.at + item.duration);
    return first < last ? [{...rebaseKeys(item,first-item.at), at:first-start, duration:last-first,
      sourceMs:item.sourceMs + Math.round((first-item.at)*(item.rate??1))}] : [];
  });
}

export function visibleInserts(c: Clip) {
  return sliceInserts(c.inserts,0,c.durationMs).filter(v=>!v.hidden).sort((a,b)=>a.lane-b.lane);
}

export function videoLayers(clips: Clip[]) {
  const layers = clips.flatMap((c,shot)=>visibleInserts(c).map(v=>({...v,kind:'video' as const,shot})));
  if (layers.length>12) throw Error('Maximum 12 visible video inserts / 보조 영상은 최대 12개입니다');
  return layers;
}
