// Pure logic and UI strings for the channel upload panel. The server enforces
// every rule again; these checks only give earlier feedback.
import type {Locale} from '../i18n';

export type Channel = 'youtube' | 'tiktok' | 'instagram';
export const CHANNELS: Channel[] = ['youtube','instagram','tiktok'];
export const TITLE_MAX = 100;
export const MIN_VIDEO_BYTES = 1024;
/** Echoed to the server to prove the confirmation showed this destination. */
export const DESTINATIONS: Record<Channel, string> = {youtube: 'youtube:private', tiktok: 'tiktok:inbox', instagram:'instagram:publish-reel'};
const AUTHORIZE_ORIGINS: Record<Channel, string> = {youtube: 'https://accounts.google.com', tiktok: 'https://www.tiktok.com', instagram:'https://www.facebook.com'};
const YOUTUBE_ID = /^[A-Za-z0-9_-]{6,32}$/;

/** One signed-in account. A new `binding` is issued on every sign-in, also for the same account. */
export type ChannelAccount = {
  binding: string;
  label: string;
  connected: boolean;
  analytics?: boolean;
  reconnect?: boolean;
  expiresAt?: number;
};

export type ChannelStatus = {
  quota?:{day:string;used:number;limit:number;mine:number;personal:number;remaining:number}|{unavailable:true;remaining:0};
  available: boolean;
  connected: boolean;
  /** Set only when a saved sign-in expired, so the user must sign in again. */
  reconnect?: boolean;
  analytics?: boolean;
  maxBytes: number;
  reason?: string;
  openAt?: string;
  expiresAt?: number;
  binding?:string; label?:string;
  /** The provider's test environment, offered by the server to designated testers only. */
  sandbox?: boolean;
  /** Every account of the channel. Absent on servers that keep a single connection. */
  accounts?: ChannelAccount[];
};
export type ChannelView = 'connected' | 'reconnect' | 'ready' | 'moved' | 'unavailable';
/** One state per channel. `lapsed` is evidence seen in this page; a channel never connected is not asked to reconnect. */
export function channelView(status: ChannelStatus, lapsed = false): ChannelView {
  if (!status.available) return status.reason === 'originMismatch' && trustedStudioUrl(status.openAt) ? 'moved' : 'unavailable';
  if (status.connected && status.binding && status.label && !lapsed) return 'connected';
  return status.connected || lapsed || status.reconnect === true ? 'reconnect' : 'ready';
}

/** The registered Studio address from the server, only as a plain http(s) origin. */
export function trustedStudioUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : '';
  } catch {
    return '';
  }
}

/** Operator help names server settings, so it stays off public addresses. */
export function isLocalStudio(hostname: string): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname) || hostname.endsWith('.localhost');
}

export type PublishStatus = {channels: Record<Channel, ChannelStatus>};
export type PublishResult =
  | {channel: 'youtube'; videoId: string; exportHash?:string; requested?:string;cover?:'none'|'saved'|'failed'; privacy: string; uploadStatus: string; title: string}
  | {channel:'instagram';mediaId:string;title:string}
  | {channel: 'tiktok'; publishId: string; destination: 'inbox'; title: string};

