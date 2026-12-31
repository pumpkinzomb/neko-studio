// Browser side of /api/publishing. Same-origin only; the server holds every
// secret and token, so nothing here stores credentials.
import {uploadHeader, type Channel, type PublishResult, type PublishStatus} from './publishCore';

export class PublishRequestError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

async function readJson<T>(response: Response): Promise<T> {
  let payload: unknown;
  try { payload = await response.json(); } catch { payload = undefined; }
  if (!response.ok) {
    const code = payload && typeof payload === 'object' && typeof (payload as {code?: unknown}).code === 'string'
      ? (payload as {code: string}).code
      : `http${response.status}`;
    throw new PublishRequestError(code);
  }
  return payload as T;
}

async function send<T>(input: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(input, {credentials: 'same-origin', cache: 'no-store', ...init});
  } catch {
    throw new PublishRequestError('network');
  }
  return readJson<T>(response);
}

type TermsState={version:string;accepted:boolean};
export function youtubeTerms(change?:TermsState){
  const path='/api/publishing/youtube/terms';
  return change?postJson<TermsState>(path,{channel:'youtube',...change}):send<TermsState>(path);
}

export function getPublishStatus(): Promise<PublishStatus> {
  return send<PublishStatus>('/api/publishing/status');
}

function postJson<T>(path: string, body: unknown): Promise<T> {
  return send<T>(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
}

/** Add an account, or renew exactly the account behind `binding`. Servers with a single connection take neither. */
export type ConnectMode = {mode?: undefined} | {mode: 'add'} | {mode: 'reconnect'; binding: string};

// Analytics is a separate choice: a regular connection must never request it.
export function startConnect(channel: Channel, mode: ConnectMode = {}, analytics = false): Promise<{authorizeUrl: string}> {
  return postJson('/api/publishing/connect', {channel, ...mode, ...(analytics && channel !== 'instagram' ? {analytics: true} : {})});
}

export type RetentionReport = {
  cut?:{project:string;revision:number;segments:number[][]};
  videoId:string; startDate:string; endDate:string; duration?:string;
  status:'available'|'noData'; segments:{bin:number; audienceWatchRatio:number}[];
};

export function getYoutubeRetention(binding:string, videoId:string, startDate:string, endDate:string): Promise<RetentionReport> {
  return postJson('/api/publishing/youtube/retention', {channel:'youtube', binding, videoId, startDate, endDate});
}

export function disconnectChannel(channel: Channel, binding?: string): Promise<{connected: false; revoked: boolean}> {
  return postJson('/api/publishing/disconnect', {channel, binding});
}

export async function uploadVideo(channel: Channel, title: string, file: File,binding?:string): Promise<PublishResult> {
  const {result} = await send<{result: PublishResult}>('/api/publishing/upload', {
    method: 'POST',
    headers: {'Content-Type': 'video/mp4', 'X-Publish-Request': uploadHeader(channel,title,binding)},
    body: file,
  });
  return result;
}

export type Visibility='private'|'unlisted'|'public';
export type Release={visibility:Visibility;description:string;cover:File|null};
export function releaseRequest(file:File,title:string,binding:string,release:Release,origin?:{projectId:string;exportName:string}){
  const text=new TextEncoder().encode(release.description);
  const type='application/x-neko-youtube-v2';
  const meta={...(origin?{projectId:origin.projectId,exportName:origin.exportName}:{}),channel:'youtube',title:title.trim(),binding,confirmed:true,visibilityConfirmed:true,
    destination:'youtube:'+release.visibility,visibility:release.visibility,textBytes:text.length,imageBytes:release.cover?.size??0};
  return {method:'POST',headers:{'Content-Type':type,'X-Publish-Request':encodeURIComponent(JSON.stringify(meta))},
    body:new Blob([text,...(release.cover?[release.cover]:[]),file],{type})};
}
export async function releaseYoutube(file:File,title:string,binding:string,release:Release,origin?:{projectId:string;exportName:string}){
  return (await send<{result:PublishResult}>('/api/publishing/upload',releaseRequest(file,title,binding,release,origin))).result;
}
export function verifyChannel(channel:Channel,binding?:string){
 return postJson<{binding:string;label:string}>('/api/publishing/verify',{channel,binding});
}

export type ChannelVideo = {id:string; title:string; views:string|null; likes:string|null; comments:string|null; shares?:string|null};
export function recentChannelVideos(channel:Channel,binding:string):Promise<{videos:ChannelVideo[]}> {
  return postJson(`/api/publishing/${channel}/recent`, {channel, binding});
}
