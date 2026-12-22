import {useEffect,useRef} from 'react';
import type {Clip} from './manualModel';
import type {Artifact} from './types';
import {typeStyle} from './Typography';
import {captionStyle} from './captionDirection';

export function CompareFrame({clip,other,ms,assets,ko,side}:{clip?:Clip;other?:Clip;ms:number;assets:Artifact[];ko:boolean;side:string}){
 const el=useRef<HTMLVideoElement>(null);
 const asset=assets.find(x=>x.path===clip?.path);
 const at=clip?(clip.startMs+ms*(clip.rate??1))/1000:0;
 const seek=()=>{const v=el.current;if(v&&v.readyState>=1&&Math.abs(v.currentTime-at)>.015)v.currentTime=at};
 useEffect(seek,[at,asset?.url]);
 const cue=clip?.cues.find(q=>ms>=q.startMs&&ms<q.endMs);
 const ghost=other?.cues.find(q=>ms>=q.startMs&&ms<q.endMs);
 const style={objectFit:clip?.fit?'contain' as const:'cover' as const,objectPosition:((clip?.pan?.x??clip?.focusX??.5)*100)+'% '+((clip?.pan?.y??.5)*100)+'%',transform:'scale('+(clip?.zoom??1)+')'};
 return <div className="cmp-frame" data-side={side}>
   {!clip||ms>=clip.durationMs?<small>{ko?'이 구간에 클립 없음':'No clip here'}</small>:<>
    {!asset?<small>{ko?'원본 연결 필요':'Source offline'}</small>:asset.kind==='image'?<img alt="" crossOrigin={asset.url.startsWith('http://127.0.0.1:')?'anonymous':undefined} src={asset.url} style={style}/>:<video muted playsInline preload="auto" style={style} crossOrigin={asset.url.startsWith('http://127.0.0.1:')?'anonymous':undefined} src={asset.url} ref={el} onLoadedMetadata={seek}/>}
    {cue&&<span className="cmp-caption" style={{...captionStyle(cue,{left:0,right:0,bottom:.1}),...typeStyle(cue.typography),...(cue.point?{top:cue.point.y*100+'%',bottom:'auto',left:cue.point.x*100+'%',right:'auto',transform:'translate(-50%,-50%)'}:{})}}>{cue.text}</span>}
    {[cue,ghost].map((q,i)=>q?.point&&<i key={i} data-ghost={i} style={{top:q.point.y*100+'%',left:q.point.x*100+'%'}}/>)}
   </>}
 </div>
}
