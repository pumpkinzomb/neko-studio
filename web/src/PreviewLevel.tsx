import {useEffect,useState} from 'react';
import {Volume2,VolumeX} from 'lucide-react';
import './previewLevel.css';

const key='neko.monitor.level.v1';
function readLevel(){
  try{
   const v=JSON.parse(localStorage.getItem(key)??'null');
   if(v&&Number.isInteger(v.percent)&&v.percent>=0&&v.percent<=100&&typeof v.muted==='boolean')
    return {percent:Number(v.percent),muted:Boolean(v.muted)};
  }catch{}
  return {percent:50,muted:false};
}
export function usePreviewLevel(active:boolean){
 const [value,set]=useState(readLevel);
 useEffect(()=>{if(active)set(readLevel())},[active]);
 function change(percent:number,muted:boolean){
  const next={percent,muted};set(next);
  try{localStorage.setItem(key,JSON.stringify(next))}catch{}
 }
 return {...value,change,level:value.muted?0:value.percent/100};
}
export function PreviewLevel({control,ko}:{control:ReturnType<typeof usePreviewLevel>;ko:boolean}){
 const {percent,muted,change,level}=control;
 const silent=level===0, Icon=silent?VolumeX:Volume2;
 const label=ko?'미리듣기 음량 · 출력에 영향 없음':'Preview volume · does not affect export';
 return <div className="monitor-level" title={label}>
 <button type="button" aria-label={silent?(ko?'미리듣기 소리 켜기':'Unmute preview'):(ko?'미리듣기 음소거':'Mute preview')} aria-pressed={silent} onClick={()=>change(percent||50,!silent)}><Icon size={15}/></button>
 <input type="range" aria-label={label} min={0} max={100} value={muted?0:percent} onChange={e=>change(+e.target.value,false)}/>
 <output>{muted?0:percent}%</output></div>
}
