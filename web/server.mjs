import {cutReceipts} from './publishing/cut-receipt.mjs';
import {createPlanningSearch,gatherPlanning,planningIntent,planningGuidance} from './planning-research.mjs';
import {historyStream} from './history-stream.mjs';
import {catalog as workflowCatalog,history,profile,classify,prepare,initialize} from './work-history.mjs';
import {createReadStream, existsSync} from 'node:fs';
import {mkdir, open, readFile, rename, writeFile} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {checkRouterKey,openRouterCatalog,unlockAccount,fundingPlan} from './config-store.mjs';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {execFile, spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {turnModels, readAgentConfig, readKnowledgeEndpoints, readLlmEndpoint, saveAgentConfig} from './config-store.mjs';
import {createEmbedder, createKnowledge, createReranker, KNOWLEDGE_MAX_BYTES, KNOWLEDGE_TYPES} from './knowledge.mjs';
import {persistentQuota} from './publishing/uploadQuota.mjs';
import {createPublishingRoute} from './publishing/index.mjs';
import {createTrendSearch,createReleaseSearch} from './trends.mjs';
import {createLocalStores} from './local-stores.mjs';
import {createWorkerStores} from './worker-stores.mjs';
import {createDirectorRoute} from './director.mjs';
import {catalog,core} from './production-skills.mjs';
import {createPdChat} from './pd-chat.mjs';
import {createCompactor} from './compactor.mjs';
import {createEmptyProject, createProductionProjectsRoute} from './production-projects.mjs';
import {createProductionStoryboardRoute, runStoryboard, storyboardEnv} from './production-storyboard.mjs';
import {
  appRoot,
  artifactContentType,
  deleteSession,
  readSessionArtifacts,
  nextGenerating,
  readSessionHistory,
  readSessionState,
  resolveArtifactPath,
  storeWorkspaceUpload,
  streamFile,
} from './server-lib.mjs';
import {serveBuiltAsset} from './static-assets.mjs';

import {createShotReferences} from './shot-references.mjs';
import {createMotion} from './motion.mjs';
import {renderedRevision} from './render-origin.mjs';
import {validateCut, renderCut, localAllowed, localRecorder, createLocalRenderer} from './cut-route.mjs';

const webRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(process.env.VIMAX_WORKSPACE_ROOT || path.resolve(webRoot, '..'));
const skillPreference = path.join(repoRoot, '.vimax', 'web-skills.json');
const execFileAsync = promisify(execFile);
const cliEntry = path.join(appRoot, 'main_cli.py');
const pythonPath = [appRoot, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter);

async function skillsEnabled() {
  try { return JSON.parse(await readFile(skillPreference, 'utf8')).enabled === true; }
  catch (err) { if (err.code === 'ENOENT') return false; throw err; }
}
const isDev = process.argv.includes('--dev');
const renderLocal = createLocalRenderer();
const host = process.env.VIMAX_WEB_HOST || '127.0.0.1';
const port = Number(process.env.VIMAX_WEB_PORT || 4173);
const configuredUploadLimit = Number(process.env.VIMAX_WEB_UPLOAD_MAX_BYTES || 100 * 1024 * 1024);
const uploadMaxBytes = Number.isFinite(configuredUploadLimit) && configuredUploadLimit > 0
  ? configuredUploadLimit
  : 100 * 1024 * 1024;
const subscribers = new Set();
const historyFeed=historyStream(process.env.NEKO_SOCKET?null:repoRoot);
const renderStages=new Map();
let agentProcess = null;
let activeSessionId = '';
let activeMode = 'chat';
let opening = null;
let pending = null;
let turnVersion = 0;
let configVersion = 0;
let savingConfig = false;
let shotAction = null;
let shotWorker = null;
const steerReplies = new Map();

let vite = null;
const publishing = createPublishingRoute({receipts:cutReceipts(repoRoot,()=>stores.edits('timeline')),quota:persistentQuota()});
const searchTrends = createTrendSearch();
const searchReleases = createReleaseSearch();
// Account workers have no database access of their own: stores go over IPC to
// the account server, bound to this worker's account. The single-user Studio
// keeps local SQLite files in its workspace.
const notifyTimeline=(id,revision)=>broadcast({type:'timeline_changed',revision},id);
const notifySheet=id=>broadcast({type:'sheet_changed'},id);
const stores = process.env.NEKO_SOCKET && process.send ? createWorkerStores() : createLocalStores(repoRoot,notifyTimeline,notifySheet);
const pdUsage=stores.usage();
// What happened in a stretch of work is put into a few lines by the creator's own model, behind work that reached
// this worker anyway (compactor.mjs). Nothing waits for it; without a key it does nothing.
if(stores.pdMemory){
  const plain=stores.pdMemory,compactor=createCompactor({stores:{pdMemory:plain},loadEndpoint:()=>readLlmEndpoint(repoRoot),checkFunding:()=>fundingPlan('llm','byok'),usageStore:pdUsage,
    listProjects:()=>readSessionIds(repoRoot)});
  const then=run=>run&&(async(id,...rest)=>{try{return await run(id,...rest)}finally{void compactor.run(id)}});
  stores.pdMemory=()=>{const memory=plain();return {...memory,consolidate:then(memory.consolidate),rendered:then(memory.rendered)}};
}
// Project knowledge (account mode): chunks in PostgreSQL via IPC; embedding and reranking with this account's own keys.
const knowledge = stores.knowledge ? createKnowledge({store: stores.knowledge(),
  embedder: async () => createEmbedder((await readKnowledgeEndpoints(repoRoot)).embedding),
  reranker: async () => createReranker((await readKnowledgeEndpoints(repoRoot)).reranker)}) : null;
const planningSearch=createPlanningSearch();
async function studioPlan(id,intent,preset){
  const {sessions}=await readSessionState(repoRoot);
  const found=sessions.find(s=>s.sessionId===id);
  const workflow=found?await profile(stores,id,found.videoType||preset):{type:preset||''};
  return gatherPlanning(stores,sessions,found?.sessionId,workflow,intent,planningSearch,repoRoot);
}
const director = createDirectorRoute({planning:studioPlan,usageStore:pdUsage,loadEndpoint: () => readLlmEndpoint(repoRoot)});
// Same payer rule as /api/director: account workers need an explicit BYOK opt-in per request.
// The chat reads model settings (redacted in project-tools.mjs) and the storyboard state in this process.
// One scan at a time for this process, shared by the workflow view and the AI PD.
let exportReviewer;
const compareExport=async(id,name,expected)=>{
  const {createExportReviewer}=await import('./studio-tools.mjs');
  exportReviewer??=createExportReviewer({appRoot,python:pythonCommand,env:storyboardEnv(process.env,pythonPath)});
  return exportReviewer.compare(repoRoot,id,name,expected);
};
let mediaInspector;
const inspectMedia=async(...args)=>{
  const {createMediaInspector}=await import('./media-evidence.mjs');
  mediaInspector??=createMediaInspector({python:pythonCommand,env:storyboardEnv(process.env,pythonPath)});
  return mediaInspector(repoRoot,...args);
};
let referenceMatcher;
const compareReference=async(...args)=>{
  const {createReferenceMatcher}=await import('./reference-compare.mjs');
  referenceMatcher??=createReferenceMatcher({python:pythonCommand,env:storyboardEnv(process.env,pythonPath)});
  return referenceMatcher(repoRoot,...args);
};
const pdChat = createPdChat({home:repoRoot,stores,knowledge,usageStore:pdUsage,
  onReview:(id,roles)=>broadcast({type:"pd_review",roles},id),loadEndpoint:selection=>readLlmEndpoint(repoRoot,process.env,selection),
  services:{planningSearch,compareExport,inspectMedia,compareReference,readSettings:()=>readAgentConfig(repoRoot),
    storyboardStatus:(id)=>productions.serialize(()=>runStoryboard({repoRoot,pythonCommand,env:storyboardEnv(process.env,pythonPath),sessionId:id,operation:'status'}))},
  checkFunding:req=>fundingPlan('llm',req.headers['x-neko-billing'] ?? (process.env.NEKO_SOCKET ? undefined : 'byok'))});
const productions = createProductionProjectsRoute({
  repoRoot, pythonCommand, env: {...process.env, PYTHONPATH: pythonPath},
  sessionExists: async (id) => (await readSessionState(repoRoot)).sessions.some((s) => s.sessionId === id),
  isBusy: () => Boolean(pending || opening || savingConfig || shotAction),
  onCreated: () => void readSessionState(repoRoot).then((state) => broadcast({type: 'sessions_changed', ...state})),
});
const storyboards = createProductionStoryboardRoute({
  repoRoot, pythonCommand, env: storyboardEnv(process.env, pythonPath),
  sessionExists: async (id) => (await readSessionState(repoRoot)).sessions.some((s) => s.sessionId === id),
  hasProduction: productions.hasProduction,
  isBusy: () => Boolean(pending || opening || savingConfig || shotAction),
  serialize: productions.serialize,
});

let studioTools;
let sheetRoute;
let generatingCover=false;
const projectAccess = {root:repoRoot,readBody:readBinaryBody,send:sendJson,
  exists:async id=>(await readSessionState(repoRoot)).sessions.some(s=>s.sessionId===id)};
const shotReferences = createShotReferences(projectAccess);
const motion=createMotion({...projectAccess,
  busy:()=>Boolean(savingConfig),notify:id=>broadcast({type:'generated_media'},id)});
const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', `${process.env.NEKO_SOCKET&&process.env.NEKO_DOMAIN?'https':'http'}://${request.headers.host || `${host}:${port}`}`);
  try {
    if(url.pathname==='/api/production-progress'&&request.method==='GET'){
      const id=url.searchParams.get('session');
      if(!id||!(await readSessionState(repoRoot)).sessions.some(s=>s.sessionId===id))return sendJson(response,404,{error:'project'});
      response.setHeader('Cache-Control','private, no-store');
      const {readProgress}=await import('./production-progress.mjs');
      return sendJson(response,200,await readProgress(repoRoot,id,stores));
    }
    if(url.pathname==='/api/thumbnail'){
      const id=url.searchParams.get('session');
      if(!id||!(await readSessionState(repoRoot)).sessions.some(s=>s.sessionId===id))return sendJson(response,404,{error:'project'});
      const {createProjectTools,mediaIdFor}=await import('./project-tools.mjs');
      const tools=createProjectTools({home:repoRoot,stores});
      const call=(action,args={})=>tools.call('thumbnail_'+action,{...args,project_id:id},{source:'studio'});
      if(request.method==='GET'){
        response.setHeader('Cache-Control','no-store');
        if(url.searchParams.get('view')==='board')return sendJson(response,200,await tools.call('visual_board_read',{project_id:id},{source:'studio'}));
        const files=(await readSessionArtifacts(repoRoot,id)).artifacts.filter(f=>f.kind==='image');
        return sendJson(response,200,{...await call('read'),images:files.map(f=>({mediaId:mediaIdFor(id,f.path),url:f.url,name:f.name}))});
      }
      const {sameOriginJson}=await import('./director.mjs');
      if(request.method!=='POST'||!sameOriginJson(request.headers,url.origin)||request.headers.origin!==url.origin)return sendJson(response,403,{error:'origin'});
      let body;
      try{body=JSON.parse((await readBinaryBody(request,10000000)).toString())}catch{return sendJson(response,400,{error:'size'})}
      if(body?.action==='generate'){
        if(body.consent!==true||request.headers['x-neko-billing']!=='byok')return sendJson(response,403,{error:'billing'});
        if(generatingCover||savingConfig)return sendJson(response,409,{error:'busy'});
        generatingCover=true;
        try{
          const {resolveModelCall}=await import('./config-store.mjs');
          const {generateCover}=await import('./thumbnail.mjs');
          const {endpoint}=await resolveModelCall(repoRoot,'image','byok');
          const image=await generateCover(repoRoot,id,endpoint,body);
          return sendJson(response,200,{image});
        }catch(e){return sendJson(response,502,{error:['configure','duplicate','approval'].includes(e.message)?e.message:'generation'})}
        finally{generatingCover=false}
      }
      if(body?.action==='board'){
        const {action,...args}=body;
        const result=await tools.call('visual_board_update',{...args,project_id:id},{source:'studio'});
        return sendJson(response,result.status==='saved'?200:result.status==='conflict'?409:400,result);
      }
      if(!['asset','save'].includes(body?.action))return sendJson(response,400,{error:'action'});
      const {action,...args}=body;
      const result=await call(action,args);
      if(result.status==='saved')broadcast({type:'generated_media'},id);
      return sendJson(response,result.status==='saved'?200:result.status==='conflict'?409:400,result);
    }
    if(url.pathname==='/api/shot-references')return await shotReferences(request,response,url);
    if(url.pathname==='/api/motion')return await motion.handle(request,response,url.origin);
    if(url.pathname==='/api/pd-chat'||url.pathname==='/api/pd-chat/restore')return await pdChat.handle(request,response,url);
    if(url.pathname==='/api/sheet'){
      const [{createSheetRoute},{createProjectTools}]=await Promise.all([import('./sheet-route.mjs'),import('./project-tools.mjs')]);
      sheetRoute??=createSheetRoute({tools:createProjectTools({home:repoRoot,stores}),readBody:readBinaryBody,send:sendJson});
      return await sheetRoute(request,response,url);
    }
    if(url.pathname==='/api/pd-skills')return await handlePdSkills(request,response,url);
    if(url.pathname==='/api/edit-review')return await handleEditReview(request,response,url);
    if(url.pathname==='/api/work-history/events'&&request.method==='GET')return historyFeed.open(response);
    if(url.pathname==='/api/work-history'){
      const {sessions}=await readSessionState(repoRoot);
      const id=url.searchParams.get('project');
      if(request.method==='GET'&&!id)return sendJson(response,200,await workflowCatalog(stores,sessions));
      if(!sessions.some(s=>s.sessionId===id))return sendJson(response,404,{error:'Unknown project'});
      if(request.method==='GET'){
        return sendJson(response,200,{...await profile(stores,id,sessions.find(s=>s.sessionId===id)?.videoType),events:await history(stores,id)});
      }
      const {sameOriginJson}=await import('./director.mjs');
      if(request.method!=='POST'||!sameOriginJson(request.headers,url.origin))return sendJson(response,403,{error:'Expected same-origin JSON'});
      const {type,revision}=await readJsonBody(request);
      return sendJson(response,200,await classify(stores,id,type,revision));
    }
    if(url.pathname==='/api/pd-memory')return await handlePdMemory(request,response,url);
    if(url.pathname==='/api/knowledge')return await handleKnowledge(request,response,url);
    if(url.pathname==='/api/director/usage' && request.method==='GET'){
      response.setHeader('Cache-Control','no-store');
      try{return sendJson(response,200,{rows:await pdUsage.summary(request.headers['x-neko-project'])})}
      catch{return sendJson(response,503,{error:'Usage unavailable'})}
    }
    if(url.pathname==='/api/director' && request.method==='POST'){
      const source=request.headers['x-neko-billing'] ?? (process.env.NEKO_SOCKET ? undefined : 'byok');
      try { fundingPlan('llm',source); }
      catch { return sendJson(response,409,{error:'Explicit BYOK required; Studio credits are not enabled.'}); }
    }
    if (url.pathname === '/api/export-review'||url.pathname === '/api/studio-edits'||url.pathname === '/api/studio-timeline'||url.pathname === '/api/studio-views') {
      const {createStudioTools}=await import('./studio-tools.mjs');
      studioTools??=createStudioTools({root:repoRoot,appRoot,stores,python:pythonCommand,env:storyboardEnv(process.env,pythonPath),
        readBody:readBinaryBody,send:sendJson,exists:async id=>(await readSessionState(repoRoot)).sessions.some(s=>s.sessionId===id)});
      return await studioTools(request,response,url);
    }
    if(url.pathname==='/api/planning-research'&&request.method==='POST'){
      if(request.headers.origin!==url.origin||request.headers['content-type']?.split(';')[0]!=='application/json')
        return sendJson(response,403,{error:'origin'});
      const body=await readJsonBody(request);
      if(typeof body.idea!=='string'||body.idea.length>1000||!body.idea.trim()||!['film','ad','anime'].includes(body.preset))
        return sendJson(response,400,{error:'Invalid planning request'});
      const packet=await studioPlan(body.projectId,body.idea,body.preset);
      return sendJson(response,200,{packet,guidance:planningGuidance});
    }
    if (['/api/trends','/api/release-research'].includes(url.pathname) && request.method === 'POST') {
      if (request.headers.origin !== url.origin || request.headers['content-type']?.split(';')[0] !== 'application/json')
        return sendJson(response,403,{error:'origin'});
      let body;
      try { body = JSON.parse((await readBinaryBody(request, 1024)).toString()); }
      catch { return sendJson(response,400,{error:'query'}); }
      const [status,data] = await (url.pathname==='/api/release-research'?searchReleases:searchTrends)(body??{});
      return sendJson(response,status,data);
    }
    const local = url.pathname === '/api/local-render';
    if (local && !localAllowed(request,host)) return sendJson(response,403,{error:'local_only'});
    if ((local || url.pathname === '/api/cut') && request.method === 'POST') {
      if (request.headers.origin !== url.origin || request.headers['content-type']?.split(';')[0] !== 'application/json')
        return sendJson(response,403,{error:'Expected same-origin JSON.'});
      let body;
      try { body = JSON.parse((await readBinaryBody(request, 512000)).toString()); }
      catch { return sendJson(response,400,{error:'Invalid edit request.'}); }
      if (!body || !validateCut(body,local)) return sendJson(response,400,{error:'Check clip and caption durations.'});
      if (!(await readSessionState(repoRoot)).sessions.some(s => s.sessionId === body.sessionId))
        return sendJson(response,404,{error:'Project not found.'});
      if (productions.busy() || pending || opening || shotAction || savingConfig) return sendJson(response,409,{error:'Studio busy.'});
      return await productions.serialize(async () => {
        try {
          const notify=(phase,index=0)=>{
            const stage={phase,index,total:body.shots.length,preview:body.preview};
            renderStages.set(body.sessionId,stage);
            broadcast({type:'render_stage',stage},body.sessionId);
          };
          notify('start');
          // Read before rendering, while the saved draft is the one being rendered.
          const revision = body.preview ? null : await Promise.resolve(stores.edits('timeline').read(body.sessionId)).then(saved=>renderedRevision(body,body.origin,saved)).catch(()=>null);
          const record = local && await localRecorder(repoRoot,body,id=>stores.edits('timeline').read(id),url.origin);
          const result = await (local?renderLocal:renderCut)(repoRoot,body,pythonCommand(),storyboardEnv(process.env,pythonPath),i=>notify(i?'shot':'encode',i));
          if (record) await record(result.name).catch(() => {});
          if (revision) await stores.pdMemory().rendered(body.sessionId,revision).catch(() => {});
          broadcast({type:'render_stage',stage:null},body.sessionId);
          return sendJson(response,200,result);
        } catch {
          broadcast({type:'render_stage',stage:{phase:'error',index:0,total:body.shots.length,preview:body.preview}},body.sessionId);
          return sendJson(response,422,{error:'Render failed. Check the selected files, FFmpeg and caption font.'});
        } finally { renderStages.delete(body.sessionId); }
      });
    }
    if (await publishing.handle(request, response, url)) return;
    if (await productions.handle(request, response, url)) return;
    if (await storyboards.handle(request, response, url)) return;
    if (url.pathname === '/api/events' && request.method === 'GET') {
      return await openEventStream(request, response, url.searchParams.get('session') || '');
    }
    if (url.pathname === '/api/sessions' && request.method === 'GET') {
      return sendJson(response, 200, await readSessionState(repoRoot));
    }
    if (url.pathname === '/api/skills' && request.method === 'GET') {
      const enabled = await skillsEnabled();
      if (!url.searchParams.has('catalog')) return sendJson(response, 200, {enabled});
      const {command, args} = pythonCommand();
      const {stdout} = await execFileAsync(command, [...args, cliEntry, '--workspace', repoRoot, 'skills'], {
        cwd: repoRoot, timeout: 15_000, maxBuffer: 1024 * 1024,
      });
      return sendJson(response, 200, {enabled, ...JSON.parse(stdout)});
    }
    if (url.pathname === '/api/skills' && request.method === 'PUT') {
      if (!request.headers['content-type']?.startsWith('application/json') ||
          (request.headers.origin && request.headers.origin !== url.origin)) return sendJson(response, 403, {error: 'Expected same-origin JSON.'});
      const {enabled} = JSON.parse((await readBinaryBody(request, 1024)).toString());
      if (typeof enabled !== 'boolean') return sendJson(response, 400, {error: 'Expected enabled to be true or false.'});
      await mkdir(path.dirname(skillPreference), {recursive: true});
      const temp = skillPreference + '.' + randomUUID() + '.tmp';
      await writeFile(temp, JSON.stringify({enabled}), {mode: 0o600, flag: 'wx'});
      await rename(temp, skillPreference);
      return sendJson(response, 200, {enabled});
    }
    if(url.pathname==='/api/model-check'&&request.method==='POST'){
      if(request.headers.origin!==url.origin||request.headers['content-type']?.split(';')[0]!=='application/json')return sendJson(response,403,{error:'origin'});
      let role;
      try{role=JSON.parse((await readBinaryBody(request,256)).toString()).role}catch{}
      if(!['llm','image','video'].includes(role))return sendJson(response,400,{error:'role'});
      return sendJson(response,200,await checkRouterKey(repoRoot,role));
    }
    if (url.pathname === '/api/openrouter-catalog' && request.method === 'POST') {
      if(request.headers.origin!==url.origin)return sendJson(response,403,{error:'Expected same origin'});
      return sendJson(response,200,await openRouterCatalog());
    }
    if (url.pathname === '/api/config' && request.method === 'GET') {
      return sendJson(response, 200, await readAgentConfig(repoRoot));
    }
    if (url.pathname === '/api/config' && request.method === 'PUT') {
      const body = await readJsonBody(request);
      if((body.motion||body.connectionEdit||body.defaults)&&request.headers.origin!==url.origin)return sendJson(response,403,{error:'Expected same-origin settings.'});
      if (motion.active() || savingConfig || pending || opening || shotAction || productions.busy()) return sendJson(response, 409, {error: 'Wait for the active project before changing settings'});
      savingConfig = true;
      try {
        const config = await saveAgentConfig(repoRoot, body);
        configVersion++;
        return sendJson(response, 200, config);
      } finally { savingConfig = false; }
    }
    if (url.pathname === '/api/director' && request.method === 'GET') return await director.status(response);
    if (url.pathname === '/api/director' && request.method === 'POST') return await director.run(request, response, url.origin);
    if (url.pathname === '/api/sessions' && request.method === 'DELETE') {
      const sessionId = url.searchParams.get('session') || '';
      const current = await readSessionState(repoRoot);
      if (!current.sessions.some((session) => session.sessionId === sessionId)) {
        return sendJson(response, 404, {error: 'Project not found'});
      }
      if (motion.active() || opening || pending || shotAction || productions.busy()) return sendJson(response, 409, {error: 'Wait for the active project before deleting a project'});
      if (sessionId === activeSessionId) stopAgent('delete');
      const state = await deleteSession(repoRoot, sessionId);
      // The media and the project go. What was recorded and learned stays with the account.
      await stores.pdMemory?.().clear(sessionId);
      await stores.skills?.().clear(sessionId);
      broadcast({type: 'sessions_changed', ...state, deletedSessionId: sessionId});
      return sendJson(response, 200, state);
    }
    if (url.pathname === '/api/history' && request.method === 'GET') {
      return sendJson(response, 200, {messages: await readSessionHistory(repoRoot, url.searchParams.get('session') || '')});
    }
    if (url.pathname === '/api/artifacts' && request.method === 'GET') {
      return sendJson(response, 200, await readSessionArtifacts(repoRoot, url.searchParams.get('session') || ''));
    }
    if (url.pathname === '/api/artifact' && request.method === 'GET') {
      return await streamArtifact(request, response, url.searchParams.get('session') || '', url.searchParams.get('path') || '');
    }
    if (url.pathname === '/api/shot-actions' && request.method === 'POST') {
      if (!request.headers['content-type']?.startsWith('application/json') ||
          (request.headers.origin && request.headers.origin !== url.origin)) {
        return sendJson(response, 403, {error: 'Expected a same-origin JSON request.'});
      }
      const body = JSON.parse((await readBinaryBody(request, 512_000)).toString('utf8'));
      const {sessionId, shot, action} = body;
      if (typeof shot !== 'string' || !/^(script2video|idea2video\/scene_\d+|novel2video\/videos\/event_\d+\/scene_\d+)\/shots\/\d+$/.test(shot) ||
          !['edit', 'image', 'video'].includes(action)) return sendJson(response, 400, {error: 'Invalid shot action.'});
      const state = await readSessionState(repoRoot);
      if (!state.sessions.some(s => s.sessionId === sessionId)) return sendJson(response, 404, {error: 'Project not found.'});
      if (pending || opening || savingConfig || shotAction || productions.busy()) return sendJson(response, 409, {error: 'Wait for the current operation to finish.'});
      shotAction = {sessionId, shot, action};
      const notify = () => broadcast({type: 'shot_action', shotAction}, sessionId);
      notify();
      try {
        await runShotAction(body);
        return sendJson(response, 200, {ok: true});
      } finally { shotAction = null; notify(); }
    }
    if (url.pathname === '/api/uploads' && request.method === 'POST') {
      const sessionId = url.searchParams.get('session') || '';
      const fileName = url.searchParams.get('name') || '';
      const current = await readSessionState(repoRoot);
      if (!current.sessions.some((session) => session.sessionId === sessionId)) {
        return sendJson(response, 404, {error: 'Project not found'});
      }
      const declaredSize = Number(request.headers['content-length'] || 0);
      if (declaredSize > uploadMaxBytes) {
        return sendJson(response, 413, {error: `File exceeds the ${formatByteLimit(uploadMaxBytes)} upload limit`});
      }
      const data = await readBinaryBody(request, uploadMaxBytes);
      const file = await storeWorkspaceUpload(repoRoot, sessionId, fileName, data);
      return sendJson(response, 201, {file});
    }
    if (url.pathname === '/api/agent/start' && request.method === 'POST') {
      const body = await readJsonBody(request);
      const draft=async()=>prepare(stores,(await readSessionState(repoRoot)).sessions,body.videoType,body.workflowFrom);
      if (process.env.NEKO_SOCKET) {
        const label = typeof body.projectName==='string' ? body.projectName.trim() : '';
        if(body.newSession!==true || !label || label.length>64 || body.sessionId || body.mode==='experimental')
          return sendJson(response,403,{error:'Account mode: use the production planner, not the local shell agent.'});
        const workflow=await draft();
        return await productions.serialize(async()=>{
          const sessionId=await createEmptyProject({root:repoRoot,python:pythonCommand,env:{...storyboardEnv(process.env,pythonPath),NEKO_VIDEO_TYPE:workflow.type},name:label});
          const state=await readSessionState(repoRoot);
          broadcast({type:'sessions_changed',...state});
          return sendJson(response,200,{ok:true,sessionId,...await initialize(stores,sessionId,workflow)});
        });
      }
      const mode = body.mode ?? 'chat';
      if (!['chat', 'experimental'].includes(mode)) return sendJson(response, 400, {error: 'Invalid creation mode.'});
      if (mode === 'experimental') {
        if (!request.headers['content-type']?.startsWith('application/json') ||
            (request.headers.origin && request.headers.origin !== url.origin)) return sendJson(response, 403, {error: 'Expected same-origin JSON.'});
        const [major, minor] = process.versions.node.split('.').map(Number);
        if (major < 22 || (major === 22 && minor < 19)) return sendJson(response, 409, {error: 'Code to Video requires Node.js 22.19 or newer.'});
        if (!existsSync(path.join(webRoot, 'node_modules/@earendil-works/pi-coding-agent/package.json'))) {
          return sendJson(response, 409, {error: 'Install Pi in web with npm install --include=optional.'});
        }
      }
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
      const projectName = typeof body.projectName === 'string' ? body.projectName.trim() : '';
      if (projectName.length > 64) {
        return sendJson(response, 400, {error: 'Project name must be 64 characters or fewer'});
      }
      const workflow=body.newSession===true?await draft():null;
      const id = await startAgent({newSession: body.newSession === true, sessionId, projectName, mode,videoType:workflow?.type});
      return sendJson(response, 200, {ok: true, sessionId: id,...await initialize(stores,id,workflow)});
    }
    if (url.pathname === '/api/messages' && request.method === 'POST') {
      const body = await readJsonBody(request);
      if ((body.mode ?? 'chat') !== activeMode) return sendJson(response, 409, {error: 'Creation mode changed. Reconnect to the project.'});
      if (activeMode === 'experimental' && (!request.headers['content-type']?.startsWith('application/json') ||
          (request.headers.origin && request.headers.origin !== url.origin))) return sendJson(response, 403, {error: 'Expected same-origin JSON.'});
      const text = String(body.text || '').trim();
      if (!text) return sendJson(response, 400, {error: 'Message text is required'});
      if (/[\r\n]/.test(text)) return sendJson(response, 400, {error: 'Expected a single prompt line'});
      if(body.modelSelections!==undefined && (body.steerTurnId||request.headers.origin!==url.origin))
        return sendJson(response,400,{error:'Cannot override models on this request.'});
      if (body.steerTurnId) {
        if (!pending || pending.sessionId !== body.sessionId || pending.turnId !== body.steerTurnId || !agentProcess?.stdin.writable) {
          return sendJson(response, 409, {error: 'That turn has ended. Send your message as a new turn.'});
        }
        const id = randomUUID();
        const accepted = new Promise((resolve) => steerReplies.set(id, {resolve, message: String(body.displayText || text)}));
        agentProcess.stdin.write(JSON.stringify({kind: 'steer', id, turnId: pending.turnId, text}) + '\n');
        if (!await accepted) return sendJson(response, 409, {error: 'The agent can no longer accept guidance for this turn.'});
        return sendJson(response, 202, {ok: true});
      }
      const skills = await skillsEnabled();
      const versionBeforeSelection=configVersion;
      const chosenMedia=body.modelSelections?.image||body.modelSelections?.video;
      const ratio=chosenMedia?(body.aspectRatio||(await readSessionState(repoRoot)).sessions.find(s=>s.sessionId===body.sessionId)?.aspectRatio||'16:9'):undefined;
      const turnModelChoices=await turnModels(repoRoot,body.modelSelections,activeMode==='experimental'?['llm','image']:['llm','image','video'],ratio);
      if(versionBeforeSelection!==configVersion)return sendJson(response,409,{error:'Settings changed. Select the model again.'});
      if (!body.sessionId || body.sessionId !== activeSessionId || savingConfig || opening || shotAction || productions.busy() || !agentProcess?.stdin.writable || pending) {
        return sendJson(response, 409, {error: 'The project is busy or not connected'});
      }
      let planningContext;
      const creatorText=String(body.displayText||text);
      if(planningIntent(creatorText)&&activeMode==='chat'){
        const source=agentProcess;
        const evidence=await studioPlan(body.sessionId,creatorText);
        if(source!==agentProcess||body.sessionId!==activeSessionId||pending||!agentProcess?.stdin.writable||versionBeforeSelection!==configVersion)
          return sendJson(response,409,{error:'The project changed during research.'});
        if(evidence.status!=='blind')planningContext={guidance:planningGuidance,evidence};
      }
      pending = {sessionId: activeSessionId, mode: activeMode, text: String(body.displayText || text), events: []};
      turnVersion++;
      broadcast({type: 'user_message', message: pending.text});
      agentProcess.stdin.write(JSON.stringify({kind: 'prompt', text, planningContext, configVersion, turnModelChoices, sessionId: activeSessionId, aspectRatio: body.aspectRatio, skills}) + '\n');
      return sendJson(response, 202, {ok: true});
    }
    if (url.pathname === '/api/agent/stop' && request.method === 'POST') {
      const body = await readJsonBody(request);
      if (!pending || body.sessionId !== activeSessionId || (body.turnId && body.turnId !== pending.turnId)) return sendJson(response, 409, {error: 'Not the running turn'});
      stopAgent('user');
      return sendJson(response, 200, {ok: true});
    }
    if (url.pathname === '/api/health' && request.method === 'GET') {
      return sendJson(response, 200, {ok: true, agentRunning: Boolean(agentProcess), activeSessionId});
    }
    if (url.pathname === '/assets/vimax.png' && request.method === 'GET') {
      response.writeHead(200, {'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600'});
      await pipeline(createReadStream(process.env.VIMAX_LOGO_PATH || path.join(repoRoot, 'assets', 'vimax.png')), response);
      return;
    }
    if (vite) {
      vite.middlewares(request, response, () => sendJson(response, 404, {error: 'Not found'}));
      return;
    }
    return await serveProductionApp(request, response, url.pathname);
  } catch (error) {
    if (response.destroyed) return;
    if (response.headersSent) return response.destroy();
    const status = Number(error?.statusCode) || 500;
    sendJson(response, status, {...(error?.code==='stale_config'?{code:'stale_config'}:{}),error: error instanceof Error ? error.message : String(error)});
  }
});

