import {useEffect, useRef, useState} from 'react';
import {platforms, type Target} from './manualModel';
import {UNSUPPORTED, isOpen, jobLine, parseRenderState, playLink, pollDelay, visibleJobs, type RenderJob, type RenderState} from './renderDevice';

type T = (ko: string, en: string) => string;

/** Render jobs of one project on the account server, polled while the editor is active. */
export function useRenderJobs(project: string, active: boolean) {
  const [state, setState] = useState<RenderState>(UNSUPPORTED);
  const [mine, setMine] = useState<string[]>([]);
  const [tick, poke] = useState(0);
  const last = useRef(state);
  useEffect(() => {
    if (!active) return;
    let alive = true, timer = 0;
    const load = async () => {
      let next: RenderState | null = null;
      try {
        const r = await fetch('/api/render-jobs?project=' + encodeURIComponent(project), {cache: 'no-store'});
        next = parseRenderState(r.status, await r.json().catch(() => null));
      } catch { /* offline: keep the last state */ }
      if (!alive) return;
      if (next) { last.current = next; setState(next); }
      if (next && !next.supported) return;
      timer = window.setTimeout(load, pollDelay(next ?? last.current));
    };
    void load();
    return () => { alive = false; clearTimeout(timer); };
  }, [project, active, tick]);

  /** Queues one job. `origin` lets the server tell which saved revision it shows. Throws an Error whose message is the server's error code. */
  async function create(label: string, job: unknown, origin?: {edit?: string}) {
    const r = await fetch('/api/render-jobs', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({label, job, origin})});
    const data = await r.json().catch(() => null);
    if (!r.ok || !data?.job?.id) throw Object.assign(new Error(data?.error || String(r.status)), {missing: data?.missing as string[] | undefined, field: data?.field as string | undefined});
    setMine(m => [data.job.id, ...m]);
    poke(x => x + 1);
  }
  async function cancel(id: string) {
    await fetch('/api/render-jobs/' + encodeURIComponent(id) + '/cancel', {method: 'POST'}).catch(() => null);
    poke(x => x + 1);
  }
  return {state, mine, create, cancel};
}

/** Bilingual message for a failed create. */
export function createError(e: unknown, t: T) {
  const code = e instanceof Error ? e.message : '';
  const missing = (e as {missing?: string[]})?.missing;
  if (code === 'missing_media') return t('서버에 없는 파일이 있어요', 'Some files are missing on the server') + (missing?.length ? ' · ' + missing.join(', ') : '');
  if (code === 'too_many_jobs') return t('진행 중인 PC 작업이 너무 많아요. 끝나거나 취소한 뒤 다시 시도하세요.', 'Too many PC jobs in progress. Wait or cancel one.');
  if (code === 'slow_down') return t('잠시 후 다시 시도하세요.', 'Try again shortly.');
  const field = (e as {field?: string})?.field;
  if (code === 'invalid_job' && field) return t('PC 렌더러가 읽을 수 없는 편집 설정이에요', 'The PC renderer cannot read this edit setting') + ' · ' + field;
  if (code === 'invalid_job' || code === 'too_large') return t('PC 출력에 쓸 수 없는 편집이에요. 클립 길이와 자막을 확인하세요.', 'This edit cannot be rendered on a PC. Check clip and caption timing.');
  return t('PC 작업을 등록하지 못했어요', 'Could not queue the PC render') + (code ? ' · ' + code : '');
}

/** Plays a source in the editor's review player; onFail runs if the player cannot load it. */
export type PlayResult = (src: string, onFail?: () => void) => void;

/**
 * A finished PC render: play it from the render PC (127.0.0.1 link), or, when the
 * browser cannot reach it, open the file from disk as a blob URL. Nothing is uploaded.
 */
function PcResult({job, t, play}: {job: RenderJob; t: T; play: PlayResult}) {
  const [blocked, setBlocked] = useState(false);
  const blob = useRef('');
  const link = playLink(job);
  const open = (file?: File) => {
    if (!file) return;
    if (blob.current) URL.revokeObjectURL(blob.current);
    blob.current = URL.createObjectURL(file);
    play(blob.current);
  };
  const location = job.result?.location;
  return <>
    {link && !blocked && <button type="button" onClick={() => play(link, () => setBlocked(true))}>{t('재생', 'Play')}</button>}
    <label className="m-pc-open">{t('파일 열기', 'Open file')}<input type="file" hidden accept="video/mp4,video/*" onChange={e => { open(e.target.files?.[0]); e.target.value = ''; }}/></label>
    {(blocked || !link) && <small className="m-pc-hint">{blocked
      ? t('브라우저가 렌더 PC에 연결하지 못했어요. 파일 열기로 결과를 고르세요(업로드 안 함).', 'The browser could not reach the render PC. Pick the result with Open file (no upload).')
      : t('PC 재생 링크가 없거나 만료됐어요. 파일 열기로 결과를 고르세요(업로드 안 함).', 'No live play link from the PC. Pick the result with Open file (no upload).')}</small>}
    {location && <small className="m-pc-hint" title={location}>{t('Finder에서 보기: ', 'Show in Finder: ')}<code>{location}</code></small>}
  </>;
}

/** Render PC status and this project's recent PC jobs, inside the export footer. */
export function PcRenderStatus({pc, t, clips, ko, play}: {pc: ReturnType<typeof useRenderJobs>; t: T; clips: {name: string; path: string}[]; ko: boolean; play: PlayResult}) {
  const {state} = pc;
  if (!state.supported) return null;
  const device = state.devices.find(d => d.online) ?? state.devices[0];
  const when = (ms: number) => new Date(ms).toLocaleString(ko ? 'ko-KR' : 'en-US', {dateStyle: 'short', timeStyle: 'short'});
  const status = state.online && device ? t('렌더 PC 연결됨 · ', 'Render PC online · ') + device.name
    : device ? t('렌더 PC 꺼짐 · 마지막 연결 ', 'Render PC offline · last seen ') + when(device.lastSeenAt) + t(' · 켜면 대기 작업을 시작해요', ' · queued jobs start when it is back')
      : t('렌더 PC 없음 · PC에서 neko-studio-renderer login 후 serve를 실행하세요', 'No render PC · run neko-studio-renderer login, then serve, on your PC');
  const jobs = visibleJobs(state, pc.mine);
  return <div className="m-pc" role="status">
    <small>{status}</small>
    {jobs.map(job => <small key={job.id} className={'m-pc-job is-' + job.status}>
      <b>{job.label === 'preview' ? t('미리보기', 'Preview') : job.label === 'none' ? t('원본 비율', 'Original') : platforms[job.label as Target] ?? job.label}</b> {jobLine(job, t, clips)}
      {isOpen(job) && <button type="button" className="m-secondary" onClick={() => void pc.cancel(job.id)}>{t('취소', 'Cancel')}</button>}
      {job.status === 'done' && job.result && <PcResult job={job} t={t} play={play}/>}
    </small>)}
  </div>;
}
