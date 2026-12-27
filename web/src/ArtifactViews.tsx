import {initPreviewVolume} from './previewVolume';
import {VisualBoard} from './VisualBoard';
import {LayoutGrid} from 'lucide-react';
import {CompareCuts} from './CompareCuts';
import {lazy, Suspense, useEffect, useMemo, useRef, useState} from 'react';
import ReactMarkdown from 'react-markdown';
import {ChevronRight, FileCode2, FileText, Film, FolderOpen, GalleryHorizontalEnd, GitFork, Image as ImageIcon, Maximize2, Minimize2, Pencil, Play, X} from 'lucide-react';
import {castGroups, castMembers} from './characters';
import {sceneLabel, shotNumber} from './shotDependencies';
import {useI18n} from './LocaleContext';
import type {Translate} from './i18n';
import {mediaUrl, useArtifactDocuments} from './useArtifactDocuments';
import {ResizablePanel} from './ResizablePanel';
import {RegenerateButton, ShotEditor} from './ShotControls';
import {narrativeLabel, narrativeSections} from './narrative';
import {getProductionProject,getProductionStoryboard} from './api';
import {PlanningBrief} from './PlanningBrief';
import {IdeaSheet,useSheetState, type Sheet} from './IdeaSheet';
import {CutBoard, type Board} from './CutBoard';
import {BookOpen} from 'lucide-react';
import {extractStoryboardPreviews, formatStructuredValue, friendlyArtifactTitle, friendlyFieldLabel,
  isArtifactPathField, isJsonArtifact, isJsonObject, isJsonPrimitive, isStoryboardArtifact,
  relatedVisualArtifacts, structuredRecordTitle} from './artifactPresentation';
import type {Artifact, JsonValue} from './types';
import type {Production} from './production';
import {isProductionBoardPath, preferProductionBoards, productionBoardShots, productionShotForBoardPath} from './studioBoard';

type Preview = (artifact: Artifact) => void;
const sourceFile = /\.(py|cpp|h|glsl|sh|svg)$/i;
const ShotGraph = lazy(() => import('./ShotGraph'));

export type LibraryTab = 'story' | 'storyboard' | 'files' | 'graph' | 'assets' | 'visual' | 'thumbnail';