if (isDev) {
  vite = await (await import('vite')).createServer({
    root: webRoot,
    server: {middlewareMode: true, hmr: {server}},
    appType: 'spa',
  });
}

if (process.env.NEKO_SOCKET && process.send) {
  process.once('disconnect', shutdown);
  const unlock=(msg)=>{
    if(msg?.type!=='vault')return;
    process.off('message',unlock);
    unlockAccount(msg.vault);
    // Refresh the redacted settings summary the account MCP server reads (settings_read).
    void readAgentConfig(repoRoot).catch(()=>{});
    server.listen(process.env.NEKO_SOCKET,()=>process.send?.('ready'));
  };
  process.on('message',unlock);
  process.on('message',msg=>{
    if(msg?.type==='history_changed')historyFeed.changed();
    if(msg?.type==='projects_changed')void readSessionState(repoRoot).then(state=>broadcast({type:'sessions_changed',...state}));
    if(msg?.type==='sources_changed'&&typeof msg.sessionId==='string')broadcast({type:'sources_changed'},msg.sessionId);
    if(msg?.type==='sheet_changed'&&typeof msg.sessionId==='string')notifySheet(msg.sessionId);
    if(msg?.type==='timeline_changed'&&typeof msg.sessionId==='string'&&Number.isSafeInteger(msg.revision))
      notifyTimeline(msg.sessionId,msg.revision);
  });
} else server.listen(port, host, () => {
  console.log(`Neko Studio: http://${host}:${server.address().port}`);
});

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function startAgent({newSession, sessionId, projectName = '', mode,videoType}) {
  if (shotAction) throw Object.assign(new Error('Wait for the shot action to finish.'), {statusCode: 409});
  if (savingConfig) throw Object.assign(new Error('Settings are being saved'), {statusCode: 409});
  if (productions.busy()) throw Object.assign(new Error('Wait for the project to finish saving.'), {statusCode: 409});
  if (newSession && sessionId) throw new Error('Choose either a new or existing session');
  if (!newSession && !sessionId) throw Object.assign(new Error('A project is required'), {statusCode: 400});
  if (!newSession && agentProcess && activeSessionId === sessionId && mode === activeMode) return opening?.promise ?? sessionId;
  if (!newSession && mode === 'experimental' && !(await readSessionState(repoRoot)).sessions.some(s => s.sessionId === sessionId)) {
    throw Object.assign(new Error('Project not found'), {statusCode: 404});
  }
  if (pending || opening) throw Object.assign(new Error('Another project is running. Wait for it to finish or stop it first.'), {statusCode: 409});
  stopAgent('switch');
  const {command, args} = agentCommand();
  const sessionArgs = newSession
    ? ['--new-session', ...(projectName ? ['--new-session-name', projectName] : [])]
    : sessionId
      ? ['--session', sessionId]
      : [];
  activeSessionId = sessionId;
  activeMode = mode;
  const agentEntry = process.env.VIMAX_AGENT_ENTRY || 'main_agent.py';
  const experiment = mode === 'experimental';
  const workerArgs = experiment
    ? [path.join(webRoot, 'experimental.mjs'), JSON.stringify({sessionId, projectName, python: pythonCommand()})]
    : [...args, agentEntry, '--jsonl', '--stdin-repl', '--web-bridge', ...sessionArgs];
  const child = spawn(experiment ? process.execPath : command, workerArgs, {
    cwd: repoRoot,
    env: {...process.env,...(experiment?{PYTHONPATH:pythonPath}:{}),NEKO_VIDEO_TYPE:videoType},
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  agentProcess = child;
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  opening = {promise, resolve, reject};
  const timeout = setTimeout(() => {
    if (child === agentProcess && opening) stopAgent('timeout');
  }, 30_000);
  child.stdin.on('error', (error) => {
    if (agentProcess === child) stopAgent(error.message);
  });
  let childStdoutBuffer = '';
  broadcast({type: 'bridge_status', status: 'starting', message: newSession ? 'Creating workspace' : 'Opening workspace'});
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    if (agentProcess !== child) return;
    childStdoutBuffer += String(chunk);
    const lines = childStdoutBuffer.split(/\r?\n/);
    childStdoutBuffer = lines.pop() || '';
    for (const line of lines) consumeAgentLine(line);
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    if (agentProcess !== child || experiment) return;
    for (const line of String(chunk).split(/\r?\n/)) {
      if (line.trim()) broadcast({type: 'terminal', stream: 'stderr', line});
    }
  });
  child.on('error', (error) => {
    if (agentProcess !== child) return;
    broadcast({type: 'error', message: `Agent process error: ${error.message}`});
    stopAgent(error.message);
  });
  child.on('exit', (code, signal) => {
    if (agentProcess !== child) return;
    agentProcess = null;
    opening?.reject(new Error('Agent exited before opening the workspace'));
    opening = pending = null;
    rejectUnacknowledgedSteers();
    broadcast({
      type: 'bridge_status',
      status: code === 0 || signal === 'SIGTERM' ? 'stopped' : 'error',
      message: signal ? `Agent stopped by ${signal}` : `Agent exited with code ${code ?? 0}`,
    });
  });
  return promise.finally(() => clearTimeout(timeout));
}

