// Settings view of the channel connections. PublishPanel owns the sign-in,
// consent and status logic; this file only decides what to show and in what order.
import {useId, useRef, useState, type KeyboardEvent, type ReactNode} from 'react';
import {AlertCircle, BarChart3, CheckCircle2, CircleDashed, ExternalLink, Link2, Link2Off, Loader2, LogIn, Plus, RefreshCw, Upload, UserRound} from 'lucide-react';
import {AccountPicker, SandboxNote, until, useKeepFocus} from './AccountPicker';
import {accountName, accountsOf, listsAccounts, overallView} from './channelAccounts';
import {ChannelInsights} from './ChannelInsights';
import {UploadAllowance} from './UploadAllowance';
import {CHANNELS, channelView, trustedStudioUrl, type Channel, type ChannelStatus, type ChannelView, type PublishStatus} from './publishCore';

const NAMES:Record<Channel,[string,string]>={youtube:['유튜브','YouTube'],instagram:['인스타그램','Instagram'],tiktok:['틱톡','TikTok']};
const SIGN_IN:Record<Channel,[string,string]>={
  youtube:['Google로 로그인','Sign in with Google'],
  instagram:['Facebook으로 로그인','Sign in with Facebook'],
  tiktok:['TikTok으로 로그인','Sign in with TikTok'],
};
const TAB_STATE:Record<ChannelView,[string,string]>={
  connected:['연결됨','Connected'],reconnect:['재연결 필요','Reconnect'],ready:['로그인 가능','Sign in'],
  moved:['다른 주소','Other address'],unavailable:['직접 올리기','Manual'],
};
const TAB_ICON={connected:CheckCircle2,reconnect:AlertCircle,ready:LogIn,moved:ExternalLink,unavailable:Upload};
const UPLOAD_SITE:Record<Channel,[string,string]>={
  youtube:['https://studio.youtube.com/','YouTube Studio'],
  instagram:['https://www.instagram.com/','Instagram'],
  tiktok:['https://www.tiktok.com/tiktokstudio/upload','TikTok Studio'],
};
const SERVER_FIELDS:Record<Channel,string>={
  youtube:'VIMAX_YOUTUBE_CLIENT_ID · VIMAX_YOUTUBE_CLIENT_SECRET · VIMAX_YOUTUBE_REDIRECT_URI',
  tiktok:'VIMAX_TIKTOK_CLIENT_KEY · VIMAX_TIKTOK_CLIENT_SECRET · VIMAX_TIKTOK_REDIRECT_URI',
  instagram:'NEKO_META_APP_ID · NEKO_META_APP_SECRET · NEKO_META_CONFIG_ID · NEKO_INSTAGRAM_REDIRECT_URI',
};

type Capability={icon:typeof Upload;title:string;note:string};
function capabilities(channel:Channel,ko:boolean):Capability[]{
  if(channel==='youtube')return [
    {icon:Upload,title:ko?'영상 업로드':'Upload videos',note:ko?'기본은 비공개예요. 올리기 전에 제목과 공개 범위를 확인해요.':'Private by default. You review the title and visibility first.'},
    {icon:BarChart3,title:ko?'최근 영상 실적':'Recent video stats',note:ko?'조회수, 좋아요, 댓글을 볼 수 있어요.':'See views, likes and comments.'},
  ];
  if(channel==='instagram')return [
    {icon:Upload,title:ko?'릴스 게시':'Publish Reels',note:ko?'마지막 확인을 누르면 초안 없이 바로 공개돼요.':'Goes public as soon as you confirm. There is no draft.'},
    {icon:BarChart3,title:ko?'최근 영상 실적':'Recent video stats',note:ko?'최근 게시물 10개 중 영상만 표시해요.':'Covers the videos among your last 10 posts.'},
    {icon:UserRound,title:ko?'로그인할 때마다 프로페셔널 계정 1개':'One professional account per sign-in',note:ko?'로그인할 때 Facebook 페이지에 연결된 계정 하나만 선택하세요.':'When signing in, choose a single account linked to a Facebook Page.'},
  ];
  return [
    {icon:Upload,title:ko?'초안 보내기':'Send drafts',note:ko?'게시는 틱톡 앱의 받은편지함에서 직접 마무리해요.':'You finish and post them from your inbox in the TikTok app.'},
    {icon:BarChart3,title:ko?'공개 영상 실적 (선택)':'Public video stats (optional)',note:ko?'허용하면 공개한 영상의 조회수와 반응을 볼 수 있어요.':'If you allow it, see views and reactions on public posts.'},
  ];
}