export function ProjectArtifactsPanel({brief,projectId, open, artifacts, generating, onClose, experimental, request, production, onEditPlanShot}: {
  brief?:import('./productionReview').Brief; projectId?: string; experimental?: boolean;
  open: boolean; artifacts: Artifact[]; generating: string[]; onClose: () => void;
  /** Selects a tab when the user opens a board from elsewhere; n changes per click. */
  request?: {tab: LibraryTab; n: number};
  /** The saved production its read-only production/vimax/ boards were built from. */
  production?: Production | null;
  onEditPlanShot?: (shotId: string, generation?: boolean) => void;
}) {
  const {t,locale} = useI18n();
  const [tab, setPreferred] = useState<LibraryTab>(experimental ? 'storyboard' : 'story');
  const [focusFile,focusAsset]=useState('');
  const applied = useRef<number>();
  useEffect(() => {
    if (!request || request.n === applied.current) return;
    applied.current = request.n;
    setPreferred(request.tab);
  }, [request]);
  const [preview, setPreview] = useState<Artifact>();
  const allFiles = useMemo(() => artifacts.filter((a) => a.name.toLowerCase() !== 'render_status.json')
    .sort((a, b) => a.path.localeCompare(b.path, undefined, {numeric: true})), [artifacts]);
  // Reuse a regular plan as a starting point, but never interleave two cuts of the same scene.
  const files = useMemo(() => {
    const own = allFiles.filter(f => f.path.startsWith('experimental/'));
    if (experimental && own.some(f => isStoryboardArtifact(f) || narrativeLabel(f) || f.name === 'characters.json')) return own;
    return allFiles.filter(f => !f.path.startsWith('experimental/'));
  }, [allFiles, experimental]);
  // A production's own board replaces, never interleaves with, other boards.
  const boardFiles = useMemo(() => experimental ? files : preferProductionBoards(files), [files, experimental]);
  const graphFiles = useMemo(()=>boardFiles===files ? files : [...boardFiles,...files.filter(f=>f.path.startsWith('uploads/'))],[boardFiles,files]);
  const planBoards = boardFiles.some(f => isProductionBoardPath(f.path));
  const boards = boardFiles.filter(isStoryboardArtifact);
  const cast = useMemo(() => castGroups(files), [files]);
  const showGraph = !experimental || planBoards;
  const bare=!experimental&&!production&&(
    (tab==='story'&&!files.some(f=>narrativeLabel(f)))||
    (tab==='files'&&!allFiles.length)||
    (tab==='storyboard'&&!boards.length&&!cast.length)||
    (tab==='graph'&&!boards.length));
  const {sheet:saved,status:sheetStatus}=useSheetState(open&&['story','storyboard','graph'].includes(tab)&&projectId||'');
  const useBrief=tab!=='graph'&&tab!=='storyboard'&&bare&&brief&&!saved;
  const manifestFile=planBoards&&boardFiles.find(f=>f.path==='production/vimax/manifest.json');
  const boardDocFiles = !open || tab!=='graph'&&tab!=='storyboard' || tab==='graph'&&!showGraph ? [] : tab==='graph'
    ? boardFiles.filter(f=>isStoryboardArtifact(f)||/\/(camera_tree|first_frame_selector_output|last_frame_selector_output)\.json$/.test(f.path)) : boards;
  const {docs, errors, retry, loading}=useArtifactDocuments(manifestFile&&open&&(tab==='graph'||tab==='storyboard')?[...boardDocFiles,manifestFile]:boardDocFiles);
  const manifest = !loading&&manifestFile?docs?.[manifestFile.path]:undefined;
  const shotIds=useMemo(()=>productionBoardShots(production,manifest),[production,manifest]);
  const [boardCheck,setBoardCheck]=useState<{manifest:JsonValue;production:Production}>();
  const [navigationError,setNavigationError]=useState(false);
  const navigation=useRef<AbortController>();
  const boardVerified=!!boardCheck&&boardCheck.manifest===manifest&&boardCheck.production===production;
  useEffect(()=>{
    if(!manifest||!projectId||!production)return;
    const controller=new AbortController();
    void getProductionStoryboard(projectId,controller.signal).then(state=>{
      if(!controller.signal.aborted)setBoardCheck(state.state==='ready'?{manifest,production}:undefined);
    }).catch(()=>{if(!controller.signal.aborted)setBoardCheck(undefined);});
    return()=>{controller.abort();navigation.current?.abort();};
  },[manifest,projectId,production]);
  const mapPlanShot=useMemo(()=>(dir:string)=>boardVerified?shotIds.get(dir):undefined,[boardVerified,shotIds]);
  async function openBoardShot(dir:string,id:string){
    if(!projectId||!manifestFile||!boardVerified||!onEditPlanShot||navigation.current)return;
    const controller=new AbortController();
    navigation.current=controller;
    setNavigationError(false);
    try{
      const [state, latest, response]=await Promise.all([getProductionStoryboard(projectId,controller.signal),
        getProductionProject(projectId,controller.signal),fetch(manifestFile.url,{signal:controller.signal,cache:'no-store'})]);
      const current=response.ok?await response.json() as JsonValue:undefined;
      if(controller.signal.aborted)return;
      if(productionShotForBoardPath(latest,dir,current,state.state)===id&&JSON.stringify(manifest)===JSON.stringify(current)){
        onEditPlanShot(id);
      }else{setBoardCheck(undefined);setNavigationError(true);}
    }catch{if(!controller.signal.aborted){setBoardCheck(undefined);setNavigationError(true);}}
    finally{if(navigation.current===controller)navigation.current=undefined;}
  }
  const scenes = useMemo(() => boardFiles.filter(isStoryboardArtifact).map(board => ({
    board, shots: extractStoryboardPreviews(docs?.[board.path] ?? null, board.path).map(shot => {
      const dir = board.path.slice(0, -board.name.length) + 'shots/' + shot.shotIndex + '/';
      const items = boardFiles.filter(f => f.path.startsWith(dir));
      const still = items.find(f => f.path === dir + 'first_frame.png' && f.size > 0) ||
        items.find(f => f.kind === 'image' && /^first_frame\./i.test(f.name) && f.path === dir + f.name && f.size > 0) ||
        items.find(f => f.path.startsWith('experimental/') && f.path === dir + 'preview.png' && f.size > 0);
      const clips = items.filter(f => f.kind === 'video' && /^video\./i.test(f.name) && f.path === dir + f.name && f.size > 0);
      return {...shot, dir, still, clips, rest: items.filter(f => f !== still && !clips.includes(f) &&
        !(f.path.startsWith('experimental/') && /^(preview\.png|first_frame_selector_output\.json)$/.test(f.name)))};
    }),
  })), [boardFiles, docs]);
  const [highlighted, highlight] = useState('');
  const highlightTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(highlightTimer.current), []);
  function jump(id: string) {
    const target = document.getElementById('shot:' + id);
    if (!target) return;
    clearTimeout(highlightTimer.current);
    highlight(id);
    target.focus({preventScroll: true});
    target.scrollIntoView({block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
    highlightTimer.current = setTimeout(() => highlight(''), 2400);
  }
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (!open) setExpanded(false); }, [open]);
  useEffect(() => {
    if (!expanded || preview) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.planner-backdrop, .cut-dialog[open]')) { setExpanded(false); toggle.current?.focus(); }
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [expanded, preview]);
  return <ResizablePanel side="storyboard" showGrip={open && !expanded} className={'storyboard-panel project-library' + (open ? ' is-open' : '') + (open && expanded ? ' is-expanded' : '')}>
    {open && <>
      <header><strong>{t('artifacts.title')}</strong><div className="library-actions"><CompareCuts projectId={projectId}/>
        <button type="button" ref={toggle} className="icon-button" aria-pressed={expanded}
          aria-label={t(expanded ? 'artifacts.restore' : 'artifacts.expand')} title={t(expanded ? 'artifacts.restore' : 'artifacts.expand')}
          onClick={() => setExpanded(!expanded)}>{expanded ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}</button>
        <button className="icon-button" onClick={onClose} aria-label={t('artifacts.close')}><X size={17}/></button>
      </div></header>
      <div className="library-switch" role="group" aria-label={t('artifacts.view')}>
        {([
          ['story',BookOpen,t('tab.story')],['storyboard',GalleryHorizontalEnd,t('tab.storyboard')],
          ['assets',LayoutGrid,locale==='ko'?'에셋':'Assets'],['graph',GitFork,t('tab.graph')],
          ['files',FolderOpen,t('tab.files')],
        ] as const).map(([id,Icon,label])=>(id==='graph'&&!showGraph)||(id==='assets'&&!projectId)?null:
          <button key={id} title={label} aria-label={label} aria-pressed={tab===id||(id==='assets'&&(tab==='thumbnail'||tab==='visual'))} onClick={()=>{focusAsset('');setPreferred(id)}}>
            <Icon size={15}/><span>{label}</span>
          </button>)}
      </div>
      {navigationError&&<p role="alert" className="library-note">{locale==='ko'?'최신 보드와 샷 연결을 확인하지 못했습니다.':'Could not verify the current board-to-shot link.'}</p>}
      {planBoards && tab === 'graph' && <p className="library-note board-readonly-note">{t('board.readOnly')}</p>}
      {errors.length > 0 && (tab === 'graph' || tab === 'storyboard') && <div className="graph-summary" role="alert">{t('artifacts.readError')} <button onClick={retry}>{t('common.retry')}</button></div>}
      {tab === 'assets' || tab === 'visual' || tab === 'thumbnail' ? null : useBrief ? <div className="library-scroll" key={tab}><PlanningBrief plan={brief} sheet={saved} projectId={projectId} tab={tab} files={allFiles}/></div> : tab === 'graph' && showGraph ? <Suspense fallback={<p className="library-note">{t('graph.loading')}</p>}>
        <ShotGraph production={production} projectId={projectId} sheet={saved} sheetStatus={sheetStatus} allFiles={allFiles}
          files={graphFiles} docs={loading ? undefined : docs} loading={loading} onPreview={setPreview}
          planShotId={production ? mapPlanShot : undefined} onEditPlanShot={onEditPlanShot} onEditBoardShot={openBoardShot}/>
      </Suspense> : <div className="library-scroll" key={tab}>
        {tab === 'story' ? <>{saved&&<IdeaSheet id={projectId||''} sheet={saved}/>}
          {(!saved||files.some(file=>narrativeLabel(file)))&&<StoryLibrary files={files} experimental={experimental}/>}</> :
          tab === 'storyboard' && saved?.board?.segments.length ? <CutBoard id={projectId||''} sheet={saved as Sheet&{board:Board}} files={allFiles}/> : tab === 'storyboard' ? <>
          {projectId&&<p className="library-note">{sheetStatus==='loading'
            ? (locale==='ko'?'최신 편집 순서 확인 중':'Checking latest edit order') : sheetStatus==='error'
              ? (locale==='ko'?'최신 편집 순서를 확인할 수 없습니다.':'Could not verify the latest edit order.')
              : (locale==='ko'?'서버에 저장된 편집 컷 없음':'No saved cut on the server')}</p>}
          {scenes.some(s => s.shots.length) && <nav className="contact-sheet" aria-label={t('storyboard.overview')}>
            <h2>{t('storyboard.overview')}</h2><div className="contact-tiles">
              {scenes.flatMap(({board, shots}) => shots.map(shot => {
                const scene = sceneLabel(board.path, t), number = shotNumber(shot.shotIndex);
                const label = scene + ' · ' + t('label.shot', {n: number});
                return <button key={shot.id} type="button" className="contact-tile" onClick={() => jump(shot.id)}
                  title={label + ': ' + shot.description} aria-label={t('storyboard.goTo', {label})} aria-controls={'shot:' + shot.id}>
                  {shot.still ? <img src={mediaUrl(shot.still, true)} alt="" loading="lazy"/> : <ImageIcon size={14}/>}
                  <small>{sceneLabel(board.path, t, true)} · {number}</small>
                </button>;
              }))}
            </div>
          </nav>}
          {cast.length > 0 && <section className="library-cast">{!files.some(f => f.path === 'experimental/characters.json') && <h2>{t('characters.title')}</h2>}
            {cast.map(group => group.document
              ? <CharacterFile key={group.scope} file={group.document} portraits={group.portraits} onPreview={setPreview}/>
              : <Portraits key={group.scope} images={group.portraits} onPreview={setPreview}/>)}
          </section>}
          {scenes.filter(({shots}) => !experimental || loading || shots.length).map(({board, shots}) => <section className="library-scene" key={board.url}>
            <h2>{boardSceneTitle(board.path, production, t)}</h2>
            {shots.length ? <ShotList shots={shots} generating={generating} highlighted={highlighted} onPreview={setPreview}
              canEditPlanShot={dir=>!!mapPlanShot(dir)} onEditPlanShot={onEditPlanShot && production ? (dir) => {
                const id = mapPlanShot(dir);
                if (id) void openBoardShot(dir,id);
              } : undefined}/> :
              <p className="library-note">{t(loading ? 'storyboard.loading' : 'storyboard.noShots')}</p>}
          </section>)}
          {(!boards.length || (experimental && !loading && !scenes.some(s => s.shots.length))) &&
            <div className="library-empty"><GalleryHorizontalEnd size={22}/>{t('storyboard.empty')}</div>}
        </> :
          <>{focusFile&&<button className="studio-btn" onClick={()=>focusAsset('')}>{locale==='ko'?'전체 파일':'All files'}</button>}
          <FileLibrary files={focusFile?allFiles.filter(f=>f.path===focusFile):allFiles} production={production} onPreview={setPreview}/></>}
      </div>}
      {preview && <MediaPreviewDialog onAsset={projectId&&tab==='files'?()=>{focusAsset(preview.path);setPreferred('assets');setPreview(undefined)}:undefined} files={allFiles} artifact={preview} onClose={() => setPreview(undefined)} />}
    </>}
    {projectId&&<VisualBoard key={projectId} projectId={projectId} files={allFiles} onPreview={setPreview}
      library={tab==='assets'} focusFile={focusFile} onFile={path=>{focusAsset(path);if(path)setPreferred('files')}}
      active={open&&(tab==='assets'||tab==='visual'||tab==='thumbnail')} cover={tab==='thumbnail'} onChange={setPreferred}/>}
  </ResizablePanel>;
}

