import {AudioPeaks} from './AudioPeaks';
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Download, ExternalLink, X} from 'lucide-react';
import {ExportSettings} from './ExportSettings';
import {PcRenderStatus, type PlayResult, type useRenderJobs} from './PcRender';
import {initPreviewVolume} from './previewVolume';
import {platforms, type Target} from './manualModel';
import {fitsView, viewLabel, type Destination, type DestinationOption, type DestinationReason} from './editorLayout';
import type {OutputSettings} from './outputSettings';
import type {Artifact} from './types';

type T = (ko: string, en: string) => string;

export function destinationText(id: Destination, t: T, device?: string) {
  switch (id) {
    case 'pc': return {title: t('내 PC에서 렌더 (온라인)', 'Render on my PC (online)') + (device ? ' · ' + device : ''),
      note: t('렌더 PC가 연결한 폴더에서 원본을 찾아 만들어요. 원본은 업로드되지 않아요.', 'Your render PC finds the originals in its linked folders. Nothing is uploaded.')};
    case 'pc-queue': return {title: t('내 PC 대기열 · PC가 켜지면 시작', 'My PC queue · starts when the PC is on'),
      note: t('렌더 PC가 지금 꺼져 있어요. 작업을 맡겨 두면 PC가 켜질 때 자동으로 시작해요.', 'Your render PC is offline. The job waits and starts when the PC is back.')};
    case 'local': return {title: t('이 Mac에서 렌더', 'Render on this Mac'),
      note: t('로컬 엔진이 만들어요. 첫 출력 때 파일 창에서 원본을 다시 선택해요. 업로드 없음.', 'The local engine renders it. Reselect the originals on the first render. No upload.')};
    case 'server': return {title: t('서버에서 내보내기', 'Export on the server'),
      note: t('서버에 있는 파일로 만들어요. 완료되면 아래에서 파일을 열 수 있어요.', 'Built from files on the server. Open the file below when it is done.')};
  }
}
export function reasonText(reason: DestinationReason, t: T, serverClips: number) {
  return {
    offline: t('렌더 PC가 꺼져 있어요', 'The render PC is offline'),
    'linked-local': t('이 PC에만 있는 파일을 써서 서버에서 만들 수 없어요', 'Uses files that exist only on this PC'),
    'too-many-clips': t('서버 출력은 ' + serverClips + '씬까지예요', 'Server export takes up to ' + serverClips + ' scenes'),
    'not-localhost': t('이 Mac의 로컬 Studio에서만 쓸 수 있어요', 'Only in the local Studio on your Mac'),
    'no-local-files': t('이 PC 파일을 연결했을 때 사용해요', 'For edits with files linked from this PC'),
    'missing-local': t('다시 연결할 파일이 있어요', 'Some files need relinking'),
  }[reason];
}