export function YoutubeConsent({ko,agreed,disabled,onChange}:{ko:boolean;agreed:boolean;disabled:boolean;onChange:(agreed:boolean)=>void}){
  return <div className="studio-info">
    <a href="/site/privacy.html" target="_blank" rel="noreferrer">{ko?'개인정보처리방침':'Privacy policy'}</a>
    <a href="/site/terms.html" target="_blank" rel="noreferrer">{ko?'이용약관':'Studio terms'}</a>
    <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">{ko?'YouTube 약관':'YouTube terms'}</a>
    <label><input type="checkbox" checked={agreed} disabled={disabled} onChange={e=>onChange(e.target.checked)}/> {ko?'개인정보처리방침 및 위 약관에 동의합니다.':'I agree to the privacy policy and both terms.'}</label>
  </div>;
}

/** Operator checklist: names and readiness only, never values. Render it on a local Studio, not on a public address. */
export function AdminSetup({ko,channel,channels}:{ko:boolean;channel:Channel;channels:PublishStatus['channels']}){
  const state=(c:ChannelStatus)=>c.available?(ko?'준비됨':'Ready')
    :c.reason==='originMismatch'?(ko?'등록된 주소와 다름':'Opened at another address')
    :c.reason==='redirectInvalid'?(ko?'콜백 주소 또는 값 형식 확인':'Check the callback address or value format')
    :c.reason==='httpsRedirectRequired'?(ko?'HTTPS 콜백 필요':'HTTPS callback required')
    :(ko?'설정 값 없음':'Not configured');
  const origin=channel==='youtube'||location.protocol==='https:'?location.origin:'https://your-domain.example';
  return <details className="channel-admin">
    <summary>{ko?'Studio 운영자용 연결 점검':'Connection check for Studio operators'}</summary>
    <dl>{CHANNELS.map(c=><div key={c}><dt>{NAMES[c][ko?0:1]}</dt><dd>{state(channels[c])}</dd></div>)}</dl>
    <p>{ko?`${NAMES[channel][0]} 로그인에 필요한 서버 항목`:`Server settings for ${NAMES[channel][1]} sign-in`}</p>
    <code>{SERVER_FIELDS[channel]}</code>
    <p>{ko?'콜백 주소':'Callback address'}</p>
    <code>{origin}/api/publishing/{channel}/callback</code>
    <p>{ko?'값은 서버에서만 설정하고 재시작하세요. 이 화면이나 채팅에는 입력하지 마세요. 자세한 순서는 web/publishing/README.md에 있어요.':'Set the values on the server and restart it. Never enter them here or in chat. Steps are in web/publishing/README.md.'}</p>
  </details>;
}

export type ChannelManagerProps={
  ko:boolean;
  status:PublishStatus|'loading'|'error';
  channel:Channel;
  onChannel:(channel:Channel)=>void;
  /** The channel seen through the chosen account. Equal to its status on servers with a single connection. */
  current?:ChannelStatus;
  onSelect:(binding:string)=>void;
  /** Accounts whose last check failed. */
  failed:readonly string[];
  /** Channels whose connection was seen to end, and the current one when its account check failed. */
  lapsed:readonly Channel[];
  checkFailed:boolean;
  checked:boolean;
  busy:boolean;
  agreed:boolean;
  onAgree:(agreed:boolean)=>void;
  analytics:boolean;
  onAnalytics:(analytics:boolean)=>void;
  onConnect:(mode:'add'|'reconnect')=>void;
  onVerify:()=>void;
  onDisconnect:()=>void;
  onRefresh:()=>void;
  onInvalid:()=>void;
  /** Result of the last action, shown next to the buttons that caused it. */
  feedback?:ReactNode;
  storageNote:string;
  /** This Studio runs on the user's own machine, so operator help may be shown. */
  local:boolean;
};

