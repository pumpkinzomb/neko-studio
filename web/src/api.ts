import {productionFromServer, type Production} from './production';
import {checkBoardState, type BoardState} from './studioBoard';
import {checkSession} from './session';
import type {AgentConfig, AgentEvent, Artifact, ConnectionEdit, JsonValue, Message, ModelSelections, SessionSummary, WorkspaceUpload} from './types';

export async function getSessions() {
  return request<{activeSessionId: string; sessions: SessionSummary[]}>('/api/sessions');
}

export async function deleteSession(sessionId: string) {
  return request<{activeSessionId: string; sessions: SessionSummary[]}>(`/api/sessions?session=${encodeURIComponent(sessionId)}`, {method: 'DELETE'});
}

export async function getAgentConfig() {
  return request<AgentConfig>('/api/config');
}

export type SkillInfo = {name: string; description: string; source: string};
export function getSkills(catalog = false) {
  return request<{enabled: boolean; skills?: SkillInfo[]}>('/api/skills' + (catalog ? '?catalog=1' : ''));
}
export function setSkillsEnabled(enabled: boolean) {
  return request<{enabled: boolean}>('/api/skills', {method: 'PUT', body: JSON.stringify({enabled})});
}

/** Connections and defaults are saved on their own, against the revision they were read at. */
export function saveConnections(change: {connectionRevision?: string} & ({connectionEdit: ConnectionEdit} | {defaults: ModelSelections; searchDefaults?: AgentConfig['searchDefaults']; searchConsent?: Partial<Record<'embedding'|'reranker',boolean>>} | {motion: Partial<NonNullable<AgentConfig['motion']>>; sections: {}})) {
  return request<AgentConfig>('/api/config', {method: 'PUT', body: JSON.stringify(change)});
}

export async function saveAgentConfig(config: {motion?: AgentConfig['motion']; sections: Partial<Record<keyof AgentConfig['sections'], Partial<AgentConfig['sections']['llm']>>>}) {
  return request<AgentConfig>('/api/config', {method: 'PUT', body: JSON.stringify(config)});
}

export async function getHistory(sessionId: string) {
  return request<{messages: Message[]}>(`/api/history?session=${encodeURIComponent(sessionId)}`);
}

export async function getArtifacts(sessionId: string) {
  return request<{artifacts: Artifact[]; ratioLocked: boolean}>(`/api/artifacts?session=${encodeURIComponent(sessionId)}`);
}

export function runShotAction(sessionId: string, shot: string, action: 'edit' | 'image' | 'video', details = {}) {
  return request<{ok: boolean}>('/api/shot-actions', {method: 'POST', body: JSON.stringify({sessionId, shot, action, ...details})});
}

