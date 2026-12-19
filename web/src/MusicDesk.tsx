import {useMemo,useEffect,useRef,useState,type RefObject} from 'react'
import {mainAccents,wavePath,checkCues,analyze,near,addCue,mixLevel,type Cue,type MusicMap} from './musicMap'
import './musicDesk.css'

type Props={video:RefObject<HTMLVideoElement>;url:string;id:string;ko:boolean;at:number;duration:number}
const fmt=(s:number)=>Math.floor(s/60)+':'+(s%60).toFixed(2).padStart(5,'0')
function Wave({map,from,span,at,guide,offset,seek,markers,label}:{map:MusicMap;from:number;span:number;at:number;guide:number;offset:number;seek:(t:number)=>void;markers:Cue[];label:string}){
 const path=useMemo(()=>wavePath(map.wave,from-offset,span),[map,from,offset,span])
 const dots=useMemo(()=>mainAccents(map),[map])
 const x=(s:number)=>800*(s-from)/span
 return <div className="music-wave"><strong>{label}</strong>
 <svg viewBox="0 0 800 66" preserveAspectRatio="none" aria-hidden="true">
 <path d={path} stroke="currentColor" strokeWidth="1.1" fill="none"/>
 {dots.map(h=><circle key={h.time} cx={x(h.time+offset)} cy="4" r="2" fill="#e4a642"/>)}
 {markers.map((c,i)=><rect key={i} x={x(c.time)} width="2" height="66" fill="#d65d88"/>)}
 <rect x={x(guide+offset)} width="2" height="66" fill="#e4a642"/>
 <rect x={x(at)} width="2.5" height="66" fill="var(--ink)"/>
 </svg>
 <input aria-label={label} type="range" min={from} max={from+span} step=".01" value={Math.max(from,Math.min(from+span,at))} onChange={e=>seek(+e.target.value)}/>
 </div>
}
export function MusicDesk({video,url,id,ko,at,duration}:Props){
 const t=(k:string,e:string)=>ko?k:e
 const [original,setOriginal]=useState<MusicMap>(),[zoom,setZoom]=useState(1)
 const key='neko.music.v1.'+encodeURIComponent(id)+':'+url
 const [map,setMap]=useState<MusicMap>(),[name,setName]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const [cues,setCues]=useState<Cue[]>(()=>{try{
  const list:unknown=JSON.parse(localStorage.getItem(key)||'[]')
  return Array.isArray(list)?list.filter(c=>c&&Number.isFinite(c.time)&&c.time>=0&&['in','out','hit','talk','resume'].includes(c.kind)).slice(0,300):[]
 }catch{return []}})
 const [offset,setOffset]=useState(0),[gain,setGain]=useState(.35),[audition,setAudition]=useState(false)
 const [guide,setGuide]=useState(0)
 const token=useRef(0),track=useRef<AudioBuffer>(),ctx=useRef<AudioContext>(),request=useRef<AbortController>()
 const live=useRef({gain,cues,duration});live.current={gain,cues,duration}
 useEffect(()=>()=>{token.current++;request.current?.abort();void ctx.current?.close()},[])
 function save(list:Cue[]){
  setCues(list)
  try{localStorage.setItem(key,JSON.stringify(list))}catch{setError(t('이 창에서만 유지됩니다.','Changes last only in this window.'))}
 }
 async function read(file?:File){
  const rev=++token.current
  request.current?.abort();request.current=new AbortController()
  setBusy(true);setError('');setAudition(false)
  try{
   if((!file&&duration>600)||(file&&file.size>60*1024*1024))throw Error()
   const res=file?null:await fetch(url,{signal:request.current.signal})
   if(res&&(!res.ok||Number(res.headers.get('content-length'))>240*1024*1024))throw Error()
   const data=file?await file.arrayBuffer():await res!.arrayBuffer()
   if(rev!==token.current)return
   const audio=await new OfflineAudioContext(1,1,16000).decodeAudioData(data)
   if(audio.duration>600||rev!==token.current)throw Error()
   const s=audio.getChannelData(0).slice()
   for(let k=1;k<audio.numberOfChannels;k++){
    const channel=audio.getChannelData(k)
    for(let i=0;i<s.length;i++)s[i]+=channel[i]
   }
   if(audio.numberOfChannels>1)for(let i=0;i<s.length;i++)s[i]/=audio.numberOfChannels
   const result=analyze(s,audio.sampleRate)
   if(file){track.current=audio;setName(file.name);setOffset(0)}else{setOriginal(result);if(name)return}
   setMap(result);setGuide(near(result,video.current?.currentTime??at)?.time??mainAccents(result)[0]?.time??0)
  }catch{if(rev===token.current)setError(t('분석할 수 없어요. 10분 이하 음원 파일(60MB 이하)을 선택하세요.','Cannot analyze. Try an audio file up to 10 minutes and 60 MB.'))}
  finally{if(rev===token.current)setBusy(false)}
 }
 useEffect(()=>{
  const v=video.current,a=ctx.current,buffer=track.current
  if(!v||!a||!buffer||!audition||!name)return
  let source:AudioBufferSourceNode|undefined,level:GainNode|undefined,timer=0,anchor=0,clock=0
  function stop(){clearInterval(timer);source?.stop();source?.disconnect();level?.disconnect();source=undefined}
  function sync(){
   stop()
   if(!v||!a||!buffer||v.paused||v.seeking||v.ended)return
   anchor=v.currentTime;clock=a.currentTime
   const pos=anchor-offset
   if(pos>=buffer.duration)return
   source=a.createBufferSource();level=a.createGain();level.gain.value=0;source.buffer=buffer
   source.playbackRate.value=v.playbackRate;source.connect(level);level.connect(a.destination)
   source.start(clock+Math.max(0,-pos)/v.playbackRate,Math.max(0,pos))
   timer=window.setInterval(()=>{
    if(Math.abs(v.currentTime-anchor-(a.currentTime-clock)*v.playbackRate)>.12){sync();return}
    const p=live.current
    level?.gain.setTargetAtTime(v.muted?0:v.volume*p.gain*mixLevel(v.currentTime,p.cues,p.duration),a.currentTime,.012)
   },35)
  }
  const startEvents=['playing','seeked','ratechange'],stopEvents=['pause','waiting','seeking','ended']
  startEvents.forEach(e=>v.addEventListener(e,sync));stopEvents.forEach(e=>v.addEventListener(e,stop));sync()
  return ()=>{stop();startEvents.forEach(e=>v.removeEventListener(e,sync));stopEvents.forEach(e=>v.removeEventListener(e,stop))}
 },[video,audition,name,offset])
 const labels={in:t('음악 시작','Music in'),out:t('음악 종료','Music out'),hit:t('강조','Accent'),talk:t('대사 시작','Dialogue in'),resume:t('대사 끝','Dialogue out')}
 const now=()=>video.current?.currentTime??at
 function seek(s:number){const v=video.current;if(v){v.pause();v.currentTime=Math.min(duration,Math.max(0,s))}}
 function download(){
  const data={version:1,clip:url,music:name||null,offset,gain,cues,analysis:map?{...map,wave:undefined}:null}
  const u=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}))
  const a=document.createElement('a');a.href=u;a.download='music-plan.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)
 }
 const accents=useMemo(()=>map?mainAccents(map):[],[map])
 const warning=checkCues(cues)
 const length=duration||original?.duration||map?.duration||1,span=length/zoom,from=Math.max(0,Math.min(length-span,Math.floor(at/(span*.75))*(span*.75)-span*.1))
 const pick=map&&near(map,at-offset),peak=map?.hits.filter(h=>Math.abs(h.time-guide)<=2&&h.power>=.12).sort((a,b)=>b.power-a.power).slice(0,5).sort((a,b)=>a.time-b.time)
 return <details className="music-desk studio-sub" onToggle={e=>{if(!e.currentTarget.open)setAudition(false)}}>
  <summary><span className="studio-sub-head"><strong>{t('음악 연출','Music direction')}</strong><span>{t('음악 강세와 장면 전환을 맞춰요','Match music accents to scene changes')}</span></span></summary>
  <p>{t('편집본의 소리를 분석하거나 내 음악을 불러오세요. 원본은 바뀌지 않습니다.','Analyze this cut or load music locally. The original stays unchanged.')}</p>
  <div><button disabled={busy} onClick={()=>read()}>{t('편집본 분석','Analyze cut')}</button>
  <label className="studio-btn studio-file" aria-disabled={busy||undefined}>{t('배경음악 선택','Choose music')}<input type="file" hidden accept="audio/*" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void read(f);e.target.value=''}}/></label>
  {busy&&<span role="status">{t('분석 중…','Analyzing…')}</span>}</div>
  {error&&<p role="alert">{error}</p>}
  {map&&<>
   <p>{name||t('편집본','Current cut')} · {map.bpm?t('추정 박자 ','Estimated ')+map.bpm+' BPM'+(map.bpm>=140?' · '+map.bpm/2+t(' 느린 박',' half-time'):''):'—'} · {accents.length} {t('주요 강세','main accents')}</p>
   <div>{fmt(from)} — {fmt(from+span)} {[1,4,16].map(z=><button key={z} aria-pressed={zoom===z} onClick={()=>setZoom(z)}>{z}×</button>)}</div>
   {original&&<Wave map={original} label={t('영상 원음','Original audio')} from={from} span={span} at={at} guide={name?-1:guide} offset={0} markers={cues} seek={s=>{seek(s);if(!name)setGuide(s)}}/>}
   {name&&<Wave map={map} label={t('추가 음악','Added music')} from={from} span={span} at={at} guide={guide} offset={offset} markers={cues} seek={seek}/>}
   <p>{t('흰색/검정: 영상 위치 · 금색: 음악 지점과 강세 · 분홍: 표시','Playhead: white/black · music point and accents: gold · cues: pink')}</p>
   <div>{[-1,1].map(dir=><button key={dir} onClick={()=>{const h=dir===1?accents.find(p=>p.time>guide+.02):accents.filter(p=>p.time<guide-.02).at(-1);if(h){setGuide(h.time);if(!name)seek(h.time)}}}>{dir===1?t('다음 강세','Next accent'):t('이전 강세','Previous accent')}</button>)}
   <button onClick={()=>setGuide(Math.min(map.duration,Math.max(0,now()-offset)))}>{t('영상 위치 따라가기','Locate playhead')}</button></div>
   {name&&<button onClick={()=>{setAudition(false);track.current=undefined;setMap(original);setName('');setOffset(0);setGuide(now())}}>{t('배경음악 빼기','Remove music')}</button>}
   <input type="range" aria-label={t('음악 위치','Music position')} min="0" max={map.duration} step=".01" value={guide} onChange={e=>{const g=+e.target.value;setGuide(g);if(!name)seek(g)}}/>
   <div>{fmt(guide)} {peak?.map(h=><button key={h.time} aria-pressed={guide===h.time} onClick={()=>{setGuide(h.time);if(!name)seek(h.time)}}>{fmt(h.time)}</button>)}</div>
   {name&&<><div><button onClick={()=>setOffset(now()-guide)}>{t('선택한 음악 지점을 현재 화면에 맞추기','Align music point to current frame')}</button>
    <button onClick={()=>setOffset(0)}>{t('정렬 초기화','Reset alignment')}</button>
    <button aria-pressed={audition} onClick={async()=>{if(!audition){ctx.current??=new AudioContext();await ctx.current.resume()}setAudition(!audition)}}>{audition?t('배경음악 끄기','Disable audition'):t('배경음악 미리듣기 켜기','Enable audition')}</button></div>
    <label>{t('배경음악','Music')} {Math.round(gain*100)}% · {offset.toFixed(2)}s <input type="range" min="0" max="1" step=".01" value={gain} onChange={e=>setGain(+e.target.value)}/></label></>}
   {pick&&<button onClick={()=>{setGuide(pick.time);seek(pick.time+offset)}}>{t('가까운 강세로 이동','Seek nearby accent')} · {Math.round((pick.time+offset-at)*1000)} ms</button>}
  </>}
  <p>{t('영상 위치','Video')} {fmt(at)} · {t('대사 구간에는 배경음악만 줄어듭니다.','Only the added music ducks during dialogue.')}</p>
  <div>{(Object.keys(labels) as Cue['kind'][]).map(kind=><button key={kind} onClick={()=>save(addCue(cues,{kind,time:now()}))}>+ {labels[kind]}</button>)}</div>
  {warning!=='ok'&&<p role="alert">{warning==='range'?t('음악 끝은 시작 뒤여야 해요.','Music out must follow music in.'):warning==='open'?t('대사 끝을 지정하기 전까지 음악을 줄입니다.','Music stays low until dialogue out.'):t('대사 시작과 끝의 순서를 확인하세요.','Check dialogue marker order.')}</p>}
  {cues.map((c,i)=><div key={i}><button onClick={()=>seek(c.time)}>{fmt(c.time)} · {labels[c.kind]}</button>
  {c.kind==='hit'&&map&&near(map,c.time-offset,.5)&&<button onClick={()=>{const h=near(map,c.time-offset,.5)!;setGuide(h.time);if(name)setOffset(c.time-h.time);seek(Math.max(0,c.time-2))}}>{name?t('강세 정렬','Align accent'):t('2초 전부터 확인','Review from −2s')} · {Math.round((near(map,c.time-offset,.5)!.time+offset-c.time)*1000)} ms</button>}
  <button aria-label={t('지점 삭제','Remove cue')+' '+fmt(c.time)} onClick={()=>save(cues.filter((_,j)=>j!==i))}>×</button></div>)}
  <p>{t('표시는 이 브라우저에 버전별로 저장됩니다. 미리듣기 전용 · MP4에는 적용되지 않습니다.','Markers stay in this browser per cut. Preview only · no changes to MP4.')}</p>
  <button onClick={download}>{t('음악 설계 JSON 저장','Export music plan JSON')}</button>
 </details>
}