export function ChannelManager(p:ChannelManagerProps){
  const {ko,status,channel,busy}=p;
  const id=useId();
  const tabs=useRef<(HTMLButtonElement|null)[]>([]);
  const channels=typeof status==='object'?status.channels:undefined;
  const viewOf=(c:Channel)=>channels&&overallView(channels[c],p.lapsed.includes(c)||(c===channel&&p.checkFailed));
  const connectedNote=(c:Channel)=>{
    const count=listsAccounts(channels?.[c])?accountsOf(channels![c]).filter(a=>a.connected).length:1;
    return count>1?(ko?`${count}개 연결됨`:`${count} connected`):TAB_STATE.connected[ko?0:1];
  };

  function onKey(event:KeyboardEvent,index:number){
    const last=CHANNELS.length-1;
    const next=event.key==='ArrowRight'?(index===last?0:index+1):event.key==='ArrowLeft'?(index===0?last:index-1)
      :event.key==='Home'?0:event.key==='End'?last:-1;
    if(next<0||busy)return;
    event.preventDefault();
    p.onChannel(CHANNELS[next]);
    tabs.current[next]?.focus();
  }

  return <div className="channel-manager">
    <div className="channel-tabs" role="tablist" aria-label={ko?'채널':'Channel'}>
      {CHANNELS.map((option,index)=>{
        const view=viewOf(option);
        const Icon=view?TAB_ICON[view]:CircleDashed;
        return <button key={option} ref={node=>{tabs.current[index]=node}} type="button" role="tab" id={`${id}-${option}`}
          aria-selected={channel===option} aria-controls={id+'-panel'} aria-disabled={busy||undefined} tabIndex={channel===option?0:-1}
          onClick={()=>p.onChannel(option)} onKeyDown={event=>onKey(event,index)}>
          <span>{NAMES[option][ko?0:1]}</span>
          <small className={view?'is-'+view:undefined}><Icon size={12} aria-hidden="true"/>{view==='connected'?connectedNote(option):view?TAB_STATE[view][ko?0:1]:status==='error'?(ko?'확인 못 함':'Unknown'):(ko?'확인 중':'Checking')}</small>
        </button>;
      })}
    </div>
    <div className="channel-body" role="tabpanel" id={id+'-panel'} aria-labelledby={`${id}-${channel}`} aria-busy={busy||status==='loading'}>
      {status==='loading'?<p className="publish-running" role="status"><Loader2 size={14} aria-hidden="true" className="publish-spin"/>{ko?'연결 상태를 확인하고 있어요.':'Checking your connections…'}</p>
        :!channels?<>
          <Head tone="warn" title={ko?'연결 상태를 불러오지 못했어요':'Could not load your connections'}
            note={ko?'저장된 연결은 그대로예요. 잠시 후 다시 확인해 주세요.':'Your saved connections are unchanged. Try again in a moment.'}/>
          <div className="publish-row"><Recheck {...p} primary/></div>
          {p.feedback}
        </>
        :<><SandboxNote ko={ko} channel={channel} status={channels[channel]}/><Accounts key={channel} {...p} status={channels[channel]}/></>}
      {channels&&p.local&&CHANNELS.some(c=>!channels[c].available)&&<AdminSetup ko={ko} channel={channel} channels={channels}/>}
    </div>
  </div>;
}

function Head({title,note,tone}:{title:string;note:string;tone?:'ok'|'warn'}){
  return <div className="channel-head">
    {tone==='ok'?<CheckCircle2 size={18} className="is-ok" aria-hidden="true"/>:tone==='warn'?<AlertCircle size={18} className="is-warn" aria-hidden="true"/>:null}
    <div><h3>{title}</h3><p>{note}</p></div>
  </div>;
}

function Recheck({ko,busy,onRefresh,primary}:Pick<ChannelManagerProps,'ko'|'busy'|'onRefresh'>&{primary?:boolean}){
  return <button type="button" className={'publish-button'+(primary?' is-primary':'')} disabled={busy} onClick={onRefresh}>
    <RefreshCw size={14} aria-hidden="true"/><span>{ko?'다시 확인':'Check again'}</span></button>;
}