export function ExportDialog(props: {
  peakNormalize?:boolean;setPeakNormalize?:(v:boolean)=>void;
  rangeLabel?:string;whole:boolean;setWhole:(v:boolean)=>void;
  open: boolean; onClose: () => void; ko: boolean; t: T;
  view: Target; targets: Target[]; setTargets: (t: Target[]) => void;
  output: OutputSettings; configure: (v: OutputSettings) => void; portrait: boolean;
  options: DestinationOption[]; destination: Destination | null; choose: (d: Destination) => void; device?: string; serverClips: number;
  busy: string; canExport: boolean; start: () => void; preview: (size:number) => void; canPreview: boolean; recipe?: () => void;
  links: {label: string; url: string}[]; checks: string[]; outputs: Artifact[]; id: string;
  pc: ReturnType<typeof useRenderJobs>; clips: {name: string; path: string}[]; play: PlayResult;
  proof: string; proofCors?: 'anonymous'; proofError: () => void; closeProof: () => void; err: string; problem?: ReactNode;
}) {
  const {open, onClose, ko, t, view, targets, setTargets, busy} = props;
  const [size,setSize] = useState(()=>{
    try {
      const saved=Number(localStorage.getItem('studio.previewResolution'));
      return [360,540,720,1080].includes(saved)?saved:540;
    } catch {return 540}
  });
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const toggle = (p: Target) => setTargets(targets.includes(p) ? targets.filter(x => x !== p) : [...targets, p]);
  const chosen = props.options.find(o => o.id === props.destination);
  return <dialog ref={dialog} className="nle-export" aria-labelledby="nle-export-title" onClose={onClose} onCancel={onClose}>
    <header>
      <h2 id="nle-export-title">{t('내보내기', 'Export')}</h2>
      <button type="button" className="nle-icon" aria-label={t('닫기', 'Close')} onClick={onClose}><X size={16}/></button>
    </header>
    <div className="nle-export-body">
      <section>
        <h3>{t('형식', 'Format')}</h3>
        <div className="nle-presets" role="group" aria-label={t('형식', 'Format')}>
          {(Object.keys(platforms) as Target[]).map(p => {
            const fits = fitsView(view, p);
            return <label key={p} className="nle-preset" data-disabled={!fits || undefined}
              title={fits ? undefined : t('편집 화면 비율과 달라요. 오른쪽 속성의 화면 비율을 바꾸면 고를 수 있어요.', 'Different from the edit view. Change the view in project settings to pick it.')}>
              <input type="checkbox" disabled={!fits || !!busy} checked={fits && targets.includes(p)} onChange={() => toggle(p)}/>
              <span><b>{p === 'none' ? t('원본', 'Original') : platforms[p]}</b><small>{viewLabel(p, ko).split(' · ')[1] ?? t('원본 화면비', 'Source aspect')}</small></span>
            </label>;
          })}
        </div>
        {props.rangeLabel&&<label className="export-region">{t('렌더 범위','Render range')}
         <select disabled={!!busy} value={props.whole?'all':'selection'} onChange={e=>props.setWhole(e.target.value==='all')}>
          <option value="selection">{t('선택 구간','Selection')} · {props.rangeLabel}</option>
          <option value="all">{t('전체 영상','Full timeline')}</option>
         </select>
        </label>}
        {props.setPeakNormalize&&<AudioPeaks ko={ko} enabled={!!props.peakNormalize} change={props.setPeakNormalize} disabled={!!busy}/>}
        <ExportSettings output={props.output} onChange={props.configure} ko={ko} portrait={props.portrait} busy={!!busy}/>
      </section>
      <section>
        <h3>{t('어디서 만들까요', 'Where to render')}</h3>
        <div className="nle-dest" role="radiogroup" aria-label={t('렌더 위치', 'Render location')}>
          {props.options.map(o => {
            const text = destinationText(o.id, t, props.device);
            return <label key={o.id} className="nle-dest-item" data-disabled={!o.available || undefined}>
              <input type="radio" name="nle-dest" disabled={!o.available || !!busy} checked={props.destination === o.id} onChange={() => props.choose(o.id)}/>
              <span><b>{text.title}</b>
                <small>{o.available || o.reason === 'offline' ? text.note : reasonText(o.reason!, t, props.serverClips)}</small></span>
            </label>;
          })}
        </div>
        {!chosen && <small role="alert">{t('지금 쓸 수 있는 렌더 위치가 없어요. 파일을 다시 연결하거나 로컬 렌더 지시서를 저장하세요.', 'No render location is available. Relink files or save a local render recipe.')}</small>}
      </section>
      <section className="nle-preview-options">
        <div><h3>{t('미리보기 렌더','Preview render')}</h3>
          <small>{props.destination==='pc-queue'?t('렌더 PC가 온라인일 때 사용할 수 있어요.','Available when the render PC is online.'):t('최종 출력 화질은 바뀌지 않아요.','Does not change export quality.')}</small>
        </div>
        <select aria-label={t('미리보기 해상도','Preview resolution')} disabled={!!busy}
          value={size} onChange={e=>{
            setSize(Number(e.target.value));
            try {localStorage.setItem('studio.previewResolution',e.target.value)} catch {/* Session only. */}
          }}>
          <option value={360}>360p · {t('빠르게','Fast')}</option>
          <option value={540}>540p · {t('기본','Default')}</option>
          <option value={720}>720p · HD</option>
          <option value={1080}>1080p · Full HD</option>
        </select>
        <button type="button" className="nle-secondary" disabled={!props.canPreview || !!busy}
          onClick={()=>props.preview(size)}>{t('미리보기 생성','Render preview')}</button>
      </section>
      {(props.proof || props.links.length > 0 || props.checks.length > 0 || props.pc.state.supported || props.outputs.length > 0 || busy || props.err) && <section className="nle-results">
        <h3>{t('결과', 'Results')}</h3>
        {busy && <p role="status" className="nle-busy">{busy}</p>}
        {props.err && <p role="alert" className="nle-error">{props.err}</p>}
        {props.proof && <div className="mx-proof"><video key={props.proof} controls playsInline crossOrigin={props.proofCors} src={props.proof} onLoadStart={initPreviewVolume} onError={props.proofError}/>
          <button type="button" className="nle-icon" aria-label={t('미리보기 닫기', 'Close preview')} onClick={props.closeProof}><X size={14}/></button></div>}
        {props.links.map(x => <div key={x.label} className="nle-result">
          <b>{x.label === 'none' ? t('원본 비율', 'Original') : platforms[x.label as Target] ?? x.label}</b>
          <a href={x.url} target="_blank" rel="noreferrer"><ExternalLink size={13}/>{t('파일 열기', 'Open file')}</a>
          <a download={props.id + '-' + x.label + '.mp4'} href={x.url}><Download size={13}/>{t('다운로드', 'Download')}</a>
        </div>)}
        {props.checks.map(line => <small key={line} role="status">{line}</small>)}
        <div><PcRenderStatus pc={props.pc} t={t} clips={props.clips} ko={ko} play={props.play}/></div>
        {props.outputs.length > 0 && <details className="nle-past">
          <summary>{t('이전 출력물', 'Earlier exports')} · {props.outputs.length}</summary>
          {props.outputs.map(f => <div key={f.path} className="nle-result">
            <span title={f.name}>{f.name}</span>
            <a href={f.url} target="_blank" rel="noreferrer"><ExternalLink size={13}/>{t('파일 열기', 'Open file')}</a>
            <a download href={f.url}><Download size={13}/>{t('다운로드', 'Download')}</a>
          </div>)}
        </details>}
      </section>}
    </div>
    <div className="nle-export-actions">
      {props.recipe && <button type="button" className="nle-secondary" disabled={!!busy} onClick={props.recipe}
        title={t('현재 화면 비율 · 로컬 엔진에서 실행', 'Current layout · run in the local engine')}>{t('로컬 렌더 지시서 저장', 'Save local render recipe')}</button>}
      <span/>
      <button type="button" className="nle-primary" disabled={!props.canExport || !!busy || !targets.length || !chosen} onClick={props.start}>
        {busy || (props.destination === 'pc-queue' ? t('PC 대기열에 맡기기', 'Queue for my PC') : t('내보내기 시작', 'Start export'))}
      </button>
    </div>
  </dialog>;
}
