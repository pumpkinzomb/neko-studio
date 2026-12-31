import {AdminSetup,ChannelManager,TermsLink} from './ChannelManager';
import {useYoutubeTerms} from './YouTubeSettings';
import {AccountPicker,SandboxNote,useKeepFocus} from './AccountPicker';
import {accountName,accountsOf,expireStatus,listsAccounts,nextExpiry,overallView,reconcileTargets,signedIn,targetStatus,type Targets} from './channelAccounts';
import {ManualYoutube,UploadAllowance} from './UploadAllowance';
import {getArtifacts} from '../api';
import type {Artifact} from '../types';
import {releaseYoutube,verifyChannel,type Release} from './publishApi';
import {CoverImage,useProjectCover} from './ProjectCover';
import {ReleaseFields,visibilityName,validCopy} from './ReleaseFields';
import {initPreviewVolume} from '../previewVolume';
import {useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {AlertCircle, CheckCircle2, ChevronDown, ExternalLink, Link2, Link2Off, Loader2, Plus, Upload} from 'lucide-react';
import {useI18n} from '../LocaleContext';
import {disconnectChannel, getPublishStatus, PublishRequestError, startConnect, uploadVideo} from './publishApi';
import {
  CHANNELS,
  channelView,
  cleanTitle,
  errorMessage,
  fileIssue,
  formatBytes,
  isLocalStudio,
  publishTranslator,
  reasonMessage,
  titleIssue,
  TITLE_MAX,
  trustedAuthorizeUrl,
  youtubeStudioUrl,
  type Channel,
  type PublishKey,
  type PublishResult,
  type PublishStatus,
  type PublishTranslate,
} from './publishCore';
import './publishing.css';

type Phase = 'idle' | 'confirm' | 'uploading';

function codeOf(error: unknown): string {
  return error instanceof PublishRequestError ? error.code : 'unknown';
}

/**
 * Opt-in upload of a finished local MP4 to one channel. Nothing is sent until
 * the user confirms the destination and title; YouTube uploads are private and
 * TikTok uploads land in the inbox as drafts.
 */
export function PublishPanel({title,settings=false,projectId,brief=''}: {title:string;settings?:boolean;projectId?:string;brief?:string}) {
  const {locale} = useI18n();
  const t = useMemo(() => publishTranslator(locale), [locale]);
  const bodyId = useId();
  const fileInputId = useId();
  const titleInputId = useId();
  const origin=useRef<{projectId:string;exportName:string}>();
  const fileInput = useRef<HTMLInputElement>(null);

  const ko=locale==='ko';
  const [draft,setRelease]=useState<Release>({visibility:'private',description:'',cover:null});
  const projectCover=useProjectCover(settings?undefined:projectId);
  const [custom,setCustom]=useState(false);
  const release:Release={...draft,cover:custom?draft.cover:projectCover.file??draft.cover};
  const [headline,setHeadline]=useState('');
  const [files,setFiles]=useState<Artifact[]>([]);
  const [checked,verified]=useState('');
  const player=useRef<HTMLVideoElement>(null);
  const sending=useRef(false);
  useEffect(()=>{
    if(!projectId)return;
    let live=true;
    getArtifacts(projectId).then(r=>{if(live)setFiles(r.artifacts)}).catch(()=>{if(live)setError(ko?'완성본 목록을 불러오지 못했어요.':'Could not load exports.')});
    return ()=>{live=false};
  },[projectId,ko]);
  const [open, setOpen] = useState(true);
  const [status, setStatus] = useState<PublishStatus | 'loading' | 'error'>('loading');
  const {agreed,sync:checkTerms}=useYoutubeTerms();
  const [channel, setChannel] = useState<Channel>('youtube');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [videoTitle, setVideoTitle] = useState(() => cleanTitle(title));
  const [titleEdited, setTitleEdited] = useState(false);
  const [reviewed,setReviewed]=useState<{channel:Channel;binding:string;name:string}>();
  const [sentTo,setSentTo]=useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<PublishResult | null>(null);

  // Follow the plan's title until the user edits it here.
  useEffect(() => {
    if (!titleEdited) setVideoTitle(cleanTitle(title));
  }, [title, titleEdited]);

  useEffect(() => {
    if (!file) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const [analytics,enableAnalytics]=useState(false);
  const sequence=useRef(0);
  const pending=useRef<{channel:Channel;before:string[];replaces?:string;popup:Window;analytics:boolean}>();
  // The account each channel acts on, chosen in this panel only.
  const targets=useRef<Targets>({});
  const [chosen,choose]=useState<Targets>({});
  const retarget=useCallback((next:Targets)=>{targets.current=next;choose(next)},[]);
  const refresh = useCallback(async () => {
    const request=++sequence.current;
    try {
      const next=await getPublishStatus();
      if(request!==sequence.current)return;
      setStatus(next);
      retarget(reconcileTargets(targets.current,next.channels));
      const attempt=pending.current;
      if(attempt){
        const state=next.channels[attempt.channel];
        const dest=signedIn(state,attempt);
        if(dest){
          pending.current=undefined;
          enableAnalytics(false);
          setNotice(attempt.analytics&&!dest.analytics?(attempt.channel==='tiktok'
            ?(ko?'연결했어요. 공개 영상 실적은 허용하지 않아 볼 수 없지만 초안은 보낼 수 있어요.':'Connected. Public video stats were not allowed, but you can still send drafts.')
            :(ko?'연결했어요. 시청 유지율은 허용하지 않았지만 업로드와 기본 실적은 쓸 수 있어요.':'Connected. Retention was not allowed, but uploads and basic stats still work.')):!listsAccounts(state)?(ko?'채널을 연결했어요.':'Channel connected.')
            :(name=>(attempt.replaces?(ko?`${name} 계정에 다시 로그인했어요.`:`Signed in to ${name} again.`):(ko?`${name} 계정을 연결했어요.`:`${name} is connected.`))
              +(targets.current[attempt.channel]?.binding?'':ko?' 사용할 계정을 선택하세요.':' Choose the account to use.'))(accountName(dest,accountsOf(state),ko)));
        }else if(attempt.popup.closed){
          pending.current=undefined;
          setNotice(attempt.replaces?(ko?'로그인을 마치지 않았거나 다른 계정을 골라 바뀐 것은 없어요. 같은 계정으로 다시 시도해 주세요.':'Sign-in was not finished, or a different account was picked. Nothing changed. Try again with the same account.')
            :(ko?'로그인을 마치지 않아 바뀐 것은 없어요. 다시 시도해 주세요.':'Sign-in was not finished, so nothing changed. Try again.'));
        }
      }
    } catch {
      if(request===sequence.current)setStatus('error');
    }
  }, [ko,retarget]);

  // The sign-in finishes in another window; re-read the status when the user
  // comes back to this one.
  useEffect(() => {
    if (!open) return;
    void refresh();
    const onFocus = () => void refresh();
    const onMessage = (event: MessageEvent) => {
      if (event.origin === window.location.origin && event.data === 'vimax-publishing') void refresh();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('message', onMessage);
    };
  }, [open, refresh]);

  // Everything below acts on this one account; without a choice it is simply not connected.
  const whole = typeof status === 'object' ? status.channels[channel] : undefined;
  const channelStatus = useMemo(() => whole && targetStatus(whole, chosen[channel]), [whole, chosen, channel]);
  const listed=listsAccounts(whole);
  const accounts=listed?accountsOf(whole!):[];
  const account=accounts.find(a=>a.binding===channelStatus?.binding);
  const targetName=account?accountName(account,accounts,ko):channelStatus?.label??'';
  // Replies and confirmations belong to one target. This counts every change of it, including away and back.
  const generation=useRef(0);
  const targetKey=channel+'|'+(channelStatus?.binding??'');
  // The message of a failed account check, which leaves together with that account.
  const checkError=useRef('');
  useLayoutEffect(()=>{
    generation.current++;verified('');
    setError(shown=>shown&&shown===checkError.current?'':shown);
  },[targetKey]);
  const accountField=useRef<HTMLDivElement>(null);
  useKeepFocus(accountField,accounts.map(a=>a.binding).join()+targetKey);
  const confirmed=phase==='confirm'&&!!reviewed&&!!channelStatus?.connected&&reviewed.channel===channel&&reviewed.binding===channelStatus.binding;
  useEffect(()=>{
    if(phase!=='confirm'||confirmed)return;
    setPhase('idle');setReviewed(undefined);setError(t('error.connectionChanged'));
  },[phase,confirmed,t]);
  // Ask to reconnect only after a connection was seen to end here. An explicit
  // disconnect is not a lapse; expiry before this page loaded comes from the server.
  const live=useRef<Partial<Record<Channel,boolean>>>({});
  const [lapsed,setLapsed]=useState<Channel[]>([]);
  const picked=useRef(!settings);
  useEffect(()=>{
    if(typeof status!=='object')return;
    // Servers that list accounts mark expiry themselves, account by account.
    const single=CHANNELS.filter(c=>!listsAccounts(status.channels[c]));
    const ended=single.filter(c=>live.current[c]&&!status.channels[c].connected);
    for(const c of CHANNELS)live.current[c]=single.includes(c)&&status.channels[c].connected;
    setLapsed(prev=>single.filter(c=>!status.channels[c].connected&&(prev.includes(c)||ended.includes(c))));
    // Open Settings on a channel the user can act on, once, before they choose a tab.
    if(!picked.current){
      picked.current=true;
      if(!status.channels.youtube.available)setChannel(CHANNELS.find(c=>status.channels[c].available)??'youtube');
    }
  },[status]);
  // Clear visible metrics on expiry, even if this tab stays in the foreground.
  useEffect(()=>{
    if(typeof status!=='object')return;
    const expires=nextExpiry(status);
    if(!expires||expires-Date.now()>2147483647)return;
    const timer=window.setTimeout(()=>{
      setStatus(prev=>prev===status?expireStatus(status,expires):prev);
    },Math.max(0,expires-Date.now()));
    return ()=>window.clearTimeout(timer);
  },[status]);
  const problem = file && channelStatus ? fileIssue(file, channelStatus.maxBytes) : '';
  const badTitle = titleIssue(videoTitle);
  const releaseIssue=channel!=='youtube'?'':new TextEncoder().encode(release.description).length>5000||/[<>\0]/.test(release.description)
    ?(ko?'설명은 5,000바이트 이내, 꺾쇠 없이 작성하세요.':'Use up to 5,000 bytes without angle brackets.')
    :release.cover&&(!release.cover.size||release.cover.size>2097152||!['image/jpeg','image/png'].includes(release.cover.type))
      ?(ko?'썸네일은 2MB 이하의 JPG 또는 PNG여야 해요.':'Use a JPEG or PNG up to 2 MB.'):'';
  const visible=visibilityName(release.visibility,ko);
  const [failedChecks,setFailedChecks]=useState<string[]>([]);
  const quota=channel==='youtube'?channelStatus?.quota:undefined;
  const ready = Boolean(quota?.remaining!==0&&(channel!=='youtube'||(agreed&&(custom||!projectCover.loading)))&&!failedChecks.includes(channelStatus?.binding??"")&&!releaseIssue&&channelStatus?.binding&&channelStatus.label&&file && channelStatus?.available && channelStatus.connected && !problem && !badTitle && !busy);
  const uploading = phase === 'uploading';

  function chooseFile(next: File | null) {
    if (!next && fileInput.current) fileInput.current.value = '';
    origin.current=undefined;
    setFile(next);
    setRelease(r=>({...r,cover:custom?r.cover:null,visibility:'private'}));
    setResult(null);
    setError('');
    setPhase('idle');
  }

  async function loadCut(path:string){
    const cut=files.find(f=>f.path===path);
    if(!cut||busy||uploading)return;
    setBusy(true);setPhase('idle');setError('');
    try{
      const response=await fetch(cut.url);
      if(!response.ok)throw Error();
      const blob=await response.blob();
      if(blob.size!==cut.size)throw Error();
      chooseFile(new File([blob],cut.name,{type:'video/mp4'}));
      if(projectId)origin.current={projectId,exportName:cut.name};
      setHeadline('');setTitleEdited(false);setVideoTitle(cleanTitle(title));
      setRelease(r=>({visibility:'private',description:'',cover:custom?r.cover:null}));
      const pack=files.find(f=>f.path===path.replace(/\.mp4$/,'.youtube.json')&&f.size<15000);
      if(pack&&channel==='youtube'){
        const copy=await (await fetch(pack.url)).json();
        if(validCopy(copy)){
          setTitleEdited(true);setVideoTitle(copy.title);setHeadline(copy.headline);
          const pic=files.find(f=>f.path===path.replace(/\.mp4$/,'.youtube.jpg')&&f.size<=2097152);
          let cover=null;
          if(pic){
            const photo=await fetch(pic.url);
            if(photo.ok)cover=new File([await photo.blob()],pic.name,{type:'image/jpeg'});
          }
          setRelease(r=>({visibility:'private',description:copy.description,cover:custom?r.cover:cover}));
        }
      }
    }catch{setError(ko?'영상 또는 게시 문안을 확인하세요.':'Check the export or release notes.')}finally{setBusy(false)}
  }

  async function verify(){
    const binding=channelStatus?.binding;
    if(!binding)return;
    const asked=generation.current;
    let failed='';
    setBusy(true);verified('');setPhase('idle');setError('');setNotice('');
    try{
      const info=await verifyChannel(channel,binding);
      if(info.binding!==binding)throw Error();
      setFailedChecks(prev=>prev.filter(b=>b!==binding));
      if(asked===generation.current)verified(binding);
    }catch(failure){
      setFailedChecks(prev=>[...new Set([...prev,binding])]);
      failed=(codeOf(failure)==='network'?(ko?'Studio 서버에 연결하지 못했어요. 잠시 후 다시 확인하세요.':'Could not reach the Studio server. Check again in a moment.')
        :(ko?'계정을 확인할 수 없어요. 다시 연결하세요.':'Cannot verify account. Please reconnect.'));
    }
    // Read the state first: if this account is gone by now, its error is about nothing on screen.
    await refresh();
    await new Promise(resolve=>setTimeout(resolve));
    if(failed&&asked===generation.current){checkError.current=failed;setError(failed)}
    setBusy(false);
  }

  function chooseAccount(binding:string){
    if(uploading||busy)return;
    retarget({...targets.current,[channel]:{binding,ask:!!targets.current[channel]?.ask}});
    enableAnalytics(false);setReviewed(undefined);setPhase('idle');setResult(null);setError('');setNotice('');
  }

  function chooseChannel(next: Channel) {
    if (uploading || busy) return;
    picked.current=true;
    pending.current=undefined;enableAnalytics(false);
    setResult(null);setReviewed(undefined);setChannel(next);
    setPhase('idle');
    setError('');
    setNotice('');
  }

  async function connect(mode:'add'|'reconnect'='add') {
    if(channel==='youtube'&&!agreed)return;
    const replaces=listed&&mode==='reconnect'?channelStatus?.binding:undefined;
    if(listed&&mode==='reconnect'&&!replaces)return;
    setPhase('idle');setReviewed(undefined);
    setError('');
    setNotice('');
    setBusy(true);
    const popup = window.open('about:blank', '_blank', 'popup,width=520,height=720');
    if(!popup){setNotice(t('channel.popupBlocked'));setBusy(false);return}
    try {
      if(channel==='youtube'&&!await checkTerms()){popup.close();return}
      // Outside Settings nothing asks for more access, but renewing an account keeps what it already allowed.
      const withAnalytics=channel!=='instagram'&&(settings?analytics:!!replaces&&!!channelStatus?.analytics);
      const {authorizeUrl} = await startConnect(channel,!listed?{}:replaces?{mode:'reconnect',binding:replaces}:{mode:'add'},withAnalytics);
      const target = trustedAuthorizeUrl(channel, authorizeUrl);
      if (!target) throw new PublishRequestError('uploadFailed');
      popup.location.replace(target);
      pending.current={channel,before:whole?accountsOf(whole).map(a=>a.binding):[],replaces,popup,analytics:withAnalytics};
      setNotice(t('channel.connecting'));
    } catch (failure) {
      popup.close();
      setError(connectionError(codeOf(failure)));
    } finally {
      setBusy(false);
    }
  }

  function connectionError(code:string){
    const known=errorMessage(t,code);
    return known===t('error.generic',{code})?(ko?`연결을 바꾸지 못했어요 (${code}).`:`Could not change the connection (${code}).`):known;
  }

  async function disconnect() {
    const binding=channelStatus?.binding;
    if(listed&&!binding)return;
    setPhase('idle');setReviewed(undefined);setResult(null);
    pending.current=undefined;enableAnalytics(false);
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const {revoked}=await disconnectChannel(channel,binding);
      if(listed)retarget({...targets.current,[channel]:{ask:true}});
      live.current[channel]=false;setLapsed(prev=>prev.filter(c=>c!==channel));
      if(!revoked)setNotice(locale==='ko'?'Studio 연결을 해제했어요. 앱 권한 취소는 해당 서비스의 설정에서 확인하세요.':'Disconnected locally. Check app permissions with the provider.');
    } catch (failure) {
      setError(connectionError(codeOf(failure)));
    } finally {
      await refresh();
      setBusy(false);
    }
  }

  async function submit() {
    if (sending.current||!confirmed||!file||!ready||!reviewed)return;
    sending.current=true;
    setSentTo(reviewed.name);
    setPhase('uploading');
    setError('');
    setNotice('');
    try {
      if(channel==='youtube'&&!await checkTerms()){setPhase('idle');return}
      setResult(channel==='youtube'?await releaseYoutube(file,videoTitle,reviewed.binding,release,origin.current):await uploadVideo(channel, videoTitle, file,reviewed.binding));
      setPhase('idle');
    } catch (failure) {
      const code = codeOf(failure);
      setError(errorMessage(t, code));
      setPhase('idle');
      if (code === 'expired' || code === 'notConnected'||code==='connectionChanged') void refresh();
    } finally {sending.current=false;if(channel==='youtube')void refresh()}
  }

  const local=isLocalStudio(location.hostname);
  const checkFailed=!!channelStatus?.binding&&failedChecks.includes(channelStatus.binding);
  const view=channelStatus&&channelView(channelStatus,checkFailed||lapsed.includes(channel));
  const storageNote=(location.hostname.endsWith('.localhost')||!!document.querySelector('meta[name=neko-account]'))
    ?(ko?'채널 인증 정보는 계정별로 암호화해 보관해요. 자동 갱신이 불가능할 때만 다시 로그인해 주세요.':'Channel credentials are encrypted per account. Sign in again only if the connection can no longer be renewed.'):t('channel.memoryOnly');
  const tabNote=(option:Channel,{channels}:PublishStatus)=>{
    const state=overallView(channels[option],lapsed.includes(option));
    const list=accountsOf(channels[option]);
    return state==='connected'?(list.length>1?(ko?`계정 ${list.length}개`:`${list.length} accounts`):list[0]?.label):state==='reconnect'?(ko?'재연결':'Reconnect')
      :state==='ready'?(ko?'미연결':'Connect'):(ko?'직접 올리기':'Manual upload');
  };

  if(settings)return <ChannelManager ko={ko} status={status} channel={channel} onChannel={chooseChannel} current={channelStatus} onSelect={chooseAccount} failed={failedChecks} lapsed={lapsed} checkFailed={checkFailed}
    checked={!!checked&&checked===channelStatus?.binding} busy={busy} agreed={agreed} analytics={analytics} onAnalytics={enableAnalytics}
    onConnect={mode=>void connect(mode)} onVerify={()=>void verify()} onDisconnect={()=>void disconnect()}
    onRefresh={()=>{setBusy(true);setError('');setNotice('');void refresh().finally(()=>setBusy(false))}}
    onInvalid={()=>{setNotice(ko?'채널을 다시 확인하고 연결해 주세요.':'Check your channel and reconnect.');void refresh()}}
    storageNote={storageNote} local={local}
    feedback={(notice||error)&&<>
      {notice&&<p className="publish-note channel-notice" role="status">{notice}</p>}
      {error&&<p className="publish-error" role="alert"><AlertCircle size={13} aria-hidden="true"/>{error}</p>}
    </>}/>;

  return (
    <section className={'publish-panel' + (open ? ' is-open' : '')} aria-labelledby={bodyId + '-title'}>
      <button type="button" className="publish-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
        <Upload size={15} aria-hidden="true" />
        <span id={bodyId + '-title'}>{t('panel.title')}</span>
        <small>{t('panel.summary')}</small>
        <ChevronDown size={15} aria-hidden="true" className="publish-chevron" />
      </button>
      {open && (
        <div id={bodyId} className="publish-body">
          <div className="publish-field">
            {files.some(f=>/^exports\/.*\.mp4$/i.test(f.path))&&<select className="publish-input" aria-label={ko?'프로젝트 완성본':'Project export'} disabled={busy||uploading} value="" onChange={e=>void loadCut(e.target.value)}>
              <option value="">{ko?'프로젝트 완성본 선택':'Select project export'}</option>
              {files.filter(f=>/^exports\/.*\.mp4$/i.test(f.path)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).map(f=><option key={f.path} value={f.path}>{f.name} · {formatBytes(f.size)}</option>)}
            </select>}
            <label className="publish-label" htmlFor={fileInputId}>{t('file.label')}</label>
            <div className="publish-row">
              <input ref={fileInput} id={fileInputId} className="publish-file-input" type="file" accept="video/mp4,.mp4" disabled={uploading||busy}
                onChange={(event) => chooseFile(event.target.files?.[0] ?? null)} />
              <button type="button" className="publish-button" disabled={uploading||busy} onClick={() => fileInput.current?.click()}>
                {file ? t('file.change') : t('file.choose')}
              </button>
              <span className="publish-file-name">{file ? `${file.name} · ${formatBytes(file.size)}` : t('file.none')}</span>
            </div>
            {previewUrl && file && (
              <video ref={player} crossOrigin="anonymous" onLoadStart={initPreviewVolume} className="publish-preview" src={previewUrl} controls playsInline preload="metadata" aria-label={t('file.preview', {name: file.name})} />
            )}
            {problem && <p className="publish-error" role="alert"><AlertCircle size={13} aria-hidden="true" />
              {t(`file.${problem}` as PublishKey, {limit: formatBytes(channelStatus?.maxBytes ?? 0)})}</p>}
          </div>

          <div className="publish-field" >
            <span className="publish-label">{t('channel.label')}</span>
            <div className="publish-channels" role="radiogroup" aria-label={t('channel.label')}>
              {CHANNELS.map((option) => (
                <button key={option} type="button" role="radio" aria-checked={channel === option} disabled={uploading||busy}
                  className={'publish-channel' + (channel === option ? ' is-selected' : '')} onClick={() => chooseChannel(option)}>
                  {t(`channel.${option}` as PublishKey)}
                  {typeof status==='object'&&<small>{tabNote(option,status)}</small>}
                </button>
              ))}
            </div>
          {channel==='youtube'&&!agreed&&<TermsLink ko={ko}/>}
            {quota&&<UploadAllowance quota={quota} ko={ko} refresh={refresh}/>}
            {status === 'loading' && <p className="publish-note" role="status">{t('channel.loading')}</p>}
            {status === 'error' && <p className="publish-note">{t('channel.statusError')}</p>}
            <SandboxNote ko={ko} channel={channel} status={whole}/>
            {channelStatus && (listed && accounts.length ? (
              <div ref={accountField} tabIndex={-1} role="group" aria-label={ko?'게시할 계정':'Account to post to'} className="publish-accounts">
                <AccountPicker ko={ko} legend={ko?'게시할 계정':'Account to post to'} accounts={accounts} selected={account?.binding} failed={failedChecks} disabled={busy||uploading} onSelect={chooseAccount}
                  hint={ko?'영상을 올릴 계정을 직접 선택하세요.':'Choose the account to upload to.'}/>
                <div className="publish-row">
                  {account&&<>
                    {account.connected&&<button type="button" className="publish-button" disabled={busy||uploading} onClick={()=>void verify()}>{ko?'계정 확인':'Verify account'}</button>}
                    {view==='reconnect'&&<button type="button" className="publish-button" disabled={busy||uploading||(channel==='youtube'&&!agreed)} onClick={()=>void connect('reconnect')}>
                      <Link2 size={14} aria-hidden="true"/><span>{ko?'다시 로그인':'Sign in again'}</span></button>}
                    <button type="button" className="publish-button" disabled={busy||uploading} onClick={()=>void disconnect()}>
                      <Link2Off size={14} aria-hidden="true"/><span>{t('channel.disconnect')}</span></button>
                  </>}
                  <button type="button" className="publish-button" disabled={busy||uploading||(channel==='youtube'&&!agreed)} onClick={()=>void connect('add')}>
                    <Plus size={14} aria-hidden="true"/><span>{ko?'계정 추가':'Add account'}</span></button>
                  {checked&&checked===account?.binding&&<small role="status">{ko?'확인 완료':'Verified'}</small>}
                </div>
              </div>
            ) : channelStatus.available ? (
              <div className="publish-row">
                <span className={'publish-badge' + (channelStatus.connected ? ' is-connected' : '')}>
                  {channelStatus.connected ? t('channel.connected') : view==='reconnect'?(ko?'다시 로그인 필요':'Sign in again'):t('channel.disconnected')} {channelStatus.label}
                </span>
                {channelStatus.connected&&<>
                  <button type="button" className="publish-button" disabled={busy||uploading} onClick={()=>void verify()}>{ko?'계정 확인':'Verify account'}</button>
                  <button type="button" className="publish-button" disabled={busy||uploading||(channel==='youtube'&&!agreed)} onClick={()=>{setPhase('idle');void connect()}}>{ko?'계정 변경':'Switch account'}</button>
                  {checked&&checked===channelStatus.binding&&<small>{ko?'확인 완료':'Verified'}</small>}
                </>}
                {channelStatus.connected ? (
                  <button type="button" className="publish-button" disabled={busy || uploading} onClick={() => void disconnect()}>
                    <Link2Off size={14} aria-hidden="true" /><span>{t('channel.disconnect')}</span>
                  </button>
                ) : (
                  <button type="button" className="publish-button is-primary" disabled={busy||(channel==='youtube'&&!agreed)} onClick={() => void connect()}>
                    <Link2 size={14} aria-hidden="true" /><span>{t('channel.connect')}</span>
                  </button>
                )}
              </div>
            ) : (
              <><p className="publish-note">{reasonMessage(t, channelStatus)}</p>
                {local&&typeof status==='object'&&<AdminSetup ko={ko} channel={channel} channels={status.channels}/>}</>
            ))}
            {channel==='instagram'&&channelStatus?.available&&!channelStatus.connected&&!accounts.length&&<p className="publish-note">{locale==='ko'?'Facebook 페이지에 연결된 프로페셔널 계정 한 개를 선택하세요.':'Select one professional account linked to a Facebook Page.'}</p>}
            {channelStatus?.available && <p className="publish-note">{storageNote}</p>}
            {channel === 'tiktok' && channelStatus && !channelStatus.available && (
              <div className="publish-manual">
                <strong>{t('manual.title')}</strong>
                <ol>
                  <li>{t('manual.step1')}</li>
                  <li>{t('manual.step2')}</li>
                  <li>{t('manual.step3')}</li>
                </ol>
              </div>
            )}
          </div>

          <div className="publish-field">
            <label className="publish-label" htmlFor={titleInputId}>{t('title.label')}</label>
            <input id={titleInputId} className="publish-input" value={videoTitle} maxLength={TITLE_MAX} disabled={uploading||busy}
              aria-invalid={badTitle}
              onChange={(event) => { setTitleEdited(true); setVideoTitle(event.target.value); setPhase('idle'); }} />
            {badTitle && videoTitle && <p className="publish-error"><AlertCircle size={13} aria-hidden="true" />{t('title.invalid')}</p>}
          </div>

          {channel==='youtube'&&<>
           <fieldset className="release-fields" disabled={busy||uploading}>
             <legend>{ko?'썸네일':'Thumbnail'}</legend>
             {release.cover&&<CoverImage ko={ko} file={release.cover}/>}
             <span className="publish-note" role="status">{!custom&&projectCover.loading?(ko?'불러오는 중…':'Loading…'):
               !custom&&projectCover.file?(ko?'프로젝트 썸네일':'Project thumbnail'):
               release.cover?release.cover.name:(ko?'YouTube에서 자동 선택':'YouTube auto-selects a frame')}</span>
             {!custom&&projectCover.stale&&<span className="publish-note is-warn">{ko?'편집본이 변경됐어요. 썸네일을 확인하세요.':'The edit changed. Check the thumbnail.'}</span>}
             {projectCover.error&&<span className="publish-error" role="alert"><AlertCircle size={13} aria-hidden="true"/>{ko?'프로젝트 썸네일을 불러오지 못했어요.':'Could not load the project thumbnail.'}</span>}
             <div className="publish-row">
               {release.cover&&<button type="button" className="publish-button" onClick={()=>{setPhase('idle');setCustom(true);setRelease(r=>({...r,cover:null}))}}>{ko?'이번 업로드에서 제외':'Remove for this upload'}</button>}
               {custom&&projectCover.file&&<button type="button" className="publish-button" onClick={()=>{setPhase('idle');setCustom(false)}}>{ko?'프로젝트 썸네일 사용':'Use project thumbnail'}</button>}
               {projectId&&<button type="button" className="publish-button" disabled={projectCover.loading} onClick={()=>{setPhase('idle');projectCover.reload()}}>{ko?'다시 불러오기':'Reload thumbnail'}</button>}
             </div>
           </fieldset>
           <ReleaseFields projectId={projectId} key={file?.name} ko={ko} release={release} change={r=>{
             setPhase('idle');
             const replace=r.cover!==release.cover;
             if(replace)setCustom(true);
             setRelease({...r,cover:replace?r.cover:draft.cover});
           }} disabled={busy||uploading}
            headline={headline} setHeadline={setHeadline} video={player} title={videoTitle||title} brief={brief}
            useCopy={p=>{setPhase('idle');setTitleEdited(true);setVideoTitle(p.title);setHeadline(p.headline);setRelease(r=>({...r,description:p.description}))}}/>
           <ManualYoutube ko={ko} file={file} title={videoTitle} description={release.description} cover={release.cover} blocked={quota?.remaining===0}/>
           {releaseIssue&&<p className="publish-error" role="alert"><AlertCircle size={13} aria-hidden="true"/>{releaseIssue}</p>}
          </>}
          {/* Messages sit above the action they explain: why it failed, then review again. */}
          {notice && <p className="publish-note is-block" role="status">{notice}</p>}
          {error && <p className="publish-error is-block" role="alert"><AlertCircle size={13} aria-hidden="true" />{error}</p>}
          {confirmed && file ? (
            <div className="publish-confirm" role="group" aria-labelledby={bodyId + '-confirm'}>
              <strong id={bodyId + '-confirm'}>{t('confirm.title')}</strong>
              <dl>
                <dt>{t('confirm.destination')}</dt>
                <dd>{channel==='instagram'?t('confirm.instagram'):channel === 'youtube' ? 'YouTube · '+visible : t('confirm.tiktok')}</dd>
                <dt>{ko?'계정':'Account'}</dt>
                <dd><strong>{targetName}</strong></dd>
                <dt>{t('confirm.videoTitle')}</dt>
                <dd>{videoTitle.trim()}</dd>
                {channel==='youtube'&&<><dt>{ko?'설명':'Description'}</dt><dd className="publish-long">{release.description||'—'}</dd>
                 <dt>{ko?'썸네일':'Thumbnail'}</dt><dd>{release.cover?<CoverImage file={release.cover} ko={ko}/>:(ko?'자동':'Auto')}</dd></>}
                <dt>{t('confirm.file')}</dt>
                <dd>{`${file.name} · ${formatBytes(file.size)}`}</dd>
              </dl>
              <p className="publish-note">{channel==='instagram'?t('confirm.instagramNote'):channel === 'youtube' ? (release.visibility==='private'?t('confirm.youtubeNote'):ko?'즉시 공유될 수 있어요. 처리 후 실제 공개 범위와 저작권 제한을 확인하세요.':'May be shared immediately. Check visibility and restrictions after processing.') : t('confirm.tiktokTitle')}</p>
              <div className="publish-actions">
                <button type="button" className="publish-button" onClick={() => setPhase('idle')}>{t('cancel')}</button>
                <button type="button" className="publish-button is-primary" disabled={!ready} onClick={() => void submit()}>
                  <Upload size={14} aria-hidden="true" /><span>{channel==='instagram'?t('confirm.instagram'):channel==='youtube'?visible+(ko?'로 업로드':' · Upload'):t('confirm.send')}</span>
                </button>
              </div>
            </div>
          ) : uploading && file ? (
            <p className="publish-running" role="status"><Loader2 size={14} aria-hidden="true" className="publish-spin" />
              <span>{t('uploading', {size: formatBytes(file.size)})}{sentTo&&<small>{sentTo}</small>}</span></p>
          ) : !result && (
            <div className="publish-actions">
              <button type="button" className="publish-button is-primary" disabled={!ready} onClick={() => { setError(''); setReviewed({channel,binding:channelStatus!.binding!,name:targetName}); setPhase('confirm'); }}>
                {t('review')}
              </button>
            </div>
          )}

          {result && <PublishOutcome result={result} account={sentTo} t={t} onAgain={() => chooseFile(null)} />}
        </div>
      )}
    </section>
  );
}

function PublishOutcome({result, account, t, onAgain}: {result: PublishResult; account: string; t: PublishTranslate; onAgain: () => void}) {
  const ko=useI18n().locale==='ko';
  const again=<button type="button" className="publish-button" onClick={onAgain}>{t('result.again')}</button>;
  const sentTo=account&&<><dt>{ko?'계정':'Account'}</dt><dd>{account}</dd></>;
  if(result.channel==='instagram')return <div className="publish-result" role="status">
    <strong><CheckCircle2 size={14} aria-hidden="true" />{t('result.instagram',{id:result.mediaId})}</strong>
    {sentTo&&<dl>{sentTo}</dl>}
    <div className="publish-actions">{again}</div>
  </div>;
  if(result.channel==='tiktok')return <div className="publish-result" role="status">
    <strong><CheckCircle2 size={14} aria-hidden="true" />{t('result.tiktok')}</strong>
    <p>{t('result.tiktokNext', {id: result.publishId})}</p>
    {sentTo&&<dl>{sentTo}</dl>}
    <div className="publish-actions">{again}</div>
  </div>;
  const studio = youtubeStudioUrl(result.videoId);
  const mismatch=result.privacy !== (result.requested??'private');
  const coverFailed=result.cover==='failed';
  const known=(['private','unlisted','public'] as const).find(v=>v===result.privacy);
  // What needs the user's attention comes first; the receipt follows.
  return (
    <div className={'publish-result'+(mismatch||coverFailed?' is-warn':'')} role="status">
      <strong><CheckCircle2 size={14} aria-hidden="true" />{t('result.youtube')}</strong>
      {mismatch && <p className="publish-error is-block"><AlertCircle size={13} aria-hidden="true" />{t('result.privacyWarning', {privacy: result.privacy})}</p>}
      {coverFailed&&<p className="publish-note is-block is-warn" role="alert"><AlertCircle size={13} aria-hidden="true" />{ko?'영상은 접수됐지만 썸네일은 미확인입니다. 재업로드하지 말고 YouTube Studio에서 설정하세요.':'Check the thumbnail in YouTube Studio. Do not upload the video again.'}</p>}
      <p>{t('result.youtubeId', {id: result.videoId})}</p>
      <dl>
        {sentTo}
        <dt>{ko?'유튜브 응답':'YouTube status'}</dt><dd>{known?visibilityName(known,ko):result.privacy} · {result.uploadStatus}</dd>
        {result.cover==='saved'&&<><dt>{ko?'썸네일':'Thumbnail'}</dt><dd>{ko?'썸네일 적용됨':'Thumbnail saved'}</dd></>}
      </dl>
      <div className="publish-actions">
        {again}
        {studio && <a className={'publish-button'+(mismatch||coverFailed?' is-primary':'')} href={studio} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} aria-hidden="true" />{t('result.youtubeOpen')}</a>}
      </div>
    </div>
  );
}
