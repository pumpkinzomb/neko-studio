import {useEffect,useState,useRef} from 'react';
import {isAccountMode} from '../AccountSettings';
import {useI18n} from '../LocaleContext';
import {youtubeTerms} from './publishApi';
import {YoutubeConsent} from './ChannelManager';

const localKey='studio.local.youtube-terms-v1';
async function terms(change?:{accepted:boolean;version:string}){
  if(isAccountMode())return youtubeTerms(change);
  if(change) {
    if(change.accepted)localStorage.setItem(localKey,'yes');
    else localStorage.removeItem(localKey);
  }
  return {accepted:localStorage.getItem(localKey)==='yes',version:localKey};
}

export function useYoutubeTerms(){
  const [state,set]=useState<{accepted:boolean;version:string}>();
  const [failed,fail]=useState(false);
  const [busy,pending]=useState(false);
  const seq=useRef(0);
  async function sync(change?:boolean){
    const id=++seq.current;
    pending(true);
    try{
      const result=await terms(change===undefined?undefined:{accepted:change,version:state!.version});
      if(id===seq.current){set(result);fail(false)}
      return result.accepted===true;
    }catch{
      if(id===seq.current){set(undefined);fail(true)}
      return false;
    }finally{if(id===seq.current)pending(false)}
  }
  useEffect(()=>{
    const read=()=>{void sync()};
    read();
    window.addEventListener('focus',read);
    return ()=>{seq.current++;window.removeEventListener('focus',read)};
  },[]);
  return {agreed:state?.accepted===true,failed,busy,sync};
}

export function YouTubeSettings(){
  const ko=useI18n().locale==='ko';
  const {agreed,failed,busy,sync}=useYoutubeTerms();
  return <section id="youtube-terms" className="config-section" tabIndex={-1}>
    <header><h2>{ko?'YouTube 약관':'YouTube terms'}</h2>
      <p>{ko?'모든 프로젝트에 적용돼요. 공개 범위와 게시 여부는 업로드할 때마다 확인해요.':'Applies to all projects. Review visibility and confirm each upload separately.'}</p></header>
    <div>
      {failed?<p role="alert">{ko?'동의 상태를 확인하지 못했어요.':'Could not verify consent.'} <button type="button" onClick={()=>void sync()}>{ko?'다시 시도':'Retry'}</button></p>:
      <YoutubeConsent ko={ko} agreed={agreed} disabled={busy} onChange={v=>void sync(v)}/>}
    </div>
  </section>;
}