/** Trims, drops control characters and angle brackets, and caps the length. */
export function cleanTitle(value: string): string {
  return [...value.replace(/[<>\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, TITLE_MAX).join('');
}

export function titleIssue(value: string): boolean {
  const trimmed = value.trim();
  return !trimmed || [...trimmed].length > TITLE_MAX || /[<>\u0000-\u001f\u007f]/.test(trimmed);
}

export type FileIssue = '' | 'notMp4' | 'tooSmall' | 'tooLarge';

export function fileIssue(file: {name: string; type: string; size: number}, maxBytes: number): FileIssue {
  const mp4 = file.type === 'video/mp4' || (!file.type && /\.mp4$/i.test(file.name));
  if (!mp4) return 'notMp4';
  if (file.size < MIN_VIDEO_BYTES) return 'tooSmall';
  if (file.size > maxBytes) return 'tooLarge';
  return '';
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Only follow sign-in links to the channel's own authorization host. */
export function trustedAuthorizeUrl(channel: Channel, value: unknown): string {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    return url.origin === AUTHORIZE_ORIGINS[channel] ? url.href : '';
  } catch {
    return '';
  }
}

export function youtubeStudioUrl(videoId: string): string {
  return YOUTUBE_ID.test(videoId) ? `https://studio.youtube.com/video/${videoId}/edit` : '';
}

export function uploadHeader(channel: Channel, title: string, binding?:string): string {
  return encodeURIComponent(JSON.stringify({channel,binding, title: title.trim(), confirmed: true, destination: DESTINATIONS[channel]}));
}

const en = {
  'panel.title': 'Upload to a channel',
  'panel.summary': 'YouTube · Instagram Reels · TikTok draft',
  'file.label': 'Video file (MP4)',
  'file.choose': 'Choose MP4',
  'file.change': 'Change',
  'file.none': 'No file selected',
  'file.notMp4': 'Choose an MP4 file.',
  'file.tooSmall': 'This file is too small to be a video.',
  'file.tooLarge': 'This file is larger than {limit}, the limit for this channel.',
  'file.preview': 'Preview of {name}',
  'channel.label': 'Channel',
  'channel.instagram':'Instagram',
  'confirm.instagram':'Instagram · Publish Reel now',
  'confirm.instagramNote':'This publishes a Reel, not a draft. Confirm the account and video.',
  'result.instagram':'Instagram Reel published. Media ID {id}',
  'error.instagramUnconfirmed':'Publication not confirmed. Check Instagram before retrying.',
  'error.connectionChanged':'Channel changed. Check the destination again.',
  'error.processingTimeout':'Instagram is still processing. No publish request was sent.',
  'channel.youtube': 'YouTube',
  'channel.tiktok': 'TikTok',
  'channel.loading': 'Checking channels…',
  'channel.statusError': 'Could not read the channel status.',
  'channel.connected': 'Connected in this browser',
  'channel.disconnected': 'Not connected',
  'channel.connect': 'Connect',
  'channel.disconnect': 'Disconnect',
  'channel.connecting': 'Finish signing in in the window that opened, then return here.',
  'channel.popupBlocked': 'The sign-in window was blocked. Allow pop-ups for this page and try again.',
  'channel.memoryOnly': 'You stay signed in only in this browser. Restarting the Studio signs you out.',
  'reason.notConfigured': 'Sign-in for this channel is not open yet. For now, save the MP4 and upload it yourself.',
  'reason.redirectInvalid': 'Sign-in for this channel is not open yet. For now, save the MP4 and upload it yourself.',
  'reason.originMismatch': 'Open the Studio at {origin} to use this channel.',
  'reason.httpsRedirectRequired': 'TikTok sign-in is not available in this Studio. For now, save the MP4 and upload it yourself.',
  'manual.title': 'Upload to TikTok manually',
  'manual.step1': 'Keep the MP4 you selected here; it stays on your computer.',
  'manual.step2': 'Open TikTok on your phone or in a browser and start a new upload.',
  'manual.step3': 'Choose the same file, enter the title, review the post settings, and post it yourself.',
  'title.label': 'Title',
  'title.invalid': 'Enter a title of up to 100 characters without < or >.',
  'review': 'Review upload',
  'confirm.title': 'Confirm the upload',
  'confirm.destination': 'Destination',
  'confirm.youtube': 'YouTube, as a private video',
  'confirm.tiktok': 'TikTok inbox, as a draft you finish in the app',
  'confirm.videoTitle': 'Title',
  'confirm.file': 'File',
  'confirm.tiktokTitle': 'TikTok does not take a title from here; enter it in the app.',
  'confirm.youtubeNote': 'Nothing becomes public. You can change visibility later in YouTube Studio.',
  'confirm.send': 'Upload now',
  'cancel': 'Cancel',
  'uploading': 'Uploading {size}… Keep this page open.',
  'result.youtube': 'YouTube received the upload.',
  'result.youtubeId': 'Video ID {id}. YouTube may still be processing it.',
  'result.youtubeOpen': 'Open in YouTube Studio',
  'result.privacyWarning': 'YouTube reports the visibility as “{privacy}”. Check it in YouTube Studio now.',
  'result.tiktok': 'Sent to your TikTok inbox. It is not posted.',
  'result.tiktokNext': 'Open the TikTok app, tap the inbox notification and finish the post there. Reference {id}.',
  'result.again': 'Upload another',
  'error.generic': 'The upload failed ({code}).',
  'error.network': 'Could not reach the Studio server. The upload did not finish.',
  'error.expired': 'The sign-in expired. Connect again and retry.',
  'error.notConnected': 'Connect the channel first.',
  'error.forbidden': 'YouTube refused the upload. The channel may need verification, or the daily quota is used up.',
  'error.rateLimited': 'The channel is rate limiting uploads. Try again later.',
  'error.pendingLimit': 'TikTok has too many pending inbox uploads. Finish or delete drafts in the app first.',
  'error.tooLarge': 'The file is larger than the upload limit.',
  'error.notMp4': 'The server did not accept the file as MP4.',
  'error.uploadQuota': 'Daily upload allowance reached. Use YouTube Studio or wait until midnight Pacific.',
  'error.quotaUnavailable': 'Could not verify the daily allowance. No upload was started.',
  'error.busy': 'Another upload is already running.',
  'error.origin': 'This request did not come from the Studio address registered for the channel.',
  'error.uploadUnconfirmed': 'YouTube accepted the file but did not confirm a video ID. Check YouTube Studio before retrying.',
  'error.uploadFailed': 'The channel did not accept the upload.',
} as const;

export type PublishKey = keyof typeof en;

const ko: Record<PublishKey, string> = {
  'panel.title': '채널에 업로드',
  'panel.summary': '유튜브 · 인스타 릴스 게시 · 틱톡 초안',
  'file.label': '영상 파일 (MP4)',
  'file.choose': 'MP4 선택',
  'file.change': '변경',
  'file.none': '선택한 파일 없음',
  'file.notMp4': 'MP4 파일을 선택하세요.',
  'file.tooSmall': '영상이라기엔 파일이 너무 작습니다.',
  'file.tooLarge': '이 채널의 한도인 {limit}보다 큰 파일입니다.',
  'file.preview': '{name} 미리보기',
  'channel.label': '채널',
  'channel.instagram':'인스타그램',
  'confirm.instagram':'인스타그램 · 릴스 바로 게시',
  'confirm.instagramNote':'초안이 아니라 실제 게시됩니다. 계정과 영상을 확인하세요.',
  'result.instagram':'릴스를 게시했습니다. 미디어 ID {id}',
  'error.instagramUnconfirmed':'게시 여부를 확인하지 못했습니다. 다시 보내기 전에 인스타그램을 확인하세요.',
  'error.connectionChanged':'연결이 바뀌었습니다. 대상을 다시 확인하세요.',
  'error.processingTimeout':'처리 대기 시간이 지났습니다. 게시 요청은 보내지 않았습니다.',
  'channel.youtube': '유튜브',
  'channel.tiktok': '틱톡',
  'channel.loading': '채널 확인 중…',
  'channel.statusError': '채널 상태를 읽지 못했습니다.',
  'channel.connected': '이 브라우저에서 연결됨',
  'channel.disconnected': '연결 안 됨',
  'channel.connect': '연결',
  'channel.disconnect': '연결 해제',
  'channel.connecting': '열린 창에서 로그인을 마친 뒤 여기로 돌아오세요.',
  'channel.popupBlocked': '로그인 창이 차단되었습니다. 이 페이지의 팝업을 허용하고 다시 시도하세요.',
  'channel.memoryOnly': '이 브라우저에서만 로그인이 유지돼요. Studio를 다시 시작하면 다시 로그인해야 해요.',
  'reason.notConfigured': '이 채널 로그인은 아직 열리지 않았어요. 지금은 MP4를 저장해 직접 올려 주세요.',
  'reason.redirectInvalid': '이 채널 로그인은 아직 열리지 않았어요. 지금은 MP4를 저장해 직접 올려 주세요.',
  'reason.originMismatch': '이 채널을 쓰려면 Studio를 {origin}에서 여세요.',
  'reason.httpsRedirectRequired': '이 Studio에서는 틱톡 로그인을 쓸 수 없어요. 지금은 MP4를 저장해 직접 올려 주세요.',
  'manual.title': '틱톡에 직접 업로드',
  'manual.step1': '여기서 고른 MP4를 그대로 쓰세요. 파일은 내 컴퓨터에 있습니다.',
  'manual.step2': '휴대폰이나 브라우저에서 틱톡을 열고 새 업로드를 시작하세요.',
  'manual.step3': '같은 파일을 고르고 제목을 입력한 뒤 게시 설정을 확인하고 직접 게시하세요.',
  'title.label': '제목',
  'title.invalid': '< 와 > 없이 100자 이내로 제목을 입력하세요.',
  'review': '업로드 검토',
  'confirm.title': '업로드 확인',
  'confirm.destination': '대상',
  'confirm.youtube': '유튜브, 비공개 동영상',
  'confirm.tiktok': '틱톡 받은편지함, 앱에서 마무리하는 초안',
  'confirm.videoTitle': '제목',
  'confirm.file': '파일',
  'confirm.tiktokTitle': '틱톡은 여기서 제목을 받지 않습니다. 앱에서 입력하세요.',
  'confirm.youtubeNote': '공개되는 것은 없습니다. 공개 범위는 나중에 YouTube Studio에서 바꿀 수 있습니다.',
  'confirm.send': '지금 업로드',
  'cancel': '취소',
  'uploading': '{size} 업로드 중… 이 페이지를 열어 두세요.',
  'result.youtube': '유튜브에서 업로드를 접수했습니다.',
  'result.youtubeId': '동영상 ID {id}. 유튜브에서 아직 처리 중일 수 있습니다.',
  'result.youtubeOpen': 'YouTube Studio에서 열기',
  'result.privacyWarning': '유튜브가 공개 범위를 “{privacy}”(으)로 알려 왔습니다. 지금 YouTube Studio에서 확인하세요.',
  'result.tiktok': '틱톡 받은편지함으로 보냈습니다. 아직 게시되지 않았습니다.',
  'result.tiktokNext': '틱톡 앱에서 받은편지함 알림을 눌러 게시를 마무리하세요. 참조 {id}.',
  'result.again': '다른 파일 업로드',
  'error.generic': '업로드하지 못했습니다 ({code}).',
  'error.network': 'Studio 서버에 연결하지 못했습니다. 업로드가 끝나지 않았습니다.',
  'error.expired': '로그인이 만료되었습니다. 다시 연결한 뒤 시도하세요.',
  'error.notConnected': '먼저 채널을 연결하세요.',
  'error.forbidden': '유튜브가 업로드를 거부했습니다. 채널 인증이 필요하거나 일일 할당량을 다 썼을 수 있습니다.',
  'error.rateLimited': '채널이 업로드 속도를 제한하고 있습니다. 나중에 다시 시도하세요.',
  'error.pendingLimit': '틱톡에 대기 중인 받은편지함 업로드가 너무 많습니다. 앱에서 초안을 마무리하거나 삭제하세요.',
  'error.tooLarge': '업로드 한도보다 큰 파일입니다.',
  'error.notMp4': '서버가 이 파일을 MP4로 받지 않았습니다.',
  'error.uploadQuota': '오늘의 직접 업로드 한도에 도달했어요. YouTube Studio에서 직접 올리거나 미국 서부 자정 이후에 시도하세요.',
  'error.quotaUnavailable': '한도를 확인하지 못해 업로드를 시작하지 않았어요.',
  'error.busy': '이미 다른 업로드가 진행 중입니다.',
  'error.origin': '이 요청이 채널에 등록된 Studio 주소에서 오지 않았습니다.',
  'error.uploadUnconfirmed': '유튜브가 파일을 받았지만 동영상 ID를 확인해 주지 않았습니다. 다시 시도하기 전에 YouTube Studio를 확인하세요.',
  'error.uploadFailed': '채널이 업로드를 받지 않았습니다.',
};

const MESSAGES: Record<Locale, Record<PublishKey, string>> = {en, ko};

export type PublishTranslate = (key: PublishKey, values?: Record<string, string | number>) => string;

export function publishTranslator(locale: Locale): PublishTranslate {
  const table = MESSAGES[locale] ?? en;
  return (key, values) => (table[key] ?? en[key]).replace(/\{(\w+)\}/g, (match, name: string) =>
    values && name in values ? String(values[name]) : match);
}

const KNOWN_ERRORS = new Set([
  'uploadQuota','quotaUnavailable','network', 'expired', 'notConnected', 'forbidden', 'rateLimited', 'pendingLimit', 'tooLarge', 'notMp4', 'busy', 'origin',
  'uploadUnconfirmed', 'uploadFailed','connectionChanged','instagramUnconfirmed','processingTimeout',
]);

export function errorMessage(t: PublishTranslate, code: string): string {
  if (code === 'title') return t('title.invalid');
  if (code === 'scopeDenied' || code === 'tokenFailed') return t('error.expired');
  return KNOWN_ERRORS.has(code) ? t(`error.${code}` as PublishKey) : t('error.generic', {code: code || 'unknown'});
}

const KNOWN_REASONS = new Set(['notConfigured', 'redirectInvalid', 'originMismatch', 'httpsRedirectRequired']);

export function reasonMessage(t: PublishTranslate, status: ChannelStatus): string {
  const reason = status.reason && KNOWN_REASONS.has(status.reason) ? status.reason : 'notConfigured';
  return t(`reason.${reason}` as PublishKey, {origin: status.openAt ?? ''});
}