/** Required consent, optional access and the sign-in button, always in that order. */
function SignIn({ko,channel,busy,agreed,onAgree,analytics,onAnalytics,onConnect,mode,label,primary,children}:Omit<ChannelManagerProps,'status'>&{mode:'add'|'reconnect';label:string;primary:boolean;children?:ReactNode}){
  const hint=useId();
  const blocked=channel==='youtube'&&!agreed;
  return <div className="channel-signin">
    {channel==='youtube'&&<YoutubeConsent ko={ko} agreed={agreed} disabled={busy} onChange={onAgree}/>}
    {channel!=='instagram'&&<label className="channel-option"><input type="checkbox" checked={analytics} disabled={busy} onChange={e=>onAnalytics(e.target.checked)}/>
      <span>{channel==='youtube'?(ko?'시청 유지율도 조회하기 (선택 · 읽기 전용)':'Include retention (optional, read-only)')
        :(ko?'공개 영상 실적도 조회하기 (선택 · 읽기 전용)':'Include public video stats (optional, read-only)')}</span></label>}
    <div className="publish-row">
      <button type="button" className={'publish-button'+(primary?' is-primary':'')} disabled={busy||blocked} aria-describedby={blocked?hint:undefined} onClick={()=>onConnect(mode)}>
        <Link2 size={14} aria-hidden="true"/><span>{label}</span></button>
      {children}
    </div>
    {blocked&&<p id={hint} className="publish-note">{ko?'약관에 동의하면 로그인할 수 있어요.':'Agree to the terms to sign in.'}</p>}
  </div>;
}

/** Accounts first, then the chosen one. Only one sign-in form is open at a time: they share the consent and access choices. */
function Accounts({status,...p}:Omit<ChannelManagerProps,'status'>&{status:ChannelStatus}){
  const {ko,channel,busy}=p;
  const current=p.current??status;
  const listed=listsAccounts(status);
  const accounts=listed?accountsOf(status):[];
  const chosen=accounts.find(a=>a.binding===current.binding);
  const all=accounts.map(a=>a.binding).join();
  // A form belongs to the accounts it was opened for, so a finished sign-in closes it.
  const [form,setForm]=useState({kind:'',for:''});
  const owner=all+'|'+(current.binding??'');
  const open=form.for===owner?form.kind:'';
  const show=(kind:'add'|'access'|'')=>{p.onAnalytics(kind==='access'&&listed&&!!current.analytics);setForm({kind,for:owner})};
  const region=useRef<HTMLDivElement>(null);
  useKeepFocus(region,owner);
  const id=useId();
  const view=channelView(current,p.checkFailed||(!listed&&p.lapsed.includes(channel)));
  const panel=<ChannelPanel key={channel+(current.binding??'')} {...p} current={current} view={view} listed={listed}
    title={chosen&&accountName(chosen,accounts,ko)} several={accounts.length>1} managing={open==='access'} manage={on=>show(on?'access':'')}/>;
  if(!accounts.length)return panel;
  return <div ref={region} tabIndex={-1} role="group" aria-label={ko?`${NAMES[channel][0]} 계정`:`${NAMES[channel][1]} accounts`} className="channel-accounts">
    <AccountPicker ko={ko} legend={ko?'계정':'Accounts'} accounts={accounts} selected={chosen?.binding} failed={p.failed} disabled={busy} onSelect={p.onSelect}
      hint={ko?'실적을 보거나 관리할 계정을 선택하세요.':'Choose an account to see its stats or manage it.'}/>
    <div className="publish-row">
      <button type="button" className="publish-button" aria-expanded={open==='add'} aria-controls={id+'-add'} disabled={busy} onClick={()=>show(open==='add'?'':'add')}>
        <Plus size={14} aria-hidden="true"/><span>{ko?'계정 추가':'Add account'}</span></button>
    </div>
    {open==='add'&&<section id={id+'-add'} className="channel-change" aria-label={ko?'계정 추가':'Add account'}>
      <p className="publish-note">{ko?'로그인 화면에서 추가할 계정을 고르세요. 다른 계정의 연결은 그대로예요. 이미 있는 계정을 고르면 그 계정의 로그인만 새로워져요.'
        :'Pick the account to add on the sign-in page. Other accounts stay connected. Picking one already listed only renews its sign-in.'}</p>
      <SignIn {...p} mode="add" label={SIGN_IN[channel][ko?0:1]} primary/>
    </section>}
    {chosen&&!(open==='add'&&view==='reconnect')?<div className="channel-chosen">{panel}</div>:<>{p.feedback}<p className="publish-note">{p.storageNote}</p></>}
  </div>;
}

