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

export function getPublishStatus(): Promise<PublishStatus> {
  return send<PublishStatus>('/api/publishing/status');
}

function postJson<T>(path: string, body: unknown): Promise<T> {
  return send<T>(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
}

export function startConnect(channel: Channel): Promise<{authorizeUrl: string}> {
  return postJson('/api/publishing/connect', {channel});
}

export function disconnectChannel(channel: Channel): Promise<{connected: false; revoked: boolean}> {
  return postJson('/api/publishing/disconnect', {channel});
}

export async function uploadVideo(channel: Channel, title: string, file: File): Promise<PublishResult> {
  const {result} = await send<{result: PublishResult}>('/api/publishing/upload', {
    method: 'POST',
    headers: {'Content-Type': 'video/mp4', 'X-Publish-Request': uploadHeader(channel, title)},
    body: file,
  });
  return result;
}