function consumeAgentLine(line) {
  if (!line.trim()) return;
  try {
    const event = JSON.parse(line);
    if (event.type === 'workspace_opened') {
      if (!opening || !event.sessionId) return;
      activeSessionId = event.sessionId;
      opening.resolve(activeSessionId);
      opening = null;
      broadcast({type: 'bridge_status', status: 'ready'});
      void readSessionState(repoRoot).then((state) => broadcast({type: 'sessions_changed', ...state}));
      return;
    }
    if (event.type === 'steer_ack') {
      const reply = steerReplies.get(event.id);
      if (!reply) return;
      steerReplies.delete(event.id);
      if (event.accepted && pending) {
        const update = {type: 'user_steered', turn_id: pending.turnId, message: reply.message, id: event.id};
        rememberEvent(pending, update);
        broadcast(update);
      }
      reply.resolve(Boolean(event.accepted && pending));
      return;
    }
    if (event.type === 'done') {
      pending = null;
      rejectUnacknowledgedSteers();
    }
    if (pending) {
      const current = pending.generating || [];
      const next = nextGenerating(current, event, pending.sessionId);
      if (next !== current) pending.generating = event.generating = next;
      rememberEvent(pending, event);
    }
    broadcast(event);
    if (event.type === 'session') {
      activeSessionId = event.session?.active_session_id || activeSessionId;
      readSessionState(repoRoot).then((state) => broadcast({type: 'sessions_changed', ...state}));
    }
  } catch {
    broadcast({type: 'terminal', stream: 'stdout', line});
  }
}

