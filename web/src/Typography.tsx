import type {CSSProperties} from 'react';
import './studioFonts.css';

export const studioFaces={
 gowunbatang:['고운바탕 · 감성 제목','Gowun Batang · Film'],
 gowundodum:['고운돋움 · 대화','Gowun Dodum · Dialogue'],
 dohyeon:['도현 · 포인트','Do Hyeon · Accent'],
 blackhansans:['검은고딕 · 큰 제목','Black Han Sans · Display'],
 jua:['주아 · 예능','Jua · Variety'],
 gaegu:['개구 · 손글씨','Gaegu · Handwriting'],
} as const;
const family=(id:string)=>'"Neko-'+id+'", "Neko-gowundodum", "Apple SD Gothic Neo", "Noto Sans CJK KR", sans-serif';
export type Typography={marks?:import('./TextSelection').Marks;keyword?:string;accent?:string;intro?:'pop'|'rise'|'off';exit?:boolean;exitMs?:number;face?:'bold'|'regular'|'serif'|keyof typeof studioFaces;ink?:string;outline?:number;edge?:string;shadow?:boolean;shadowColor?:string;shadowX?:number;shadowY?:number;shadowBlur?:number;shadowOpacity?:number;plate?:boolean;leading?:number;size?:number};
export function typeStyle(s?:Typography):CSSProperties{
 if(!s)return {};
 return {
  ...(s.face?{fontFamily:Object.hasOwn(studioFaces,s.face)?family(s.face):s.face==='serif'?'AppleMyungjo, "Noto Serif CJK KR", serif':'"Apple SD Gothic Neo", "Noto Sans CJK KR", sans-serif',fontWeight:s.face==='bold'?700:400}:{}),
  ...(s.ink?{color:s.ink}:{}),
  ...(s.outline!=null?{WebkitTextStroke:'calc(var(--frame-width)*'+s.outline/1000+') '+(s.edge??'#101017'),paintOrder:'stroke fill'}:{}),
  textShadow:s.shadow===false?'none':[(s.shadowX??0)/100+'em',(s.shadowY??6)/100+'em',(s.shadowBlur??0)/100+'em',(s.shadowColor??'#000000')+Math.round((s.shadowOpacity??100)*255/100).toString(16).padStart(2,'0')].join(' '),
  ...(s.plate?{background:'rgba(0,0,0,.72)',borderRadius:'.16em'}:{}),
  ...(s.leading?{lineHeight:s.leading/100}:{}),
  ...(s.size?{fontSize:'calc(var(--frame-width)*'+s.size/1000+')'}:{})
 };
}
export function TypePanel({caption=false,min=30,value,put,ko,disabled=false,size,resize}:{
 caption?:boolean;min?:number;value?:Typography;put:(s?:Typography)=>void;ko:boolean;disabled?:boolean;size:number;resize:(n:number)=>void;
}){
 const s=value??{},t=(k:string,e:string)=>ko?k:e;
 const set=(patch:Typography)=>put({...s,...patch});
 return <details className="type-panel"><summary>{t('서체 · 색상 · 효과','Font · Color · Effects')}</summary>
 <div className="type-options" {...(disabled?{inert:""}:{})}>
 <select aria-label={t('스타일 프리셋','Preset')} value="" onChange={e=>{
    const presets:Record<string,Typography>={show:{face:'bold',outline:6,ink:'#ffffff',accent:'#ffd448',shadow:true},film:{face:'serif',outline:0,ink:'#fff4d5',shadow:true},notes:{face:'regular',plate:true,ink:'#ffffff'}};
    const k=e.target.value;if(presets[k])put({...presets[k],keyword:s.keyword});
   }}><option value="">{t('스타일 프리셋','Preset')}</option><option value="show">{t('예능','Variety')}</option><option value="film">{t('영화','Cinema')}</option><option value="notes">{t('인터뷰','Interview')}</option></select>
 <label>{t('강조할 말','Highlight')}<input type="text" maxLength={60} value={s.keyword??''} onChange={e=>set({keyword:e.target.value})}/></label>
 <label>{t('강조색','Accent')}<input type="color" value={s.accent??'#ffd448'} onChange={e=>set({accent:e.target.value})}/></label>
 {caption&&<><select aria-label={t('등장','Entrance')} value={s.intro??'off'} onChange={e=>set({intro:e.target.value as Typography['intro']})}>
 <option value="off">{t('등장 효과 없음','No entrance')}</option><option value="pop">Pop</option><option value="rise">Rise</option></select>
 <label><input type="checkbox" checked={!!s.exit} onChange={e=>set({exit:e.target.checked})}/>{t('퇴장 페이드','Fade out')}</label>
 {s.exit&&<label>{t('퇴장 길이','Fade length')}<select value={s.exitMs??120} onChange={e=>set({exitMs:Number(e.target.value)})}>{[120,240,400,600].map(ms=><option key={ms} value={ms}>{ms} ms</option>)}</select></label>}</>}
 <select aria-label={t('서체','Font')} value={s.face??'bold'} onChange={e=>set({face:e.target.value as Typography['face']})}>
 <option value="bold">{t('고딕 · 굵게','Gothic · Bold')}</option><option value="regular">{t('고딕 · 보통','Gothic · Regular')}</option><option value="serif">{t('명조','Serif')}</option>
 <optgroup label="Google Fonts · OFL">{Object.entries(studioFaces).map(([id,names])=><option key={id} value={id}>{names[ko?0:1]}</option>)}</optgroup></select>
 {s.face&&Object.hasOwn(studioFaces,s.face)&&<output style={{gridColumn:'1 / -1',fontFamily:family(s.face),fontSize:'21px',lineHeight:1.5,padding:'6px 0'}}>{t('다시, 한 번 더','One more time · 다시')}</output>}
 <label>{t('크기','Size')} {size}<input type="range" min={min} max={100} value={size} onChange={e=>resize(+e.target.value)}/></label>
 <label>{t('글자색','Color')}<input type="color" value={s.ink??'#ffffff'} onChange={e=>set({ink:e.target.value})}/></label>
 <label>{t('외곽선','Outline')} {s.outline??0}<input type="range" min={0} max={10} value={s.outline??0} onChange={e=>set({outline:+e.target.value})}/></label>
 <label>{t('외곽선 색','Stroke')}<input type="color" value={s.edge??'#101017'} onChange={e=>set({edge:e.target.value,outline:s.outline||3})}/></label>
 <label>{t('줄 간격','Line height')} {s.leading??123}%<input type="range" min={100} max={180} value={s.leading??123} onChange={e=>set({leading:+e.target.value})}/></label>
 <label><input type="checkbox" checked={s.shadow??true} onChange={e=>set({shadow:e.target.checked})}/>{t('그림자','Shadow')}</label>
 {s.shadow!==false&&<>
 <label>{t('그림자 색','Shadow color')}<input type="color" value={s.shadowColor??'#000000'} onChange={e=>set({shadow:true,shadowColor:e.target.value})}/></label>
 {([['shadowX','가로','Offset X',-50,50,0],['shadowY','세로','Offset Y',-50,50,6],['shadowBlur','흐림','Blur',0,60,0],['shadowOpacity','불투명도','Opacity',0,100,100]] as const).map(([key,kr,en,min,max,fallback])=><label key={key}>{t(kr,en)} {s[key]??fallback}%<input type="range" min={min} max={max} value={s[key]??fallback} onChange={e=>set({shadow:true,[key]:+e.target.value})}/></label>)}
 </>}
 <label><input type="checkbox" checked={!!s.plate} onChange={e=>set({plate:e.target.checked})}/>{t('배경','Background')}</label>
 <button type="button" onClick={()=>put(undefined)}>{t('기본 스타일','Default style')}</button>
 </div></details>
}

export function captionMotion(s:Typography|undefined,elapsed:number,length:number,playing:boolean):CSSProperties {
 if(!playing||!s||length<300)return {};
 const duration=Math.min(s.exitMs??120,Math.max(1,length-(s.intro==='rise'||s.intro==='pop'?195:0)-33));
 const x=Math.min(1,Math.max(0,(length-elapsed)/duration));
 const out=!s.exit?1:s.exitMs?x*x*(3-2*x):Math.max(.1,x);
 const step=Math.min(3,Math.floor(Math.max(0,elapsed)/65));
 if(s.intro==='pop')return {scale:[.82,1.055,1.015,1][step],opacity:out};
 if(s.intro==='rise')return {translate:'0 calc(var(--frame-width)*'+[.042,.018,.005,0][step]+')',opacity:out*[.4,.67,.94,1][step]};
 return {opacity:out};
}
