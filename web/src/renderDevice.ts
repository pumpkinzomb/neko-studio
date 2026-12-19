// "Render on my PC": state shown in the manual editor's export area.
// The account server queues jobs (web/render-jobs.mjs); a render PC running
// integrations/neko-studio-renderer pulls and renders them. A personal Studio
// without the account server answers 404, and the feature stays hidden.
export type RenderJob = {
  id: string; projectId: string; label: string;
  status: 'queued' | 'claimed' | 'rendering' | 'done' | 'failed' | 'canceled';
  stage: string | null; done: number; total: number;
  result: {width: number; height: number; fps: number; durationMs: number; bytes: number; sha256: string; filename: string;
    /** Play link served by the render PC on 127.0.0.1 (results.mjs), valid until localUntil (ms). */
    localUrl?: string; localUntil?: number; location?: string} | null;
  error: string | null; missing: string[] | null; createdAt: number; updatedAt: number;
};
export type RenderDevice = {id: string; name: string; platform: string; lastSeenAt: number; online: boolean; busy: boolean};
export type RenderState = {supported: boolean; online: boolean; devices: RenderDevice[]; jobs: RenderJob[]};

export const UNSUPPORTED: RenderState = {supported: false, online: false, devices: [], jobs: []};
const OPEN = new Set(['queued', 'claimed', 'rendering']);
export const isOpen = (job: RenderJob) => OPEN.has(job.status);

/** Reads GET /api/render-jobs. 404 (personal Studio) means the feature is not available here. */
export function parseRenderState(status: number, body: unknown): RenderState | null {
  if (status === 404) return UNSUPPORTED;
  if (status !== 200 || !body || typeof body !== 'object') return null;
  const value = body as Partial<RenderState>;
  if (!Array.isArray(value.jobs) || !Array.isArray(value.devices)) return null;
  return {supported: true, online: value.online === true, devices: value.devices, jobs: value.jobs};
}

/** Poll quickly while a job is moving, slowly otherwise. */
export const pollDelay = (state: RenderState, since: number[] = []) =>
  state.jobs.some(isOpen) || since.length ? 2000 : 10000;

export const RECENT_MS = 6 * 3600_000;
/** Jobs started here or recently for this project, newest first, one row per output template. */
export function visibleJobs(state: RenderState, mine: string[], now = Date.now()) {
  const seen = new Set<string>();
  return state.jobs.filter(j => mine.includes(j.id) || isOpen(j) || now - j.createdAt < RECENT_MS)
    .filter(j => !seen.has(j.label) && seen.add(j.label)).slice(0, 4);
}

type T = (ko: string, en: string) => string;

/** Names of the clips behind missing content ids (only device-linked ids are known to the browser). */
export function missingNames(job: RenderJob, clips: {name: string; path: string}[]) {
  const names = (job.missing ?? []).map(id => clips.find(c => c.path === id)?.name).filter((n): n is string => !!n);
  return [...new Set(names)];
}

export function jobLine(job: RenderJob, t: T, clips: {name: string; path: string}[] = []) {
  switch (job.status) {
    case 'queued': return t('대기 중 · PC가 가져가길 기다려요', 'Queued · waiting for your PC');
    case 'claimed': return t('PC가 작업을 받았어요', 'Your PC picked it up');
    case 'rendering':
      if (job.stage === 'media') return t('PC에서 미디어 준비 중', 'Preparing media on your PC');
      if (job.stage === 'encode') return t('PC에서 마무리 인코딩 중', 'Final encode on your PC');
      return t('PC에서 출력 중', 'Rendering on your PC') + (job.total ? ` · ${job.done}/${job.total}` : '');
    case 'done': return t('PC에 저장됨: ', 'Saved on PC: ') + (job.result?.filename ?? '');
    case 'canceled': return t('취소됨', 'Canceled');
    case 'failed': {
      const code = (job.error ?? '').split(':')[0];
      if (code === 'missing_media') {
        const names = missingNames(job, clips);
        return t('PC에서 찾지 못한 파일', 'Files not found on your PC') + ` · ${job.missing?.length ?? 0}` + (names.length ? ` (${names.join(', ')})` : '') +
          t(' · 렌더러에서 folders add로 원본 폴더를 연결하세요', ' · link the folder with the renderer\'s folders add');
      }
      if (code === 'device_lost') return t('PC 연결이 끊겨 중단됐어요', 'Stopped: the PC went offline');
      if (code === 'download_failed' || code === 'hash_mismatch') return t('서버 미디어를 받지 못했어요', 'Could not download server media');
      return t('PC 출력 실패', 'PC render failed') + (job.error ? ' · ' + job.error : '');
    }
  }
}

const LOOPBACK_PLAY = /^http:\/\/127\.0\.0\.1:\d{4,5}\/r\/[A-Za-z0-9_-]{43}\.mp4$/;
/** The render PC's play link for a finished job while it is valid, else null. */
export function playLink(job: RenderJob, now = Date.now()) {
  const r = job.result;
  return job.status === 'done' && r?.localUrl && LOOPBACK_PLAY.test(r.localUrl) && (r.localUntil ?? 0) > now ? r.localUrl : null;
}

/** Which export the footer leads with. */
export function exportChoice(state: RenderState, linkedLocal: boolean, onLocalhost: boolean) {
  if (!state.supported) return 'server' as const;
  if (state.online || (linkedLocal && !onLocalhost)) return 'pc' as const;
  return 'server' as const;
}
