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
export function PublishPanel({title}: {title: string}) {
  const {locale} = useI18n();
  const t = useMemo(() => publishTranslator(locale), [locale]);
  const bodyId = useId();
  const fileInputId = useId();
  const titleInputId = useId();
  const fileInput = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(true);
  const [status, setStatus] = useState<PublishStatus | 'loading' | 'error'>('loading');
  const [channel, setChannel] = useState<Channel>('youtube');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [videoTitle, setVideoTitle] = useState(() => cleanTitle(title));
  const [titleEdited, setTitleEdited] = useState(false);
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
  const ready = Boolean(file && channelStatus?.available && channelStatus.connected && !problem && !badTitle && !busy);
  const uploading = phase === 'uploading';

  function chooseFile(next: File | null) {
    if (!next && fileInput.current) fileInput.current.value = '';
    setFile(next);
    setResult(null);
    setError('');
    setPhase('idle');
  }

  function chooseChannel(next: Channel) {
    if (uploading) return;
    setChannel(next);
    setPhase('idle');
    setError('');
    setNotice('');
  }

  async function connect() {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const {authorizeUrl} = await startConnect(channel);
      const target = trustedAuthorizeUrl(channel, authorizeUrl);
      if (!target) throw new PublishRequestError('uploadFailed');
      const popup = window.open(target, 'vimax-publishing', 'popup,width=520,height=720');
      setNotice(popup ? t('channel.connecting') : t('channel.popupBlocked'));
    } catch (failure) {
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
      await disconnectChannel(channel);
    } catch (failure) {
      setError(errorMessage(t, codeOf(failure)));
    } finally {
      setBusy(false);
      setPhase('idle');
      void refresh();
    }
  }

  async function submit() {
    if (!file || !ready) return;
    setPhase('uploading');
    setError('');
    setNotice('');
    try {
      setResult(await uploadVideo(channel, videoTitle, file));
      setPhase('idle');
    } catch (failure) {
      const code = codeOf(failure);
      setError(errorMessage(t, code));
      setPhase('idle');
      if (code === 'expired' || code === 'notConnected') void refresh();
    }
  }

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
            <label className="publish-label" htmlFor={fileInputId}>{t('file.label')}</label>
            <div className="publish-row">
              <input ref={fileInput} id={fileInputId} className="publish-file-input" type="file" accept="video/mp4,.mp4" disabled={uploading}
                onChange={(event) => chooseFile(event.target.files?.[0] ?? null)} />
              <button type="button" className="publish-button" disabled={uploading} onClick={() => fileInput.current?.click()}>
                {file ? t('file.change') : t('file.choose')}
              </button>
              <span className="publish-file-name">{file ? `${file.name} · ${formatBytes(file.size)}` : t('file.none')}</span>
            </div>
            {previewUrl && file && (
              <video className="publish-preview" src={previewUrl} controls muted playsInline preload="metadata" aria-label={t('file.preview', {name: file.name})} />
            )}
            {problem && <p className="publish-error" role="alert"><AlertCircle size={13} aria-hidden="true" />
              {t(`file.${problem}` as PublishKey, {limit: formatBytes(channelStatus?.maxBytes ?? 0)})}</p>}
          </div>

          <div className="publish-field" role="radiogroup" aria-label={t('channel.label')}>
            <span className="publish-label">{t('channel.label')}</span>
            <div className="publish-channels">
              {CHANNELS.map((option) => (
                <button key={option} type="button" role="radio" aria-checked={channel === option} disabled={uploading}
                  className={'publish-channel' + (channel === option ? ' is-selected' : '')} onClick={() => chooseChannel(option)}>
                  {t(`channel.${option}` as PublishKey)}
                </button>
              ))}
            </div>
            {status === 'loading' && <p className="publish-note" role="status">{t('channel.loading')}</p>}
            {status === 'error' && <p className="publish-note">{t('channel.statusError')}</p>}
            {channelStatus && (channelStatus.available ? (
              <div className="publish-row">
                <span className={'publish-badge' + (channelStatus.connected ? ' is-connected' : '')}>
                  {channelStatus.connected ? t('channel.connected') : t('channel.disconnected')}
                </span>
                {channelStatus.connected ? (
                  <button type="button" className="publish-button" disabled={busy || uploading} onClick={() => void disconnect()}>
                    <Link2Off size={14} aria-hidden="true" /><span>{t('channel.disconnect')}</span>
                  </button>
                ) : (
                  <button type="button" className="publish-button" disabled={busy} onClick={() => void connect()}>
                    <Link2 size={14} aria-hidden="true" /><span>{t('channel.connect')}</span>
                  </button>
                )}
              </div>
            ) : (
              <p className="publish-note">{reasonMessage(t, channelStatus)}</p>
            ))}
            {channelStatus?.available && <p className="publish-note">{t('channel.memoryOnly')}</p>}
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
            <input id={titleInputId} className="publish-input" value={videoTitle} maxLength={TITLE_MAX} disabled={uploading}
              aria-invalid={badTitle}
              onChange={(event) => { setTitleEdited(true); setVideoTitle(event.target.value); setPhase('idle'); }} />
            {badTitle && videoTitle && <p className="publish-error"><AlertCircle size={13} aria-hidden="true" />{t('title.invalid')}</p>}
          </div>

          {phase === 'confirm' && file ? (
            <div className="publish-confirm" role="group" aria-labelledby={bodyId + '-confirm'}>
              <strong id={bodyId + '-confirm'}>{t('confirm.title')}</strong>
              <dl>
                <dt>{t('confirm.destination')}</dt>
                <dd>{channel === 'youtube' ? t('confirm.youtube') : t('confirm.tiktok')}</dd>
                <dt>{t('confirm.videoTitle')}</dt>
                <dd>{videoTitle.trim()}</dd>
                <dt>{t('confirm.file')}</dt>
                <dd>{`${file.name} · ${formatBytes(file.size)}`}</dd>
              </dl>
              <p className="publish-note">{channel === 'youtube' ? t('confirm.youtubeNote') : t('confirm.tiktokTitle')}</p>
              <div className="publish-actions">
                <button type="button" className="publish-button" onClick={() => setPhase('idle')}>{t('cancel')}</button>
                <button type="button" className="publish-button is-primary" disabled={!ready} onClick={() => void submit()} autoFocus>
                  <Upload size={14} aria-hidden="true" /><span>{t('confirm.send')}</span>
                </button>
              </div>
            </div>
          ) : uploading && file ? (
            <p className="publish-running" role="status"><Loader2 size={14} aria-hidden="true" className="publish-spin" />
              {t('uploading', {size: formatBytes(file.size)})}</p>
          ) : !result && (
            <div className="publish-actions">
              <button type="button" className="publish-button is-primary" disabled={!ready} onClick={() => { setError(''); setPhase('confirm'); }}>
                {t('review')}
              </button>
            </div>
          )}

          {notice && <p className="publish-note" role="status">{notice}</p>}
          {error && <p className="publish-error" role="alert"><AlertCircle size={13} aria-hidden="true" />{error}</p>}
          {result && <PublishOutcome result={result} t={t} onAgain={() => chooseFile(null)} />}
        </div>
      )}
    </section>
  );
}

function PublishOutcome({result, t, onAgain}: {result: PublishResult; t: PublishTranslate; onAgain: () => void}) {
  const studio = result.channel === 'youtube' ? youtubeStudioUrl(result.videoId) : '';
  return (
    <div className="publish-result" role="status">
      <strong><CheckCircle2 size={14} aria-hidden="true" />{result.channel === 'youtube' ? t('result.youtube') : t('result.tiktok')}</strong>
      {result.channel === 'youtube' ? (
        <>
          <p>{t('result.youtubeId', {id: result.videoId})}</p>
          {result.privacy !== 'private' && <p className="publish-error">{t('result.privacyWarning', {privacy: result.privacy})}</p>}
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
