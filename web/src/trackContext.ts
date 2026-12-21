import type {KeyboardEvent,PointerEvent} from 'react';

// Route keyboard and touch through the same context menu as a secondary click.
export function trackContext(){
 let timer:ReturnType<typeof setTimeout>|undefined;
 let x=0,y=0;
 const cancel=()=>clearTimeout(timer);
 const show=(el:HTMLElement,left:number,top:number)=>{
   if(el.isConnected)el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:left,clientY:top}));
 };
 return {
  tabIndex:0,'aria-haspopup':'menu' as const,
  onKeyDown:(e:KeyboardEvent<HTMLElement>)=>{
   if(e.target!==e.currentTarget||!(e.key==='ContextMenu'||e.key==='F10'&&e.shiftKey))return;
   e.preventDefault();e.stopPropagation();
   const r=e.currentTarget.getBoundingClientRect();show(e.currentTarget,r.left,r.bottom);
  },
  onPointerDown:(e:PointerEvent<HTMLElement>)=>{
   cancel();if(e.pointerType!=='touch'||(e.target as Element).closest('button,input'))return;
   x=e.clientX;y=e.clientY;const el=e.currentTarget;
   timer=setTimeout(()=>show(el,x,y),520);
  },
  onPointerMove:(e:PointerEvent<HTMLElement>)=>{if(Math.hypot(x-e.clientX,y-e.clientY)>8)cancel()},
  onPointerUp:cancel,onPointerLeave:cancel,onPointerCancel:cancel
 };
}
