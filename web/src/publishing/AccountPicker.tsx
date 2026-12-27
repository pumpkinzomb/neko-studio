import {useEffect, useId, useRef, type RefObject} from 'react';
import {AlertCircle, CheckCircle2, FlaskConical} from 'lucide-react';
import {accountName, accountTag, accountView} from './channelAccounts';
import type {Channel, ChannelAccount, ChannelStatus} from './publishCore';

export function until(expiresAt:number,ko:boolean){
  const end=new Date(expiresAt);
  const today=end.toDateString()===new Date().toDateString();
  return end.toLocaleString(ko?'ko-KR':'en-US',today?{hour:'numeric',minute:'2-digit'}:{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
}

/** Shown only when the server says this user is on TikTok's test environment. */
export function SandboxNote({ko,channel,status}:{ko:boolean;channel:Channel;status?:ChannelStatus}){
  if(channel!=='tiktok'||!status?.available||status.sandbox!==true)return null;
  return <p className="channel-sandbox"><FlaskConical size={14} aria-hidden="true"/><span>{ko?'TikTok 테스트 환경 · 등록된 테스트 계정만 쓸 수 있어요.':'TikTok test environment · Registered test accounts only.'}</span></p>;
}

/** Native radios, so arrow keys and screen readers work as in any other choice. Expired accounts stay selectable. */
export function AccountPicker({ko,legend,hint,accounts,selected,failed,disabled,onSelect}:{
  ko:boolean;legend:string;hint:string;accounts:ChannelAccount[];selected?:string;failed:readonly string[];disabled:boolean;onSelect:(binding:string)=>void;
}){
  const id=useId();
  const twins=accounts.some(a=>accountTag(a,accounts));
  return <fieldset className="account-picker" disabled={disabled} aria-describedby={selected?undefined:id+'-hint'}>
    <legend>{legend}</legend>
    {!selected&&<p id={id+'-hint'} className="account-hint">{hint}</p>}
    {accounts.map(account=>{
      const {binding,expiresAt}=account;
      const ok=accountView(account)==='connected'&&!failed.includes(binding);
      const Icon=ok?CheckCircle2:AlertCircle;
      return <label key={binding} className="account-row">
        <input type="radio" name={id} value={binding} checked={selected===binding} onChange={()=>onSelect(binding)}/>
        <span><strong>{accountName(account,accounts,ko)}</strong>
          <small className={ok?'is-ok':'is-warn'}><Icon size={12} aria-hidden="true"/><span>{ok
            ?(ko?'연결됨':'Connected')+(expiresAt?(ko?` · ${until(expiresAt,ko)}까지`:` · until ${until(expiresAt,ko)}`):'')
            :account.connected?(ko?'계정 확인 필요':'Needs a check'):(ko?'다시 로그인 필요':'Sign in again')}</span></small></span>
      </label>;
    })}
    {twins&&<p className="publish-note">{ko?'이름이 같은 계정은 뒤의 코드로 구분해요. 다시 로그인하면 코드가 바뀌어요.':'The code after the name tells accounts with the same name apart. It changes after signing in again.'}</p>}
  </fieldset>;
}

/** When a list change removes the focused control, keep keyboard users in the same region instead of at the page top. */
export function useKeepFocus(region:RefObject<HTMLElement>,signature:string){
  const inside=useRef(false);
  useEffect(()=>{
    const track=(event:FocusEvent)=>{inside.current=!!region.current?.contains(event.target as Node)};
    document.addEventListener('focusin',track);
    return ()=>document.removeEventListener('focusin',track);
  },[region]);
  useEffect(()=>{
    if(inside.current&&document.activeElement===document.body)region.current?.focus({preventScroll:true});
  },[region,signature]);
}