function StoryLibrary({files, experimental}: {files: Artifact[]; experimental?: boolean}) {
  const {t} = useI18n();
  const rank = (name: string) => ({
    Story: 0, Screenplay: 1, Synopsis: 2, Novel: 3,
    'Code to Video screenplay': experimental ? -2 : 4, 'Code to Video story': experimental ? -1 : 5,
    'First draft': 6, 'Revision notes': 7,
  }[name] ?? 8);
  const narrative = files.flatMap(file => {
    const id = narrativeLabel(file); return id ? [{file, id, label: narrativeLabel(file, t) ?? id}] : [];
  }).sort((a,b) => rank(a.id) - rank(b.id));
  return narrative.length ? <div className="story-reader">{narrative.map(({file, label}, index) =>
    <StorySection key={file.url} file={file} label={label} initial={index === 0}/>)}</div> :
    <div className="library-empty"><BookOpen size={22}/>{t('story.empty')}</div>;
}

function StorySection({file, label, initial}: {file: Artifact; label: string; initial: boolean}) {
  const [open, setOpen] = useState(initial);
  return <details open={open} className="library-document" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><BookOpen size={15}/><span>{label}</span><ChevronRight size={14}/></summary>
    {open && <StoryText file={file}/>}</details>;
}

function StoryText({file}: {file: Artifact}) {
  const {t} = useI18n();
  const doc = useDocument(file);
  if (!doc || doc.error) return <p className="library-note">{t(doc?.error ? 'files.loadError' : 'common.loading')}</p>;
  if (file.name.endsWith('.md') && typeof doc.value === 'string') {
    return <section><ReactMarkdown disallowedElements={['img', 'a']} unwrapDisallowed>{doc.value}</ReactMarkdown></section>;
  }
  const sections = narrativeSections(doc.value ?? null, t);
  return <>{sections.length ? sections.map((s, i) => <section key={i}>{s.heading && <h3>{s.heading}</h3>}<p>{s.text}</p></section>)
    : <p className="library-note">{t('story.noText')}</p>}</>;
}