// Only keep the current turn and only the fields used by the chat UI.
function rememberEvent(turn, event) {
  const {type, turn_id} = event;
  if (type === 'turn') turn.turnId = turn_id;
  let entry;
  if (type === 'turn') entry = {type, turn_id};
  if (type === 'user_steered') entry = event;
  if (type === 'token') entry = {type, turn_id, delta: event.delta};
  if (type === 'tool_start') entry = {type, turn_id, tool: {id: event.tool?.id, name: event.tool?.name}};
  if (type === 'tool_result') {
    const {name, ok, content} = event.tool_result || {};
    entry = {type, turn_id, tool_result: {name, ok, content: ok ? '' : String(content || '').slice(0, 512)}};
  }
  if (type === 'tool_progress') {
    entry = {type, turn_id, tool: {name: event.tool?.name}, progress: {stage: event.progress?.stage, message: event.progress?.message}};
    const last = turn.events.at(-1);
    if (last?.type === type && last.tool.name === entry.tool.name) turn.events.pop();
  }
  if (type === 'prompt_trace') entry = {type, turn_id, prompt_trace: {totals: event.prompt_trace?.totals}};
  if (type === 'error') entry = {type, turn_id, message: event.message};
  if (!entry) return;
  turn.events.push(entry);
  if (turn.events.length > 512) turn.events.shift();
}

