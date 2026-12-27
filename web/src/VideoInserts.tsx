import {peakWave,sourcePeak,peakGain,dbLabel,type MusicMap} from './musicMap';
import {WaveBands} from './VisibleWave';
import {useMemo,useState} from 'react';
import {type EffectProps,EffectButtons,capture,pasteInsert} from './EffectClipboard';
import {MotionTools,MaskPad} from './MotionTools';
import {maskStyle,type LayerMask} from './layerMask';
import type {Ease} from './keyframes';
import {LayerPicture,PictureFields,cropStyle} from './LayerCrop';
import {ShapeFields,ShapePicture} from './LayerShape';
import {TEXT_MIN} from '../timeline.mjs';
import {poseAt,setPose,removeKey,maxKeys} from './keyframes';
import {RangeInput} from './TextSelection';
import {typeStyle,TypePanel} from './Typography';
import type {ImportSource} from './sourceLength';
import {useEffect,useRef,type CSSProperties} from 'react';
import type {Clip} from './manualModel';
import type {Artifact} from './types';
import type {Insert} from './videoLayers';
import {StageItem} from './StageTools';
import {canPlace,isSound,isStill,layerName,type Track} from './tracks';

function TimedMedia({src,at,playing,onLate,audio,linked=false,gain,mask,look,measure,level,rate=1}:{look?:CSSProperties;measure?:(ratio:number)=>void;linked?:boolean;level:number;rate?:number;mask?:LayerMask;src:string;at:number;playing:boolean;onLate?:()=>void;audio:boolean;gain:number}){
 const ref=useRef<HTMLVideoElement>(null);
 const late=useRef(onLate);
 late.current=onLate;
 const monitor=!!onLate;
 useEffect(()=>{
   const v=ref.current;
   if(!v||!monitor)return;
   let reported=false;
   const inspect=()=>{
     if(!reported&&(v.error||v.readyState<2||v.seeking)){reported=true;late.current?.()}
   };
   const timer=setTimeout(inspect,180);
   v.addEventListener('error',inspect);
   return ()=>{clearTimeout(timer);v.removeEventListener('error',inspect)};
 },[src,monitor]);
 useEffect(()=>{
   const v=ref.current;if(!v)return;
   v.preservesPitch=true;v.playbackRate=rate;
   v.volume=audio||linked?Math.min(1,level*gain/100):0;
   if(Math.abs(v.currentTime-at)>(playing ? .16 : .0005))v.currentTime=at;
   if(!playing)v.pause();
   else if(v.paused&&!v.ended)void v.play().catch(()=>{});
 },[at,playing,src,gain,audio,linked,rate,level]);
 return <video crossOrigin={src?.startsWith("http://127.0.0.1:")?"anonymous":undefined} className="insert-preview" ref={ref} src={src} muted={!audio&&!linked} playsInline
   onLoadedMetadata={e=>{const v=e.currentTarget;if(v.videoHeight){const ratio=v.videoWidth/v.videoHeight;v.style.setProperty('--media-ratio',String(ratio));measure?.(ratio)}}}
   style={{display:audio?'none':'block',objectFit:'contain',pointerEvents:'none',...(look??maskStyle(mask))}}/>;
}
// Half-open intervals at internal joins. At the end hold the last visible
// composition, without extending the soundtrack beyond its actual interval.
export function InsertPreview({item:base,src,time:cursor,total,playing,track,pause,put,onLate,level=.5,cropping=false}:{level?:number;cropping?:boolean;total:number;onLate?:(at:number)=>void;
 item:Insert;src?:string;time:number;playing:boolean;track:Track;pause:()=>void;put:(item:Insert)=>void;
}){
 const visual=track.type==='visual';
 const time=visual&&cursor>=total?Math.max(0,total-1):cursor;
 const warm=time<base.at;
 const video=visual&&!base.shape&&!isStill(base.path);
 const cover=video&&base.size===100&&base.opacity===100&&!base.mask&&!base.keyframes?.length;
 const ms=Math.max(0,Math.round(time-base.at));
 const v={...base,...poseAt(base,ms)};
 const [ratio,measure]=useState<number>();
 const visible=!warm&&time<base.at+base.duration;
 useEffect(()=>{
   if(visible&&cover&&!src)onLate?.(base.at);
 },[visible,cover,src,base.at]);
 // Pre-seek without starting audio or making the item selectable.
 if(!visible&&!(warm&&cover&&src&&base.at-time<=1500))return null;
 const picture=track.type==='visual'&&(cropping||!!v.crop||!!v.frame);
 const look=picture?cropStyle(cropping?undefined:v.crop):undefined;
 const media=src&&<TimedMedia key={src} onLate={visible&&cover?()=>onLate?.(base.at):undefined} level={level} mask={v.mask} look={look} measure={measure} src={src} rate={v.rate} at={((Math.max(0,time-v.at))*(v.rate??1)+(v.sourceMs??0))/1000} playing={playing&&visible&&cursor<total} audio={track.type==='audio'} linked={track.type==='visual'&&v.sourceAudio===true} gain={v.gain??100}/>;
 if(track.type==='audio')return media;
 const text=track.type==='text';
 const free=100-v.size;
 const centred=text||!!v.shape;
 const point=centred?{x:v.x/100,y:v.y/100}:{x:(v.size/2+free*v.x/100)/100,y:(v.size/2+free*v.y/100)/100};
 const pos=(n:number)=>free?Math.max(0,Math.min(100,Math.round((n*100-v.size/2)*100/free))):50;
 const shown=isStill(v.path)?<img crossOrigin={src?.startsWith("http://127.0.0.1:")?"anonymous":undefined} draggable={false} src={src} onLoad={e=>{const img=e.currentTarget;if(img.naturalHeight){const ratio=img.naturalWidth/img.naturalHeight;img.style.setProperty('--media-ratio',String(ratio));measure(ratio)}}} style={{objectFit:'contain',pointerEvents:'none',...(look??maskStyle(v.mask))}} alt=""/>:media;
 return <StageItem edgeless={!!v.shape} typography={v.typography} label={track.name} point={point} pause={pause} locked={track.locked||((base.keyframes?.length??0)>=maxKeys&&!base.keyframes?.some(k=>k.ms===ms))}
   style={{zIndex:1,opacity:v.opacity/100,...(warm?{display:'none'}:{}),...(cover?{backgroundColor:'#101113'}:{}),...(text?{color:'white',...typeStyle(v.typography),fontSize:'calc(var(--frame-width)*'+v.size/1000+')'}:{width:v.size+'%',height:v.size+'%',containerType:v.mask||picture||v.shape?'size':undefined})}}
   save={p=>put(setPose(base,ms,{size:text?p.size??v.size:v.size,x:centred?Math.round(p.x*100):pos(p.x),y:centred?Math.round(p.y*100):pos(p.y)}))}
   text={v.label} limit={100} min={TEXT_MIN} edit={text?(label,typography=v.typography)=>put({...base,label,typography}):undefined}>
   {text?v.label:v.shape?<ShapePicture shape={v.shape}/>:picture?<LayerPicture crop={v.crop} frame={v.frame} mask={v.mask} ratio={ratio} edit={cropping?crop=>put({...base,crop:crop.w===100&&crop.h===100?undefined:crop}):undefined}>{shown}</LayerPicture>:shown}
 </StageItem>
}