function ChannelPanel(p:Omit<ChannelManagerProps,'status'>&{current:ChannelStatus;view:ChannelView;listed:boolean;title?:string;several:boolean;managing:boolean;manage:(open:boolean)=>void}){
  const {ko,channel,current,view,busy,managing,manage,listed}=p;
  const lang=ko?0:1;
  const mode=listed&&current.binding?'reconnect':'add';
  const manager=useRef<HTMLElement>(null);
  const name=NAMES[channel][lang];

  const sameAccount=ko?'이 계정으로 다시 로그인하세요. 다른 계정을 고르면 바뀌지 않아요.':'Sign in with this same account. Picking a different one changes nothing.';

  if(view==='moved'||view==='unavailable'){
    const address=view==='moved'?trustedStudioUrl(current.openAt):'';
    const [site,siteName]=UPLOAD_SITE[channel];
    return <>
      {address?<>
        <Head title={ko?'다른 주소에서 로그인할 수 있어요':'Sign-in works at another address'}
          note={ko?`${name} 연결은 ${address}에서만 열려요. 그 주소에서 이 설정으로 돌아오세요.`:`${name} sign-in only opens at ${address}. Open these settings there.`}/>
        <div className="publish-row"><a className="publish-button is-primary" href={address}><ExternalLink size={14} aria-hidden="true"/><span>{ko?'그 주소로 열기':'Open that address'}</span></a><Recheck {...p}/></div>
      </>:<>
        <Head title={ko?`${name} 로그인은 아직 열리지 않았어요`:`${name} sign-in is not open yet`}
          note={ko?'따로 입력하거나 설정할 것은 없어요. 지금은 완성본을 직접 올릴 수 있어요.':'There is nothing for you to set up. For now, you can upload your finished video yourself.'}/>
        <div className="channel-manual">
          <strong>{ko?'직접 올리는 방법':'How to upload it yourself'}</strong>
          <ol>
            <li>{ko?'편집 화면에서 완성본을 MP4로 내보내 저장하세요.':'Export the finished video as an MP4 from the editor.'}</li>
            <li>{ko?`${siteName}에서 새로 올리기를 시작하고 저장한 파일을 고르세요.`:`Open ${siteName} and choose that file.`}</li>
            <li>{ko?'제목과 공개 범위를 확인한 뒤 직접 게시하세요.':'Check the title and visibility, then post it yourself.'}</li>
          </ol>
        </div>
        <div className="publish-row">
          <a className="publish-button is-primary" href={site} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden="true"/><span>{ko?`${siteName} 열기`:`Open ${siteName}`}</span></a>
          <Recheck {...p}/>
        </div>
      </>}
      {p.feedback}
    </>;
  }

  if(view!=='connected'){
    const again=view==='reconnect';
    return <>
      {again?<Head tone="warn" title={p.title?(ko?`${p.title} · 다시 로그인해 주세요`:`${p.title} · Sign in again`):ko?`${name}에 다시 로그인해 주세요`:`Sign in to ${name} again`}
        note={p.checkFailed?(ko?'아래에서 다시 확인하거나 로그인해 주세요.':'Check the account again or sign in below.')
          :(ko?'로그인이 만료됐거나 연결이 끊겼어요. 이미 올린 영상은 그대로예요.':'The sign-in expired or was disconnected. Videos you already uploaded are not affected.')}/>
        :<Head title={ko?`${name} 채널을 연결하세요`:`Connect your ${name} account`} note={ko?'로그인하면 이런 일을 할 수 있어요.':'Signing in lets you:'}/>}
      {!again&&<Capabilities {...p}/>}
      {mode==='reconnect'&&<p className="publish-note">{sameAccount}</p>}
      <SignIn {...p} mode={mode} label={SIGN_IN[channel][lang]} primary>
        {again&&p.checkFailed&&<button type="button" className="publish-button" disabled={busy} onClick={p.onVerify}><RefreshCw size={14} aria-hidden="true"/><span>{ko?'다시 확인':'Check again'}</span></button>}
        {(current.connected||mode==='reconnect')&&<button type="button" className="publish-button" disabled={busy} onClick={p.onDisconnect}><Link2Off size={14} aria-hidden="true"/><span>{ko?'연결 해제':'Disconnect'}</span></button>}
      </SignIn>
      {p.feedback}
      <p className="publish-note">{p.storageNote}</p>
    </>;
  }

  const stats=channel!=='tiktok'||!!current.analytics;
  const access=listed?(ko?'재로그인·권한':'Sign-in & access'):(ko?'계정·권한 변경':'Account & access');
  const missing=channel!=='instagram'&&!current.analytics;
  function addAccess(){
    manage(true);p.onAnalytics(true);
    requestAnimationFrame(()=>manager.current?.focus());
  }
  return <>
    {listed?p.several&&<h3 className="channel-chosen-name">{p.title}</h3>:<Head tone="ok" title={current.label??''} note={(ko?`${name} 연결됨`:`Connected to ${name}`)
      +(current.expiresAt?(ko?` · ${until(current.expiresAt,ko)}까지 로그인 유지`:` · Signed in until ${until(current.expiresAt,ko)}`):'')}/>}
    <ul className="channel-access">
      <li><CheckCircle2 size={14} className="is-ok" aria-hidden="true"/><span>{channel==='youtube'?(ko?'영상 업로드 · 기본 비공개':'Upload videos · private by default')
        :channel==='instagram'?(ko?'릴스 게시 · 확인하면 바로 공개':'Publish Reels · public once you confirm'):(ko?'초안 보내기 · 앱에서 직접 게시':'Send drafts · you post in the app')}</span></li>
      {channel!=='tiktok'&&<li><CheckCircle2 size={14} className="is-ok" aria-hidden="true"/><span>{ko?'최근 영상 실적':'Recent video stats'}</span></li>}
      {channel!=='instagram'&&<li>{missing?<CircleDashed size={14} aria-hidden="true"/>:<CheckCircle2 size={14} className="is-ok" aria-hidden="true"/>}
        <span>{channel==='youtube'?(ko?'시청 유지율':'Audience retention'):(ko?'공개 영상 실적':'Public video stats')}{missing&&(ko?' · 허용 안 함 (선택)':' · not allowed (optional)')}</span>
        {missing&&<button type="button" className="channel-link" disabled={busy} onClick={addAccess}>{ko?'권한 추가':'Add access'}</button>}</li>}
    </ul>
    {p.feedback}
    {stats&&<ChannelInsights key={channel+current.binding} channel={channel} binding={current.binding!} ko={ko} analytics={!!current.analytics} onInvalid={p.onInvalid}/>}
    {current.quota&&<UploadAllowance quota={current.quota} ko={ko} refresh={p.onRefresh}/>}
    <div className="channel-manage">
      <div className="publish-row">
        <button type="button" className="publish-button" disabled={busy} onClick={p.onVerify}><RefreshCw size={14} aria-hidden="true"/><span>{ko?'연결 확인':'Check connection'}</span></button>
        <button type="button" className="publish-button" aria-expanded={managing} aria-controls={channel+'-manage'} disabled={busy} onClick={()=>manage(!managing)}>
          <UserRound size={14} aria-hidden="true"/><span>{access}</span></button>
        <button type="button" className="publish-button" disabled={busy} onClick={p.onDisconnect}><Link2Off size={14} aria-hidden="true"/><span>{ko?'연결 해제':'Disconnect'}</span></button>
        {p.checked&&<small role="status">{ko?'계정을 확인했어요':'Account verified'}</small>}
      </div>
      {managing&&<section ref={manager} id={channel+'-manage'} tabIndex={-1} className="channel-change" aria-label={access}>
        <p className="publish-note">{listed?sameAccount:ko?'다시 로그인하면서 계정을 바꾸거나 권한을 추가해요. 마치기 전까지 지금 연결은 유지돼요.':'Sign in again to switch accounts or add access. Your current connection stays until you finish.'}</p>
        <SignIn {...p} mode={mode} label={SIGN_IN[channel][lang]} primary/>
      </section>}
    </div>
    <p className="publish-note">{p.storageNote}</p>
  </>;
}

function Capabilities({channel,ko}:Pick<ChannelManagerProps,'channel'|'ko'>){
  return <ul className="channel-capabilities">
    {capabilities(channel,ko).map(({icon:Icon,title,note})=><li key={title}><Icon size={16} aria-hidden="true"/><div><strong>{title}</strong><span>{note}</span></div></li>)}
  </ul>;
}