async function openEventStream(request, response, sessionId) {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/.test(sessionId)) return sendJson(response, 400, {error: 'Invalid session id'});
  // A turn can finish (and reach the history log) while the disk read is pending.
  let version, turn, messages;
  do {
    version = turnVersion;
    turn = pending;
    messages = await readSessionHistory(repoRoot, sessionId);
    if (response.destroyed) return;
  } while (turn !== pending || version !== turnVersion);
  const live = turn?.sessionId === sessionId ? turn : null;
  if (live?.turnId) messages = messages.filter((m) => !m.id.startsWith(live.turnId + '-'));
  response.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  response.write(`data: ${JSON.stringify({type: 'workspace_snapshot', messages, live, stage:renderStages.get(sessionId)??null, shotAction: shotAction?.sessionId === sessionId ? shotAction : null})}\n\n`);
  const subscriber = {response, sessionId};
  subscribers.add(subscriber);
  const heartbeat = setInterval(() => response.write(': keepalive\n\n'), 15_000);
  response.on('close', () => {
    clearInterval(heartbeat);
    subscribers.delete(subscriber);
  });
}

function broadcast(event, targetSession = activeSessionId) {
  if(['sessions_changed','timeline_changed','sheet_changed','done'].includes(event.type))historyFeed.changed();
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const {sessionId, response} of subscribers) {
    if (event.type === 'sessions_changed' || sessionId === targetSession) response.write(payload);
  }
}