function AudioStrip({map,item,now,jump,ko,locked,adjust}:{map:MusicMap;item:Insert;now:number;jump:(ms:number)=>void;ko:boolean;locked:boolean;adjust:(gain:number)=>void}){
 const [target,setTarget]=useState(-1);
 const start=item.sourceMs/1000,span=item.duration*(item.rate??1)/1000,gain=item.gain??100;
 const peak=useMemo(()=>sourcePeak(map.wave,start,span),[map,start,span]);
 const graph=useMemo(()=>peakWave(map.wave,start,span,360,gain,false),[map,start,span,gain]);
 const next=peakGain(peak,target),current=peak*gain/100;
 const limited=peak<10**(target/20);
 return <>
  <div className="peak-readout"><span>{ko?'클립 피크':'Clip peak'}</span><strong data-over={current>1}>{dbLabel(current)}</strong></div>
  <div className="music-strip">
   <svg viewBox="0 0 360 66" preserveAspectRatio="none" aria-hidden="true"><WaveBands {...graph} width={360} muted={false}/></svg>
   <i style={{left:Math.max(0,Math.min(100,now*100/item.duration))+'%'}}/>
   <input aria-label={ko?'음악 재생 위치':'Seek music'} type="range" min={0} max={item.duration} step={1} value={Math.min(item.duration,Math.max(0,now))} onChange={e=>jump(item.at+Number(e.target.value))}/>
  </div>
  <small className="peak-hint">{ko?'점선 0 dBFS · 노랑 −3 dB부터 · 빨강 0 dB 초과':'Dashed lines: 0 dBFS · Yellow from −3 dB · Red above 0 dB'}</small>
  <div className="peak-target">
   <select aria-label={ko?'목표 피크':'Target peak'} value={target} disabled={locked} onChange={e=>setTarget(+e.target.value)}>
    {[-1,-3,-6].map(db=><option key={db} value={db}>{db} dBFS</option>)}
   </select>
   <button type="button" disabled={locked||!next||next===gain} onClick={()=>{if(next)adjust(next)}}>{ko?'피크 맞춤':'Normalize clip'}</button>
  </div>
  <small className="peak-hint">{!peak?(ko?'무음':'Silent'):next===gain?(limited?(ko?'원본 볼륨 상한 · 100%':'Source volume limit · 100%'):(ko?'목표 적용됨':'Target applied')):next?
    (ko?'적용 후 ':'After ') + dbLabel(peak*next/100)+' · '+next+'%'+(limited?(ko?' (상한)':' (max)'):''):(ko?'볼륨을 수동 조절하세요':'Adjust gain manually')}</small>
 </>
}

