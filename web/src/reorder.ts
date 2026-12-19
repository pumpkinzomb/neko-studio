// Pointer-driven reorder math, shared by the timeline main lane (horizontal)
// and the export order list (vertical). Pure, so vitest runs it in node.
//
// A drop lands in a gap: gap g sits before item g, gap n after the last item.
// The commit is move(from, to) with splice semantics — take `from` out, insert
// so it ends at index `to` — which is ManualEditor.move and the clip_move edit.

export type Span={start:number;end:number};

/** Mouse and pen start dragging after this many px; below it the press is a click. */
export const DRAG_THRESHOLD_PX=4;
/** Touch drags start after holding still this long, so a swipe still scrolls. */
export const LONG_PRESS_MS=350;
/** A touch that moves this far before the long press is a scroll, not a drag. */
export const TOUCH_SLOP_PX=8;

/** The gap nearest the pointer: past an item's midpoint drops after it. */
export function gapAt(pos:number,items:Span[]){
 let gap=0;
 for(let i=0;i<items.length;i++)if(pos>(items[i].start+items[i].end)/2)gap=i+1;
 return gap;
}

/** Final index for a drop in `gap`; equal to `from` means no change. */
export function targetIndex(from:number,gap:number){
 return gap>from?gap-1:gap;
}

/** True when dropping `from` into `gap` would not change the order. */
export function isNoop(from:number,gap:number){
 return targetIndex(from,gap)===from;
}

/** splice semantics, identical to ManualEditor.move. Returns a new array. */
export function moveItem<T>(list:T[],from:number,to:number){
 if(from===to||from<0||to<0||from>=list.length||to>=list.length)return list.slice();
 const next=list.slice();
 next.splice(to,0,...next.splice(from,1));
 return next;
}

/** Where to draw the drop line for a gap, along the axis. */
export function gapPosition(gap:number,items:Span[]){
 if(!items.length)return 0;
 if(gap<=0)return items[0].start;
 if(gap>=items.length)return items[items.length-1].end;
 return (items[gap-1].end+items[gap].start)/2;
}

/**
 * Has this press become a drag? Mouse and pen: moved past the threshold.
 * Touch: only after the long press (`held`); moving past the slop first means
 * the user is scrolling, reported as 'cancel'.
 */
export function dragState(pointerType:string,dx:number,dy:number,held:boolean):'wait'|'drag'|'cancel'{
 const distance=Math.hypot(dx,dy);
 if(pointerType==='touch'){
   if(held)return 'drag';
   return distance>TOUCH_SLOP_PX?'cancel':'wait';
 }
 return distance>=DRAG_THRESHOLD_PX?'drag':'wait';
}

/**
 * Auto-scroll speed in px per frame when the pointer is within `edge` px of the
 * scroller's start or end; faster the closer it gets, negative toward the start.
 */
export function autoScrollSpeed(pos:number,min:number,max:number,edge=40,maxSpeed=18){
 if(max-min<=2*edge){edge=Math.max(8,(max-min)/4)}
 if(pos<min+edge)return -Math.ceil(maxSpeed*Math.min(1,(min+edge-pos)/edge));
 if(pos>max-edge)return Math.ceil(maxSpeed*Math.min(1,(pos-(max-edge))/edge));
 return 0;
}
