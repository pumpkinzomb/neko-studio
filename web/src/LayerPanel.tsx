import {useState,type DragEvent} from 'react';
import {ArrowDown,ArrowUp,Copy,Eye,EyeOff,Film,GripVertical,Lock,Music,Trash2,Type,Unlock,Volume2,VolumeX} from 'lucide-react';
import {trackLabel,baseLayers,addRow,orderRow,patchRow,removeRow,roleName,tracks,type Track} from './tracks';
import type {Draft} from './manualModel';

type Props={openBase:(t:Track['type'])=>void;detach?:()=>void;view:Draft;ko:boolean;busy:boolean;selected:number|undefined;choose:(id:number)=>void;
 commit:(next:Draft)=>void;dropMedia:(e:DragEvent,lane:number)=>void};
export function LayerPanel({openBase,detach,view,ko,busy,selected,choose,commit,dropMedia}:Props){
 const rows=tracks(view);
 const t=(kr:string,en:string)=>ko?kr:en;
 const index=rows.findIndex(row=>row.id===selected),current=rows[index];
 const [over,hover]=useState<number>();
 function create(type:Track['type'],source?:Track){
   const next=addRow(view,type,ko,source);
   commit(next);choose(next.nextTrack!-1);
 }
 function remove(row:Track){
   const count=view.clips[0].inserts?.filter(item=>item.lane===row.id).length??0;
   if(count&&!confirm(t(row.name+' 레이어와 항목 '+count+'개를 삭제할까요?','Remove '+row.name+' and its '+count+' item(s)?')))return;
   commit(removeRow(view,row.id));
   const neighbor=rows[index+1]??rows[index-1];if(neighbor)choose(neighbor.id);
 }
 return <fieldset className="layer-panel" disabled={busy} aria-label={t('레이어 관리','Manage layers')}>
  <div className="layer-create">{(['visual','text','audio'] as const).map(type=>
   <button key={type} type="button" onClick={()=>create(type)}>＋ {roleName(type,ko)}</button>)}</div>
  <div className="layer-stack">
   {rows.map(row=>{
     const label=trackLabel(row,rows,ko);
     const Icon=row.type==='visual'?Film:row.type==='audio'?Music:Type;
     const Visibility=row.type==='audio'?(row.hidden?VolumeX:Volume2):(row.hidden?EyeOff:Eye);
     const Padlock=row.locked?Lock:Unlock;
     const visibility=(row.hidden?t('표시','Show'):t('숨기기','Hide'))+' '+row.name;
     const lock=(row.locked?t('잠금 해제','Unlock'):t('잠금','Lock'))+' '+row.name;
     return <div key={row.id} className="layer-row" data-active={row.id===selected||undefined} data-over={over===row.id||undefined}
       onClick={()=>choose(row.id)}
       onDragOver={e=>{if(!busy&&e.dataTransfer.types.some(x=>['application/x-track','media','Files'].includes(x))){e.preventDefault();hover(row.id)}}}
       onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))hover(undefined)}}
       onDrop={e=>{
         e.preventDefault();e.stopPropagation();hover(undefined);if(busy)return;
         const from=Number(e.dataTransfer.getData('application/x-track'));
         if(from){commit(orderRow(view,from,row.id));choose(from)}
         else {choose(row.id);dropMedia(e,row.id)}
       }}>
       <span draggable={!busy&&!row.locked} onDragStart={e=>e.dataTransfer.setData('application/x-track',String(row.id))} className="layer-grip"><GripVertical size={14}/></span>
       <button type="button" aria-label={visibility} title={visibility} onClick={()=>commit(patchRow(view,row.id,{hidden:!row.hidden}))}><Visibility size={15}/></button>
       <button type="button" className="layer-title" aria-pressed={selected===row.id} title={label}><Icon size={14}/><span>{label}</span></button>
       <button type="button" aria-label={lock} title={lock} onClick={()=>commit(patchRow(view,row.id,{locked:!row.locked}))}><Padlock size={14}/></button>
     </div>;
   })}
  <div className="base-layers">
   {baseLayers(ko).map(row=>{
     const Icon=row.type==='visual'?Film:row.type==='text'?Type:Music;
     return <button type="button" key={row.id} onClick={()=>openBase(row.type)}><Icon size={13}/> {row.name}</button>
   })}
   {detach&&<button type="button" onClick={detach}>{t('이 클립의 오디오 분리','Detach clip audio')}</button>}
  </div>
  </div>
  {current&&<div className="layer-actions">
    <input key={current.id+':'+current.name} maxLength={32} defaultValue={current.name} aria-label={t('레이어 이름','Layer name')}
      onBlur={e=>{const name=e.currentTarget.value.trim();if(name&&name!==current.name)commit(patchRow(view,current.id,{name}));else e.currentTarget.value=current.name}}
      onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='Escape')e.currentTarget.value=current.name;if(['Escape','Enter'].includes(e.key)){e.stopPropagation();e.currentTarget.blur()}}}/>
    {[-1,1].map(delta=>{const target=rows[index+delta];const label=delta<0?t('위로','Move up'):t('아래로','Move down');return <button type="button" key={delta} disabled={!target||current.locked} title={label} aria-label={label} onClick={()=>commit(orderRow(view,current.id,target.id))}>{delta<0?<ArrowUp size={15}/>:<ArrowDown size={15}/>}</button>})}
    <button type="button" title={t('레이어 복제','Duplicate layer')} aria-label={t('레이어 복제','Duplicate layer')} onClick={()=>create(current.type,current)}><Copy size={14}/></button>
    <button type="button" disabled={current.locked} title={t('레이어 삭제','Remove layer')} aria-label={t('레이어 삭제','Remove layer')} onClick={()=>remove(current)}><Trash2 size={14}/></button>
  </div>}
 </fieldset>;
}