function useDocument(file: Artifact) {
  const url = mediaUrl(file);
  const json = isJsonArtifact(file);
  const [state, setState] = useState<{value?: JsonValue; error?: boolean; url: string}>();
  useEffect(() => {
    const controller = new AbortController();
    fetch(url, {signal: controller.signal}).then(async (reply) => {
      if (!reply.ok) throw new Error('Could not load this file.');
      return json ? await reply.json() as JsonValue : await reply.text();
    }).then((value) => { if (!controller.signal.aborted) setState({url, value}); })
      .catch(() => { if (!controller.signal.aborted) setState({url, error: true}); });
    return () => controller.abort();
  }, [url, json]);
  return state?.url === url ? state : undefined;
}

function Portraits({images, onPreview}: {images: Artifact[]; onPreview: Preview}) {
  if (!images.length) return null;
  return <div className="cast-portraits"><MediaGrid items={images} onPreview={onPreview}/></div>;
}

function CharacterFile({file, portraits, onPreview}: {file: Artifact; portraits: Artifact[]; onPreview: Preview}) {
  const {t} = useI18n();
  const doc = useDocument(file);
  const members = castMembers(doc?.value ?? null, portraits);
  const used = new Set(members.flatMap(c => c.images));
  return <>
    {file.path === 'experimental/characters.json' && (members.length > 0 || portraits.length > 0) && <h2>{t('characters.title')}</h2>}
    {members.map((c, i) => <article key={i} className="cast-member">
      <div className="cast-copy"><h3>{c.name}</h3>{c.notes.map((note, j) => <p key={j}>{note}</p>)}</div>
      <Portraits images={c.images} onPreview={onPreview}/>
    </article>)}
    {doc?.error && <p className="library-note">{t('files.loadError')}</p>}
    <Portraits images={portraits.filter(f => !used.has(f))} onPreview={onPreview}/>
  </>;
}

