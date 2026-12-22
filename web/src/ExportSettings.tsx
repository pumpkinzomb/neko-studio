import {useSyncExternalStore} from 'react';
import {parseOutput,frameRates,resolutions,qualities,type OutputSettings} from './outputSettings';
import './exportSettings.css';

const event='neko-export-profile';
const fallback=new Map<string,string>();
function subscribe(update:()=>void){
 window.addEventListener(event,update);window.addEventListener('storage',update);
 return ()=>{window.removeEventListener(event,update);window.removeEventListener('storage',update)};
}
export function useOutput(project:string,shortEdge?:number){
 const key='neko.output.v1.'+encodeURIComponent(project);
 const value=useSyncExternalStore(subscribe,()=>{
   if(fallback.has(key))return fallback.get(key)!;
   try{return localStorage.getItem(key)}catch{return null}
 });
 function change(profile:OutputSettings){
   const json=JSON.stringify(profile);
   try{localStorage.setItem(key,json);fallback.delete(key)}catch{fallback.set(key,json)}
   window.dispatchEvent(new Event(event));
 }
 return [parseOutput(value,shortEdge),change] as const;
}
export function ExportSettings({output,onChange,ko,busy,portrait}:{output:OutputSettings;onChange:(v:OutputSettings)=>void;ko:boolean;busy:boolean;portrait:boolean}){
 const {resolution,fps,quality}=output;
 const long=resolution*16/9;
 return <div className="export-settings" role="group" aria-label={ko?'내보내기 설정':'Export settings'}>
  <label>{ko?'해상도':'Resolution'}
    <select disabled={busy} value={resolution} onChange={e=>onChange({...output,resolution:Number(e.target.value) as OutputSettings['resolution']})}>
     {resolutions.map(n=><option key={n} value={n}>{n===2160?'4K · 2160p':n+'p'}</option>)}
    </select>
  </label>
  <label>FPS<select disabled={busy} value={fps} onChange={e=>onChange({...output,fps:Number(e.target.value) as OutputSettings['fps']})}>
    {frameRates.map(n=><option key={n}>{n}</option>)}
  </select></label>
  <label>{ko?'화질':'Quality'}<select disabled={busy} value={quality} onChange={e=>onChange({...output,quality:e.target.value as OutputSettings['quality']})}>
   {qualities.map((q,i)=><option key={q} value={q}>{(ko?['용량 절약','표준','고화질']:['Compact','Standard','High'])[i]}</option>)}
  </select></label>
  <small>{portrait?resolution:long} × {portrait?long:resolution} · H.264<br/>{ko?'미리보기':'Preview'} 540p · {fps} fps</small>
 </div>
}
