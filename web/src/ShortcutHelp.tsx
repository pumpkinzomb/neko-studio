import {useEffect,useId,useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import {Keyboard} from 'lucide-react';
import {SHORTCUTS,type ActionType} from './timelineKeys';
import './timelineKeys.css';

/** "?" popover listing the timeline shortcuts an editor supports. */
export function ShortcutHelp({ko,open,setOpen,actions}:{ko:boolean;open:boolean;setOpen:(open:boolean)=>void;actions:ActionType[]}){
 const id=useId();
 const box=useRef<HTMLSpanElement>(null);
 const button=useRef<HTMLButtonElement>(null);
 const label=ko?'키보드 단축키':'Keyboard shortcuts';
 useEffect(()=>{
   if(!open)return;
   function away(e:PointerEvent){if(e.target instanceof Node&&!box.current?.contains(e.target))setOpen(false)}
   function escape(e:KeyboardEvent){if(e.key==='Escape')setOpen(false)}
   window.addEventListener('pointerdown',away);window.addEventListener('keydown',escape);
   return ()=>{window.removeEventListener('pointerdown',away);window.removeEventListener('keydown',escape)};
 },[open,setOpen]);
 // Fixed to the viewport so timeline containers with overflow:hidden never clip it; flips above when short of room.
 const [place,setPlace]=useState<CSSProperties>();
 useLayoutEffect(()=>{
   if(!open){setPlace(undefined);return}
   const fit=()=>{
     const r=button.current?.getBoundingClientRect();if(!r)return;
     const right=Math.max(8,window.innerWidth-r.right);
     const below=window.innerHeight-r.bottom,above=r.top;
     setPlace(below>=320||below>=above?{top:r.bottom+6,right,maxHeight:Math.max(160,below-14)}:{bottom:window.innerHeight-r.top+6,right,maxHeight:Math.max(160,above-14)});
   };
   fit();
   window.addEventListener('resize',fit);window.addEventListener('scroll',fit,true);
   return ()=>{window.removeEventListener('resize',fit);window.removeEventListener('scroll',fit,true)};
 },[open]);
 const rows=SHORTCUTS.filter(r=>actions.includes(r.action));
 return <span className="tl-keys" ref={box}>
   <button ref={button} type="button" className="tl-keys-button" aria-label={label} title={label+' (?)'} aria-expanded={open} aria-controls={id}
     onClick={()=>setOpen(!open)}><Keyboard size={14} aria-hidden="true"/><kbd aria-hidden="true">?</kbd></button>
   {open&&<div id={id} className="tl-keys-pop" role="dialog" aria-label={label} style={place}
     onKeyDown={e=>{if(e.key==='Escape'||e.key==='?'){e.stopPropagation();e.preventDefault();setOpen(false);button.current?.focus()}}}>
     <strong>{label}</strong>
     <dl>{rows.map(r=><div key={r.en}>
       <dt>{r.keys.map((k,i)=><kbd key={i}>{k}</kbd>)}</dt><dd>{ko?r.ko:r.en}</dd>
     </div>)}</dl>
     <small>{ko?'재생 위치를 끌 때 Option/Alt를 누르면 스냅을 끕니다.':'Hold Option/Alt while dragging the playhead to turn off snapping.'}</small>
   </div>}
 </span>;
}
