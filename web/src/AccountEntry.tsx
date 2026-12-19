import {useRef} from 'react';
import {createPortal} from 'react-dom';
import {CircleUserRound,LogIn,X} from 'lucide-react';
import {useI18n} from './LocaleContext';
import './accountEntry.css';

export function AccountEntry({settings=false}:{settings?:boolean}){
 const dialog=useRef<HTMLDialogElement>(null);
 const ko=useI18n().locale==='ko';
 const label=ko?'로그인 · 회원가입':'Sign in · Sign up';
 const local=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
 if(!local||document.querySelector('meta[name=neko-account]'))return null;
 return <>
  <button type="button" className={settings?'studio-primary':undefined} title={label} aria-label={label} aria-haspopup="dialog" onClick={()=>dialog.current?.showModal()}>
   {settings?<LogIn size={15} aria-hidden="true"/>:<CircleUserRound size={17}/>}<span>{label}</span>
  </button>
  {createPortal(<dialog className="studio-account" ref={dialog} aria-label={label}>
   <header><strong>{label}</strong><button type="button" aria-label={ko?'닫기':'Close'} onClick={()=>dialog.current?.close()}><X size={18}/></button></header>
   <p>{ko?'계정 전용 작업 공간을 새 탭에서 열어요. 게스트 프로젝트와 API 키는 옮기지 않아요.':'Your account opens in a new tab. Guest projects and API keys stay here.'}</p>
   <form method="get" action="http://localhost:4174/" target="_blank" rel="noopener noreferrer">
    <label>{ko?'계정 이름':'Account name'}<input name="name" required autoComplete="username" pattern="[a-z][a-z0-9\-]{2,29}" maxLength={30} placeholder="neko-studio" /></label>
    <small>{ko?'영문 소문자로 시작 · 소문자, 숫자, 하이픈 3~30자':'3–30 lowercase letters, numbers or hyphens. Start with a letter.'}</small>
    <div><button type="submit" className="studio-primary">{ko?'로그인':'Sign in'}</button><button type="submit" className="studio-secondary" name="signup" value="1">{ko?'회원가입':'Sign up'}</button></div>
   </form>
   <p>{ko?'로컬 편집과 출력은 무료로 키 없이 사용할 수 있어요. AI 기능은 본인 API 키로 사용하며 제공사가 요금을 청구할 수 있어요.':'Local edits and exports need no key. AI uses your own API key and may incur provider charges.'}</p>
   <button className="stay" type="button" onClick={()=>dialog.current?.close()}>{ko?'게스트로 계속 편집':'Keep editing as guest'}</button>
  </dialog>,document.body)}
 </>;
}
