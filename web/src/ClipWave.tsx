import {memo,useMemo} from 'react';
import {wavePath,type MusicMap} from './musicMap';
import './clipWave.css';

export const ClipWave=memo(function ClipWave({map,sourceMs,durationMs,muted,ko,columns}:{
  map:MusicMap|null|undefined;sourceMs:number;durationMs:number;muted:boolean;ko:boolean;columns:number;
}){
 const path=useMemo(()=>map?wavePath(map.wave,sourceMs/1000,durationMs/1000,columns,true):'',
    [map,sourceMs,durationMs,columns]);
 if(!path)return null;
 const title=muted?(ko?'원본 파형 · 보조 영상 음소거':'Source waveform · overlay muted'):(ko?'원본 오디오 파형':'Source audio waveform');
 return <svg className="clip-wave" data-muted={muted} role="img" aria-label={title}
   viewBox={'0 0 '+columns+' 66'} preserveAspectRatio="none">
   <title>{title}</title>
   <path d={path} stroke="currentColor" strokeWidth={1.4} fill="none"/>
 </svg>;
});