export function InsertControls({cropping,setCropping,detach,maps,effects,jump,pause,importSource,c,assets,time,ko,update,rows}:EffectProps & {
 cropping?:number;setCropping:(index?:number)=>void;
 detach?:(v:Insert)=>void;maps:Record<string,MusicMap|null>;jump:(ms:number)=>void;pause:()=>void;importSource:ImportSource;rows:Track[];c:Clip;assets:Artifact[];time:number;ko:boolean;update:(patch:Partial<Clip>)=>void;
}){
 const items=c.inserts??[];
 const t=(k:string,e:string)=>ko?k:e;
 return <div className="insert-controls">
 {rows.map(row=>{
   const lane=row.id,text=row.type==='text',audio=row.type==='audio';
   const sources=assets.filter(f=>(f.path.startsWith('uploads/')||f.path.startsWith('local/'))&&(audio?!isStill(f.path):!isSound(f.path)));
   const list=items.filter(x=>x.lane===lane);
   const at=Math.max(0,Math.min(Math.round(time),c.durationMs-100));
   const gap=Math.min(c.durationMs,...list.filter(v=>v.at>at).map(v=>v.at))-at;
   const blocked=row.locked||list.some(v=>v.at<=at&&v.at+v.duration>at);
   function add(path:string){
    if(blocked)return;
    update({inserts:[...items,{lane,path,at,duration:Math.min(3000,gap),sourceMs:0,x:text?50:10,y:text?50:30,size:text?60:40,opacity:100,label:text?t('새 텍스트','New text'):undefined}]});
   }
   return <section key={lane} className={audio?'music-layer':''}><b>{row.name}{row.locked?' 🔒':''}</b>
    {text?<button disabled={blocked} onClick={()=>add('')}>＋ {t('텍스트','Text')}</button>:
    <select disabled={blocked} aria-label={row.name} value="" onChange={e=>{const file=sources.find(f=>f.path===e.target.value);if(file)importSource(file,lane,Math.round(time))}}>
    <option value="">＋ {audio?t('오디오','Audio'):t('영상 · 이미지','Video / image')}</option>
    {sources.map(f=><option key={f.path} value={f.path}>{f.name}</option>)}</select>}
    {list.map((v,i)=>{
      const ms=Math.round(time-v.at);
      const active=ms>=0&&ms<v.duration;
      const keys=v.keyframes??[];
      const segment=keys.findIndex((k,j)=>k.ms<=ms&&keys[j+1]?.ms>ms);
      const exact=keys.some(k=>k.ms===ms);
      const full=keys.length>=maxKeys&&!exact;
      const frozen=row.locked||(!audio&&keys.length>0&&(!active||full));
      const pose={...v,...poseAt(v,ms)};
      const put=(patch:Partial<Insert>)=>{
       const next={...v,...patch};
       if(!row.locked&&canPlace(c,next,v))update({inserts:items.map(x=>x===v?next:x)});
      };
      const file=assets.find(f=>f.path===v.path);
      const drawn=!!v.shape;
      const video=!text&&!audio&&!drawn&&!isStill(v.path);
      const map=file&&maps[file.url];
      return <details key={i} open={active||list.length===1}>
       <summary title={file?.name}>{audio?'♫ ':''}{v.label||file?.name||layerName(v,ko)}</summary>
       <div className="insert-fields">
       {v.device&&<small className="device-note">{t('연출','Direction')}: {v.device.kind}{v.device.beat?' · '+v.device.beat:''}{v.device.note?' · '+v.device.note:''}</small>}
       {v.shape&&<ShapeFields shape={v.shape} {...{ko,pause}} locked={row.locked} put={shape=>put({shape})}/>}
       {video&&<label><input type="checkbox" disabled={row.locked} checked={v.sourceAudio===true} onChange={e=>put({sourceAudio:e.target.checked})}/>{t('영상 원음','Clip audio')}</label>}
       {(audio||video&&v.sourceAudio)&&<>
        {video&&detach&&map&&<button type="button" disabled={row.locked} onClick={()=>detach(v)}>{t('오디오 분리','Detach audio')}</button>}
        <small>{file?.name??t('원본 연결 필요','Offline')} · {(v.duration/1000).toFixed(2)} s</small>
        {map&&<AudioStrip map={map} item={v} now={ms} jump={jump} ko={ko} locked={!!row.locked} adjust={gain=>put({gain})}/>}
        <label className="music-level"><span>{t('볼륨','Volume')} <strong>{v.gain??100}%</strong></span>
          <input type="range" disabled={row.locked} min={0} max={100} value={v.gain??100} onChange={e=>put({gain:+e.target.value})}/></label>
       </>}
       <EffectButtons effects={effects} ko={ko} kind={row.type} locked={row.locked} read={()=>capture(row.type,v)} apply={e=>put(pasteInsert(e,row.type,v))}/>
       {!audio&&<div className="motion-keys">
        <button type="button" disabled={row.locked||!active||full} aria-pressed={exact}
          onClick={()=>{pause();put(exact?removeKey(v,ms):setPose(v,ms,{},true))}}>
          {exact?'◆ − ':'◇ ＋ '}{t('키프레임','Keyframe')} · {keys.length}
        </button>
        {keys.length>0&&<button type="button" disabled={row.locked} onClick={()=>{pause();put({...pose,x:Math.round(pose.x),y:Math.round(pose.y),size:Math.round(pose.size),opacity:Math.round(pose.opacity),keyframes:undefined})}}>{t('현재 값 고정','Freeze here')}</button>}
        <small>{full?t('최대 32개','32 keys maximum'):keys.length?t('다른 시점에서 값을 바꾸면 키가 추가됩니다.','Adjust elsewhere to add a key.'):t('첫 키를 찍고 재생 위치를 옮겨 보세요.','Add a key, then move the playhead.')}</small>
        {keys.filter(k=>k.ms>=0&&k.ms<v.duration).map(k=><button type="button" key={k.ms} aria-pressed={ms===k.ms} onClick={()=>jump(v.at+k.ms)}>◆ {((v.at+k.ms)/1000).toFixed(3)}s</button>)}
       </div>}
       {!audio&&keys.length>1&&<label>{t('다음 키까지 움직임','Ease to next key')}
        <select disabled={row.locked||segment<0||!active} value={keys[segment]?.curve?'custom':keys[segment]?.ease??'linear'}
          onChange={e=>{pause();put({keyframes:keys.map((k,j)=>j===segment?{...k,curve:undefined,ease:e.target.value as Ease}:k)})}}>
          {keys[segment]?.curve&&<option disabled value="custom">{t("직접 조절","Custom")}</option>}<option value="linear">{t('일정한 속도','Linear')}</option><option value="in">{t('서서히 가속','Ease in')}</option>
          <option value="out">{t('서서히 감속','Ease out')}</option><option value="smooth">{t('부드러운 시작과 끝','Ease in and out')}</option>
        </select>
        {segment<0&&<small>{t('앞쪽 키를 선택하세요.','Select the earlier key.')}</small>}
       </label>}
       {!audio&&keys.length>0&&<MotionTools {...{v,segment,ko,locked:row.locked,pause,jump,put,text}}/>}
       {!text&&!audio&&!drawn&&<PictureFields {...{v,ko,pause,put}} locked={row.locked} cropping={cropping===items.indexOf(v)} setCropping={on=>{setCropping(on?items.indexOf(v):undefined);if(on&&!active)jump(v.at)}}/>}
       {!text&&!audio&&!drawn&&<label>{t('마스크','Mask')}
        <select disabled={row.locked} value={v.mask?.shape??'off'} onChange={e=>{
          pause();const shape=e.target.value;put({mask:shape==='circle'||shape==='rect'||shape==='ellipse'||shape==='diamond'?{size:90,feather:8,...v.mask,shape}:undefined});
        }}><option value="off">{t('없음','None')}</option><option value="circle">{t('원형','Circle')}</option>
        <option value="rect">{t('사각형','Rectangle')}</option><option value="ellipse">{t('타원','Ellipse')}</option><option value="diamond">{t('마름모','Diamond')}</option></select>
       </label>}
       {!text&&!audio&&v.mask&&<MaskPad mask={v.mask} {...{put,pause,ko,locked:row.locked}}/>}
       {!text&&!audio&&v.mask&&(['size','feather'] as const).map(k=><label key={k}>
         {k==='size'?t('마스크 크기','Mask size'):t('가장자리 흐림','Feather')} {v.mask![k]}%
         <input disabled={row.locked} type="range" min={k==='size'?5:0} max={100} value={v.mask![k]}
           onPointerDown={pause} onChange={e=>put({mask:{...v.mask!,[k]:+e.target.value}})}/>
       </label>)}
       {!text&&!drawn&&!isStill(v.path)&&<label>{t('속도 · 길이 고정','Speed · fixed duration')}
        <select disabled={row.locked} value={v.rate??1} onChange={e=>{pause();put({rate:+e.target.value})}}>
         {[.25,.5,.75,1,1.25,1.5,1.75,2].map(rate=><option key={rate} value={rate}>{rate}×</option>)}
        </select></label>}
       {text?<RangeInput disabled={row.locked} limit={100} label={row.name} value={v.label??''} style={v.typography} put={(label,typography)=>put({label,typography})}/>:null}
       {text&&<TypePanel ko={ko} disabled={frozen} value={v.typography} put={typography=>put({typography})} min={TEXT_MIN} size={Math.round(pose.size)} resize={size=>put(setPose(v,ms,{size}))}/>}
       <div className="insert-actions"><button disabled={row.locked} onClick={()=>put({hidden:!v.hidden})}>{audio?(v.hidden?t('음소거 해제','Unmute clip'):t('음소거','Mute clip')):v.hidden?t('표시','Show'):t('숨기기','Hide')}</button>
       <button disabled={row.locked} onClick={()=>{setCropping(undefined);update({inserts:items.filter(x=>x!==v)})}}>{t('제거','Remove')}</button></div>
       {(['at','sourceMs','duration'] as const).map((k,j)=>k==='sourceMs'&&(text||drawn||isStill(v.path))?null:
        <label key={k}>{(ko?['타임라인 시작 (초)','원본 시작 (초)','길이 (초)']:['Timeline start (s)','Source in (s)','Length (s)'])[j]}
        <input disabled={row.locked} type="number" step=".001" min={0} value={v[k]/1000}
         onChange={e=>put({[k]:Math.min(86400000,Math.max(0,Math.round(+e.target.value*1000)))})}/></label>)}
       {(['size','x','y','opacity','gain'] as const).map((k,j)=>audio||k==='gain'?null:
        <label key={k}>{(ko?['크기','가로','세로','불투명도','음량']:['Size','X','Y','Opacity','Volume'])[j]} {Math.round(pose[k]??100)}%
        <input disabled={frozen} onPointerDown={pause} type="range" min={k==='size'?(text?TEXT_MIN:10):0} max={100} value={Math.round(pose[k]??100)} onChange={e=>put(setPose(v,ms,{[k]:+e.target.value}))}/></label>)}
       </div>
      </details>
    })}
   </section>
 })}
 </div>
}
