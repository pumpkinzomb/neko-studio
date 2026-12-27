import {connectionView,editRegistry,envLocked,materialize,registry,selections} from './ai-connections.mjs';
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
let vaultKey;
export function unlockAccount(key){
  if(vaultKey||!process.env.NEKO_SOCKET||!key||!/^[0-9a-f]{64}$/.test(key))throw Error('Invalid account vault');
  vaultKey=Buffer.from(key,'hex');
}
function seal(text){
  if(!vaultKey)return text;
  const nonce=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',vaultKey,nonce);
  const data=Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),data]).toString('base64');
}
function unseal(text){
  if(!vaultKey)return text;
  const raw=Buffer.from(text,'base64');
  const cipher=createDecipheriv('aes-256-gcm',vaultKey,raw.subarray(0,12));
  cipher.setAuthTag(raw.subarray(12,28));
  return Buffer.concat([cipher.update(raw.subarray(28)),cipher.final()]).toString('utf8');
}
import {readFile, rename, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {parse, stringify} from 'yaml';
import {appRoot, frameFormats as formats} from './server-lib.mjs';
import {writeSettingsSummary} from './settings-summary.mjs';

const SECTION_FIELDS = {
  llm: ['model_provider', 'model', 'base_url'],
  image: ['model', 'base_url'],
  video: ['model', 'base_url'],
  embedding: ['model_provider', 'model', 'base_url'],
  reranker: ['model', 'base_url'],
};

export async function readAgentConfig(repoRoot) {
  const {payload} = await loadConfig(repoRoot);
  return summarized(repoRoot, publicConfig(payload));
}

// Account workers keep a redacted, key-free copy for the account MCP server (settings-summary.mjs).
async function summarized(repoRoot, config) {
  if (vaultKey) await writeSettingsSummary(repoRoot, config).catch(() => console.warn('Settings summary was not saved'));
  return config;
}

// Same precedence and defaults as agent_runtime/config.py, so the AI director
// talks to the LLM the agent uses. Server-side only: the key never leaves.
const LLM_DEFAULTS = {model: 'gpt-5.5', base_url: 'https://yunwu.ai/v1'};

// Resolve credentials only after validating the payer. No implicit switch of provider,
// key role or funding source. Estimates are unknown, not zero, until a provider quotes.
export function fundingPlan(role, source) {
  if (!['llm','image','video','embedding','reranker'].includes(role)) throw new Error('Unknown model role');
  if (source !== 'byok') throw Object.assign(new Error('Studio credits are not enabled'), {statusCode:409});
  return {role, source, billedBy:'provider', studioCredits:0, estimatedProviderCost:null};
}

export async function resolveModelCall(repoRoot, role, source, env=process.env, selection) {
  const funding = fundingPlan(role,source);
  const {payload} = await loadConfig(repoRoot);
  if(selection!==undefined){
    const c=selections(payload,{[role]:selection},[role],vaultKey?{}:env)[role];
    return {funding,endpoint:{baseUrl:c.baseUrl,model:c.model,apiKey:c.apiKey},connectionId:c.id,connectionName:c.name};
  }
  const section = materialize(payload)[role] || {};
  const prefix='VIMAX_'+role.toUpperCase()+'_';
  // The single-user app keeps its legacy LLM env override. Account workers never inherit it.
  const variables = vaultKey ? {} : env;
  const pick = (name, field, fallback='') => variables[prefix+name] ||
    (typeof section[field] === 'string' && section[field] ? section[field] : fallback);
  const defaults = vaultKey ? {} : role==='llm'?LLM_DEFAULTS:{model:MODEL_DEFAULTS[role][0],base_url:MODEL_DEFAULTS[role][1]};
  const endpoint = {
    baseUrl:pick('BASE_URL','base_url',defaults.base_url),
    model:pick('MODEL','model',defaults.model),
    apiKey:variables[prefix+'API_KEY'] || (role==='llm' && variables.VIMAX_API_KEY) || section.api_key || '',
  };
  if (vaultKey && endpoint.apiKey && !/^https:\/\//i.test(endpoint.baseUrl)) throw new Error('Configure a secure provider endpoint');
  const defaultLink=registry(payload).defaults[role];
  const connection=defaultLink&&!envLocked(role,variables)&&registry(payload).entries.find(c=>c.id===defaultLink.connectionId);
  return {funding,endpoint,...(connection?{connectionId:connection.id,connectionName:connection.name}:{})};
}

/**
 * Embedding and reranker endpoints for project knowledge, or null when not
 * configured (no model or no key). Same sources as agent_runtime/config.py:
 * VIMAX_EMBEDDING_* / VIMAX_RERANKER_* (single-user only) or the saved section.
 */
export async function readKnowledgeEndpoints(repoRoot, env=process.env) {
  const {payload} = await loadConfig(repoRoot);
  const variables = vaultKey ? {} : env;
  const resolved=materialize(payload);
  const read = (role) => {
    const section = (envLocked(role,variables)?payload:resolved)[role]??{};
    const prefix = 'VIMAX_' + role.toUpperCase() + '_';
    const pick = (name, field) => variables[prefix + name] || (typeof section[field] === 'string' ? section[field].trim() : '');
    const endpoint = {baseUrl: pick('BASE_URL', 'base_url'), model: pick('MODEL', 'model'), apiKey: pick('API_KEY', 'api_key')};
    if (!endpoint.baseUrl || !endpoint.model || !endpoint.apiKey) return null;
    if (vaultKey && !/^https:\/\//i.test(endpoint.baseUrl)) return null;
    if (role === 'embedding' && section.model_provider && String(section.model_provider).toLowerCase() !== 'openai') return null;
    return endpoint;
  };
  return {embedding: read('embedding'), reranker: read('reranker')};
}

export async function readLlmEndpoint(repoRoot, env=process.env, selection) {
  return (await resolveModelCall(repoRoot,'llm','byok',env,selection)).endpoint;
}

// Only validated metadata crosses the local worker boundary, never credentials.
export async function turnModels(root,input,allowed,ratio){
  if(input===undefined)return;
  const {payload}=await loadConfig(root);
  const picked=selections(payload,input,allowed,vaultKey?{}:process.env);
  for(const kind of ['image','video']){
    const choice=picked[kind];
    if(!choice||!ratio)continue;
    const profile=formats[kind][new URL(choice.baseUrl).hostname+'/'+choice.model];
    if(!(formats.profiles[profile]??['16:9']).includes(ratio))
      throw Object.assign(Error('Selected model does not support the current aspect ratio.'),{statusCode:400,code:'invalid_selection'});
  }
  return Object.fromEntries(Object.entries(picked).map(([role,c])=>[role,{
    connectionId:c.id,model:c.model,revision:registry(payload).revision,
  }]));
}

const motionProviders=['magi','seedance'];
export async function readMotionKey(root, provider) {
  if(!motionProviders.includes(provider))throw Error('Unknown video provider');
  const {payload}=await loadConfig(root);
  return payload.studio_motion?.[provider==='magi'?'sandDirect':provider] || '';
}
export async function readSeedEndpoint(root){
  const {payload}=await loadConfig(root);
  const id=payload.studio_motion?.seedEndpoint||'';
  if(id&&!/^ep-[a-zA-Z0-9-]{3,96}$/.test(id))throw Error('Invalid BytePlus endpoint ID');
  return id;
}
export async function legacySandKey(root){
  return (await loadConfig(root)).payload.studio_motion?.magi||'';
}

const writes=new Map();
export async function saveAgentConfig(repoRoot,input){
  const key=path.resolve(repoRoot);
  const next=(writes.get(key)??Promise.resolve()).catch(()=>{}).then(()=>saveUnlocked(repoRoot,input));
  writes.set(key,next);
  try{return await next}finally{if(writes.get(key)===next)writes.delete(key)}
}
async function saveUnlocked(repoRoot,input) {
  const managed=input&&typeof input==='object'&&('connectionEdit' in input||'defaults' in input);
  if(managed){
    if(input.sections && Object.keys(input.sections).length||input.motion)throw Object.assign(Error('Save connection changes separately'),{statusCode:400});
    input={...input,sections:{}};
  }
  if (!input || typeof input !== 'object' || !input.sections || typeof input.sections !== 'object') {
    throw new Error('Configuration sections are required');
  }
  const {configPath, payload} = await loadConfig(repoRoot);
  if(input.motion && input.connectionRevision!==undefined && input.connectionRevision!==registry(payload).revision)
    throw Object.assign(Error('Reload the connection list before saving.'),{statusCode:409,code:'stale_config'});
  if(input.motion && payload.studio_connections)payload.studio_connections.revision=randomBytes(16).toString('hex');
  if(managed)editRegistry(payload,input,vaultKey?{}:process.env);
  else if(!payload.studio_connections)payload.studio_connection_revision=randomBytes(16).toString('hex');
  for (const [section, fields] of Object.entries(SECTION_FIELDS)) {
    const update = input.sections[section];
    if (!update || typeof update !== 'object') continue;
    if(payload.studio_connections?.defaults?.[section]){
      if(update.api_key||update.remove_key==='yes'||fields.some(f=>f in update&&update[f]!==payload[section]?.[f]))
        throw Object.assign(Error('Change this role in Default models.'),{statusCode:409,code:'stale_config'});
      continue;
    }
    const current = payload[section] && typeof payload[section] === 'object' ? payload[section] : {};
    if (vaultKey && update.remove_key==='yes') current.api_key='';
    if (vaultKey && update.base_url && !/^https:\/\//i.test(update.base_url.trim()))throw Error('BYOK requires HTTPS');
    if(typeof update.base_url==='string' && (!update.base_url.trim()||/^https?:\/\//i.test(update.base_url.trim())) &&
        update.base_url.trim().replace(/\/+$/,'')!==(current.base_url||'').replace(/\/+$/,'')){
      const prefix='VIMAX_'+section.toUpperCase();
      if(process.env[prefix+'_BASE_URL']||process.env[prefix+'_API_KEY']||(['llm','image','video'].includes(section)&&process.env.VIMAX_API_KEY))
        throw Error('Endpoint or key set by environment. Change it there first.');
    }
    if('base_url' in update && typeof update.base_url==='string' && (!update.base_url.trim()||/^https?:\/\//i.test(update.base_url.trim())) &&
       update.base_url.trim().replace(/\/+$/,'')!==(current.base_url||'').replace(/\/+$/,'') && current.api_key &&
       (!update.api_key?.trim() || update.api_key.trim()===current.api_key))
      throw Error('Enter a new API key when changing the endpoint.');
    for (const field of fields) {
      if (!(field in update)) continue;
      current[field] = validatedValue(update[field], `${section}.${field}`, 2_048);
    }
    if (typeof update.api_key === 'string' && update.api_key.trim()) {
      delete current.disconnected;
      current.api_key = validatedValue(update.api_key, `${section}.api_key`, 8_192);
    }
    payload[section] = current;
  }
  for(const name of motionProviders){
    const change=input.motion?.[name];
    if(!change)continue;
    if(name==='seedance'&&change.endpoint!==undefined){
      const ep=String(change.endpoint).trim();
      if(ep&&!/^ep-[a-zA-Z0-9-]{3,96}$/.test(ep))throw Error('Use a BytePlus endpoint ID starting with ep-, not a URL.');
      payload.studio_motion??={};
      payload.studio_motion.seedEndpoint=ep;
    }
    if(change.remove===true||change.key?.trim()){
      payload.studio_motion??={};
      payload.studio_motion[name==='magi'?'sandDirect':name]=change.remove===true?'':validatedValue(change.key,'video key',8192);
    }
  }
  const temporaryPath = `${configPath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, seal(stringify(payload, {lineWidth: 0})), {mode: 0o600});
  await rename(temporaryPath, configPath);
  return summarized(repoRoot, publicConfig(payload));
}

async function loadConfig(repoRoot) {
  if(process.env.NEKO_SOCKET&&!vaultKey)throw Error('Account vault locked');
  const configPath = path.join(repoRoot, 'configs', vaultKey?'providers.enc':'agent.local.yaml');
  let text = '';
  try {
    text = unseal(await readFile(configPath, 'utf8'));
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    text = await readFile(path.join(appRoot, 'configs/agent.example.yaml'), 'utf8');
    if(vaultKey){
      const defaults=parse(text)||{};
      for(const name of Object.keys(SECTION_FIELDS))if(defaults[name])delete defaults[name].api_key;
      text=stringify(defaults);
    }
  }
  const payload = text ? parse(text) : {};
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('configs/agent.local.yaml must be a YAML mapping');
  }
  return {configPath, payload};
}

function publicConfig(raw) {
  const payload=materialize(raw);
  const sections = {};
  for (const [section, fields] of Object.entries(SECTION_FIELDS)) {
    const source = ['embedding','reranker'].includes(section) ? raw[section]??{} : payload[section] && typeof payload[section] === 'object' ? payload[section] : {};
    const result = {};
    for (const field of fields) result[field] = typeof source[field] === 'string' ? source[field] : '';
    result.api_key = '';
    result.has_api_key = Boolean(typeof source.api_key === 'string' && source.api_key.trim());
    sections[section] = result;
  }
  const models = composerModels(sections,payload);
  const choices = (kind) => {
    const base = (!vaultKey && process.env['VIMAX_' + kind.toUpperCase() + '_BASE_URL']) || sections[kind].base_url || MODEL_DEFAULTS[kind][1];
    let host;
    try { host = new URL(base).hostname; } catch { /* custom endpoint */ }
    return formats.profiles[formats[kind][host + '/' + models[kind].current]] || ['16:9'];
  };
  const video = choices('video');
  const motion=Object.fromEntries(motionProviders.map(name=>[name,{configured:Boolean(payload.studio_motion?.[name==='magi'?'sandDirect':name]),...(name==='seedance'?{endpoint:payload.studio_motion?.seedEndpoint||''}:{})}]));
  return {...connectionView(raw,MODEL_PRESETS),searchLocked:Object.fromEntries(['embedding','reranker'].map(r=>[r,envLocked(r,vaultKey?{}:process.env)])),sections, models, motion, aspectRatios: choices('image').filter((ratio) => video.includes(ratio))};
}

// Presets are scoped to the existing endpoint; selecting a model never moves a key.
const MODEL_PRESETS = {
  'yunwu.ai': {llm: ['gpt-5.5', 'gpt-4o'], image: ['gemini-3.1-flash-image-preview', 'gemini-2.5-flash-image'], video: ['veo3.1-fast']},
  'openrouter.ai': {
    embedding:['openai/text-embedding-3-small','google/gemini-embedding-2'],reranker:['cohere/rerank-4-fast','cohere/rerank-4-pro'],
    llm: ['google/gemini-3.5-flash', 'openai/gpt-4o', 'google/gemini-2.5-flash', 'minimax/minimax-m4', 'deepseek/deepseek-v4.1-flash-1214'],
    image: ['openai/gpt-image-2', 'google/gemini-nano-banana-3', 'black-forest-labs/flux.2-klein-4b'],
    video: ['google/veo-3.1-lite', 'bytedance/seedance-2.0-fast', 'minimax/hailuo-3-max', 'alibaba/happywan'],
  },
  'generativelanguage.googleapis.com': {embedding:['gemini-embedding-001','gemini-embedding-2'],llm: ['gemini-2.5-flash', 'gemini-2.5-pro'], image: ['gemini-2.5-flash-image'], video: ['gemini-omni-1.2-flash', 'veo-3.1-fast-generate-preview']},
  'api.openai.com': {embedding:['text-embedding-3-small','text-embedding-3-large'],llm: ['gpt-5.5', 'gpt-4o']},
  'api.minimax.io': {llm: ['MiniMax-M3', 'MiniMax-M2.7', 'MiniMax-M2.7-highspeed']},
};
const MODEL_DEFAULTS = {
  llm: ['gpt-5.5', 'https://yunwu.ai/v1'],
  image: ['gemini-3.1-flash-image-preview', 'https://yunwu.ai'],
  video: ['veo3.1-fast', 'https://openrouter.ai/api/v1'],
};

function composerModels(sections,payload) {
  const models = {};
  const env=vaultKey?{}:process.env;
  for (const [kind, [fallbackModel, fallbackUrl]] of Object.entries(MODEL_DEFAULTS)) {
    const prefix = 'VIMAX_' + kind.toUpperCase();
    const override = env[prefix + '_MODEL'];
    const current = override || sections[kind].model || fallbackModel;
    const base = env[prefix + '_BASE_URL'] || sections[kind].base_url || fallbackUrl;
    let host;
    try { host = new URL(base).hostname; } catch { /* custom endpoint without presets */ }
    const own=env[prefix+'_API_KEY']||(kind==='llm'&&env.VIMAX_API_KEY);
    const same=!payload[kind]?.disconnected&&!vaultKey&&kind!=='llm'&&base.replace(/\/+$/,'')===(env.VIMAX_LLM_BASE_URL||sections.llm.base_url||LLM_DEFAULTS.base_url).replace(/\/+$/,'');
    const keySource=own?'environment':sections[kind].has_api_key?'saved':
      same&&(env.VIMAX_LLM_API_KEY||env.VIMAX_API_KEY||sections.llm.has_api_key)?'runtimeShared':'missing';
    models[kind] = {current,keySource,host:host||'', openRouter: /^https:\/\/openrouter\.ai\/api\/v1\/?$/i.test(base), locked: envLocked(kind,env), choices: [...new Set([current, ...(MODEL_PRESETS[host]?.[kind] || [])])]};
  }
  return models;
}

function validatedValue(value, label, maxLength) {
  if (typeof value !== 'string') throw new Error(`${label} must be a string`);
  const normalized = value.trim();
  if (normalized.length > maxLength) throw new Error(`${label} is too long`);
  if (label.endsWith('.base_url') && normalized && !/^https?:\/\//i.test(normalized)) {
    throw new Error(`${label} must use http:// or https://`);
  }
  return normalized;
}

// Public catalog only: never forward credentials or a user-provided endpoint.
let catalogPromise, catalogExpires=0;
export function openRouterCatalog(){
  if(catalogPromise && Date.now()<catalogExpires)return catalogPromise;
  catalogExpires=Date.now()+600000;
  catalogPromise=Promise.all(['models','models?output_modalities=image','videos/models','embeddings/models','rerank/models'].map(async (suffix,i)=>{
    try{
      const r=await fetch('https://openrouter.ai/api/v1/'+suffix,{redirect:'error',signal:AbortSignal.timeout(9000)});
      if(!r.ok)return [];
      const {data}=await r.json();
      return [...new Set(data.filter(m=>i>=2||m.architecture?.output_modalities?.includes(i===0?'text':'image'))
        .map(m=>m.id).filter(id=>typeof id==='string'&&/^[\w.-]+\/[\w.:-]+$/.test(id)))].sort();
    }catch{return []}
  })).then(([llm,image,video,embedding,reranker])=>{
    if(!llm.length||!image.length||!video.length)catalogExpires=0;
    return {llm,image,video,embedding,reranker};
  });
  return catalogPromise;
}

// Provider authentication only: no generation, custom URL, model prompt or response body escapes.
export async function checkRouterKey(root,role,fetchImpl=fetch,env=process.env){
  const {endpoint}=await resolveModelCall(root,role,'byok',env);
  if(!/^https:\/\/openrouter\.ai\/api\/v1\/?$/i.test(endpoint.baseUrl))return {status:'unsupported'};
  const key=endpoint.apiKey?.trim();
  if(!key)return {status:'missing'};
  try{
    const r=await fetchImpl('https://openrouter.ai/api/v1/key',{headers:{Authorization:'Bearer '+key},
      redirect:'error',signal:AbortSignal.timeout(8000)});
    if(!r.ok){await r.body?.cancel();return {status:[401,403].includes(r.status)?'rejected':'unavailable'}}
    const info=await r.json();
    return {status:info?.data&&typeof info.data==='object'&&!Array.isArray(info.data)?'verified':'unavailable'};
  }catch{return {status:'unavailable'}}
}
