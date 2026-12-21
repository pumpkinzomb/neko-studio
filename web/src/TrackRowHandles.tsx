import type {Track} from './tracks';
import {useEffect,useRef,useState} from 'react';
import {clampSize,defaultSizes,maximum,minimum,readSizes,type Row} from './trackSize';
import './trackSize.css';

function load(key:string):Record<string,number>{
 try{return readSizes(localStorage.getItem(key))}catch{return defaultSizes}
}
export function useTrackSize(project:string,enabled:Track[],ko:boolean,fxRows:string[]){
 const key='neko.track-heights.v1.'+encodeURIComponent(project);
 const [sizes,set]=useState(()=>load(key));
 const drag=useRef<{row:Row;start:number;y:number;pointer:number}>();
 const [active,mark]=useState<Row>();
 const rows:Row[]=[...enabled.map(l=>('v'+l.id) as Row),'v1',...fxRows as Row[],'audio'];
 const names:Record<string,string>=ko?{v1:'V1',v2:'V2',v3:'V3',audio:'음성',text:'자막',image:'이미지',sound:'효과음'}:
   {v1:'V1',v2:'V2',v3:'V3',audio:'Audio',text:'Text',image:'Image',sound:'SFX'};
 const collapsed=new Set(enabled.filter(t=>t.collapsed).map(t=>'v'+t.id));
 const foldKey=key+'.folded';
 function readFolded():string[]{
   try{const data=JSON.parse(localStorage.getItem(foldKey)||'[]');return Array.isArray(data)?data.filter(x=>['v1','text','audio','sound','image'].includes(x)):[]}catch{return []}
 }
 const [folds,setFolds]=useState(readFolded);
 for(const r of folds)collapsed.add(r);
 function toggle(row:string){
   const next=folds.includes(row)?folds.filter(x=>x!==row):[...folds,row];
   setFolds(next);
   try{localStorage.setItem(foldKey,JSON.stringify(next))}catch{}
 }
 function reset(row:string){
   if(folds.includes(row))toggle(row);
   apply(row as Row,initial(row as Row));
 }
 const initial=(r:Row)=>enabled.some(t=>t.type==='audio'&&r==='v'+t.id)?76:(defaultSizes as Record<string,number>)[r]??38;
 const height=(r:Row)=>collapsed.has(r)?22:sizes[r]??initial(r);
 enabled.forEach(t=>names['v'+t.id]=t.name);
 function apply(row:Row,n:number,save=true){
   const next={...sizes,[row]:clampSize(row,n)};
   set(next);
   if(save)try{localStorage.setItem(key,JSON.stringify(next))}catch{/* Session-only sizing. */}
 }
 function cancel(){
   const g=drag.current;
   if(g)set(s=>({...s,[g.row]:g.start}));
   drag.current=undefined;mark(undefined);
 }
 useEffect(()=>{
    drag.current=undefined;mark(undefined);set(load(key));setFolds(readFolded());
    function escape(e:KeyboardEvent){if(e.key==='Escape')cancel()}
    window.addEventListener('blur',cancel);window.addEventListener('keydown',escape);
    return ()=>{window.removeEventListener('blur',cancel);window.removeEventListener('keydown',escape)};
 },[key]);
 const gridTemplateRows=['21px','24px',...rows.map(r=>height(r)+'px')].join(' ');
 const handles=<div className="row-sizes" style={{gridTemplateRows}}>
  {rows.map((row,i)=>collapsed.has(row)?null:<div key={row} role="separator" aria-orientation="horizontal"
    aria-label={names[row]+(ko?' 트랙 높이':' track height')} tabIndex={0}
    title={ko?'드래그로 높이 조절 · 두 번 클릭하면 기본 높이':'Drag to resize · Double-click to reset'}
    aria-valuemin={minimum(row)} aria-valuemax={maximum(row)} aria-valuenow={height(row)}
    data-track={row} data-active={active===row} style={{gridRow:i+3}}
    onPointerDown={e=>{
      if(e.button!==0||drag.current)return;
      e.preventDefault();e.stopPropagation();
      try{e.currentTarget.setPointerCapture(e.pointerId)}catch{/* pointer released */}
      drag.current={row,start:height(row),y:e.clientY,pointer:e.pointerId};mark(row);
    }}
    onPointerMove={e=>{
      const g=drag.current;
      if(g?.pointer===e.pointerId)apply(g.row,g.start+e.clientY-g.y,false);
    }}
    onPointerUp={e=>{
      const g=drag.current;
      if(g?.pointer!==e.pointerId)return;
      drag.current=undefined;mark(undefined);apply(g.row,g.start+e.clientY-g.y);
    }} onPointerCancel={cancel} onLostPointerCapture={cancel}
    onDoubleClick={()=>apply(row,initial(row))}
    onKeyDown={e=>{
      if(!['ArrowUp','ArrowDown','Home'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();
      apply(row,e.key==='Home'?initial(row):height(row)+(e.key==='ArrowUp'?-1:1)*(e.shiftKey?16:4));
    }}>
    {active===row&&<b>{height(row)} px</b>}
  </div>)}
 </div>;
 return {gridTemplateRows,handles,collapsed,toggle,reset};
}