function Placeholder({video, active}: {video?: boolean; active: boolean}) {
  const {t} = useI18n();
  return <span className="shot-placeholder">{active ? <>
    <span className="thinking-mark" aria-hidden="true"><i/><i/><i/></span>
    {t(video ? 'media.generatingVideo' : 'media.generatingKeyframe')}
  </> : video ? <><Film size={16} aria-hidden="true"/>{t('media.noVideo')}</> : <><ImageIcon size={16} aria-hidden="true"/>{t('media.noKeyframe')}</>}</span>;
}

type Shot = ReturnType<typeof extractStoryboardPreviews>[number] & {dir: string; still?: Artifact; clips: Artifact[]; rest: Artifact[]};
function ShotList({shots, generating, highlighted, onPreview, onEditPlanShot, canEditPlanShot}: {
  shots: Shot[]; generating: string[]; highlighted: string; onPreview: Preview; onEditPlanShot?: (dir: string) => void; canEditPlanShot?:(dir:string)=>boolean;
}) {
  const {t} = useI18n();
  return <ol className="library-shots">{shots.map((shot) => {
    const {dir, still, clips, rest} = shot;
    // Boards built from the plan are suggestions only: no generation, edits go through the Shot editor.
    if (isProductionBoardPath(dir)) return <li key={shot.id} id={'shot:' + shot.id} tabIndex={-1}
      className={'plan-board-shot' + (highlighted === shot.id ? ' shot-highlight' : '')}>
      <h3>{t('label.shot', {n: shotNumber(shot.shotIndex)})}</h3>
      <p>{shot.description}</p>
      {onEditPlanShot && canEditPlanShot?.(dir) && <button type="button" className="shot-edit-button" onClick={() => onEditPlanShot(dir)}>
        <Pencil size={13}/>{t('board.editShot')}</button>}
      {rest.some(f => f.kind === 'document') && <div className="shot-files">
        {rest.filter(f => f.kind === 'document').map(file => <FileItem key={file.url} file={file} compact onPreview={onPreview}/>)}
      </div>}
    </li>;
    const makingFrame = generating.includes(dir + 'first_frame.png');
    const makingClip = generating.includes(dir + 'video.mp4');
    return <li key={shot.id} id={'shot:' + shot.id} tabIndex={-1} className={highlighted === shot.id ? 'shot-highlight' : undefined}>
      <h3>{t('label.shot', {n: shotNumber(shot.shotIndex)})}</h3>
      <div className="shot-previews">
        <div>{still && !makingFrame ? <MediaTile item={still} onPreview={onPreview}/> : <Placeholder active={makingFrame}/>}
          <div className="media-caption"><span>{t(still?.name === 'preview.png' ? 'media.preview' : 'media.keyframe')}</span><RegenerateButton shot={dir.slice(0,-1)} kind="image"
            exists={!!still} available={rest.some(f => f.name === 'shot_description.json') && (!!still || rest.some(f => f.name === 'first_frame_selector_output.json'))}/></div></div>
        <div>
        {!clips.length || makingClip ? <Placeholder video active={makingClip}/> :
          <MediaTile item={clips.find(c => c.name === 'video.mp4') || clips[0]} onPreview={onPreview}/>}
          <div className="media-caption"><span>{t('media.video')}</span><RegenerateButton shot={dir.slice(0,-1)} kind="video"
            exists={clips.length > 0} available={!!still && rest.some(f => f.name === 'shot_description.json')}/></div></div>
      </div>
      <p>{shot.description}</p>
      {rest.length > 0 && <div className="shot-files">
        {rest.filter(f => f.kind === 'document').map(file => <FileItem key={file.url} file={file} compact onPreview={onPreview}/>)}
        <MediaGrid items={rest.filter(f => f.kind !== 'document')} onPreview={onPreview}/>
      </div>}
    </li>;
  })}</ol>;
}

