import {StudioSelect} from './StudioSelect';
import {WorkHistory,WorkflowFields,type Seed} from './WorkHistory';
import {ChevronDown,History} from 'lucide-react';
import {AssetUse,type AssetRequest} from './assetUse';
import {AccountEntry} from './AccountEntry';
import {YouTubeSettings} from './publishing/YouTubeSettings';
import {AccountSettings, isAccountMode, SidebarAccount} from './AccountSettings';
import {ChannelSection} from './publishing/ChannelSection';
import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {
  ArrowUp,
  Brain,
  Braces,
  Clapperboard,
  Pause,
  Clock3,
  FilePenLine,
  FileText,
  Film,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  Lock,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Plus,
  Save,
  Search,
  Settings,
  Link2,
  ListChecks,
  Terminal,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {createProductionProject, deleteSession, getAgentConfig, getArtifacts, getProductionProject, getSessions, updateProductionProject, saveAgentConfig, sendMessage, startAgent, stopAgent, subscribeToEvents, uploadWorkspaceFile} from './api';
import {ProductionProgress} from './ProductionProgress';
import {usePlanningBrief} from './PlanningBrief';
import {ProjectArtifactsPanel, type LibraryTab} from './ArtifactViews';
import {ManualEditor} from './ManualEditor';
import {ProjectPlan, type PlanState} from './ProjectPlan';
import {RegisterProduction} from './ProductionPanel';
import {readProduction, type Production} from './production';
import {ShotPlanner, type PlannerTab} from './ShotPlanner';
import {ShotActions} from './ShotControls';
import {runShotAction, type CreationMode} from './api';
import {ComposerModels, RequestModelNotes} from './ComposerModels';
import {ConnectionSettings} from './ConnectionSettings';
import {ROLES, useRequestModels} from './connections';
import {ComposerSkills} from './ComposerSkills';
import {ResizablePanel} from './ResizablePanel';
import {DotField} from './DotField';
import {applyAgentEvent, composeAgentPrompt, createChatState, humanize} from './events';
import {matchingSlashCommands, shouldShowSlashCommands, type SlashCommandMatch} from './slashCommands';
import {applyTheme, resolveTheme, THEME_STORAGE_KEY, type Theme} from './theme';
import {NekoMark, Wordmark} from './Brand';
import {GeneralSettings} from './GeneralSettings';
import {SkillSettings} from './SkillSettings';
import {McpSettings} from './McpSettings';
import {PdChatComposer, PdChatContext, PdChatStream, usePdChat} from './PdChat';
import {shotModel} from '../shot-models.mjs';
import type {MessageKey, Translate} from './i18n';
import {useI18n} from './LocaleContext';
import type {AgentConfig, Artifact, ChatState, ConfigSection, Message, ModelKind, SessionSummary, WorkspaceUpload} from './types';

const CONTEXT_TARGET = 160_000;
const EMPTY_ARTIFACTS = {artifacts: [] as Artifact[], ratioLocked: false};

type WorkspaceView = 'workspace' | 'settings' | 'history' | 'channels';

export default function App() {
  const {t} = useI18n();
  // Account mode: the project chat runs the server-side AI PD instead of the local shell agent.
  const accountChat=location.hostname.endsWith('.localhost')||!!document.querySelector('meta[name=neko-account]');
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const pd = {...usePdChat(accountChat ? selectedSessionId : ''), openConnections: () => openConnections('llm')};
  const requestModels = useRequestModels(selectedSessionId);
  const [chat, setChat] = useState<ChatState>(() => createChatState());
  const [renderStage,setRenderStage]=useState<{id:string;value:import('./types').AgentEvent['stage']}>();
  const [{artifacts, ratioLocked}, setArtifacts] = useState(EMPTY_ARTIFACTS);
  const [shotAction, setShotAction] = useState<{shot: string; action: string} | null>(null);
  const [providerFocus,focusProvider]=useState<string>();
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('workspace');
  const [localMode, setMode] = useState<CreationMode>('chat');
  // Account projects always use AI PD, including older projects with a saved local mode.
  const mode: CreationMode = accountChat ? 'chat' : localMode;
  const experimental = mode === 'experimental';
  const requestRoles = experimental ? ROLES.filter((role) => role !== 'video') : ROLES;
  const openConnections = (role?: string) => { focusProvider(role); setWorkspaceView('settings'); };
  useEffect(()=>{
    const openTerms=()=>{focusProvider('youtube-terms');setWorkspaceView('settings');};
    window.addEventListener('studio:youtube-terms',openTerms);
    return ()=>window.removeEventListener('studio:youtube-terms',openTerms);
  },[]);
  const [connecting, setConnecting] = useState(false);
  const selectedRef = useRef('');
  const submitting = useRef(false);
  const artifactRequest = useRef(0);
  const [railExpanded,setRailExpanded]=useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [panelPreference, setPanelPreference] = useState<boolean>();
  const panelOpen = panelPreference ?? (artifacts.length > 0 && window.matchMedia('(min-width: 1041px)').matches);
  const [theme, setTheme] = useState<Theme>(() => resolveTheme(document.documentElement.dataset.theme, false));
  const [draft, setDraft] = useState('');
  const [draftRatio, setDraftRatio] = useState<string>();
  const storedRatio = sessions.find((s) => s.sessionId === selectedSessionId)?.aspectRatio || '16:9';
  const [workspaceUploads, setWorkspaceUploads] = useState<WorkspaceUpload[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [loadError, setLoadError] = useState('');
  const pendingPrompt=useRef(false);
  const [seed,setSeed]=useState<Seed>({videoType:"",workflowFrom:""});
  const socialTitle=useI18n().locale==='ko'?'소셜 채널':'Social channels';
  const historyTitle=useI18n().locale==="ko"?"작업 히스토리":"Work history";
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectError, setNewProjectError] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<SessionSummary>();
  const [deleting, setDeleting] = useState(false);
  const [shotTarget, setShotTarget] = useState<'magi' | 'seedance'>();
  const [plannerOpen, setPlannerOpen] = useState(false);
  const [assetRequest,queueAsset]=useState<AssetRequest>();
  const [directEdit,setDirectEdit]=useState<string>();
  const [directPoint,setDirectPoint]=useState<{projectId:string;point:import('./shotGraphTrace').CutPoint}>();
  const [hasOverview,reportOverview]=useState(false);
  const openLibrary=(tab:LibraryTab)=>{
    setLibraryRequest(current=>({tab,n:(current?.n??0)+1}));
    setPanelPreference(true);
    void refreshArtifacts(selectedSessionId);
  };
  useEffect(()=>{setDirectEdit(undefined);queueAsset(undefined)},[selectedSessionId,workspaceView,mode]);
  const [plannerTab, setPlannerTab] = useState<PlannerTab>('shot');
  const [plannerGeneration, setPlannerGeneration] = useState(false);
  const [plannerShot, setPlannerShot] = useState<string>();
  // The selected project's saved production plan, fetched from the server.
  const [projectPlan, setProjectPlan] = useState<PlanState>({sessionId: '', status: 'idle', production: null});
  const planRequest = useRef(0);
  // Opening a board from the plan selects that Artifacts tab.
  const [libraryRequest, setLibraryRequest] = useState<{tab: LibraryTab; n: number}>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{
    function discuss(event:Event){
      const {id,text}=(event as CustomEvent).detail;
      if(id!==selectedSessionId||!textareaRef.current||textareaRef.current.readOnly)return;
      setDraft(d=>d+(d?'\n':'')+text+' ');
      textareaRef.current.focus({preventScroll:true});
    }
    window.addEventListener('neko-scene-message',discuss);
    return()=>window.removeEventListener('neko-scene-message',discuss);
  },[selectedSessionId]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const filesAwaitingProject = useRef<File[]>([]);

  const slashMatches = useMemo(() => matchingSlashCommands(draft), [draft]);
  const showSlashCommands = !experimental && shouldShowSlashCommands(draft, chat.busy);

  function chooseMode(next: CreationMode, id = selectedSessionId) {
    if (accountChat) return;
    setMode(next);
    setLoadError('');
    try { window.localStorage.setItem('vimax.mode.' + id, next); } catch { /* private browsing */ }
  }

  useEffect(() => {
    applyTheme(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Theme still applies when persistence is unavailable.
    }
  }, [theme]);

  const refreshSessions = useCallback(async () => {
    const state = await getSessions();
    setSessions(state.sessions);
    return state;
  }, []);

  const loadPlan = useCallback(async (sessionId: string) => {
    const request = ++planRequest.current;
    setProjectPlan((current) => current.sessionId === sessionId && current.production
      ? {...current, status: 'ready', error: undefined}
      : {sessionId, status: 'loading', production: null});
    try {
      const production = await getProductionProject(sessionId);
      if (request === planRequest.current && selectedRef.current === sessionId) setProjectPlan({sessionId, status: 'ready', production});
    } catch (error) {
      if (request !== planRequest.current || selectedRef.current !== sessionId) return;
      // Keep a plan already shown; the error says the refresh failed.
      setProjectPlan((current) => ({
        sessionId,
        status: 'error',
        production: current.sessionId === sessionId ? current.production : null,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  }, []);

  const refreshArtifacts = useCallback(async (sessionId: string) => {
    if (!sessionId || selectedRef.current !== sessionId) return;
    const request = ++artifactRequest.current;
    try {
      const payload = await getArtifacts(sessionId);
      if (request === artifactRequest.current && selectedRef.current === sessionId) setArtifacts(payload);
    } catch (error) {
      if (request === artifactRequest.current && selectedRef.current === sessionId) setLoadError(String(error));
    }
  }, []);

  const selectProject = useCallback((id: string) => {
    if (selectedRef.current === id) return;
    selectedRef.current = id;
    ++artifactRequest.current;
    try { window.sessionStorage.setItem('vimax.project', id); } catch { /* storage unavailable */ }
    reportOverview(false);
    setLibraryRequest(undefined);
    queueAsset(undefined);
    setSelectedSessionId(id);
    try { setMode(!accountChat && window.localStorage.getItem('vimax.mode.' + id) === 'experimental' ? 'experimental' : 'chat'); }
    catch { setMode('chat'); }
    setDraftRatio(undefined);
    setArtifacts(EMPTY_ARTIFACTS);
    setShotAction(null);
    setChat(createChatState());
    setLoadError('');
  }, [accountChat]);

  useEffect(() => {
    if (!ratioLocked || !draftRatio || chat.busy) return;
    // Media may arrive after a draft choice, or a stopped turn may have saved it without a session event.
    setDraftRatio(undefined);
    if (draftRatio !== storedRatio) void refreshSessions().catch((error) => setLoadError(String(error)));
  }, [ratioLocked, draftRatio, storedRatio, chat.busy, refreshSessions]);

  useEffect(() => {
    // On a new browser, reopen a code-only project in the viewer that produced it.
    if (accountChat || !selectedSessionId || chat.busy || connecting || experimental ||
        !artifacts.some(f => f.path.startsWith('experimental/')) ||
        artifacts.some(f => /^(idea2video|script2video|novel2video)\//.test(f.path))) return;
    try {
      if (!window.localStorage.getItem('vimax.mode.' + selectedSessionId)) setMode('experimental');
    } catch { /* Respect the current mode when storage is unavailable. */ }
  }, [accountChat, artifacts, selectedSessionId, chat.busy, connecting, experimental]);

  useEffect(() => {
    let cancelled = false;
    void refreshSessions().then((state) => {
      if (cancelled || selectedRef.current) return;
      let saved = '';
      try { saved = window.sessionStorage.getItem('vimax.project') || ''; } catch { /* storage unavailable */ }
      selectProject(state.sessions.some((s) => s.sessionId === saved) ? saved : state.activeSessionId);
    }).catch((error) => { if (!cancelled) setLoadError(String(error)); });
    return () => { cancelled = true; };
  }, [refreshSessions, selectProject]);

  useEffect(() => {
    if (!selectedSessionId) return;
    return subscribeToEvents(selectedSessionId, (event) => {
      if (selectedRef.current !== selectedSessionId) return;
      if(event.type==='pd_review'){
        window.dispatchEvent(new CustomEvent('studio-pd-review',{detail:{id:selectedSessionId,roles:event.roles}}));return
      }
      if(event.type==='generated_media'){void refreshArtifacts(selectedSessionId);return}
      if(event.type==='render_stage'||event.type==='workspace_snapshot'){
        setRenderStage({id:selectedSessionId,value:event.stage});
        if(event.type==='render_stage'){
          window.dispatchEvent(new CustomEvent('studio-render',{detail:{id:selectedSessionId,stage:event.stage}}));
          if(!event.stage)void refreshArtifacts(selectedSessionId);
          return;
        }
      }
      if (event.type === 'shot_action' || event.type === 'workspace_snapshot') {
        if (event.live?.mode) setMode(event.live.mode);
        setShotAction(event.shotAction ?? null);
        if (!event.shotAction) void refreshArtifacts(selectedSessionId);
        if (event.type === 'shot_action') return;
      }
      if (event.type === 'sessions_changed') {
        setSessions(event.sessions || []);
        if (event.deletedSessionId === selectedSessionId) selectProject(event.activeSessionId || '');
        return;
      }
      if (event.type === 'session' && event.session?.active_session_id && event.session.active_session_id !== selectedSessionId) {
        selectProject(event.session.active_session_id);
        return;
      }
      if (event.type === 'session' || event.type === 'done') void refreshArtifacts(selectedSessionId);
      setChat((state) => applyAgentEvent(state, event));
    }, () => undefined);
  }, [refreshArtifacts, selectProject, selectedSessionId]);

  useEffect(() => {
    if (!selectedSessionId) return;
    void refreshArtifacts(selectedSessionId);
    if (!chat.busy) return;
    const timer = window.setInterval(() => void refreshArtifacts(selectedSessionId), 2_000);
    return () => window.clearInterval(timer);
  }, [refreshArtifacts, chat.busy, selectedSessionId, workspaceView]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = '0px';
    textarea.style.height = `${Math.min(168, Math.max(28, textarea.scrollHeight))}px`;
  }, [draft]);

  useEffect(() => {
    if (selectedSessionId) void loadPlan(selectedSessionId);
    else {
      ++planRequest.current;
      setProjectPlan({sessionId: '', status: 'idle', production: null});
    }
  }, [loadPlan, selectedSessionId]);

  useEffect(() => {
    setWorkspaceUploads([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [selectedSessionId]);

  function openSession(sessionId: string) {
    // Selecting the current project is still navigation out of Settings.
    focusProvider(undefined);
    setWorkspaceView('workspace');
    selectProject(sessionId);
    setMobileSidebarOpen(false);
  }

  function openNewProjectDialog() {
    pendingPrompt.current=false;
    setSeed({videoType:"",workflowFrom:""});
    setNewProjectName('');
    setNewProjectError('');
    setNewProjectOpen(true);
  }

  async function newProject() {
    const projectName = newProjectName.trim();
    if (!projectName || !seed.videoType.trim() || creatingProject) return;
    setCreatingProject(true);
    setNewProjectError('');
    setLoadError('');
    setMobileSidebarOpen(false);
    try {
      const {sessionId,workflowWarning} = await startAgent({newSession: true, projectName, mode,...seed});
      if(workflowWarning)setLoadError("프로젝트는 생성됐지만 작업 순서를 저장하지 못했어. / Project created without workflow.");
      selectProject(sessionId);
      chooseMode(mode, sessionId);
      setWorkspaceView('workspace');
      setNewProjectOpen(false);
      await refreshSessions().catch(error=>setLoadError(String(error)));
      if(pendingPrompt.current){
        pendingPrompt.current=false;
        await submit().catch(error=>setLoadError(String(error)));
      }
      setNewProjectName('');
      const files = filesAwaitingProject.current;
      filesAwaitingProject.current = [];
      if (files.length) await uploadFiles(files, sessionId);
      textareaRef.current?.focus();
    } catch (error) {
      setNewProjectError(error instanceof Error ? error.message : String(error));
    } finally {
      setCreatingProject(false);
    }
  }

  async function submit() {
    const text = draft.trim();
    if (!text || (chat.busy && !chat.turnId) || uploadingFiles || submitting.current) return;
    // A turn already running keeps the models it started with.
    if (!chat.busy && requestModels.blocked(requestRoles)) return;
    const modelSelections = chat.busy ? undefined : requestModels.selections(requestRoles);
    if(!selectedRef.current){openNewProjectDialog();pendingPrompt.current=true;return}
    submitting.current = true;
    setConnecting(true);
    const before = selectedRef.current;
    let target = before;
    setLoadError('');
    try {
      const {sessionId} = chat.busy ? {sessionId: before} : await startAgent({sessionId:before,mode});
      if (selectedRef.current !== before) return;
      target = sessionId;
      const outbound = composeAgentPrompt(text, workspaceUploads.map((file) => file.path));
      await sendMessage(sessionId, outbound, text, chat.busy ? chat.turnId : undefined, chat.busy || ratioLocked ? undefined : draftRatio, mode, modelSelections);
      if (modelSelections) requestModels.clear();
      if (selectedRef.current === target) {
        setDraft((current) => current.trim() === text ? '' : current);
        setWorkspaceUploads([]);
      }
    } catch (error) {
      if (selectedRef.current === target) setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      submitting.current = false;
      setConnecting(false);
    }
  }

  async function uploadFiles(files: File[], sessionId = selectedSessionId) {
    if (!files?.length) return;
    if (!sessionId) {
      filesAwaitingProject.current = files;
      openNewProjectDialog();
      return;
    }
    setUploadingFiles(true);
    setLoadError('');
    let uploadedAny = false;
    try {
      for (const file of Array.from(files)) {
        const result = await uploadWorkspaceFile(sessionId, file);
        uploadedAny = true;
        if (selectedRef.current !== sessionId) break;
        setWorkspaceUploads((current) => [
          ...current.filter((item) => item.path !== result.file.path),
          result.file,
        ]);
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (uploadedAny) await refreshArtifacts(sessionId);
      setUploadingFiles(false);
      textareaRef.current?.focus();
    }
  }

  /** Registers a production as its own project, then shows it. The caller shows failures; the planner stays open. */
  async function createProjectFromProduction(production: Production) {
    const {sessionId} = await createProductionProject(production);
    if (typeof sessionId !== 'string' || !sessionId) throw new Error(t('production.createNoSession'));
    setPlannerOpen(false);
    setPlannerShot(undefined);
    setWorkspaceView('workspace');
    selectProject(sessionId);
    // Show the reviewed plan at once; the GET started by selection confirms it.
    setProjectPlan((current) => current.sessionId === sessionId && current.production ? current : {sessionId, status: 'loading', production});
    setSidebarOpen(true);
    setMobileSidebarOpen(false);
    try {
      await refreshSessions();
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    }
  }

  /** Persists shot edits of the selected project's plan. */
  async function saveProjectProduction(sessionId: string, production: Production) {
    await updateProductionProject(sessionId, production);
    if (selectedRef.current !== sessionId) return;
    // A refresh still in flight would bring back the plan before this save.
    ++planRequest.current;
    if (selectedRef.current === sessionId) setProjectPlan({sessionId, status: 'ready', production});
  }

  function openPlanner(tab: PlannerTab, shotId?: string, generation = false, provider?: 'magi' | 'seedance') {
    setShotTarget(provider);
    setPlannerTab(tab);
    setPlannerShot(shotId);
    setPlannerGeneration(generation);
    setPlannerOpen(true);
  }

  async function stop() {
    try { await stopAgent(selectedSessionId, chat.turnId); }
    catch (error) { setLoadError(String(error)); }
  }

  async function confirmDelete() {
    if (!pendingDelete || deleting) return;
    const sessionId = pendingDelete.sessionId;
    const deletingSelected = sessionId === selectedSessionId;
    setDeleting(true);
    setLoadError('');
    try {
      const state = await deleteSession(sessionId);
      setSessions(state.sessions);
      setPendingDelete(undefined);
      if (deletingSelected) {
        selectProject(state.activeSessionId || '');
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      setDeleting(false);
    }
  }

  const contextPercent = Math.min(100, Math.round((chat.promptTokens / CONTEXT_TARGET) * 100));
  const hasConversation = accountChat ? pd.hasConversation : chat.messages.length > 0 || chat.busy;
  const plan = projectPlan.sessionId === selectedSessionId && selectedSessionId ? projectPlan : undefined;
  const selectedTitle = selectedSessionId ? sessionTitle(sessions.find((s) => s.sessionId === selectedSessionId), t) : '';
  const showPlan = !!plan && (!!plan.production || plan.status === 'error');
  const planLoading = plan?.status === 'loading' && !hasConversation;
  const overview = !!selectedSessionId && !experimental && (plan?.status==='ready'||plan?.status==='error') && !plan.production;
  useEffect(()=>{
    if(!overview||workspaceView!=='workspace')return;
    function open(event:Event){
      const {id,point}=(event as CustomEvent).detail;
      if(id===selectedSessionId&&point){setDirectPoint({projectId:id,point});setDirectEdit(id);}
    }
    window.addEventListener('neko-open-cut',open);
    return()=>window.removeEventListener('neko-open-cut',open);
  },[overview,selectedSessionId,workspaceView]);
  const directEntry=useMemo(()=>directPoint?.projectId===selectedSessionId?{point:directPoint.point}:undefined,[directPoint,selectedSessionId]);
  const projectFiles=useMemo(()=>new Map<string,File>(),[selectedSessionId,mode]);
  const brief=usePlanningBrief(overview?selectedSessionId:'',panelOpen,accountChat?pd.busy:chat.busy);
  const welcome = !hasConversation && !showPlan && !planLoading && !(overview && hasOverview);
  const splitChat = hasConversation && !directEdit;
  useLayoutEffect(() => {
    const pane = scrollRef.current;
    if (!pane || !splitChat) return;
    let follow = true;
    const sync = () => { if (follow) pane.scrollTop = pane.scrollHeight; };
    const onScroll = () => {
      follow = pane.scrollHeight - pane.scrollTop - pane.clientHeight <= 32;
    };
    sync();
    pane.addEventListener('scroll', onScroll, {passive:true});
    const observer = new ResizeObserver(sync);
    observer.observe(pane);
    if (pane.firstElementChild) observer.observe(pane.firstElementChild);
    return () => { observer.disconnect(); pane.removeEventListener('scroll', onScroll); };
  }, [selectedSessionId, splitChat, workspaceView, accountChat]);
  // A plan applied before server projects existed: offer to register it, never migrate it implicitly.
  const localProduction = useMemo(() => {
    if (!plan || plan.status !== 'ready' || plan.production) return null;
    try { return readProduction(window.localStorage, plan.sessionId); } catch { return null; }
  }, [plan, plannerOpen]);

  return (
    <AssetUse.Provider value={{
      request:assetRequest?.project===selectedSessionId?assetRequest:undefined,
      refresh:()=>void refreshArtifacts(selectedSessionId),
      done:token=>queueAsset(current=>current?.token===token?undefined:current),
      open:plan&&(plan.status==='ready'||plan.status==='error')?(file,target)=>{
        if(selectedSessionId!==selectedRef.current||!selectedSessionId)return;
        queueAsset({project:selectedSessionId,file,target,token:crypto.randomUUID()});
        if(!plan.production)setDirectEdit(selectedSessionId);
        setPanelPreference(false);
      }:undefined
    }}>
    <PdChatContext.Provider value={accountChat ? pd : null}>
    <div className={railExpanded?"app-shell rail-expanded":"app-shell"}>
      <Sidebar
        open={sidebarOpen}
        mobileOpen={mobileSidebarOpen}
        sessions={sessions}
        selectedSessionId={selectedSessionId}
        activeView={workspaceView}
        onToggle={() => {
          if(window.matchMedia('(min-width:761px)').matches && document.querySelector('.edit-monitor[data-editing=true]'))setRailExpanded(v=>!v);
          else setSidebarOpen(v=>!v);
        }}
        onMobileClose={() => setMobileSidebarOpen(false)}
        onHistory={()=>{setWorkspaceView("history");setMobileSidebarOpen(false)}}
        onNew={openNewProjectDialog}
        onSelect={(sessionId) => void openSession(sessionId)}
        onWorkspace={() => {
          setWorkspaceView('workspace');
          setMobileSidebarOpen(false);
        }}
        onChannels={()=>{setWorkspaceView('channels');setMobileSidebarOpen(false)}}
        onSettings={() => {
          focusProvider(undefined);
          setWorkspaceView('settings');
          setMobileSidebarOpen(false);
        }}
        onDelete={setPendingDelete}
      />

      <main className={`workspace-main${workspaceView === 'workspace' && welcome ? ' is-welcome' : ''}`}>
        {workspaceView === 'workspace' && <DotField mode={mode} className={'chat-dot-field' + (!welcome ? ' is-reading' : '')}/>}
        {workspaceView === 'workspace' ? (
          <div className={'workspace-utility-bar' + (accountChat ? ' is-pd' : '')}>
            <div className="workspace-utility-nav">
              <button className="icon-button mobile-only" onClick={() => setMobileSidebarOpen(true)} aria-label={t('nav.open')}>
                <Menu size={19} />
              </button>
              {!sidebarOpen && (
                <button className="icon-button desktop-only" onClick={() => setSidebarOpen(true)} aria-label={t('nav.open')}>
                  <PanelLeftOpen size={18} />
                </button>
              )}
            </div>
            {accountChat ? (
              <div className="pd-project-title">
                <strong title={selectedTitle}>{selectedTitle || t('session.newVideo')}</strong>
                <span>AI PD</span>
              </div>
            ) : <div className="creation-mode" role="radiogroup" aria-label={t('mode.label')}>
              <label>
                <input type="radio" name="creation-mode" value="chat" checked={!experimental}
                  disabled={chat.busy || connecting || !!shotAction} onChange={() => chooseMode('chat')}/>
                <span>{t('mode.chat')}</span>
              </label>
              <label>
                <input type="radio" name="creation-mode" value="experimental" checked={experimental}
                  disabled={chat.busy || connecting || !!shotAction} onChange={() => chooseMode('experimental')}/>
                <span>{t('mode.code')}</span>
              </label>
              <label className="mode-preview" title={t('mode.reserved')}>
                <input type="radio" name="creation-mode" value="reserved" disabled/>
                <span><Lock size={11} aria-hidden="true"/>{t('mode.experimental')}</span>
                <span className="visually-hidden">{t('mode.reserved')}</span>
              </label>
            </div>}
            <div className="workspace-utility-actions">
              {selectedSessionId&&!planLoading&&!plan?.production&&<button type="button" className="planner-toggle" onClick={()=>setDirectEdit(selectedSessionId)} aria-label={t('production.videoEdit')} title={t('production.videoEdit')}>
                <Film size={16} aria-hidden="true" /><span>{t('production.videoEdit')}</span>
              </button>}
              <button type="button" className="planner-toggle" onClick={() => openPlanner('shot')} aria-haspopup="dialog" aria-label={t('planner.open')} title={t('planner.openHint')}>
                <Clapperboard size={16} aria-hidden="true" /><span>{t('planner.open')}</span>
              </button>
              <button className="library-toggle" onClick={() => setPanelPreference(!panelOpen)} aria-label={t('artifacts.title')} title={t('artifacts.title')} aria-expanded={panelOpen} aria-controls="storyboard-panel">
                <PanelRight size={16} /><span>{t('artifacts.title')}</span>
              </button>
            </div>
          </div>
        ) : (
          <header className="workspace-header">
            <div className="workspace-title-row">
              <button className="icon-button mobile-only" onClick={() => setMobileSidebarOpen(true)} aria-label={t('nav.open')}>
                <Menu size={19} />
              </button>
              {!sidebarOpen && (
                <button className="icon-button desktop-only" onClick={() => setSidebarOpen(true)} aria-label={t('nav.open')}>
                  <PanelLeftOpen size={18} />
                </button>
              )}
              <div className="workspace-title-copy">
                <strong>{workspaceView==='history'?historyTitle:workspaceView==='channels'?socialTitle:t('settings.title')}</strong>

              </div>
            </div>
          </header>
        )}

        {workspaceView === 'workspace' ? (
          <div className={splitChat ? 'conversation split-chat' : 'conversation'}>
            <div className="conversation-review">
            {selectedSessionId&&!experimental&&!directEdit&&!welcome&&<ProductionProgress key={'progress:'+selectedSessionId} id={selectedSessionId}/>}
            {overview&&!directEdit&&<ManualEditor key={'overview:'+selectedSessionId} id={selectedSessionId} title={selectedTitle}
              files={artifacts} sessionFiles={projectFiles} active reviewOnly startAt={0} onPosition={()=>{}}
              overview={{brief,projectId:selectedSessionId,open:openLibrary,report:reportOverview}} onOpenEditor={()=>setDirectEdit(selectedSessionId)}
              refresh={()=>void refreshArtifacts(selectedSessionId)}/>}
            {directEdit&&directEdit===selectedSessionId&&!plan?.production&&<ManualEditor key={directEdit} id={directEdit} title={selectedTitle} files={artifacts} sessionFiles={projectFiles} active startAt={0} entry={directEntry} onPosition={()=>{}} onClose={()=>{setDirectPoint(undefined);setDirectEdit(undefined)}} refresh={()=>void refreshArtifacts(directEdit)}/>}
            {showPlan && plan && (
              <ProjectPlan
                key={'plan:'+plan.sessionId}
                state={plan} files={artifacts} stage={renderStage?.id===plan.sessionId?renderStage.value??undefined:undefined}
                refresh={()=>void refreshArtifacts(plan.sessionId)}
                title={selectedTitle}
                plannerOpen={plannerOpen}
                onRetry={() => void loadPlan(plan.sessionId)}
                onEditShot={(shotId) => openPlanner('shot', shotId)}
                onOpenNavigation={() => setMobileSidebarOpen(true)}
                onOpenBoard={openLibrary}
                onBoardBuilt={() => void refreshArtifacts(plan.sessionId)}
              />
            )}
            {localProduction && (
              <div className="local-plan-notice">
                <RegisterProduction production={localProduction} showTitle onRegister={createProjectFromProduction} />
              </div>
            )}
            </div>
            {welcome ? (
              <EmptyState experimental={experimental} onPlan={(tab) => openPlanner(tab)}/>
            ) : planLoading ? (
              <p className="project-plan-loading" role="status">{t('projectPlan.loading')}</p>
            ) : hasConversation && (
              <div className="conversation-history" ref={scrollRef} role="region" aria-label={document.documentElement.lang.startsWith('ko') ? '대화 내역' : 'Chat history'} tabIndex={0}>
              <div className={'message-stream' + (showPlan ? ' follows-plan' : '')}>
                {accountChat ? <PdChatStream chat={pd}/> : <>
                  {chat.messages.map((message) => <MessageRow key={message.id} message={message} />)}
                  {chat.busy && <ThinkingRow messages={chat.messages} />}
                </>}
              </div>
              </div>
            )}
          </div>
        ) : (
          workspaceView==='channels'?<ChannelSection initial={selectedSessionId||''} projects={sessions.map(s=>({id:s.sessionId,title:sessionTitle(s,t)}))}/>:
          workspaceView==='history'?<WorkHistory initial={selectedSessionId||''} open={openSession} reuse={s=>{openNewProjectDialog();setSeed(s)}}/>:
          <SettingsView projectId={selectedSessionId} projectTitle={selectedTitle} providerFocus={providerFocus} theme={theme} onTheme={setTheme} />
        )}

        {workspaceView === 'workspace' && <div className="composer-zone">
          {loadError && (
            <div className="inline-error" role="alert">
              <span>{loadError}</span>
              <button onClick={() => setLoadError('')} aria-label={t('error.dismiss')}><X size={15} /></button>
            </div>
          )}
          {showSlashCommands && <SlashCommandMenu matches={slashMatches} contextPercent={contextPercent} onSelect={(command) => {
            setDraft(command);
            textareaRef.current?.focus();
          }} />}
          {accountChat ? <PdChatComposer chat={pd}/> :
          <div className={`composer ${chat.busy ? 'is-busy' : ''}`}>
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                if (showSlashCommands && event.key === 'Tab' && slashMatches[0]) {
                  event.preventDefault();
                  setDraft(slashMatches[0].name);
                  return;
                }
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void submit();
                }
              }}
              placeholder={t(chat.busy ? 'composer.placeholderBusy' : experimental ? 'composer.placeholderCode' : 'composer.placeholder')}
              aria-label={t('composer.label')}
              rows={1}
            />
            {!chat.busy && <RequestModelNotes models={requestModels} roles={requestRoles} busy={connecting}/>}
            {(workspaceUploads.length > 0 || uploadingFiles) && (
              <div className="composer-attachments" aria-live="polite">
                {workspaceUploads.map((file) => (
                  <span className="composer-attachment" key={file.path} title={file.path}>
                    <FileText size={13} />
                    <span>{file.name}</span>
                    <button
                      type="button"
                      onClick={() => setWorkspaceUploads((current) => current.filter((item) => item.path !== file.path))}
                      aria-label={t('composer.removeAttachment', {name: file.name})}
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
                {uploadingFiles && <span className="composer-uploading">{t('composer.uploading')}</span>}
              </div>
            )}
            <div className="composer-controls">
              <input
                ref={fileInputRef}
                className="composer-file-input"
                type="file"
                multiple
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files || []);
                  event.currentTarget.value = '';
                  void uploadFiles(files);
                }}
                tabIndex={-1}
              />
              <button
                type="button"
                className="composer-add"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingFiles}
                aria-label={t('composer.upload')}
                aria-busy={uploadingFiles}
                title={t('composer.upload')}
              >
                <Plus size={20} />
              </button>
              <ComposerModels onShot={provider=>openPlanner('shot',undefined,true,provider)} models={requestModels} roles={requestRoles} onSettings={openConnections} key={mode} busy={chat.busy || connecting} ratio={draftRatio ?? storedRatio} ratioLocked={ratioLocked}
                onRatio={setDraftRatio} onNewProject={openNewProjectDialog} />
              {!experimental && <ComposerSkills busy={chat.busy}/>}
              <div className="composer-spacer" />
              {chat.busy && (
                <button className="send-button stop" onClick={() => void stop()} aria-label={t('composer.stop')} title={t('composer.stop')}><Pause size={17} /></button>
              )}
              {(!chat.busy || draft.trim()) && (
                <button className="send-button" onClick={() => void submit()} disabled={!draft.trim() || uploadingFiles || (chat.busy ? !chat.turnId : requestModels.blocked(requestRoles))} aria-label={t(chat.busy ? 'composer.steer' : 'composer.send')} title={t(chat.busy ? 'composer.steer' : 'composer.send')}><ArrowUp size={19} /></button>
              )}
            </div>
          </div>}
        </div>}
      </main>

      <ShotActions.Provider value={{experimental, busy: chat.busy || !!shotAction, run: async (shot, action, details) => {
        await runShotAction(selectedSessionId, shot, action, details);
        await refreshArtifacts(selectedSessionId);
      }}}><ProjectArtifactsPanel brief={brief} projectId={selectedSessionId}
        key={selectedSessionId + ':' + mode}
        experimental={experimental}
        open={panelOpen && workspaceView === 'workspace'}
        artifacts={artifacts}
        generating={shotAction && shotAction.action !== 'edit' ? [...chat.generating, shotAction.shot + (shotAction.action === 'image' ? '/first_frame.png' : '/video.mp4')] : chat.generating}
        onClose={() => setPanelPreference(false)}
        request={libraryRequest}
        production={plan?.production}
        onEditPlanShot={plan?.production ? (shotId, generation) => openPlanner('shot', shotId, generation) : undefined}
      /></ShotActions.Provider>
      {plannerOpen && (
        <ShotPlanner
          key={selectedSessionId}
          projectId={selectedSessionId}
          initialTarget={shotTarget} initialTab={plannerTab}
          initialShotId={plannerShot}
          initialGeneration={plannerGeneration}
          projectName={selectedSessionId ? selectedTitle : undefined}
          serverProduction={plan?.production}
          onSaveProduction={(production) => saveProjectProduction(selectedSessionId, production)}
          onCreateProject={createProjectFromProduction}
          onClose={() => { setPlannerOpen(false); setPlannerShot(undefined); }}
        />
      )}
      <DeleteProjectDialog
        session={pendingDelete}
        deleting={deleting}
        onCancel={() => !deleting && setPendingDelete(undefined)}
        onConfirm={() => void confirmDelete()}
      />
      <NewProjectDialog seed={seed} change={setSeed}
        open={newProjectOpen}
        name={newProjectName}
        error={newProjectError}
        creating={creatingProject}
        onNameChange={(value) => {
          setNewProjectName(value);
          setNewProjectError('');
        }}
        onCancel={() => {
          if (creatingProject) return;
          filesAwaitingProject.current = [];
          setNewProjectOpen(false);
          setNewProjectError('');
        }}
        onConfirm={() => void newProject()}
      />
    </div>
    </PdChatContext.Provider>
    </AssetUse.Provider>
  );
}

function Sidebar({open, mobileOpen, sessions, selectedSessionId, activeView, onToggle, onMobileClose, onNew, onHistory, onSelect, onWorkspace, onChannels, onSettings, onDelete}: {
  open: boolean;
  mobileOpen: boolean;
  sessions: SessionSummary[];
  selectedSessionId: string;
  activeView: WorkspaceView;
  onToggle: () => void;
  onMobileClose: () => void;
  onHistory: () => void;
  onNew: () => void;
  onSelect: (sessionId: string) => void;
  onWorkspace: () => void;
  onChannels: () => void;
  onSettings: () => void;
  onDelete: (session: SessionSummary) => void;
}) {
  const {t,locale} = useI18n();
  const channelsTitle = locale==='ko'?'소셜 채널':'Social channels';
  return (
    <>
      {mobileOpen && <button className="sidebar-scrim" onClick={onMobileClose} aria-label={t('nav.close')} />}
      <ResizablePanel side="navigation" className={`sidebar ${open ? 'is-open' : 'is-collapsed'} ${mobileOpen ? 'is-mobile-open' : ''}`}>
        <div className="sidebar-brand">
          <span className="brand-lockup"><NekoMark size={22} className="brand-mark" /><Wordmark /></span>
          <button className="icon-button sidebar-collapse desktop-only" onClick={onToggle} aria-label={t('nav.toggle')} title={t('nav.toggle')}>
            <PanelLeftClose size={17} /><PanelLeftOpen className="rail-open" size={17}/>
          </button>
          <button className="icon-button mobile-only" onClick={onMobileClose} aria-label={t('nav.close')}><X size={18} /></button>
        </div>
        <nav className="primary-nav" aria-label={t('nav.primary')}>
          <button onClick={onNew} title={t('nav.newProject')} aria-label={t('nav.newProject')}><FolderPlus size={17} /><span>{t('nav.newProject')}</span></button>
          <button className={activeView === 'workspace' ? 'is-active' : ''} aria-current={activeView === 'workspace' ? 'page' : undefined} onClick={onWorkspace} title={t('nav.workspace')} aria-label={t('nav.workspace')}><Folder size={17} /><span>{t('nav.workspace')}</span></button>
          <button className={activeView==='history'?'is-active':''} aria-current={activeView==='history'?'page':undefined} onClick={onHistory} title={locale==='ko'?'작업 히스토리':'Work history'} aria-label={locale==='ko'?'작업 히스토리':'Work history'}><History size={17}/><span>{locale==='ko'?'작업 히스토리':'Work history'}</span></button>
          <button className={activeView==='channels'?'is-active':''} aria-current={activeView==='channels'?'page':undefined} onClick={onChannels} title={channelsTitle} aria-label={channelsTitle}><Link2 size={17} /><span>{channelsTitle}</span></button>
          <button className={activeView === 'settings' ? 'is-active' : ''} aria-current={activeView === 'settings' ? 'page' : undefined} onClick={onSettings} title={t('nav.settings')} aria-label={t('nav.settings')}><Settings size={17} /><span>{t('nav.settings')}</span></button>
        </nav>
        <div className="session-section">
          <div className="section-label"><span>{t('nav.projects')}</span></div>
          <div className="session-list">
            {sessions.map((session) => (
              <div
                key={session.sessionId}
                className={`session-item ${session.sessionId === selectedSessionId ? 'is-selected' : ''}`}
              >
                <button className="session-open" onClick={() => onSelect(session.sessionId)}>
                  <span className="session-copy">
                    <strong>{sessionTitle(session, t)}</strong>
                    <small>{relativeTime(session.updatedAt, t)} · {stageLabel(session.stage, t)}</small>
                  </span>
                </button>
                <button className="session-delete" onClick={() => onDelete(session)} aria-label={t('project.deleteNamed', {name: sessionTitle(session, t)})} title={t('project.delete')}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {sessions.length === 0 && <span className="empty-list">{t('nav.noProjects')}</span>}
          </div>
        </div>
        {/* One account slot: the signed-in chip, or the guest sign-in entry on a local Studio. */}
        {isAccountMode() ? <SidebarAccount onSettings={onSettings}/> : <div className="primary-nav sidebar-account"><AccountEntry /></div>}
      </ResizablePanel>
    </>
  );
}

function EmptyState({experimental, onPlan}: {experimental: boolean; onPlan: (tab: PlannerTab) => void}) {
  const {t} = useI18n();
  return (
    <section className="empty-state">
      <NekoMark className="empty-state-logo" size={58} label={t('brand.name')} />
      <Wordmark className="empty-state-wordmark" />
      <h1>{t(experimental ? 'welcome.animate' : 'welcome.create')}</h1>
      <div className="empty-state-planners">
        <button type="button" className="empty-state-planner" onClick={() => onPlan('production')} aria-haspopup="dialog">
          <Film size={16} aria-hidden="true" />
          <span><strong>{t('production.open')}</strong><small>{t('production.openHint')}</small></span>
        </button>
        <button type="button" className="empty-state-planner" onClick={() => onPlan('shot')} aria-haspopup="dialog">
          <Clapperboard size={16} aria-hidden="true" />
          <span><strong>{t('planner.open')}</strong><small>{t('planner.openHint')}</small></span>
        </button>
      </div>
    </section>
  );
}

function MessageRow({message}: {message: Message}) {
  if (message.role === 'activity') return <ActivityRow message={message} />;
  return (
    <article className={`message-row role-${message.role}`}>
      <div className="message-body">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={{a: (props) => <a {...props} target="_blank" rel="noreferrer" />}}>
          {message.text}
        </ReactMarkdown>
      </div>
    </article>
  );
}

function ActivityRow({message}: {message: Message}) {
  const {t} = useI18n();
  const stage = message.stage ? humanize(message.stage) : '';
  const detail = stage.toLowerCase() === message.text.toLowerCase() ? message.text : [stage, message.text].filter(Boolean).join(' · ');
  const toolKind = activityToolKind(message.tool);
  return (
    <div className={`activity-row status-${message.status || 'done'}`}>
      <span className={`activity-indicator tool-${toolKind}`}><ActivityToolIcon tool={message.tool} /></span>
      <div>
        <strong>{message.tool ? humanize(message.tool) : t('activity.workflow')}</strong>
        <span>{detail}</span>
      </div>
    </div>
  );
}

function ActivityToolIcon({tool}: {tool?: string}) {
  const name = (tool || '').toLowerCase();
  const props = {size: 13, strokeWidth: 1.8};
  if (name.includes('narrative_planning') || name.includes('novel_planning')) return <FilePenLine {...props} />;
  if (name === 'render_code') return <Terminal {...props} />;
  if (['generate_script', 'design_characters', 'generate_storyboard'].includes(name)) return <FilePenLine {...props} />;
  if (name.includes('render_video')) return <Film {...props} />;
  if (name === 'view_image' || name.includes('image')) return <ImageIcon {...props} />;
  if (name === 'read_json' || name === 'write_json') return <Braces {...props} />;
  if (name === 'read_file' || name === 'write_file') return <FileText {...props} />;
  if (name === 'list_files' || name === 'glob_files') return <Folder {...props} />;
  if (name === 'search_text') return <Search {...props} />;
  if (name.startsWith('memory_')) return <Brain {...props} />;
  if (name.startsWith('todo_')) return <ListChecks {...props} />;
  if (name === 'run_shell' || name === 'bash') return <Terminal {...props} />;
  if (name === 'sleep') return <Clock3 {...props} />;
  return <Wrench {...props} />;
}

function activityToolKind(tool?: string) {
  const name = (tool || '').toLowerCase();
  if (name.includes('narrative_planning') || name.includes('novel_planning')) return 'planning';
  if (name.includes('render_video')) return 'render';
  if (name === 'view_image' || name.includes('image')) return 'image';
  if (name.startsWith('memory_')) return 'memory';
  if (name.startsWith('todo_')) return 'todo';
  if (name === 'run_shell' || name === 'bash') return 'shell';
  if (name === 'sleep') return 'time';
  return 'file';
}

function ThinkingRow({messages}: {messages: Message[]}) {
  const {t} = useI18n();
  const running = [...messages].reverse().find((message) => message.role === 'activity' && message.status === 'running');
  return (
    <div className="thinking-row">
      <span className="thinking-mark"><i /><i /><i /></span>
      <span>{running ? `${running.tool ? humanize(running.tool) : t('brand.name')} · ${running.text}` : t('activity.thinking')}</span>
    </div>
  );
}

const SLASH_DESCRIPTIONS: Record<string, MessageKey> = {'/compact': 'slash.compact'};

function SlashCommandMenu({matches, contextPercent, onSelect}: {matches: SlashCommandMatch[]; contextPercent: number; onSelect: (command: string) => void}) {
  const {t} = useI18n();
  return (
    <div className="slash-command-menu" role="listbox" aria-label={t('slash.label')}>
      {matches.length > 0 ? matches.map((command) => (
        <button key={command.name} role="option" aria-selected="false" onMouseDown={(event) => event.preventDefault()} onClick={() => onSelect(command.name)}>
          <code><span><b>{command.matchedPrefix}</b><span>{command.unmatchedSuffix}</span></span>{command.name === '/compact' && <em>{contextPercent}%</em>}</code>
          <small>{Object.hasOwn(SLASH_DESCRIPTIONS, command.name) ? t(SLASH_DESCRIPTIONS[command.name]) : command.description}</small>
        </button>
      )) : <span className="slash-command-empty">{t('slash.none')}</span>}
    </div>
  );
}

const CONFIG_SECTIONS: Array<{key: keyof AgentConfig['sections']; title: MessageKey; description: MessageKey}> = [
  {key: 'llm', title: 'settings.llm', description: 'settings.llm.description'},
  {key: 'image', title: 'settings.image', description: 'settings.image.description'},
  {key: 'video', title: 'settings.video', description: 'settings.video.description'},
  {key: 'embedding', title: 'settings.embedding', description: 'settings.embedding.description'},
  {key: 'reranker', title: 'settings.reranker', description: 'settings.reranker.description'},
];

// Only separately stored keys need the legacy editor. Presets are not saved connections.
const hasForm = (config: AgentConfig, key: string) => {
  if (!config.connections) return true;
  if (!config.sections[key as keyof AgentConfig['sections']]?.has_api_key) return false;
  return key==='embedding'||key==='reranker'
    ? !config.searchDefaults?.[key] && !config.searchLocked?.[key]
    : !config.defaults?.[key as ModelKind] && !config.models[key as ModelKind].locked;
};

function SettingsView({theme, onTheme,providerFocus,projectId,projectTitle}: {projectId:string;projectTitle:string;providerFocus?:string;theme: Theme; onTheme: (theme: Theme) => void}) {
  const {t,locale} = useI18n();
  const ko=locale==='ko';
  const signedIn=location.hostname.endsWith('.localhost')||!!document.querySelector('meta[name=neko-account]');
  const local=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  const [config, setConfig] = useState<AgentConfig>();
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    let cancelled = false;
    void getAgentConfig()
      .then((payload) => !cancelled && setConfig(payload))
      .catch((error) => !cancelled && setStatus(error instanceof Error ? error.message : String(error)))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, []);

  useEffect(()=>{
    if(loading||!providerFocus)return;
    if(providerFocus==='youtube-terms'){
      const section=document.getElementById('youtube-terms');
      section?.focus({preventScroll:true});section?.scrollIntoView({block:'center'});return;
    }
    const id=!config?.connections?'provider-key-'+providerFocus:config.connections.some(c=>c.roles.some(role=>role===providerFocus))?'default-'+providerFocus:'connection-add';
    document.getElementById(id)?.focus({preventScroll:true});
    document.getElementById(config?.connections?'ai-connections':id)?.scrollIntoView({block:'start'});
  },[loading,providerFocus]);
  function update(section: keyof AgentConfig['sections'], field: keyof ConfigSection, value: string) {
    setStatus('');
    setSaved(false);
    setConfig((current) => current ? {
      ...current,
      sections: {
        ...current.sections,
        [section]: {...current.sections[section], [field]: value},
      },
    } : current);
  }

  async function save() {
    if (!config || saving) return;
    setSaving(true);
    setStatus('');
    setSaved(false);
    try {
      const {sections, motion} = config;
      // Only forms on screen are saved. A role with a default belongs to its connection.
      setConfig(await saveAgentConfig({motion: config.connections ? undefined : motion, sections: Object.fromEntries(Object.entries(sections).filter(([key]) => hasForm(config, key)))}));
      setSaved(true);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  const byok=signedIn&&<p className="settings-byok">{ko?'AI 감독은 계정에 저장한 LLM 키를 사용하며 제공사가 요금을 청구합니다. 크레딧으로 자동 전환되지 않아요. 샷 생성에는 전용 키와 별도 승인이 필요합니다.':'AI Director uses your own key. Your provider bills usage; there is no Studio credit fallback. Shot generation needs separate keys and explicit approval.'}</p>;
  const editor=(definition:typeof CONFIG_SECTIONS[number])=>config&&<ConfigSectionEditor key={definition.key} definition={definition} value={config.sections[definition.key]}
    onChange={(field, value) => update(definition.key, field, value)}/>;
  const connected=!!config?.connections;
  const older=config?CONFIG_SECTIONS.filter(({key})=>hasForm(config,key)):[];
  return (
    <section className="settings-view">
      {config?.connections&&<div id="ai-connections"><ConnectionSettings config={config} note={byok}
        onConfig={next=>setConfig(current=>current?{...next,
          // Unsaved edits in the forms below stay.
          sections:Object.fromEntries(Object.entries(next.sections).map(([key,value])=>[key,hasForm(current,key)?current.sections[key as keyof AgentConfig['sections']]:value])) as AgentConfig['sections']}:next)}/></div>}
      <div className="settings-sections">
        <AccountSettings/>
        <YouTubeSettings/>
        <GeneralSettings theme={theme} onTheme={onTheme} />
        {signedIn&&<SkillSettings key={projectId} id={projectId} title={projectTitle} ko={ko}/>}
      </div>
      {signedIn&&<McpSettings/>}
      {loading ? <div className="settings-loading" role="status">{t('settings.loading')}</div>
        : !config ? <div className="settings-loading is-error" role="alert">{status || t('settings.unavailable')}</div>
        : (!connected || older.length>0) && (
          <details className="older-settings" open={!connected}>
            <summary><span>{connected ? (ko?'기존 개별 연결':'Legacy connections') : t('settings.providers')}</span><ChevronDown size={14} aria-hidden="true"/></summary>
            {!connected && <>{byok}<MotionKeys config={config} update={next=>{setConfig(next);setSaved(false)}}/></>}
            {older.map(editor)}
          <div className="settings-save-group">
            {saved && <span className="is-saved" role="status">{t('common.saved')}</span>}
            {status && <span className="is-error" role="alert">{status}</span>}
            <button className="settings-save studio-primary" onClick={() => void save()} disabled={saving}>
              <Save size={15} />{t(saving ? 'common.saving' : 'common.save')}
            </button>
          </div>
          </details>
        )}
        <nav className="studio-info" aria-label="Neko Studio">
          {['index','privacy','terms','data-deletion','contact'].map((slug,i)=><a key={slug} href={'/site/'+slug+'.html'} target="_blank" rel="noreferrer">{(ko?['서비스 소개','개인정보처리방침','이용약관','데이터 삭제','문의']:['About','Privacy','Terms','Data deletion','Contact'])[i]}</a>)}
        </nav>
    </section>
  );
}

function ConfigSectionEditor({definition, value, onChange}: {
  definition: {key:keyof AgentConfig['sections']; title: MessageKey; description: MessageKey};
  value: ConfigSection;
  onChange: (field: keyof ConfigSection, value: string) => void;
}) {
  const {t,locale} = useI18n();
  const ko=locale==='ko';
  const kind=definition.key;
  const presets:Record<string,[string,string]>={OpenRouter:['https://openrouter.ai/api/v1',kind==='llm'?'google/gemini-3.5-flash':kind==='image'?'openai/gpt-image-2':'google/veo-3.1-lite']};
  if(kind==='llm')presets.OpenAI=['https://api.openai.com/v1','gpt-4o'];
  else presets['Google Gemini']=['https://generativelanguage.googleapis.com/v1beta',kind==='image'?'gemini-2.5-flash-image':'veo-3.1-fast-generate-preview'];
  const selected=Object.keys(presets).find(name=>presets[name][0]===value.base_url.replace(/\/+$/,''))||'';
  return (
    <section className="config-section">
      <header><h2>{t(definition.title)}</h2><p>{t(definition.description)}</p></header>
      <div className="config-fields">
        {['llm','image','video'].includes(kind)&&<label className="config-field-wide"><span>{ko?'기존 제공처':'Legacy provider'}</span>
          <StudioSelect value={selected} onChange={e=>{
            const preset=presets[e.target.value];
            onChange('base_url',preset?.[0]||'');onChange('model',preset?.[1]||'');onChange('api_key','');
            if(kind==='llm')onChange('model_provider','openai');
          }}>
            {Object.keys(presets).map(name=><option key={name}>{name}</option>)}
            <option value="">{ko?'직접 입력 (지원 형식만)':'Custom (compatible APIs only)'}</option>
          </StudioSelect>
          <small className="legacy-endpoint-note">{ko?'주소를 바꾸면 기존 키는 이전되지 않습니다. 새 키를 입력하고 저장하세요.':'Changing the address requires a new API key.'}</small>
        </label>}
        {value.model_provider !== undefined && (
          <label><span>{t('config.provider')}</span><input value={value.model_provider} onChange={(event) => onChange('model_provider', event.target.value)} /></label>
        )}
        <label><span>{t('config.model')}</span><input value={value.model} onChange={(event) => onChange('model', event.target.value)} /></label>
        <label className="config-field-wide"><span>{t('config.baseUrl')}</span><input value={value.base_url} onChange={(event) => {onChange('base_url', event.target.value);onChange('api_key','')}} inputMode="url" /></label>
        <label className="config-field-wide">
          <span>{t('config.apiKey')} <i className={value.has_api_key ? 'is-configured' : ''}>{t(value.has_api_key ? 'config.configured' : 'config.notConfigured')}</i></span>
          {(location.hostname.endsWith('.localhost')||!!document.querySelector('meta[name=neko-account]'))&&value.has_api_key&&<button type="button" onClick={()=>{onChange('api_key','');onChange('remove_key',value.remove_key==='yes'?'':'yes')}}>{value.remove_key==='yes'?(ko?'키 삭제 취소':'Undo removal'):(ko?'저장 시 키 삭제':'Remove key on save')}</button>}
          <input id={'provider-key-'+kind} type="password" disabled={value.remove_key==='yes'} value={value.api_key} onChange={(event) => onChange('api_key', event.target.value)} placeholder={t(value.has_api_key ? 'config.keepKey' : 'config.enterKey')} autoComplete="off" />
        </label>
      </div>
    </section>
  );
}

function DeleteProjectDialog({session, deleting, onCancel, onConfirm}: {
  session?: SessionSummary;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const {t} = useI18n();
  useEffect(() => {
    if (!session) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deleting) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleting, onCancel, session]);

  if (!session) return null;
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onCancel()}>
      <section className="delete-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-project-title">
        <span className="dialog-icon"><Trash2 size={18} /></span>
        <div className="dialog-copy">
          <h2 id="delete-project-title">{t('dialog.delete.title')}</h2>
          <p>{withName(t('dialog.delete.body'), <strong>{sessionTitle(session, t)}</strong>)}</p>
        </div>
        <div className="dialog-actions">
          <button onClick={onCancel} disabled={deleting} autoFocus>{t('common.cancel')}</button>
          <button className="danger" onClick={() => onConfirm()} disabled={deleting}>{t(deleting ? 'common.deleting' : 'common.delete')}</button>
        </div>
      </section>
    </div>
  );
}

function NewProjectDialog({seed,change,open, name, error, creating, onNameChange, onCancel, onConfirm}: {
  seed:Seed;change:(s:Seed)=>void;
  open: boolean;
  name: string;
  error: string;
  creating: boolean;
  onNameChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const {t} = useI18n();
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !creating) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [creating, onCancel, open]);

  if (!open) return null;
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onCancel()}>
      <form className="project-dialog" role="dialog" aria-modal="true" aria-labelledby="new-project-title" onSubmit={(event) => {
        event.preventDefault();
        onConfirm();
      }}>
        <span className="dialog-icon is-create"><FolderPlus size={18} /></span>
        <div className="dialog-copy">
          <h2 id="new-project-title">{t('dialog.new.title')}</h2>
          <p>{t('dialog.new.body')}</p>
        </div>
        <label className="project-name-field">
          <span>{t('dialog.new.name')}</span>
          <input
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
            placeholder={t('session.untitled')}
            maxLength={64}
            autoFocus
            disabled={creating}
          />
          {error && <small role="alert">{error}</small>}
        </label>
        <WorkflowFields seed={seed} change={change} disabled={creating}/>
        <div className="dialog-actions">
          <button type="button" onClick={onCancel} disabled={creating}>{t('common.cancel')}</button>
          <button type="submit" className="primary" disabled={creating || !name.trim() || !seed.videoType.trim()}>{t(creating ? 'common.creating' : 'common.create')}</button>
        </div>
      </form>
    </div>
  );
}

/** Places a React node where `{name}` sits so each language keeps its own word order. */
function withName(template: string, name: ReactNode) {
  const [before, after = ''] = template.split('{name}');
  return <>{before}{name}{after}</>;
}

function sessionTitle(session: SessionSummary | undefined, t: Translate) {
  if (!session) return t('session.newVideo');
  if (session.projectName) return session.projectName;
  const source = session.idea || (session.summary === 'Experimental' ? t('mode.code') : session.summary);
  if (source) return source.length > 38 ? `${source.slice(0, 38).trim()}…` : source;
  return session.sessionId.replace(/^\d{8}-\d{6}-?/, '') || t('session.untitled');
}

const STAGE_KEYS: Record<string, MessageKey> = {
  created: 'stage.created',
  narrative_planning: 'stage.narrative_planning',
  narrative_planned: 'stage.narrative_planned',
  novel_planning: 'stage.novel_planning',
  novel_planned: 'stage.novel_planned',
  rendering: 'stage.rendering',
  rendered: 'stage.rendered',
  error: 'stage.error',
};

function stageLabel(stage: string, t: Translate) {
  if (!stage) return t('stage.created');
  return Object.hasOwn(STAGE_KEYS, stage) ? t(STAGE_KEYS[stage]) : humanize(stage);
}

function relativeTime(value: string, t: Translate) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return t('time.recently');
  const delta = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 1) return t('time.now');
  if (minutes < 60) return t('time.minutes', {n: minutes});
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('time.hours', {n: hours});
  return t('time.days', {n: Math.floor(hours / 24)});
}


function MotionKeys({config,update}:{config:AgentConfig;update:(value:AgentConfig)=>void}){
  const ko=useI18n().locale==='ko';
  const motion=config.motion;
  return <section className="config-section">
    <header><h2>{ko?'샷 영상 생성':'Shot generation'}</h2><p>{ko?'영상 생성에 사용할 개인 API 키를 등록하세요.':'Use your own API keys for video generation.'}</p></header>
    {!motion?<small>{ko?'영상 생성 서버 업데이트가 필요해요.':'Update the Studio server to enable generation.'}</small>:
    <div className="config-fields">{(['seedance','magi'] as const).map(provider=>{
      const entry=motion[provider];
      function edit(key:string,remove=false){update({...config,motion:{...motion!,[provider]:{...entry,key,remove}}})}
      return <label key={provider}><span>{shotModel(provider,motion.seedance.endpoint?.trim()).name} · {provider==='magi'?'Sand AI':'BytePlus'}</span>
        <input type="password" autoComplete="new-password" value={entry.key??''} disabled={entry.remove}
          placeholder={entry.configured?(ko?'연결 키 저장됨':'Key saved'):'API key'} onChange={e=>edit(e.target.value)}/>
        {entry.configured&&<button type="button" onClick={()=>edit('',!entry.remove)}>{entry.remove?(ko?'삭제 취소':'Undo removal'):(ko?'저장 시 키 삭제':'Remove on save')}</button>}
      </label>
    })}
    <label><span>BytePlus · Inference Endpoint ID</span>
      <input placeholder="ep-…" value={motion.seedance.endpoint??''} onChange={e=>update({...config,motion:{...motion,seedance:{...motion.seedance,endpoint:e.target.value}}})}/>
      <small>{ko?'비워 두면 Seedance 2.5를 사용합니다. 입력하면 그 엔드포인트의 모델로 4~15초 샷을 만듭니다.':'Leave blank to use Seedance 2.5. An endpoint runs its own model, for shots of 4–15 seconds.'}</small>
    </label></div>}
  </section>
}
