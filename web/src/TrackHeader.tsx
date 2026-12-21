import {trackContext} from './trackContext';
import {useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronRight,ChevronDown,Film,Type,Music,Image,Volume2} from 'lucide-react';

export function TrackHeader({id,name,ko,folded,toggle,reset}:{id:string;name:string;ko:boolean;folded:boolean;toggle:()=>void;reset:()=>void}){
 const Icon=id==='v1'?Film:id==='text'?Type:id==='image'?Image:id==='sound'?Volume2:Music;
 const Arrow=folded?ChevronRight:ChevronDown;
 const [open,set]=useState(false),trigger=useRef<HTMLDivElement>(null),point=useRef({x:0,y:0}),box=useRef<HTMLDivElement>(null);
 const action=folded?(ko?'펼치기':'Expand'):(ko?'접기':'Collapse');
 function close(){set(false);trigger.current?.focus({preventScroll:true})}
 useLayoutEffect(()=>{
  const el=box.current,btn=trigger.current;
  if(!open||!el||!btn)return;
  const pos=point.current;
  el.style.left=Math.max(4,Math.min(pos.x,innerWidth-el.offsetWidth-6))+'px';
  el.style.top=Math.max(4,Math.min(pos.y,innerHeight-el.offsetHeight-6))+'px';
  el.querySelector('button')?.focus({preventScroll:true});
  function outside(e:Event){
   if(!el?.contains(e.target as Node)&&!btn?.contains(e.target as Node))set(false);
  }
  document.addEventListener('pointerdown',outside,true);
  document.addEventListener('focusin',outside,true);
  window.addEventListener('scroll',outside,true);
  return ()=>{
   document.removeEventListener('pointerdown',outside,true);
   document.removeEventListener('focusin',outside,true);
   window.removeEventListener('scroll',outside,true);
  };
 },[open]);
 return <div {...trackContext()} className="track-name base-track" ref={trigger} aria-expanded={open} aria-label={name} onContextMenu={e=>{e.preventDefault();e.stopPropagation();const r=e.currentTarget.getBoundingClientRect();point.current={x:e.clientX||r.left,y:e.clientY||r.bottom};set(true)}}>
  <button type="button" aria-label={action+' '+name} aria-expanded={!folded} onClick={toggle}><Arrow size={12}/></button>
  <Icon size={12}/><span title={name}>{name}</span>
  {open&&createPortal(<div className="lane-menu" role="menu" aria-label={name} ref={box} onKeyDown={e=>{
   e.stopPropagation();
   if(e.key==='Escape'){e.preventDefault();close()}
   if(['ArrowUp','ArrowDown'].includes(e.key)){
    e.preventDefault();const items=e.currentTarget.querySelectorAll('button');
    items[document.activeElement===items[0]?1:0].focus();
   }
  }}>
  <small>{name}</small>
  <button role="menuitem" onClick={()=>{toggle();close()}}>{action}</button>
  <button role="menuitem" onClick={()=>{reset();close()}}>{ko?'높이 초기화':'Reset height'}</button>
  </div>,document.body)}
 </div>;
}