function FileLibrary({files, production, onPreview}: {files: Artifact[]; production?: Production | null; onPreview: Preview}) {
  const {t} = useI18n();
  const groups = new Map<string, Artifact[]>();
  for (const file of files) {
    const match = file.path.match(/^(.*?scene_\d+)\//i);
    const id = file.path.startsWith('experimental/') ? 'experimental' : match?.[1] || '';
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(file);
  }
  if (!files.length) return <div className="library-empty"><FolderOpen size={22}/>{t('files.empty')}</div>;
  const media = files.filter((a) => a.kind !== 'document');
  return <>{[...groups].sort(([a], [b]) => a === 'experimental' ? -1 : b === 'experimental' ? 1 : a.localeCompare(b, undefined, {numeric: true})).map(([group, entries]) =>
    <section key={group} className="library-file-group">
      <h3 className="library-section-label">{group === 'experimental' ? t('mode.code') : group ? boardSceneTitle(entries[0].path, production, t) : t('files.project')}</h3>
      {entries.filter(f => f.path === 'experimental/final_video.mp4').map(f =>
        <video onLoadStart={initPreviewVolume} key={f.url} className="experimental-film" controls playsInline preload="none" poster={f.previewUrl && mediaUrl(f, true)} src={mediaUrl(f)} aria-label={t('files.codeFilm')}/>)}
      {entries.filter(f => f.kind === 'document').map((file) => <FileItem key={file.url} file={file} media={media} onPreview={onPreview}/>)}
      <MediaGrid items={entries.filter(f => f.kind !== 'document' && f.path !== 'experimental/final_video.mp4')} onPreview={onPreview}/>
    </section>)}</>;
}

/** Scene heading; a plan board names the plan's scene and says where it came from. */
function boardSceneTitle(path: string, production: Production | null | undefined, t: Translate) {
  const label = sceneLabel(path, t);
  if (!isProductionBoardPath(path)) return label;
  const title = production?.scenes[Number(path.match(/\/scene_(\d+)\//)?.[1])]?.title;
  return t('board.group', {scene: title ? label + ' · ' + title : label});
}

function MediaTile({item, onPreview}: {item: Artifact; onPreview: Preview}) {
  const {t} = useI18n();
  const video = item.kind === 'video';
  const label = t(video ? 'media.play' : 'media.previewItem', {label: visualArtifactLabel(item, t)});
  return <button type="button" className={'shot-still' + (video ? ' shot-clip' : '')} aria-label={label} title={label} onClick={() => onPreview(item)}>
    {video && !item.previewUrl
      ? <video onLoadStart={initPreviewVolume} src={mediaUrl(item)} muted playsInline preload={item.path.startsWith('experimental/') ? 'none' : 'metadata'} aria-hidden="true"/>
      : <img alt="" loading="lazy" src={mediaUrl(item, true)}/>}
    {video && <Play size={16}/>}
  </button>;
}

function MediaGrid({items, onPreview}: {items: Artifact[]; onPreview: Preview}) {
  const {t} = useI18n();
  if (!items.length) return null;
  return <div className="library-media-grid">{items.map(item => <figure key={item.url}><MediaTile item={item} onPreview={onPreview}/>
    <figcaption>{visualArtifactLabel(item, t)}</figcaption></figure>)}</div>;
}

function FileItem({file, onPreview, media, compact}: {file: Artifact; onPreview: Preview; media?: Artifact[]; compact?: boolean}) {
  const [expanded, setExpanded] = useState(false);
  const related = media && expanded ? relatedVisualArtifacts(file, media) : [];
  const source = sourceFile.test(file.name);
  return <details className="library-document" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{source ? <FileCode2 size={15}/> : <FileText size={15}/>}
      <span>{source ? file.name : compact ? friendlyArtifactTitle(file).split(' · ').at(-1) : friendlyArtifactTitle(file)}</span><ChevronRight size={14}/></summary>
    {expanded && <div className="library-document-body"><DocumentBody file={file}/>
      <MediaGrid items={related} onPreview={onPreview}/>
    </div>}
  </details>;
}

function DocumentBody({file}: {file: Artifact}) {
  const {t} = useI18n();
  const doc = useDocument(file);
  if (!doc || doc.error) return <p className="library-note">{t(doc?.error ? 'files.loadError' : 'common.loading')}</p>;
  if (sourceFile.test(file.name)) return <pre className="library-text">{String(doc.value ?? '')}</pre>;
  if (!isJsonArtifact(file)) return <p className="library-text">{String(doc.value ?? '')}</p>;
  return <><ShotEditor file={file} value={doc.value ?? null}/><StructuredDocument artifact={file} value={doc.value ?? null}/></>;
}

function GenerationNotes({artifact,files}:{artifact:Artifact;files:Artifact[]}) {
  const ko=useI18n().locale==='ko';
  const match=artifact.path.match(/^(.*\/shots\/\d+\/(?:first|last)_frame)(?:_candidates\/candidate_(\d+))?\.png$/i);
  const promptPath=match?.[1]+'_selector_output.json', choicePath=match?.[1]+'_candidates/selection.json';
  const {docs}=useArtifactDocuments(match?files.filter(f=>f.path===promptPath||f.path===choicePath):[]);
  const prompt=docs?.[promptPath], choice=docs?.[choicePath];
  const text=prompt&&isJsonObject(prompt)&&typeof prompt.text_prompt==='string'?prompt.text_prompt:'';
  const reason=choice&&isJsonObject(choice)&&typeof choice.reason==='string'?choice.reason:'';
  if(!text&&!reason)return null;
  return <details className="vb-notes">
    <summary>{ko?'장면 생성 기록':'Shot generation notes'}</summary>
    {text&&<p><strong>{ko?'장면 프롬프트':'Shot prompt'}</strong> {text}</p>}
    {reason&&<p><strong>{ko?'이 샷의 후보 선정 근거':'Shot selection rationale'}</strong> {reason}</p>}
  </details>;
}

function MediaPreviewDialog({artifact, files, onClose,onAsset}: {onAsset?:()=>void;artifact: Artifact; files:Artifact[]; onClose: () => void}) {
  const {t} = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const label = visualArtifactLabel(artifact, t);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="library-lightbox" aria-label={label}
    onCancel={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
    <header><strong>{label}</strong>
      {onAsset&&<button className="studio-btn" onClick={onAsset}><LayoutGrid size={14}/> Assets</button>}
      <button className="icon-button" aria-label={t('media.closePreview')} onClick={onClose}><X size={18}/></button>
    </header>
    {artifact.kind === 'image' ? <img src={mediaUrl(artifact)} alt={label}/> :
      <video onLoadStart={initPreviewVolume} src={mediaUrl(artifact)} controls autoPlay playsInline/>}
    {artifact.kind==='image'&&<GenerationNotes artifact={artifact} files={files}/>}
  </dialog>;
}

function StructuredDocument({value, artifact}: {value: JsonValue; artifact: Artifact}) {
  const {t} = useI18n();
  if (Array.isArray(value)) {
    if (value.length === 0) return <div className="structured-empty">{t('structured.empty')}</div>;
    if (value.every(isJsonPrimitive)) return <StructuredField label={t('structured.contents')} value={formatStructuredValue(value)} />;
    return (
      <div className="structured-records">
        {value.map((record, index) => (
          <StructuredRecord key={index} title={structuredRecordTitle(record, index, artifact)} value={record} depth={0} />
        ))}
      </div>
    );
  }
  if (isJsonObject(value)) return <StructuredRecord title={t('structured.overview')} value={value} depth={0} />;
  return <StructuredField label={t('structured.contents')} value={formatStructuredValue(value)} />;
}

function StructuredRecord({title, value, depth}: {title: string; value: JsonValue; depth: number}) {
  if (!isJsonObject(value)) return <StructuredField label={title} value={formatStructuredValue(value)} />;
  const entries = Object.entries(value).filter(([key]) => !isArtifactPathField(key));
  const fields = entries.filter(([, entryValue]) => isJsonPrimitive(entryValue) || isPrimitiveArray(entryValue));
  const nested = entries.filter(([, entryValue]) => !isJsonPrimitive(entryValue) && !isPrimitiveArray(entryValue));
  return (
    <section className={`structured-record depth-${Math.min(depth, 3)}`}>
      <header><h3>{title}</h3></header>
      {fields.length > 0 && (
        <div className="structured-fields">
          {fields.map(([key, entryValue]) => (
            <StructuredField key={key} label={friendlyFieldLabel(key)} value={formatStructuredValue(entryValue, key)} />
          ))}
        </div>
      )}
      {nested.map(([key, entryValue]) => (
        <StructuredNested key={key} label={friendlyFieldLabel(key)} value={entryValue} depth={depth + 1} />
      ))}
    </section>
  );
}

function StructuredNested({label, value, depth}: {label: string; value: JsonValue; depth: number}) {
  const {t} = useI18n();
  if (depth > 5) return <StructuredField label={label} value={t('structured.more')} />;
  if (Array.isArray(value)) {
    if (value.length === 0) return <StructuredField label={label} value={t('structured.none')} />;
    return (
      <section className="structured-nested">
        <h4>{label}</h4>
        {value.map((item, index) => <StructuredRecord key={index} title={`${label} ${index + 1}`} value={item} depth={depth} />)}
      </section>
    );
  }
  return <StructuredRecord title={label} value={value} depth={depth} />;
}

function StructuredField({label, value}: {label: string; value: string}) {
  return (
    <div className={`structured-field ${value.length > 100 ? 'is-long' : ''}`}>
      <span>{label}</span>
      <p>{value}</p>
    </div>
  );
}


function isPrimitiveArray(value: JsonValue): value is Array<string | number | boolean | null> {
  return Array.isArray(value) && value.every(isJsonPrimitive);
}


function visualArtifactLabel(artifact: Artifact, t: Translate): string {
  const scene = artifact.path.match(/(?:^|\/)scene_(\d+)(?:\/|$)/i)?.[1];
  const shot = artifact.path.match(/(?:^|\/)shots\/(\d+)(?:\/|$)/i)?.[1];
  const portrait = artifact.path.match(/(?:^|\/)character_portraits\/([^/]+)\/([^/]+)$/i);
  const base = artifact.name
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());
  if (portrait && artifact.path.startsWith('experimental/')) return base;
  if (portrait) return `${portrait[1].replace(/^\d+_/, '')} · ${base}`;
  const context = [];
  if (scene !== undefined) context.push(t('label.scene', {n: Number(scene) + 1}));
  if (shot !== undefined) context.push(t('label.shot', {n: Number(shot) + 1}));
  return context.length > 0 ? `${context.join(' · ')} · ${base}` : base;
}
