import {trackContext} from './trackContext';
import type {ImportSource} from './sourceLength';
import {trackLabel,timelineRows,addRow,removeRow,patchRow,orderRow,roleName,layerName,isStill,isSound,type Track} from './tracks';
import {Lock,EyeOff,VolumeX,ChevronRight,ChevronDown,Film,Type,Music} from 'lucide-react';
import {snapMove,snapPoints} from './trimModel';
import {useEffect,useLayoutEffect,useRef,useState,type DragEvent,type MouseEvent} from 'react';
import {createPortal} from 'react-dom';
import {arrangement,type Draft} from './manualModel';
import {activeLanes,lanes,place,shiftGroup,sceneAt,setLane,type Lane,type Source} from './laneEdit';
import {frameStep} from './TimelineZoom';
import type {Artifact} from './types';
import './laneMenu.css';

export type LaneProps={draft:Draft;commit:(next:Draft,ms?:number)=>void;busy:boolean};
type Menu={x:number;y:number;ms:number;lane?:Lane;slot?:number;id?:string};
type Props=LaneProps & {dropLayer:(e:DragEvent,lane:number,ms:number)=>void;importSource:ImportSource;main:Draft;fps:number;clipWave:(path:string,sourceMs:number,durationMs:number,muted?:boolean,rate?:number,gain?:number)=>React.ReactNode;snap:boolean;handles:(track:Lane)=>React.ReactNode;ko:boolean;assets:Artifact[];at:number;jump:(ms:number)=>void};
export function useLaneMenu({dropLayer,importSource,fps,clipWave,snap,handles,draft,main,commit,busy,ko,assets,at,jump}:Props){
 const [menu,open]=useState<Menu>();
 const [notice,tell]=useState('');
 const [hover,setHover]=useState<{lane:Lane;ms:number;snapped:boolean}>();
 const box=useRef<HTMLDivElement>(null);
 const drag=useRef<{source:Source;offset:number;duration:number}>();
 const {clips}=draft;
 const [selection,select]=useState<{items:typeof draft.overlays;slots:number[]}>({items:undefined,slots:[]});
 const items=clips[0]?.inserts;
 const picked=selection.items===items?selection.slots:[];
 useEffect(()=>{
   if(!picked.length)return;
   const clear=(e:KeyboardEvent)=>{if(e.key==='Escape')select({items,slots:[]})};
   window.addEventListener('keydown',clear);
   return ()=>window.removeEventListener('keydown',clear);
 },[selection,items]);
 // Also compact unused custom tracks on narrow screens.
 const [narrow,setNarrow]=useState(()=>window.innerWidth<=760);
 useEffect(()=>{
   const mq=window.matchMedia('(max-width:760px)');
   const update=()=>setNarrow(mq.matches);
   mq.addEventListener('change',update);return()=>mq.removeEventListener('change',update);
 },[]);
 const list=timelineRows(draft,narrow,hover?.lane);
 const enabled=list.map(t=>t.id);
 const [editing,rename]=useState<number>();
 function finish(row:Track,name:string){
   rename(undefined);if(name.trim()&&name.trim()!==row.name)commit(patchRow(draft,row.id,{name:name.trim().slice(0,32)}));
 }
 const labels=list.map(row=>{
   const label=trackLabel(row,list,ko);
   const Icon=row.locked?Lock:row.hidden?(row.type==='audio'?VolumeX:EyeOff):row.type==='text'?Type:row.type==='audio'?Music:Film;
   const Fold=row.collapsed?ChevronRight:ChevronDown;
   return <div key={row.id} className="track-name" {...trackContext()} aria-label={label} data-id={row.id} draggable={!busy&&!editing&&!row.locked}
    onDragStart={e=>{e.stopPropagation();e.dataTransfer.setData('application/x-track',String(row.id))}}
    onDragOver={e=>e.preventDefault()} onDrop={e=>{e.stopPropagation();e.preventDefault();if(!busy)commit(orderRow(draft,+e.dataTransfer.getData('application/x-track'),row.id))}}
    onContextMenu={e=>show(e,row.id)}>
   {editing===row.id?<input autoFocus defaultValue={row.name} maxLength={32} onFocus={e=>e.target.select()}
     onBlur={e=>finish(row,e.target.value)} onKeyDown={e=>{e.stopPropagation();if(e.nativeEvent.isComposing)return;if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){e.currentTarget.value=row.name;e.currentTarget.blur()}}}/>:
   <><button disabled={busy} aria-expanded={!row.collapsed} aria-label={(row.collapsed?(ko?'펼치기':'Expand'):(ko?'접기':'Collapse'))+' '+label} onClick={()=>commit(patchRow(draft,row.id,{collapsed:!row.collapsed}))}><Fold size={12}/></button>
   <Icon size={12}/><span title={label} onDoubleClick={()=>!busy&&rename(row.id)}>{label}</span>
   </>}
   </div>;
 });
 const {total,starts}=arrangement(clips);
 const t=(kr:string,en:string)=>ko?kr:en;
 const pct=(ms:number)=>100*ms/Math.max(1,total)+'%';
 const playable=assets.filter(f=>/^(local|uploads)\//.test(f.path));
 useEffect(()=>{if(notice){const timer=setTimeout(()=>tell(''),4200);return()=>clearTimeout(timer)}},[notice]);
 useEffect(()=>{open(undefined);setHover(undefined)},[busy,draft]);
 useLayoutEffect(()=>{
   const el=box.current;if(!menu||!el)return;
   el.style.left=Math.max(6,Math.min(menu.x,innerWidth-el.offsetWidth-6))+'px';
   el.style.top=Math.max(6,Math.min(menu.y,innerHeight-el.offsetHeight-6))+'px';
   const before=document.activeElement;
   el.querySelector('button')?.focus({preventScroll:true});
   function outside(e:Event){if(!el?.contains(e.target as Node))open(undefined)}
   function close(){open(undefined)}
   document.addEventListener('pointerdown',outside,true);
   document.addEventListener('scroll',outside,true);
   window.addEventListener('resize',close);
   return ()=>{
    document.removeEventListener('pointerdown',outside,true);
    document.removeEventListener('scroll',outside,true);
    window.removeEventListener('resize',close);
    if(before instanceof HTMLElement&&before.isConnected&&document.activeElement===document.body)before.focus({preventScroll:true});
   };
 },[menu]);
 function msAt(el:HTMLElement,x:number){
   const r=el.getBoundingClientRect();
   return frameStep(total*(x-r.left)/Math.max(1,r.width),0,total,fps);
 }
 function show(e:MouseEvent<HTMLElement>,lane?:Lane,id?:string,ms=at,slot?:number){
   e.stopPropagation();e.preventDefault();if(busy)return;
   const r=e.currentTarget.getBoundingClientRect();
   open({x:e.clientX||r.left,y:e.clientY||r.bottom,ms,lane,id,slot});
 }
 function put(source:Source,lane:Lane,ms:number){
   if(busy)return;
   const result=place(draft,source,lane,ms);
   if(typeof result==='string'){
     tell(result==='locked'?t('잠긴 트랙입니다','Track locked'):result==='occupied'?t('같은 트랙의 다른 클립과 겹쳐요. 다른 트랙을 선택하세요.','Clips overlap on this track. Choose another lane.'):
       result==='short'?t('대상 씬이 더 짧아요. 먼저 길이를 줄여 주세요.','Destination too short. Trim the overlay first.'):
       t('트랙에 맞는 미디어를 선택하세요.','Choose compatible media.'));
     return;
   }
   tell('path' in source&&source.duration?t('메인 영상은 그대로 두고 독립 클립으로 추가했어요.','Added an independent clip. Main video is unchanged.'):'');
   commit(result.draft,result.ms);
 }
 const index=menu?.id?clips.findIndex(c=>c.id===menu.id):sceneAt(draft,menu?.ms??at);
 const c=clips[index];
 const item=menu?.slot!=null?c?.inserts?.[menu.slot]:undefined;
 const row=list.find(t=>t.id===menu?.lane);
 const handle=(e:DragEvent<HTMLElement>,lane:Lane,drop:boolean)=>{
   e.preventDefault();e.stopPropagation();
   if(busy)return;
   const el=e.currentTarget;
   const raw=msAt(el,e.clientX);
   const local=drag.current;
   if(!drop){
     const scroller=el.parentElement?.parentElement;
     if(scroller&&scroller.scrollWidth>scroller.clientWidth){
       const edge=scroller.getBoundingClientRect();
       if(e.clientX<edge.left+22)scroller.scrollLeft-=18;
       if(e.clientX>edge.right-22)scroller.scrollLeft+=18;
     }
   }
   const dest=sceneAt(draft,raw);
   const origin=starts[dest],end=starts[dest+1]??total;
   const proposed=frameStep(raw-(local?.offset||0),0,total,fps);
   const length=local?.duration??Math.min(3000,Math.max(100,end-proposed));
   const source=local?.source;
   const points=snap&&!e.altKey?snapPoints(draft,at,
      source&&'id' in source?source:undefined):[];
   if(snap&&!e.altKey)points.push(...snapPoints(main,at));
   const {ms,snapped}=snapMove(proposed,length,local?0:origin,local?total+length:end+length,points,Math.min(400,7*total/Math.max(1,el.clientWidth)));
   if(!drop){
     e.dataTransfer.dropEffect=local?'move':'copy';
     setHover({lane,ms,snapped});return;
   }
   drag.current=undefined;setHover(undefined);
   if(source&&'slot' in source&&source.slot!=null&&picked.length>1&&picked.includes(source.slot)){
     if(source.lane!==lane||!items)return tell(t('묶음은 원래 트랙에서 좌우로 이동하세요.','Move the group horizontally on its original tracks.'));
     const next=shiftGroup(draft,picked,ms-items[source.slot].at);
     if(typeof next==='string')return tell(next==='negative'?t('시작점보다 앞이에요.','Before timeline start.'):
       next==='locked'?t('잠긴 트랙이 있어요.','A track is locked.'):t('다른 클립과 겹쳐요.','Overlaps another clip.'));
     select({items:next.clips[0].inserts,slots:picked});
     tell('');commit(next,ms);return;
   }
   if(local)return put(local.source,lane,ms);
   const rawIndex=e.dataTransfer.getData('scene');
   if(rawIndex!==''){
     const clip=main.clips[Number(rawIndex)];
     if(clip)put({path:clip.path,sourceMs:clip.startMs,rate:clip.rate,duration:clip.durationMs},lane,ms);
     return;
   }
   dropLayer(e,lane,ms);
 };
 const rows=list.map(({id:lane,locked,hidden,type,collapsed})=><div data-type={type} key={lane} data-lane={lane} className="insert-lane" data-over={hover?.lane===lane}
  title={t('미디어를 끌어 넣거나 우클릭하세요 · V1은 복사','Drop media or right-click · V1 copies here')}
  onClick={e=>{if(e.target===e.currentTarget)select({items,slots:[]})}}
  onContextMenu={e=>show(e,lane,undefined,msAt(e.currentTarget,e.clientX))}
  onDragOver={e=>handle(e,lane,false)} onDrop={e=>handle(e,lane,true)}
  onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setHover(undefined)}}>
  {clips.flatMap((clip,i)=>(clip.inserts??[]).map((v,slot)=>{
    if(v.lane!==lane)return null;
    const start=starts[i]+v.at;
    return <button key={clip.id+':'+slot} aria-pressed={picked.includes(slot)} title={(v.shape?layerName(v,ko):v.label||v.path)+t(' · Shift+클릭으로 여러 클립 선택',' · Shift-click to select multiple clips')} draggable={!busy&&!locked} data-muted={!!v.hidden||!!hidden}
      onContextMenu={e=>show(e,lane,clip.id,start,slot)}
      onDragStart={e=>{
        const r=e.currentTarget.getBoundingClientRect();
        if(!picked.includes(slot))select({items,slots:[]});
        drag.current={duration:v.duration,source:{id:clip.id,lane,slot},offset:Math.round(v.duration*Math.min(1,Math.max(0,e.clientX-r.left)/Math.max(1,r.width)))};
        e.dataTransfer.setData('application/x-neko-overlay',clip.id);e.dataTransfer.effectAllowed='move';
      }} onDragEnd={()=>{drag.current=undefined;setHover(undefined)}}
      onClick={e=>{
        e.stopPropagation();
        if(e.shiftKey||e.metaKey||e.ctrlKey){
          if(!busy&&!locked)select({items,slots:picked.includes(slot)?picked.filter(x=>x!==slot):[...picked,slot]});
          return;
        }
        select({items,slots:locked?[]:[slot]});jump(start);
      }} style={{left:pct(start),width:pct(v.duration)}}>
      {v.keyframes?.filter(k=>k.ms>=0&&k.ms<v.duration).map(k=><b className="motion-diamond" key={k.ms} aria-hidden="true" style={{left:100*k.ms/v.duration+'%'}}>◆</b>)}
      {v.hidden?'◌ ':''}{layerName(v,ko)}{!collapsed&&clipWave(v.path,v.sourceMs,v.duration,(type!=='audio'&&!v.sourceAudio)||!!hidden||!!v.hidden,v.rate,v.gain)}</button>
  }))}
  {!locked&&!collapsed&&handles(lane)}
  {hover?.lane===lane&&<span className="drop-marker" data-snapped={hover.snapped} style={{left:pct(hover.ms)}}/>}
 </div>);
 const popup=menu&&c&&createPortal(<div ref={box} className="lane-menu" role="menu" aria-label={t('트랙 편집','Track editing')}
   onClick={e=>e.stopPropagation()} onContextMenu={e=>e.preventDefault()} onKeyDown={e=>{
    e.stopPropagation();
    if(e.key==='Escape'||e.key==='Tab')open(undefined);
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();const buttons=Array.from(e.currentTarget.querySelectorAll('button'));
      buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement)+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
    }
   }}>
   <small>{row?trackLabel(row,list,ko):t('트랙','Tracks')} · {(menu.ms/1000).toFixed(2)}s</small>
   {row&&<>
   <button role="menuitem" onClick={()=>{open(undefined);commit(patchRow(draft,row.id,{collapsed:!row.collapsed}))}}>{row.collapsed?t('펼치기','Expand'):t('접기','Collapse')}</button>
   {item&&!row.locked&&<>
    {row.type==='visual'&&!item.shape&&!isStill(item.path)&&<button role="menuitem" onClick={()=>{open(undefined);commit({...draft,clips:clips.map(x=>x===c?{...x,inserts:x.inserts?.map(v=>v===item?{...v,sourceAudio:!v.sourceAudio}:v)}:x)})}}>{item.sourceAudio?t('영상 음소거','Mute video audio'):t('영상 소리 켜기','Enable video audio')}</button>}
    <button role="menuitem" onClick={()=>{open(undefined);jump(starts[index]+item.at)}}>{t('클립 시작점으로','Go to clip')}</button>
    {list.filter(l=>l.type===row.type&&!l.locked&&l.id!==row.id).map(l=><button key={l.id} onClick={()=>{open(undefined);put({id:c.id,lane:row.id,slot:menu.slot},l.id,starts[index]+item.at)}}>{t('이동','Move')} → {l.name}</button>)}
    <button onClick={()=>commit({...draft,clips:clips.map(x=>x===c?{...c,inserts:c.inserts?.map(v=>v===item?{...v,hidden:!v.hidden}:v)}:x)})}>{item.hidden?t('클립 표시','Show clip'):t('클립 숨기기','Hide clip')}</button>
    <button onClick={()=>commit({...draft,clips:clips.map(x=>x===c?{...c,inserts:c.inserts?.filter(v=>v!==item)}:x)})}>{t('이 클립만 제거','Remove clip')}</button>
   </>}
   {!item&&!row.locked&&(row.type==='text'?<button onClick={()=>{open(undefined);put({path:'',label:t('새 텍스트','New text')},row.id,menu.ms)}}>＋ {t('텍스트','Text')}</button>:
    playable.filter(f=>row.type==='audio'?!isStill(f.path):!isSound(f.path)).map(f=><button key={f.path} onClick={()=>{open(undefined);importSource(f,row.id,menu.ms)}}>＋ {f.name}</button>))}
   <button onClick={()=>{open(undefined);rename(row.id)}}>{t('이름 변경','Rename')}</button>
   <button onClick={()=>commit(patchRow(draft,row.id,{locked:!row.locked}))}>{row.locked?t('잠금 해제','Unlock'):t('잠금','Lock')}</button>
   <button onClick={()=>commit(patchRow(draft,row.id,{hidden:!row.hidden}))}>{row.type==='audio'?(row.hidden?t('음소거 해제','Unmute'):t('음소거','Mute')):row.hidden?t('표시','Show'):t('숨기기','Hide')}</button>
   <button onClick={()=>commit(addRow(draft,row.type,ko,row))}>{t('트랙 복제','Duplicate track')}</button>
   {!row.locked&&<button className="lane-remove" onClick={()=>{
     const n=clips.reduce((n,c)=>n+(c.inserts??[]).filter(v=>v.lane===row.id).length,0);
     open(undefined);if(!n||window.confirm(t(row.name+' 트랙과 클립 '+n+'개를 제거할까요?', 'Remove '+row.name+' and '+n+' clips?')))commit(removeRow(draft,row.id));
   }}>{t('트랙 제거','Remove track')}</button>}
   </>}
   {(['visual','text','audio'] as const).map(k=><button role="menuitem" key={k} onClick={()=>commit(addRow(draft,k,ko))}>＋ {roleName(k,ko)}</button>)}
 </div>,document.body);
 return {labels,list,rows,enabled,popup,notice:notice||(picked.length>1?t(picked.length+'개 선택 · 좌우로 이동 · Esc 해제',picked.length+' selected · drag horizontally · Esc clears'):''),show,msAt};
}
