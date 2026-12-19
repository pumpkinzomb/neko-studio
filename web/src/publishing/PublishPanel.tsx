import {ManualYoutube,UploadAllowance} from './UploadAllowance';
import {getArtifacts} from '../api';
import type {Artifact} from '../types';
import {releaseYoutube,verifyChannel,type Release} from './publishApi';
import {ReleaseFields,visibilityName,validCopy} from './ReleaseFields';
import {initPreviewVolume} from '../previewVolume';
import {useCallback, useEffect, useId, useMemo, useRef, useState} from 'react';
import {AlertCircle, CheckCircle2, ChevronDown, ExternalLink, Link2, Link2Off, Loader2, Upload} from 'lucide-react';
import {useI18n} from '../LocaleContext';
import {disconnectChannel, getPublishStatus, PublishRequestError, startConnect, uploadVideo} from './publishApi';
import {
  CHANNELS,
  cleanTitle,
  errorMessage,
  fileIssue,
  formatBytes,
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
  const fileInput = useRef<HTMLInputElement>(null);

  const ko=locale==='ko';
  const [release,setRelease]=useState<Release>({visibility:'private',description:'',cover:null});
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
  const [agreed,agree]=useState(false);
  const [channel, setChannel] = useState<Channel>('youtube');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [videoTitle, setVideoTitle] = useState(() => cleanTitle(title));
  const [titleEdited, setTitleEdited] = useState(false);
  const [reviewed,setReviewed]=useState<string>();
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

  const refresh = useCallback(async () => {
    try {
      setStatus(await getPublishStatus());
    } catch {
      setStatus('error');
    }
  }, []);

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

  const channelStatus = typeof status === 'object' ? status.channels[channel] : undefined;
  const problem = file && channelStatus ? fileIssue(file, channelStatus.maxBytes) : '';
  const badTitle = titleIssue(videoTitle);
  const releaseIssue=channel!=='youtube'?'':new TextEncoder().encode(release.description).length>5000||/[<>\0]/.test(release.description)
    ?(ko?'설명은 5,000바이트 이내, 꺾쇠 없이 작성하세요.':'Use up to 5,000 bytes without angle brackets.')
    :release.cover&&(!release.cover.size||release.cover.size>2097152||!['image/jpeg','image/png'].includes(release.cover.type))
      ?(ko?'썸네일은 2MB 이하의 JPG 또는 PNG여야 해요.':'Use a JPEG or PNG up to 2 MB.'):'';
  const visible=visibilityName(release.visibility,ko);
  const [failedChecks,setFailedChecks]=useState<string[]>([]);
  const quota=channel==='youtube'?channelStatus?.quota:undefined;
  const ready = Boolean(quota?.remaining!==0&&(channel!=='youtube'||agreed)&&!failedChecks.includes(channelStatus?.binding??"")&&!releaseIssue&&channelStatus?.binding&&channelStatus.label&&file && channelStatus?.available && channelStatus.connected && !problem && !badTitle && !busy);
  const uploading = phase === 'uploading';

  function chooseFile(next: File | null) {
    if (!next && fileInput.current) fileInput.current.value = '';
    setFile(next);
    setRelease(r=>({...r,cover:null,visibility:'private'}));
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
      setHeadline('');setTitleEdited(false);setVideoTitle(cleanTitle(title));
      setRelease({visibility:'private',description:'',cover:null});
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
          setRelease({visibility:'private',description:copy.description,cover});
        }
      }
    }catch{setError(ko?'영상 또는 게시 문안을 확인하세요.':'Check the export or release notes.')}finally{setBusy(false)}
  }

  async function verify(){
    setBusy(true);verified('');setPhase('idle');setError('');setNotice('');
    try{
      const info=await verifyChannel(channel);
      if(!info.binding||info.binding!==channelStatus?.binding)throw Error();
      verified(info.binding);setFailedChecks(prev=>prev.filter(b=>b!==info.binding));
    }catch{if(channelStatus?.binding)setFailedChecks(prev=>[...new Set([...prev,channelStatus.binding!])]);setError(ko?'계정을 확인할 수 없어요. 다시 연결하세요.':'Cannot verify account. Please reconnect.')}
    finally{await refresh();setBusy(false)}
  }

  function chooseChannel(next: Channel) {
    if (uploading || busy) return;
    setResult(null);setChannel(next);
    setPhase('idle');
    setError('');
    setNotice('');
  }

  async function connect() {
    if(channel==='youtube'&&!agreed)return;
    setError('');
    setNotice('');
    setBusy(true);
    const popup = window.open('about:blank', '_blank', 'popup,width=520,height=720');
    if(!popup){setNotice(t('channel.popupBlocked'));setBusy(false);return}
    try {
      const {authorizeUrl} = await startConnect(channel);
      const target = trustedAuthorizeUrl(channel, authorizeUrl);
      if (!target) throw new PublishRequestError('uploadFailed');
      popup.location.replace(target);
      setNotice(t('channel.connecting'));
    } catch (failure) {
      popup.close();
      setError(errorMessage(t, codeOf(failure)));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const {revoked}=await disconnectChannel(channel);
      if(!revoked)setNotice(locale==='ko'?'Studio 연결을 해제했어요. 앱 권한 취소는 해당 서비스의 설정에서 확인하세요.':'Disconnected locally. Check app permissions with the provider.');
    } catch (failure) {
      setError(errorMessage(t, codeOf(failure)));
    } finally {
      setBusy(false);
      setPhase('idle');
      void refresh();
    }
  }

  async function submit() {
    if (sending.current||phase!=='confirm'||!file||!ready||!reviewed||reviewed!==channelStatus?.binding)return;
    sending.current=true;
    setPhase('uploading');
    setError('');
    setNotice('');
    try {
      setResult(channel==='youtube'?await releaseYoutube(file,videoTitle,reviewed,release):await uploadVideo(channel, videoTitle, file,reviewed));
      setPhase('idle');
    } catch (failure) {
      const code = codeOf(failure);
      setError(errorMessage(t, code));
      setPhase('idle');
      if (code === 'expired' || code === 'notConnected'||code==='connectionChanged') void refresh();
    } finally {sending.current=false;if(channel==='youtube')void refresh()}
  }

  return (
    <section className={'publish-panel' + (open ? ' is-open' : '')} aria-labelledby={settings?undefined:bodyId + '-title'}>
      {!settings&&<button type="button" className="publish-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
        <Upload size={15} aria-hidden="true" />
        <span id={bodyId + '-title'}>{t('panel.title')}</span>
        <small>{t('panel.summary')}</small>
        <ChevronDown size={15} aria-hidden="true" className="publish-chevron" />
      </button>}
      {open && (
        <div id={bodyId} className="publish-body">
          {!settings&&<div className="publish-field">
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
          </div>}

          <div className="publish-field" role="radiogroup"  aria-label={t('channel.label')}>
            {!settings&&<span className="publish-label">{t('channel.label')}</span>}
            <div className="publish-channels">
              {CHANNELS.map((option) => (
                <button key={option} type="button" role="radio" aria-checked={channel === option} disabled={uploading||busy}
                  className={'publish-channel' + (channel === option ? ' is-selected' : '')} onClick={() => chooseChannel(option)}>
                  {t(`channel.${option}` as PublishKey)}
                  {typeof status==='object'&&<small>{status.channels[option].connected?status.channels[option].label||(ko?'재연결':'Reconnect'):status.channels[option].available?(ko?'미연결':'Connect'):(ko?'설정 필요':'Setup')}</small>}
                </button>
              ))}
            </div>
          {channel==='youtube'&&(!settings||channelStatus?.available)&&<div className="studio-info">
            <a href="/site/privacy.html" target="_blank" rel="noreferrer">{ko?'개인정보처리방침':'Privacy policy'}</a>
            <a href="/site/terms.html" target="_blank" rel="noreferrer">{ko?'이용약관':'Studio terms'}</a>
            <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">{ko?'YouTube 약관':'YouTube terms'}</a>
            <label><input type="checkbox" checked={agreed} disabled={busy||uploading} onChange={e=>{agree(e.target.checked);setPhase('idle')}}/> {ko?'개인정보처리방침 및 위 약관에 동의합니다.':'I agree to the privacy policy and both terms.'}</label>
          </div>}
            {quota&&<UploadAllowance quota={quota} ko={ko} refresh={refresh}/>}
            {status === 'loading' && <p className="publish-note" role="status">{t('channel.loading')}</p>}
            {status === 'error' && <p className="publish-note">{t('channel.statusError')}</p>}
            {channelStatus && (channelStatus.available ? (
              <div className="publish-row">
                <span className={'publish-badge' + (channelStatus.connected ? ' is-connected' : '')}>
                  {channelStatus.connected ? t('channel.connected') : t('channel.disconnected')} {channelStatus.label}
                </span>
                {channelStatus.connected&&<>
                  <button type="button" className="publish-button" disabled={busy||uploading} onClick={verify}>{ko?'계정 확인':'Verify account'}</button>
                  <button type="button" className="publish-button" disabled={busy||uploading||(channel==='youtube'&&!agreed)} onClick={()=>{setPhase('idle');void connect()}}>{ko?'계정 변경':'Switch account'}</button>
                  {checked&&checked===channelStatus.binding&&<small>{ko?'확인 완료':'Verified'}</small>}
                </>}
                {channelStatus.connected ? (
                  <button type="button" className="publish-button" disabled={busy || uploading} onClick={() => void disconnect()}>
                    <Link2Off size={14} aria-hidden="true" /><span>{t('channel.disconnect')}</span>
                  </button>
                ) : (
                  <button type="button" className="publish-button" disabled={busy||(channel==='youtube'&&!agreed)} onClick={() => void connect()}>
                    <Link2 size={14} aria-hidden="true" /><span>{t('channel.connect')}</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="publish-note">{settings&&channelStatus.reason==='notConfigured'?(ko?'연결하려면 서버에 앱 정보를 등록하세요.':'Register the app on the server to enable linking.'):reasonMessage(t, channelStatus)}
               {channelStatus.reason==='notConfigured'&&<details>
                <summary>{ko?'계정 연동 준비':'Set up account linking'}</summary>
                <p>{ko?'서버에 아래 항목을 설정하고 재시작한 뒤 연결을 눌러 주세요.':'Configure these server variables, restart Studio, then select Connect.'}</p>
                <code style={{overflowWrap:'anywhere'}}>{channel==='youtube'?'VIMAX_YOUTUBE_CLIENT_ID · VIMAX_YOUTUBE_CLIENT_SECRET · VIMAX_YOUTUBE_REDIRECT_URI':channel==='tiktok'?'VIMAX_TIKTOK_CLIENT_KEY · VIMAX_TIKTOK_CLIENT_SECRET · VIMAX_TIKTOK_REDIRECT_URI':'NEKO_META_APP_ID · NEKO_META_APP_SECRET · NEKO_META_CONFIG_ID · NEKO_INSTAGRAM_REDIRECT_URI'}</code>
                <p style={{overflowWrap:'anywhere'}}>Callback: {channel==='youtube'||location.protocol==='https:'?location.origin:'https://your-domain.example'}/api/publishing/{channel}/callback</p>
               </details>}</div>
            ))}
            {reviewed&&phase==='confirm'&&reviewed!==channelStatus?.binding&&<p role="alert">{t('error.connectionChanged')}</p>}
            {channel==='instagram'&&<p className="publish-note">{locale==='ko'?'Facebook 페이지에 연결된 프로페셔널 계정 한 개를 선택하세요.':'Select one professional account linked to a Facebook Page.'}</p>}
            {channelStatus?.available && <p className="publish-note">{(location.hostname.endsWith('.localhost')||!!document.querySelector('meta[name=neko-account]'))?(locale==='ko'?'이 계정에 암호화해 저장합니다. 만료되면 다시 연결하세요.':'Encrypted for this account. Reconnect after expiry.'):t('channel.memoryOnly')}</p>}
            {!settings && channel === 'tiktok' && channelStatus && !channelStatus.available && (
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

          {!settings&&<> <div className="publish-field">
            <label className="publish-label" htmlFor={titleInputId}>{t('title.label')}</label>
            <input id={titleInputId} className="publish-input" value={videoTitle} maxLength={TITLE_MAX} disabled={uploading||busy}
              aria-invalid={badTitle}
              onChange={(event) => { setTitleEdited(true); setVideoTitle(event.target.value); setPhase('idle'); }} />
            {badTitle && videoTitle && <p className="publish-error"><AlertCircle size={13} aria-hidden="true" />{t('title.invalid')}</p>}
          </div>

          {channel==='youtube'&&<>
           <ReleaseFields projectId={projectId} key={file?.name} ko={ko} release={release} change={r=>{setPhase('idle');setRelease(r)}} disabled={busy||uploading}
            headline={headline} setHeadline={setHeadline} video={player} title={videoTitle||title} brief={brief}
            useCopy={p=>{setPhase('idle');setTitleEdited(true);setVideoTitle(p.title);setHeadline(p.headline);setRelease(r=>({...r,description:p.description}))}}/>
           <ManualYoutube ko={ko} file={file} title={videoTitle} description={release.description} cover={release.cover} blocked={quota?.remaining===0}/>
           {releaseIssue&&<p role="alert">{releaseIssue}</p>}
          </>}
          {phase === 'confirm' && file ? (
            <div className="publish-confirm" role="group" aria-labelledby={bodyId + '-confirm'}>
              <strong id={bodyId + '-confirm'}>{t('confirm.title')}</strong>
              <dl>
                <dt>{t('confirm.destination')}</dt>
                <dd>{channel==='instagram'?t('confirm.instagram'):channel === 'youtube' ? 'YouTube · '+visible+' · ' : t('confirm.tiktok')} {channelStatus?.label}</dd>
                <dt>{t('confirm.videoTitle')}</dt>
                <dd>{videoTitle.trim()}</dd>
                {channel==='youtube'&&<><dt>{ko?'설명':'Description'}</dt><dd>{release.description||'—'}</dd>
                 <dt>{ko?'썸네일':'Thumbnail'}</dt><dd>{release.cover?.name??(ko?'자동':'Auto')}</dd></>}
                <dt>{t('confirm.file')}</dt>
                <dd>{`${file.name} · ${formatBytes(file.size)}`}</dd>
              </dl>
              <p className="publish-note">{channel==='instagram'?t('confirm.instagramNote'):channel === 'youtube' ? (release.visibility==='private'?t('confirm.youtubeNote'):ko?'즉시 공유될 수 있어요. 처리 후 실제 공개 범위와 저작권 제한을 확인하세요.':'May be shared immediately. Check visibility and restrictions after processing.') : t('confirm.tiktokTitle')}</p>
              <div className="publish-actions">
                <button type="button" className="publish-button" onClick={() => setPhase('idle')}>{t('cancel')}</button>
                <button type="button" className="publish-button is-primary" disabled={!ready||reviewed!==channelStatus?.binding} onClick={() => void submit()}>
                  <Upload size={14} aria-hidden="true" /><span>{channel==='instagram'?t('confirm.instagram'):channel==='youtube'?visible+(ko?'로 업로드':' · Upload'):t('confirm.send')}</span>
                </button>
              </div>
            </div>
          ) : uploading && file ? (
            <p className="publish-running" role="status"><Loader2 size={14} aria-hidden="true" className="publish-spin" />
              {t('uploading', {size: formatBytes(file.size)})}</p>
          ) : !result && (
            <div className="publish-actions">
              <button type="button" className="publish-button is-primary" disabled={!ready} onClick={() => { setError(''); setReviewed(channelStatus?.binding); setPhase('confirm'); }}>
                {t('review')}
              </button>
            </div>
          )}

          </>}
          {notice && <p className="publish-note" role="status">{notice}</p>}
          {error && <p className="publish-error" role="alert"><AlertCircle size={13} aria-hidden="true" />{error}</p>}
          {result && <PublishOutcome result={result} t={t} onAgain={() => chooseFile(null)} />}
        </div>
      )}
    </section>
  );
}

function PublishOutcome({result, t, onAgain}: {result: PublishResult; t: PublishTranslate; onAgain: () => void}) {
  const {locale}=useI18n();
  if(result.channel==='instagram')return <div role="status">{t('result.instagram',{id:result.mediaId})} <button type="button" onClick={onAgain}>{t('result.again')}</button></div>;
  const studio = result.channel === 'youtube' ? youtubeStudioUrl(result.videoId) : '';
  return (
    <div className="publish-result" role="status">
      <strong><CheckCircle2 size={14} aria-hidden="true" />{result.channel === 'youtube' ? t('result.youtube') : t('result.tiktok')}</strong>
      {result.channel === 'youtube' ? (
        <>
          <p>{t('result.youtubeId', {id: result.videoId})}</p>
          <p>{locale==='ko'?'유튜브 응답':'YouTube status'} · {result.privacy} · {result.uploadStatus}</p>
          {result.cover==='saved'&&<p>{locale==='ko'?'썸네일 적용됨':'Thumbnail saved'}</p>}
          {result.cover==='failed'&&<p role="alert">{locale==='ko'?'영상은 접수됐지만 썸네일은 미확인입니다. 재업로드하지 말고 YouTube Studio에서 설정하세요.':'Check the thumbnail in YouTube Studio. Do not upload the video again.'}</p>}
          {result.privacy !== (result.requested??'private') && <p className="publish-error">{t('result.privacyWarning', {privacy: result.privacy})}</p>}
          {studio && <a href={studio} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} aria-hidden="true" />{t('result.youtubeOpen')}</a>}
        </>
      ) : (
        <p>{t('result.tiktokNext', {id: result.publishId})}</p>
      )}
      <div className="publish-actions">
        <button type="button" className="publish-button" onClick={onAgain}>{t('result.again')}</button>
      </div>
    </div>
  );
}