function rejectUnacknowledgedSteers() {
  for (const reply of steerReplies.values()) reply.resolve(false);
  steerReplies.clear();
}

function stopAgent(reason) {
  if (!agentProcess) return;
  const child = agentProcess;
  agentProcess = null;
  opening?.reject(new Error(`Agent stopped: ${reason}`));
  opening = pending = null;
  rejectUnacknowledgedSteers();
  child.stdin.end();
  // asyncio.run handles SIGINT by cancelling tasks so the Bash tool can reap its process group.
  child.kill(process.platform !== 'win32' && process.env.VIMAX_ENABLE_BASH === '1' ? 'SIGINT' : 'SIGTERM');
  const message = reason === 'switch'
    ? 'Switching workspace'
    : reason === 'config'
      ? 'Configuration updated'
      : 'Generation stopped';
  broadcast({type: 'bridge_status', status: 'stopped', message});
}

function agentCommand() {
  if (process.env.VIMAX_AGENT_COMMAND) {
    return {command: process.env.VIMAX_AGENT_COMMAND, args: splitArgs(process.env.VIMAX_AGENT_ARGS || '')};
  }
  return pythonCommand();
}

function runShotAction(body) {
  const {command, args} = pythonCommand();
  return new Promise((resolve, reject) => {
    const worker = spawn(command, [...args, '-m', 'agent_runtime.shot_actions'], {
      cwd: repoRoot, env: {...process.env, PYTHONPATH: pythonPath},
      stdio: ['pipe', 'pipe', 'ignore'], timeout: 30 * 60_000,
    });
    shotWorker = worker;
    let tail = '';
    worker.stdout.setEncoding('utf8').on('data', chunk => { tail = (tail + chunk).slice(-2048); });
    worker.stdin.on('error', () => {});
    worker.once('error', () => reject(new Error('Could not start the Neko Studio Python runtime.')));
    worker.once('close', code => {
      if (shotWorker === worker) shotWorker = null;
      if (code === 0) return resolve();
      const error = tail.match(/^SHOT_ACTION_ERROR (".*")$/m);
      reject(Object.assign(new Error(code === 2 && error ? JSON.parse(error[1]) : 'Shot action failed. Check model settings and shot inputs. The previous file was kept.'), {statusCode: 422}));
    });
    worker.stdin.end(JSON.stringify(body));
  });
}

