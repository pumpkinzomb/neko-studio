import {RangeInput} from './TextSelection';
import {typeStyle,TypePanel} from './Typography';
import type {ImportSource} from './sourceLength';
import {useEffect,useRef} from 'react';
import type {Clip} from './manualModel';
import type {Artifact} from './types';
import type {Insert} from './videoLayers';
import {StageItem} from './StageTools';
import {canPlace,isSound,isStill,type Track} from './tracks';

function TimedMedia({src,at,playing,audio,gain}:{src:string;at:number;playing:boolean;audio:boolean;gain:number}){
 const ref=useRef<HTMLVideoElement>(null);
 useEffect(()=>{
   const v=ref.current;if(!v)return;
   v.volume=audio?gain/200:0;
   if(!playing||Math.abs(v.currentTime-at)>.16)v.currentTime=at;
   if(!playing)v.pause();
   else if(v.paused&&!v.ended)void v.play().catch(()=>{});
 },[at,playing,src,gain,audio]);
 return <video className="insert-preview" ref={ref} src={src} muted={!audio} playsInline
   style={{display:audio?'none':'block',objectFit:'contain',pointerEvents:'none'}}/>;
}
export function InsertPreview({item:v,src,time,playing,track,pause,put}:{
 item:Insert;src?:string;time:number;playing:boolean;track:Track;pause:()=>void;put:(item:Insert)=>void;
}){
 const media=src&&<TimedMedia src={src} at={(time-v.at+v.sourceMs)/1000} playing={playing} audio={track.type==='audio'} gain={v.gain??100}/>;
 if(track.type==='audio')return media;
 const text=track.type==='text';
 const free=100-v.size;
 const point=text?{x:v.x/100,y:v.y/100}:{x:(v.size/2+free*v.x/100)/100,y:(v.size/2+free*v.y/100)/100};
 const pos=(n:number)=>free?Math.max(0,Math.min(100,Math.round((n*100-v.size/2)*100/free))):50;
 return <StageItem typography={v.typography} label={track.name} point={point} pause={pause} locked={track.locked}
   style={{zIndex:1,opacity:v.opacity/100,...(text?{color:'white',fontSize:'calc(var(--frame-width)*'+v.size/1000+')',...typeStyle(v.typography)}:{width:v.size+'%',height:v.size+'%'})}}
   save={p=>put({...v,size:text?p.size??v.size:v.size,x:text?Math.round(p.x*100):pos(p.x),y:text?Math.round(p.y*100):pos(p.y)})}
   text={v.label} limit={100} edit={text?(label,typography=v.typography)=>put({...v,label,typography}):undefined}>
   {text?v.label:isStill(v.path)?<img draggable={false} src={src} style={{objectFit:'contain',pointerEvents:'none'}} alt=""/>:media}
 </StageItem>
}

export function InsertControls({importSource,c,assets,time,ko,update,rows}:{
 importSource:ImportSource;rows:Track[];c:Clip;assets:Artifact[];time:number;ko:boolean;update:(patch:Partial<Clip>)=>void;
}){
 const items=c.inserts??[];
 const t=(k:string,e:string)=>ko?k:e;
 return <div className="insert-controls">
 {rows.map(row=>{
   const lane=row.id,text=row.type==='text',audio=row.type==='audio';
   const sources=assets.filter(f=>f.path.startsWith('uploads/')&&(audio?!isStill(f.path):!isSound(f.path)));
   const list=items.filter(x=>x.lane===lane);
   const at=Math.max(0,Math.min(Math.round(time),c.durationMs-100));
   const gap=Math.min(c.durationMs,...list.filter(v=>v.at>at).map(v=>v.at))-at;
   const blocked=row.locked||list.some(v=>v.at<=at&&v.at+v.duration>at);
   function add(path:string){
    if(blocked)return;
    update({inserts:[...items,{lane,path,at,duration:Math.min(3000,gap),sourceMs:0,x:text?50:10,y:text?50:30,size:text?60:40,opacity:100,label:text?t('새 텍스트','New text'):undefined}]});
   }
   return <section key={lane}><b>{row.name}{row.locked?' 🔒':''}</b>
    {text?<button disabled={blocked} onClick={()=>add('')}>＋ {t('텍스트','Text')}</button>:
    <select disabled={blocked} aria-label={row.name} value="" onChange={e=>{const file=sources.find(f=>f.path===e.target.value);if(file)importSource(file,lane,Math.round(time))}}>
    <option value="">＋ {audio?t('오디오','Audio'):t('영상 · 이미지','Video / image')}</option>
    {sources.map(f=><option key={f.path} value={f.path}>{f.name}</option>)}</select>}
    {list.map((v,i)=>{
      const put=(patch:Partial<Insert>)=>{
       const next={...v,...patch};
       if(!row.locked&&canPlace(c,next,v))update({inserts:items.map(x=>x===v?next:x)});
      };
      return <details key={i} open={time>=v.at&&time<v.at+v.duration}>
       <summary>{(v.at/1000).toFixed(2)} · {v.label??v.path.split('/').pop()}</summary>
       {text?<RangeInput disabled={row.locked} limit={100} label={row.name} value={v.label??''} style={v.typography} put={(label,typography)=>put({label,typography})}/>:null}
       {text&&<TypePanel ko={ko} disabled={row.locked} value={v.typography} put={typography=>put({typography})} size={v.size} resize={size=>put({size})}/>}
       <button disabled={row.locked} onClick={()=>put({hidden:!v.hidden})}>{v.hidden?t('표시','Show'):t('숨기기','Hide')}</button>
       <button disabled={row.locked} onClick={()=>update({inserts:items.filter(x=>x!==v)})}>{t('제거','Remove')}</button>
       {(['at','sourceMs','duration'] as const).map((k,j)=>k==='sourceMs'&&(text||isStill(v.path))?null:
        <label key={k}>{(ko?['타임라인 시작 (초)','원본 시작 (초)','길이 (초)']:['Timeline start (s)','Source in (s)','Length (s)'])[j]}
        <input disabled={row.locked} type="number" step=".001" min={0} value={v[k]/1000}
         onChange={e=>put({[k]:Math.min(86400000,Math.max(0,Math.round(+e.target.value*1000)))})}/></label>)}
       {(['size','x','y','opacity','gain'] as const).map((k,j)=>audio!==(k==='gain')?null:
        <label key={k}>{(ko?['크기','가로','세로','불투명도','음량']:['Size','X','Y','Opacity','Volume'])[j]} {v[k]??100}%
        <input disabled={row.locked} type="range" min={k==='size'?(text?30:10):0} max={100} value={v[k]??100} onChange={e=>put({[k]:+e.target.value})}/></label>)}
      </details>
    })}
   </section>
 })}
 </div>
}
