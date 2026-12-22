// Shared NLE keyboard map and playhead math for the review cut timeline
// (cut/CutTimeline.tsx) and the manual editor (ManualEditor.tsx, TrackStack.tsx).
// Pure: no DOM access beyond the element passed in, so vitest runs it in node.

export type TimelineAction =
 | {type:'playPause'}
 | {type:'step';unit:'frame'|'second';dir:-1|1}
 | {type:'boundary';dir:-1|1}
 | {type:'start'}|{type:'end'}
 | {type:'shuttle';key:'J'|'K'|'L'}
 | {type:'markIn'}|{type:'markOut'}
 | {type:'split'}|{type:'delete'}
 | {type:'moveClip';dir:-1|1}
 | {type:'undo'}|{type:'redo'}
 | {type:'zoom';dir:-1|1}
 | {type:'help'};
export type ActionType=TimelineAction['type'];

type KeyLike=Pick<KeyboardEvent,'key'|'code'|'metaKey'|'ctrlKey'|'altKey'|'shiftKey'|'isComposing'|'defaultPrevented'> & {keyCode?:number;repeat?:boolean};
type ElementLike={closest:(selector:string)=>unknown};

/** Places where a key is text input or a native control that owns the key. */
export const TYPING_SELECTOR='input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role=textbox],[role=combobox],[role=spinbutton]';
/** Native controls that activate on Space or Enter: never take Space from them. */
const ACTIVATES_SELECTOR='button,a[href],summary,[role=button],[role=radio],[role=checkbox],[role=switch],[role=menuitem],[role=tab]';
/** Timeline surfaces where Space means play even on a focused clip button. */
const SURFACE_SELECTOR='[role=option],[role=slider],.mx-lanes,.cut-clips,[data-timeline-surface]';

export function isTypingTarget(target:ElementLike|null|undefined){
 return !!target&&typeof target.closest==='function'&&!!target.closest(TYPING_SELECTOR);
}

/**
 * The timeline action for one keydown, or undefined when the key belongs to
 * someone else: an IME composition, a text field, a browser shortcut, or a
 * focused button that Space would press.
 */
export function timelineAction(e:KeyLike,target?:ElementLike|null):TimelineAction|undefined{
 if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.key==='Process'||e.key==='Dead')return;
 if(isTypingTarget(target))return;
 const mod=e.metaKey||e.ctrlKey;
 if(mod){
   if(e.altKey)return;
   if(e.code==='KeyZ')return e.shiftKey?{type:'redo'}:{type:'undo'};
   if(e.ctrlKey&&!e.metaKey&&!e.shiftKey&&e.code==='KeyY')return {type:'redo'};
   if(!e.shiftKey&&e.code==='KeyB')return {type:'split'};
   return; // Cmd/Ctrl + anything else stays with the browser (Cmd+←, Cmd+= …).
 }
 // Alt/Option+←/→ moves the selected clip (handled in scope, so Windows Alt+← Back is not triggered there).
 if(e.altKey){
   if(!e.shiftKey&&(e.key==='ArrowLeft'||e.key==='ArrowRight'))return {type:'moveClip',dir:e.key==='ArrowLeft'?-1:1};
   return;
 }
 if(e.key==='?'||(e.code==='Slash'&&e.shiftKey))return {type:'help'};
 switch(e.key){
   case ' ':case 'Spacebar':{
     const t=target as ElementLike|null|undefined;
     if(t&&typeof t.closest==='function'&&t.closest(ACTIVATES_SELECTOR)&&!t.closest(SURFACE_SELECTOR))return;
     return {type:'playPause'};
   }
   case 'ArrowLeft':case 'ArrowRight':
     return {type:'step',unit:e.shiftKey?'second':'frame',dir:e.key==='ArrowLeft'?-1:1};
   case 'ArrowUp':case 'ArrowDown':return {type:'boundary',dir:e.key==='ArrowUp'?-1:1};
   case 'Home':return {type:'start'};
   case 'End':return {type:'end'};
   case 'Delete':case 'Backspace':return e.repeat?undefined:{type:'delete'};
   case '+':case '=':return {type:'zoom',dir:1};
   case '-':case '_':return {type:'zoom',dir:-1};
 }
 if(e.shiftKey)return;
 // Physical keys so a Korean layout (ㅓ, ㅏ, ㅑ …) still works.
 switch(e.code){
   case 'KeyJ':return {type:'shuttle',key:'J'};
   case 'KeyK':return {type:'shuttle',key:'K'};
   case 'KeyL':return {type:'shuttle',key:'L'};
   case 'KeyI':return {type:'markIn'};
   case 'KeyO':return {type:'markOut'};
   case 'KeyS':return {type:'split'};
 }
}

/** Snap to the frame grid, move n frames, clamp to 0..total. */
export function stepFrames(ms:number,frames:number,fps:number,total:number){
 const f=fps>0?fps:30;
 return Math.max(0,Math.min(total,Math.round((Math.round(ms*f/1000)+frames)*1000/f)));
}