function pythonCommand() {
  const configuredPython = process.env.VIMAX_PYTHON_CMD;
  if (configuredPython) return {command: configuredPython, args: []};
  const bundledUv = process.env.VIMAX_UV_CMD || path.join(process.env.HOME || '', '.local', 'bin', 'uv');
  if (bundledUv && existsSync(bundledUv)) return {command: bundledUv, args: ['run', 'python']};
  const venvPython = path.join(repoRoot, '.venv', 'bin', 'python3');
  if (existsSync(venvPython)) return {command: venvPython, args: []};
  return {command: 'uv', args: ['run', 'python']};
}

function splitArgs(value) {
  return value.split(/\s+/).map((part) => part.trim()).filter(Boolean);
}

async function readJsonBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.length > 1_000_000) throw new Error('Request body is too large');
  return JSON.parse(text);
}

async function readBinaryBody(request, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error(`File exceeds the ${formatByteLimit(maxBytes)} upload limit`);
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function formatByteLimit(bytes) {
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

function sendJson(response, status, payload) {
  if (response.writableEnded) return;
  response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
  response.end(JSON.stringify(payload));
}

async function streamArtifact(request, response, sessionId, relativePath) {
  return streamFile(request, response, resolveArtifactPath(repoRoot, sessionId, relativePath));
}

async function serveProductionApp(request, response, pathname) {
  const requested = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const candidate = path.resolve(webRoot, 'dist', requested);
  const distRoot = path.resolve(webRoot, 'dist');
  const safeCandidate = candidate.startsWith(`${distRoot}${path.sep}`) ? candidate : path.join(distRoot, 'index.html');
  const filePath = existsSync(safeCandidate) ? safeCandidate : path.join(distRoot, 'index.html');
  if (filePath === candidate && await serveBuiltAsset(request, response, distRoot, filePath, artifactContentType(filePath))) return;
  let body = await readFile(filePath);
  if(process.env.NEKO_SOCKET && filePath===path.join(distRoot,'index.html')){
    // The account id keys this browser's local drafts (src/accountStorage.ts).
    const account=/^[a-z][a-z0-9-]{2,29}$/.test(process.env.NEKO_ACCOUNT_ID||'')?process.env.NEKO_ACCOUNT_ID:'1';
    body=Buffer.from(body.toString().replace('<head>','<head><meta name="neko-account" content="'+account+'">'));
  }
  response.writeHead(200, {'Content-Type': artifactContentType(filePath)});
  response.end(body);
}

/** GET list, POST upload (raw body, ?name=), DELETE ?id= — project reference files for the AI PD and MCP. */
async function handlePdSkills(request,response,url){
  response.setHeader('Cache-Control','private, no-store');
  const id=url.searchParams.get('session')||'';
  const scope=url.searchParams.get('scope')||'personal';
  if(!stores.skills||!['personal','project'].includes(scope)||(!id&&scope==='project')||
    (id&&!(await readSessionState(repoRoot)).sessions.some(s=>s.sessionId===id)))
    return sendJson(response,404,{error:'Scope unavailable'});
  const store=stores.skills(),key=scope==='personal'?'':id;
  if(request.method==='GET'){
    if(url.searchParams.has('history'))return sendJson(response,200,await store.history(key));
    const layers=await store.read(scope==='project'?id:'');
    return sendJson(response,200,{layers,skills:catalog(layers)});
  }
  if(request.method!=='POST')return sendJson(response,405,{error:'Method'});
  if(request.headers.origin!==url.origin)return sendJson(response,403,{error:'Origin'});
  try{
    const a=JSON.parse((await readBinaryBody(request,12000)).toString());
    if(!Object.hasOwn(core,a.key)&&!a.key?.startsWith('custom-'))return sendJson(response,400,{error:'Unknown skill'});
    return sendJson(response,200,await store.change(key,a));
  }catch(e){
    return sendJson(response,e.statusCode===409?409:e instanceof SyntaxError||e.statusCode===400?400:500,{error:'Skill change failed'});
  }
}

/** The workflow view uses the same tools as MCP and the AI PD. Applying an alternative is an ordinary revisioned edit. */
async function handleEditReview(request,response,url) {
  response.setHeader('Cache-Control','private, no-store');
  const {createProjectTools}=await import('./project-tools.mjs');
  const tools=createProjectTools({home:repoRoot,stores,services:{compareExport,inspectMedia}});
  const code=r=>r.status==='conflict'||r.status==='busy'?409:r.status==='not_found'?404:['invalid','forbidden','broken'].includes(r.status)?400:['failed','unavailable'].includes(r.status)?422:200;
  const call=(id,name,args)=>tools.call(name,{...args,project_id:id},{source:'studio',author:'Studio'});
  if(request.method==='GET'){
    const viewer=url.searchParams.get('viewer'),cuts=url.searchParams.get('cuts')?.split(',');
    const result=await call(url.searchParams.get('session')||'','edit_compare',viewer?{viewer_id:viewer}:cuts?{cuts}:{});
    return sendJson(response,code(result),result);
  }
  if(request.method!=='POST')return sendJson(response,405,{status:'method'});
  if(request.headers.origin!==url.origin||request.headers['content-type']?.split(';')[0]!=='application/json')return sendJson(response,403,{status:'origin'});
  let body;
  try{body=JSON.parse((await readBinaryBody(request,200000)).toString())}catch{return sendJson(response,400,{status:'invalid'})}
  if(!body||typeof body!=='object'||typeof body.session!=='string')return sendJson(response,400,{status:'invalid'});
  const {session,...args}=body;
  // Only an exact match of the previewed plan at the unchanged revision is applied.
  const result=args.action==='variant_apply'
    ?await call(session,'timeline_edit',{operation:'workflow',revision:args.revision,edit_plan:args.edit_plan,plan_id:args.plan_id})
    :await call(session,'edit_review',args);
  return sendJson(response,code(result),result);
}

async function handlePdMemory(request,response,url) {
  response.setHeader('Cache-Control','private, no-store');
  const id=url.searchParams.get('session');
  if(!stores.pdMemory || !id || !(await readSessionState(repoRoot)).sessions.some(s=>s.sessionId===id))
    return sendJson(response,404,{error:'Project memory unavailable'});
  // What the page shows: the points with the reactions behind them, and the names of the videos they come from.
  // `lessons` stays for tabs that were open before this version.
  const shown=async memory=>{
    const learned=await stores.pdMemory().learned(id),names=new Map((await readSessionState(repoRoot)).sessions.map(s=>[s.sessionId,s.projectName]));
    return {...memory,learned:{...learned,weighed:learned.weighed.map(l=>({...l,reactions:l.reactions.map(({project,...r})=>({...r,video:names.get(project)??null}))}))}};
  };
  if(request.method==='GET'){
    const memory=await stores.pdMemory().read(id);
    if(url.searchParams.get('view')==='plan')return sendJson(response,200,{book:!memory.paused&&memory.book?.plan?{plan:memory.book.plan}:null});
    const endpoint=await readKnowledgeEndpoints(repoRoot).catch(()=>null);
    return sendJson(response,200,{...await shown(memory),embeddingConfigured:Boolean(endpoint?.embedding)});
  }
  if(request.method!=='POST')return sendJson(response,405,{error:'Method'});
  if(request.headers.origin!==url.origin)return sendJson(response,403,{error:'Origin'});
  try {
    const change=JSON.parse((await readBinaryBody(request,900000)).toString());
    const saved=await stores.pdMemory().change(id,change);
    if(change.type==='sync')void stores.pdMemory().consolidate(id).catch(()=>{});
    return sendJson(response,200,saved.ack?saved:await shown(saved));
  }catch(e){
    const status=e instanceof SyntaxError?400:[400,409,413].includes(e.statusCode)?e.statusCode:500;
    return sendJson(response,status,{error:status===409?'Review changed':'Could not save review'});
  }
}

async function handleKnowledge(request, response, url) {
  if (!knowledge) return sendJson(response, 404, {error: 'Project knowledge needs an account.'});
  const sessionId = url.searchParams.get('session') || '';
  if (request.method !== 'GET' && request.headers.origin !== url.origin) return sendJson(response, 403, {error: 'origin'});
  if (!(await readSessionState(repoRoot)).sessions.some((s) => s.sessionId === sessionId)) return sendJson(response, 404, {error: 'Project not found'});
  const failed = (error) => sendJson(response, error?.statusCode && error.statusCode < 500 ? error.statusCode : error?.statusCode === 502 ? 502 : 500,
    {error: error?.statusCode ? error.message : 'Knowledge storage failed.', code: error?.code});
  try {
    if (request.method === 'GET') {
      const endpoints = await readKnowledgeEndpoints(repoRoot);
      return sendJson(response, 200, {files: await knowledge.list(sessionId), embedding: Boolean(endpoints.embedding), reranker: Boolean(endpoints.reranker)});
    }
    if (request.method === 'DELETE') {
      const removed = await knowledge.remove(sessionId, Number(url.searchParams.get('id')));
      return sendJson(response, removed ? 200 : 404, {removed: Boolean(removed)});
    }
    if (request.method !== 'POST') return sendJson(response, 405, {error: 'method'});
    const name = url.searchParams.get('name') || '';
    const extension = path.extname(name).toLowerCase();
    if (!name || name.length > 200 || !Object.hasOwn(KNOWLEDGE_TYPES, extension)) return sendJson(response, 415, {error: 'Upload a PDF, text, Markdown or subtitle (SRT/VTT) file.', code: 'KNOWLEDGE_TYPE'});
    // Embedding is billed by the account's provider: same explicit BYOK opt-in as the AI PD.
    if ((await readKnowledgeEndpoints(repoRoot)).embedding) {
      try { fundingPlan('embedding', request.headers['x-neko-billing']); }
      catch { return sendJson(response, 409, {error: 'Explicit BYOK required; Studio credits are not enabled.', code: 'funding'}); }
    }
    if (Number(request.headers['content-length'] || 0) > KNOWLEDGE_MAX_BYTES) return sendJson(response, 413, {error: 'The file is larger than 20 MB.', code: 'KNOWLEDGE_TOO_LARGE'});
    const buffer = await readBinaryBody(request, KNOWLEDGE_MAX_BYTES);
    const file = await knowledge.ingest(sessionId, {name, buffer, mediaType: KNOWLEDGE_TYPES[extension]});
    return sendJson(response, file.duplicate ? 200 : 201, {file});
  } catch (error) { return failed(error); }
}

function shutdown() {
  shotWorker?.kill('SIGTERM');
  stopAgent('shutdown');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1_000).unref();
}
