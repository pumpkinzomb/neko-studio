import type {CSSProperties} from 'react';
import type {Clip,Draft} from './manualModel';
import type {Grade} from '../timeline.mjs';

// Approximate CSS previews of the renderer's grade chains (agent_runtime/cut_render.py GRADES).
// The export uses FFmpeg eq + colorbalance; these only need to read the same way on the stage.
export const GRADE_PREVIEW:Record<Grade,string>={
 warm:'brightness(1.04) contrast(1.025) saturate(1.09) sepia(.06)',
 lift:'brightness(1.1) contrast(1.025) saturate(1.08) sepia(.08)',
};
export const gradeName=(g:Grade|undefined,ko:boolean)=>!g?(ko?'없음':'None'):g==='warm'?(ko?'따뜻하게':'Warm'):(ko?'밝게 띄우기':'Lift');

export function cameraFrame(c:Clip,ms:number){
 const m=c.camera,zoom=c.zoom??1,pan=c.pan??{x:c.focusX,y:.5};
 if(!m||c.fit)return {zoom,pan};
 // Source time keeps a cut through a move continuous. Match cut_render._moving_frame.
 const u=Math.max(0,Math.min(1,(c.startMs+ms*(c.rate??1)-m.sourceMs)/m.spanMs));
 const t=m.kind==='snap'?1-(1-u)**3:u*u*(3-2*u);
 if(m.kind==='pan'||m.kind==='tilt'){
  const axis=m.kind==='pan'?'x':'y';
  return {zoom,pan:{...pan,[axis]:(m.from??0)*(1-t)+pan[axis]*t}};
 }
 return {zoom:1+(zoom-1)*(m.kind==='pull'?1-t:t),pan};
}

/**
 * Stage style for a clip's media. The renderer scales the filled frame by zoom and
 * crops at the pan point, which is a CSS scale around that same point.
 */
export function mediaLook(c:Pick<Clip,'zoom'|'grade'|'fit'>):CSSProperties{
 const zoom=!c.fit&&c.zoom&&c.zoom>1?c.zoom:1;
 return {...(zoom>1?{transform:'scale('+zoom+')',transformOrigin:'var(--media-position)'}:{}),...(c.grade?{filter:GRADE_PREVIEW[c.grade]}:{})};
}

/** Opacity (0..1) of the end fade's black cover at output time `at`. */
export function fadeCover(d:Pick<Draft,'fadeOutMs'>,at:number,total:number){
 const length=Math.min(d.fadeOutMs??0,total);
 return length>0&&at>total-length?Math.min(1,(at-(total-length))/length):0;
}
