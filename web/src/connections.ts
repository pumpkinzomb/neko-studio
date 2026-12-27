import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {getAgentConfig} from './api';
import type {AgentConfig, AIConnection, ModelChoice, ModelKind, ModelSelections} from './types';

export const ROLES: ModelKind[] = ['llm', 'image', 'video'];

/** What each role does, in the words every picker uses. */
export const roleName = (role: ModelKind, ko: boolean) => ({
  llm: ko ? '대화' : 'Chat', image: ko ? '이미지 생성' : 'Image generation', video: ko ? '영상 생성' : 'Video generation',
})[role];

/**
 * Services Studio knows the address of, and the roles it can run there today. `compatible` ones are reached
 * through their OpenAI-style chat address; Studio has no model list for them, so the ID is typed.
 */
export const SERVICES = {
  openai: {name: 'OpenAI', url: 'https://api.openai.com/v1', roles: ['llm'], compatible: false},
  anthropic: {name: 'Anthropic Claude', url: 'https://api.anthropic.com/v1', roles: ['llm'], compatible: true},
  google: {name: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta', roles: ['llm', 'image', 'video'], compatible: false},
  xai: {name: 'xAI Grok', url: 'https://api.x.ai/v1', roles: ['llm'], compatible: true},
  openrouter: {name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', roles: ['llm', 'image', 'video'], compatible: false},
} satisfies Record<string, {name: string; url: string; roles: ModelKind[]; compatible: boolean}>;
export type Service = keyof typeof SERVICES | 'custom';
export const servicesFor = (role: ModelKind) => Object.values(SERVICES).filter(({roles}) => (roles as ModelKind[]).includes(role)).map(({name}) => name).join(', ');

export const cleanUrl = (url: string) => url.trim().replace(/\/+$/, '');
export function serviceOf(url: string): Service {
  const at = cleanUrl(url).toLowerCase();
  return (Object.keys(SERVICES) as Array<keyof typeof SERVICES>).find((key) => SERVICES[key].url === at) ?? 'custom';
}
export function hostOf(url: string) {
  try { return new URL(url).host; } catch { return url; }
}
export function serviceName(connection: Pick<AIConnection, 'base_url'>) {
  const service = serviceOf(connection.base_url);
  return service === 'custom' ? hostOf(connection.base_url) : SERVICES[service].name;
}
/**
 * Whether the runtime has an adapter for this, mirroring agent_runtime/vimax_adapters.py: chat goes to any
 * OpenAI-style address; video stops at an address it does not know, and an image request there is sent in Yunwu's
 * format with nothing to say the address takes it. So images and video need a service whose format is known.
 * This says nothing about what a key may use.
 */
export function canRun(baseUrl: string, role: ModelKind, model?: string) {
  const service = serviceOf(baseUrl);
  if (service !== 'custom' && !(SERVICES[service].roles as ModelKind[]).includes(role)) return false;
  if (role === 'llm') return true;
  if (service === 'google' && model?.trim()) return role === 'video' ? /^(gemini-omni-|veo-)/.test(model.trim()) : !/^imagen-/.test(model.trim());
  if (service === 'google') return true;
  return service === 'openrouter' || /(^|\.)yunwu\.ai$/i.test(hostOf(baseUrl).replace(/:\d+$/, ''));
}
/** Connections to the same service, this one included. */
export const siblings = (connection: Pick<AIConnection, 'base_url'>, connections: AIConnection[] = []) =>
  connections.filter((c) => serviceName(c) === serviceName(connection));
/**
 * The service alone while it has one key. With several, the saved alias tells them apart, and the service follows
 * when the alias does not already say it. The alias itself is never changed here.
 */
export function connectionLabel(connection: AIConnection, connections: AIConnection[] | undefined) {
  const service = serviceName(connection);
  if (siblings(connection, connections).length < 2) return service;
  const named = connection.name.toLowerCase();
  const spoken = {google: /\b(google|gemini)\b/, anthropic: /\b(anthropic|claude)\b/, xai: /\b(xai|grok)\b/}[serviceOf(connection.base_url) as string];
  return spoken?.test(named) || named.includes(service.toLowerCase()) ? connection.name : connection.name + ' · ' + service;
}
/** "OpenRouter", then "OpenRouter 2": two keys of one service never start with the same name. */
export function freeName(base: string, connections: AIConnection[]) {
  const taken = new Set(connections.map((c) => c.name.trim().toLowerCase()));
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = base + ' ' + n;
  return name;
}

/** Connections that can run this role here. Keyframes are sent to OpenRouter only. */
export const runs = (connection: AIConnection, role: ModelKind, openRouterOnly = false) =>
  connection.roles.includes(role) && canRun(connection.base_url, role) && (!openRouterOnly || serviceOf(connection.base_url) === 'openrouter');
export const compatible = (config: AgentConfig, role: ModelKind, openRouterOnly = false) =>
  (config.connections ?? []).filter((c) => runs(c, role, openRouterOnly));

/** Why a connection is left out of a role's list. Its saved settings are not touched. */
export function unusableReason(connection: AIConnection, role: ModelKind, ko: boolean) {
  if (!connection.roles.includes(role)) return ko ? '이 용도로 등록되지 않음' : 'not registered for this';
  if (canRun(connection.base_url, role)) return ko ? 'OpenRouter 연결만 가능' : 'OpenRouter only';
  return serviceOf(connection.base_url) === 'custom' ? (ko ? '이 주소의 생성 규격이 확인되지 않음' : 'request format at this address not verified')
    : (ko ? 'Studio가 아직 지원하지 않음' : 'not supported by Studio yet');
}

/** IDs the server suggests for one connection. A fixed list, never an answer from the provider. */
export function suggestedModels(config: AgentConfig, role: ModelKind, connection: AIConnection) {
  const same = config.models[role].host === hostOf(connection.base_url).replace(/:\d+$/, '');
  return [...new Set(connection.models ? connection.models[role] ?? [] : same ? config.models[role].choices : [])]
    .filter((model) => canRun(connection.base_url, role, model));
}

export type ChoiceProblem = 'gone' | 'role' | 'key' | 'model' | 'long' | 'unsupported';
/** The server refuses anything longer. */
export const MODEL_ID_MAX = 256;
/** Why a choice cannot be sent. Studio never swaps in another connection on its own. */
export function choiceProblem(config: AgentConfig, role: ModelKind, choice: ModelChoice, openRouterOnly = false): ChoiceProblem | undefined {
  const connection = config.connections?.find((c) => c.id === choice.connectionId);
  if (!connection) return 'gone';
  if (!connection.roles.includes(role) || openRouterOnly && serviceOf(connection.base_url) !== 'openrouter') return 'role';
  if (!connection.has_api_key) return 'key';
  if (!choice.model.trim()) return 'model';
  if (choice.model.length > MODEL_ID_MAX) return 'long';
  return canRun(connection.base_url, role, choice.model) ? undefined : 'unsupported';
}
export function problemText(problem: ChoiceProblem, ko: boolean) {
  return {
    gone: ko ? '선택한 연결이 없어졌어요. 다시 골라 주세요.' : 'This connection was removed. Choose again.',
    role: ko ? '이 용도에 쓸 수 없는 연결이에요. 다시 골라 주세요.' : 'This connection does not support this use. Choose again.',
    key: ko ? '연결에 API 키가 없어요.' : 'This connection has no API key.',
    model: ko ? '모델을 선택하세요.' : 'Choose a model.',
    long: ko ? `모델 ID는 ${MODEL_ID_MAX}자까지 쓸 수 있어요.` : `A model ID can have up to ${MODEL_ID_MAX} characters.`,
    unsupported: ko ? 'Studio가 아직 실행하지 못하는 조합이에요. 다른 모델을 고르세요.' : 'Studio cannot run this combination yet. Choose another model.',
  }[problem];
}

export const sameChoice = (a?: ModelChoice, b?: ModelChoice) => a?.connectionId === b?.connectionId && a?.model.trim() === b?.model.trim();

/** Only what differs from the saved defaults, and only for the roles this request has. */
export function overrides(config: AgentConfig | undefined, chosen: ModelSelections, roles: ModelKind[]): ModelSelections | undefined {
  const entries = roles.flatMap((role) => {
    const choice = chosen[role];
    if (!choice || sameChoice(choice, config?.defaults?.[role])) return [];
    return [[role, {connectionId: choice.connectionId, model: choice.model.trim()}] as const];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/**
 * The models chosen for the next request of one project. In memory only: never saved,
 * never a default. The saved config is read again whenever a composer opens.
 */
export function useRequestModels(scope: string) {
  const [config, setConfig] = useState<AgentConfig>();
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<ModelSelections>({});
  const last = useRef(scope);
  useEffect(() => {
    // The first message creates the project. That is still the same request.
    if (last.current && last.current !== scope) setChosen({});
    last.current = scope;
  }, [scope]);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const reload = useCallback(async () => {
    try {
      const next = await getAgentConfig();
      if (live.current) { setConfig(next); setFailed(false); }
    } catch { if (live.current) setFailed(true); }
  }, []);
  const clear = useCallback(() => setChosen({}), []);
  return useMemo(() => ({
    config, failed, chosen, setChosen, reload, clear,
    selections: (roles: ModelKind[]) => overrides(config, chosen, roles),
    blocked: (roles: ModelKind[]) => !!config && ((roles.includes('llm') && config.models.llm.keySource==='missing' && !config.defaults?.llm && !chosen.llm) || Object.entries(overrides(config, chosen, roles) ?? {})
      .some(([role, choice]) => choiceProblem(config, role as ModelKind, choice))),
  }), [config, failed, chosen, reload, clear]);
}
export type RequestModels = ReturnType<typeof useRequestModels>;

export type CatalogState = 'idle' | 'loading' | 'failed' | 'empty' | 'ready';
/**
 * The public OpenRouter list for one role, read only while something on screen wants it. An answer that arrives
 * after the creator moved on, or after a newer request, is dropped.
 */
export function useCatalog(role: ModelKind | 'embedding' | 'reranker', wanted: boolean) {
  const [result, setResult] = useState<{state: CatalogState; models: string[]}>({state: 'idle', models: []});
  const request = useRef<AbortController>();
  const load = useCallback(async () => {
    request.current?.abort();
    const mine = request.current = new AbortController();
    setResult({state: 'loading', models: []});
    try {
      const response = await fetch('/api/openrouter-catalog', {method: 'POST', signal: mine.signal});
      if (!response.ok) throw Error();
      const models = (await response.json())[role];
      if (!Array.isArray(models)) throw Error();
      if (request.current === mine) setResult({state: models.length ? 'ready' : 'empty', models});
    } catch { if (request.current === mine) setResult({state: 'failed', models: []}); }
  }, [role]);
  const done = result.state === 'ready';
  useEffect(() => {
    if (!wanted || done) return;
    void load();
    return () => { request.current?.abort(); request.current = undefined; };
  }, [wanted, done, load]);
  return {...result, load};
}