export async function uploadWorkspaceFile(sessionId: string, file: File) {
  const url = `/api/uploads?session=${encodeURIComponent(sessionId)}&name=${encodeURIComponent(file.name)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': file.type || 'application/octet-stream'},
    body: file,
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `Upload failed with HTTP ${response.status}`);
  return payload as {file: WorkspaceUpload};
}

export async function getJsonArtifact(artifact: Artifact): Promise<JsonValue> {
  const separator = artifact.url.includes('?') ? '&' : '?';
  const response = await fetch(`${artifact.url}${separator}updated=${encodeURIComponent(artifact.updatedAt)}`, {
    cache: 'no-store',
    headers: {Accept: 'application/json'},
  });
  const payload = await response.json();
  if (!response.ok) {
    const message = payload && typeof payload === 'object' && 'error' in payload ? String(payload.error) : `Request failed with HTTP ${response.status}`;
    throw new Error(message);
  }
  return payload as JsonValue;
}

export type CreationMode = 'chat' | 'experimental';

export async function startAgent(options: {mode?:CreationMode} & ({newSession:true;videoType:string;workflowFrom?:string;projectName:string}|{sessionId:string;newSession?:false})) {
  return request<{ok: boolean; sessionId: string;workflowWarning?:boolean}>('/api/agent/start', {method: 'POST', body: JSON.stringify(options)});
}

export async function sendMessage(sessionId: string, text: string, displayText: string, steerTurnId?: string, aspectRatio?: string, mode: CreationMode = 'chat', modelSelections?: ModelSelections) {
  return request<{ok: boolean}>('/api/messages', {method: 'POST', body: JSON.stringify({sessionId, text, displayText, steerTurnId, aspectRatio, mode, modelSelections})});
}

export async function stopAgent(sessionId: string, turnId?: string) {
  return request<{ok: boolean}>('/api/agent/stop', {method: 'POST', body: JSON.stringify({sessionId, turnId})});
}

export function subscribeToEvents(sessionId: string, onEvent: (event: AgentEvent) => void, onConnection: (connected: boolean) => void) {
  const source = new EventSource(`/api/events?session=${encodeURIComponent(sessionId)}`);
  source.onopen = () => onConnection(true);
  source.onerror = () => { onConnection(false); void checkSession(); };
  source.onmessage = (message) => {
    try {
      const event=JSON.parse(message.data);
      // One account-authenticated stream. The initial snapshot also closes reconnect gaps.
      if(event.type==='sources_changed'||event.type==='workspace_snapshot'){
        window.dispatchEvent(new CustomEvent('studio-sources-change',{detail:{id:sessionId}}));
        if(event.type==='sources_changed')return;
      }
      if(event.type==='sheet_changed'){
        window.dispatchEvent(new CustomEvent('studio-sheet-change',{detail:{id:sessionId}}));
        return;
      }
      if(event.type==='workspace_snapshot'||event.type==='timeline_changed'){
        window.dispatchEvent(new CustomEvent('studio-timeline-change',{detail:{id:sessionId,revision:event.revision}}));
        if(event.type==='timeline_changed')return;
      }
      onEvent(event as AgentEvent);
    } catch {
      onEvent({type: 'error', message: 'Received an invalid event from the local bridge'});
    }
  };
  return () => source.close();
}

export async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {'Content-Type': 'application/json', ...(init.headers || {})},
  });
  const payload = await response.json();
  if (!response.ok) throw Object.assign(new Error(payload.error || `Request failed with HTTP ${response.status}`), {code: payload.code as string | undefined});
  return payload as T;
}

/**
 * Registers a reviewed production as its own project. The server answers the
 * same session for the same production identity, so a retry never duplicates.
 */
export function createProductionProject(production: Production) {
  return request<{sessionId: string}>('/api/production-projects', {method: 'POST', body: JSON.stringify({production})});
}

/** The saved plan of a project, or null when the project has none. */
export async function getProductionProject(sessionId: string, signal?: AbortSignal) {
  const payload = await request<{production?: unknown}>(`/api/production-projects?sessionId=${encodeURIComponent(sessionId)}`, {signal});
  const production = productionFromServer(payload.production ?? null);
  if (production === undefined) throw new Error('The saved production plan could not be read.');
  return production;
}

/** Saves shot edits of a project's plan. The production keeps its identity. */
export function updateProductionProject(sessionId: string, production: Production) {
  return request<{sessionId: string}>('/api/production-projects', {method: 'PUT', body: JSON.stringify({sessionId, production})});
}

async function boardRequest(url: string, init: RequestInit = {}): Promise<BoardState> {
  const state = checkBoardState(await request<unknown>(url, init));
  if (!state) throw new Error('The storyboard state could not be read.');
  return state;
}

/** The offline storyboard state of a production project. Read-only and cheap. */
export function getProductionStoryboard(sessionId: string, signal?: AbortSignal) {
  return boardRequest(`/api/production-storyboard?sessionId=${encodeURIComponent(sessionId)}`, {signal, cache: 'no-store'});
}

/** Builds the offline storyboard from the saved production. Only on a user's click. */
export function buildProductionStoryboard(sessionId: string) {
  return boardRequest('/api/production-storyboard', {method: 'POST', body: JSON.stringify({sessionId})});
}

export type DirectorStatus = {configured: boolean; model: string; host: string};

export function getDirectorStatus() {
  return request<DirectorStatus>('/api/director');
}

/** `code` is the server's error code, or 'network' when no JSON answer arrived. */
export class DirectorRequestError extends Error {
  constructor(readonly code: string, message: string, readonly status = 0) {
    super(message);
  }
}

/** One billable call. Only the idea and its three settings are sent. */
export async function askDirector(body: {idea: string; preset: string; duration: number; language: string}, signal: AbortSignal, projectId='') {
  let response: Response;
  try {
    response = await fetch('/api/director', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Neko-Billing':'byok','X-Neko-Project':projectId},
      body: JSON.stringify({idea: body.idea, preset: body.preset, duration: body.duration, language: body.language, consent: true}),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw new DirectorRequestError('cancelled', 'Cancelled');
    throw new DirectorRequestError('network', error instanceof Error ? error.message : String(error));
  }
  let payload: {plan?: unknown; error?: string; code?: string} | null = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || !payload || !('plan' in payload)) {
    throw new DirectorRequestError(payload?.code || 'network', payload?.error || `HTTP ${response.status}`, response.status);
  }
  return payload.plan;
}

/** One billable whole-work call. Only the idea and its three settings are sent. */
export async function askProduction(body: {idea: string; preset: string; duration: number; language: string}, signal: AbortSignal, projectId='', onResearch?:(value?:import('./PlanningSources').PlanningSourcesData)=>void) {
  let response: Response;
  try {
    response = await fetch('/api/director', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Neko-Billing':'byok','X-Neko-Project':projectId},
      body: JSON.stringify({kind: 'production', idea: body.idea, preset: body.preset, duration: body.duration, language: body.language, consent: true}),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw new DirectorRequestError('cancelled', 'Cancelled');
    throw new DirectorRequestError('network', error instanceof Error ? error.message : String(error));
  }
  let payload: {production?: unknown; research?:import('./PlanningSources').PlanningSourcesData; error?: string; code?: string} | null = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || !payload || !('production' in payload)) {
    throw new DirectorRequestError(payload?.code || 'network', payload?.error || `HTTP ${response.status}`, response.status);
  }
  onResearch?.(payload.research);
  return payload.production;
}