/** One arrow step: a frame, or one second (fps frames) with Shift. */
export function stepMs(ms:number,unit:'frame'|'second',dir:-1|1,fps:number,total:number){
 return stepFrames(ms,dir*(unit==='second'?Math.round(fps>0?fps:30):1),fps,total);
}

/**
 * The next boundary after ms (dir 1) or the previous one before it (dir -1).
 * Points within half a frame of ms count as "here" and are skipped, so repeated
 * presses walk from cut to cut. Returns ms when there is nowhere to go.
 */
export function boundaryMs(ms:number,points:number[],dir:-1|1,fps=30){
 const eps=500/(fps>0?fps:30);
 const sorted=[...new Set(points.filter(Number.isFinite))].sort((a,b)=>a-b);
 if(dir>0){for(const p of sorted)if(p>ms+eps)return p}
 else for(let i=sorted.length-1;i>=0;i--)if(sorted[i]<ms-eps)return sorted[i];
 return ms;
}

/** Nearest point within radius of raw, else raw. */
export function snapTo(raw:number,points:number[],radius:number){
 let best=raw,distance=Infinity;
 for(const p of points){
   const d=Math.abs(p-raw);
   if(d<=radius&&d<distance){best=p;distance=d}
 }
 return {ms:best,snapped:distance!==Infinity};
}

/** Pointer x over a track box spanning 0..total → ms, clamped. */
export function pointerMs(clientX:number,left:number,width:number,total:number){
 if(!(width>0)||!(total>0))return 0;
 return Math.max(0,Math.min(total,(clientX-left)/width*total));
}

/** Scrub position with optional snap; Alt (bypass) turns snapping off. */
export function scrubMs(clientX:number,box:{left:number;width:number},total:number,points:number[],{bypass=false,snapPx=8,fps=30}:{bypass?:boolean;snapPx?:number;fps?:number}={}){
 const raw=pointerMs(clientX,box.left,box.width,total);
 if(!bypass&&points.length&&box.width>0){
   const hit=snapTo(raw,points,snapPx*total/box.width);
   if(hit.snapped)return {ms:Math.max(0,Math.min(total,hit.ms)),snapped:true};
 }
 return {ms:stepFrames(raw,0,fps,total),snapped:false};
}

/** J/K/L shuttle: repeated L or J doubles speed up to 8×; K stops; reversing direction restarts at 1×. */
export function shuttleSpeed(current:number,key:'J'|'K'|'L',max=8){
 if(key==='K')return 0;
 if(key==='L')return current>0?Math.min(max,current*2):1;
 return current<0?Math.max(-max,current*2):-1;
}

/** Timeline zoom levels as the Zoom control uses them: powers of two, 1..64. */
export function zoomStep(zoom:number,dir:-1|1){
 return Math.max(1,Math.min(64,dir>0?zoom*2:zoom/2));
}

export function formatTimecode(ms:number,fps:number){
 const f=fps>0?Math.round(fps):30;
 const frames=Math.round(Math.max(0,ms)*f/1000);
 const s=Math.floor(frames/f),m=Math.floor(s/60);
 return m+':'+String(s%60).padStart(2,'0')+':'+String(frames%f).padStart(2,'0');
}

export type ShortcutRow={keys:string[];en:string;ko:string;action:ActionType};
/** Help rows in display order; each editor shows the actions it supports. */
export const SHORTCUTS:ShortcutRow[]=[
 {action:'playPause',keys:['Space'],en:'Play / pause',ko:'재생 / 일시정지'},
 {action:'step',keys:['←','→'],en:'Previous / next frame',ko:'이전 / 다음 프레임'},
 {action:'step',keys:['Shift','←','→'],en:'Back / forward 1 second',ko:'1초 뒤로 / 앞으로'},
 {action:'boundary',keys:['↑','↓'],en:'Previous / next cut',ko:'이전 / 다음 컷'},
 {action:'start',keys:['Home','End'],en:'Go to start / end',ko:'처음 / 끝으로'},
 {action:'shuttle',keys:['J','K','L'],en:'Reverse / stop / forward (repeat for faster)',ko:'역재생 / 정지 / 재생 (반복하면 빨라짐)'},
 {action:'markIn',keys:['I','O'],en:'Trim clip start / end to playhead',ko:'클립 시작 / 끝을 재생 위치로'},
 {action:'split',keys:['S'],en:'Split at playhead (also ⌘/Ctrl B)',ko:'재생 위치에서 분할 (⌘/Ctrl B)'},
 {action:'delete',keys:['Delete'],en:'Remove selected clip',ko:'선택한 클립 삭제'},
 {action:'moveClip',keys:['Alt','←','→'],en:'Move selected clip earlier / later (or drag it)',ko:'선택한 클립 앞 / 뒤로 이동 (끌어도 됨)'},
 {action:'undo',keys:['⌘/Ctrl','Z'],en:'Undo (add Shift to redo)',ko:'실행 취소 (Shift를 더하면 다시 실행)'},
 {action:'zoom',keys:['+','−'],en:'Zoom timeline in / out',ko:'타임라인 확대 / 축소'},
 {action:'help',keys:['?'],en:'Show these shortcuts',ko:'단축키 보기'},
];
