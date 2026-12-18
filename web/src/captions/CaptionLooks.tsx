import {useState} from 'react';
import {useI18n} from '../LocaleContext';
import './captionLooks.css';

export type Look={style:'classic'|'focus'|'lyric';effect:'none'|'rise'|'pop'};
export function readLook(key:string):Look{
  try{
    const v=JSON.parse(localStorage.getItem(key)||'{}');
    return {style:['classic','focus','lyric'].includes(v.style)?v.style:'classic',
      effect:['none','rise','pop'].includes(v.effect)?v.effect:'none'};
  }catch{return {style:'classic',effect:'none'}}
}
export function lookKey(project:string,work:string){return 'neko-studio.look.v1.'+encodeURIComponent(project)+'.'+encodeURIComponent(work)}
export function CaptionLooks({storageKey,onChange,sample}:{storageKey:string;onChange?:(v:Look)=>void;sample?:string}){
  const [look,set]=useState(()=>readLook(storageKey));
  const [error,fail]=useState(false);
  const ko=useI18n().locale==='ko';
  function update(next:Look){
    set(next);onChange?.(next);
    try{localStorage.setItem(storageKey,JSON.stringify(next));fail(false)}catch{fail(true)}
  }
  return <div className="cap-looks">
    <label>{ko?'전체 자막 스타일':'Caption style'}
      <select value={look.style} onChange={e=>update({...look,style:e.target.value as Look['style']})}>
        <option value="classic">{ko?'기본 · 흰색':'Classic'}</option>
        <option value="focus">{ko?'핵심어 · 노랑':'Focus · first word'}</option>
        <option value="lyric">{ko?'팬 편집 · 핑크':'Fan · blush'}</option>
      </select></label>
    <label>{ko?'등장 효과':'Entrance'}
      <select value={look.effect} onChange={e=>update({...look,effect:e.target.value as Look['effect']})}>
        <option value="none">{ko?'없음':'None'}</option>
        <option value="rise">{ko?'떠오르기':'Rise'}</option>
        <option value="pop">{ko?'팝':'Pop'}</option>
      </select></label>
    <div className="look-sample"><span key={look.style+look.effect} className={'look-'+look.style+' intro-'+look.effect}>
      <LookWords text={sample||(ko?'빛이 휘는 순간':'When light bends')} look={look}/></span></div>
    {error&&<small role="alert">{ko?'저장 실패':'Could not save'}</small>}
  </div>
}
export function LookWords({text,look}:{text:string;look:Look}){
  if(look.style!=='focus')return <>{text}</>;
  const first=text.match(/^\S+/)?.[0]||'';
  return <><b style={{color:'#ffe458'}}>{first}</b>{text.slice(first.length)}</>;
}
