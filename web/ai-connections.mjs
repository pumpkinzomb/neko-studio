import {randomUUID} from 'node:crypto';

const roles=['llm','image','video'];
const map=v=>v&&typeof v==='object'&&!Array.isArray(v);
const clean=(v,max=2048)=>typeof v==='string'&&v.trim()&&v.length<=max&&!/[\u0000-\u001f]/.test(v)?v.trim():'';
const invalid=(message='Invalid model selection')=>{throw Object.assign(new Error(message),{statusCode:400,code:'invalid_selection'})};
const normalize=v=>clean(v).replace(/\/+$/,'');
function address(v) {
  const url=normalize(v);
  let u;
  try {u=new URL(url)}catch{invalid('Check the provider URL')}
  if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)invalid('Use a secure provider URL without credentials or query');
  return url;
}
const google='https://generativelanguage.googleapis.com/v1beta';
const router='https://openrouter.ai/api/v1';
const searchRoles=['embedding','reranker'];
function endpoint(base,role){
  return base===google && (role==='llm'||role==='embedding') ? base+'/openai' : base;
}
function searchSupported(base,role){
  return base===router || (role==='embedding' && [google,'https://api.openai.com/v1'].includes(base));
}
const known={
  'https://openrouter.ai/api/v1':['OpenRouter',roles],
  'https://api.openai.com/v1':['OpenAI',['llm']],
  'https://generativelanguage.googleapis.com/v1beta':['Google Gemini',roles],
};
export function envLocked(role,env){
  return ['BASE_URL','MODEL','API_KEY','MODEL_PROVIDER'].some(k=>env['VIMAX_'+role.toUpperCase()+'_'+k])||!!env.VIMAX_API_KEY;
}

// Existing keys are grouped only when both the endpoint and credential match.
// The first read is side-effect free. Materialize on an explicit edit only.
export function registry(payload){
  if(payload.studio_connections){
    const store=payload.studio_connections;
    for(const c of store.entries)if(c.base_url===google&&!c.roles.includes('llm'))c.roles.push('llm');
    return store;
  }
  const entries=[],defaults={};
  for(const role of roles){
    const s=payload[role];
    if(!clean(s?.api_key,8192)||!clean(s.model))continue;
    let base_url;
    try{base_url=address(s.base_url)}catch{continue}
    let c=entries.find(e=>e.base_url===base_url&&e.api_key===s.api_key);
    if(!c){
      const [alias,allowed]=known[base_url]??[new URL(base_url).host,[]];
      const count=entries.filter(e=>e.base_url===base_url).length;
      c={id:'legacy-'+role,name:count?alias+' '+(count+1):alias,base_url,roles:[...allowed],api_key:s.api_key};
      entries.push(c);
    }
    if(!c.roles.includes(role))c.roles.push(role);
    defaults[role]={connectionId:c.id,model:s.model};
  }
  return {entries,defaults,revision:payload.studio_connection_revision||'initial'};
}

export function connectionView(payload,presets){
  const {entries,defaults,revision,search={}}=registry(payload);
  const connections=entries.map(({id,name,base_url,roles,api_key})=>{
    const choices=presets[new URL(base_url).hostname]??{};
    const models=Object.fromEntries(roles.map(role=>[role,[...new Set([
      ...(defaults[role]?.connectionId===id?[defaults[role].model]:[]),...(choices[role]??[])])]]));
    const searchModels=Object.fromEntries(searchRoles.filter(r=>searchSupported(base_url,r)).map(r=>[r,choices[r]??[]]));
    return {id,name,base_url,roles,models,searchModels,has_api_key:!!api_key};
  });
  return {connections,defaults,searchDefaults:search,connectionRevision:revision};
}

// Keep old defaults readable, but do not route new image choices to the legacy fallback.
function mediaAdapter(base,role,model=''){
  const url=normalize(base);
  if(url==='https://generativelanguage.googleapis.com/v1beta')return role==='video' ? !model.trim()||/^(veo-|gemini-omni-)/.test(model.trim()) : !model.trim().startsWith('imagen-');
  return url==='https://openrouter.ai/api/v1'||/(^|\.)yunwu\.ai$/i.test(new URL(url).hostname);
}
function selected(store,role,choice,explicit=false){
  if(!roles.includes(role)||!map(choice)||!clean(choice.model,256)||
    Object.keys(choice).some(k=>!['connectionId','model'].includes(k)))invalid();
  const entry=store.entries.find(c=>c.id===choice.connectionId);
  if(!entry?.api_key||!entry.roles.includes(role))invalid('Connection unavailable for this role');
  if(explicit&&role!=='llm'&&!mediaAdapter(entry.base_url,role,choice.model))invalid('Unsupported media provider or model');
  return entry;
}

export function selections(payload,input,allowed,env){
  if(input===undefined)return {};
  if(!map(input))invalid();
  const store=registry(payload),result={};
  for(const [role,choice] of Object.entries(input)){
    if(!allowed.includes(role)||envLocked(role,env))invalid();
    const entry=selected(store,role,choice,true);
    result[role]={id:entry.id,name:entry.name,model:choice.model.trim(),baseUrl:endpoint(entry.base_url,role),apiKey:entry.api_key};
  }
  return result;
}

export function editRegistry(payload,input,env){
  const store=registry(payload);
  if(input.connectionRevision!==store.revision)
    throw Object.assign(new Error('Reload the connection list before saving.'),{statusCode:409,code:'stale_config'});
  if(('connectionEdit' in input)===('defaults' in input))invalid();
  if('defaults' in input){
    if(!map(input.defaults)||(!Object.keys(input.defaults).length&&!map(input.searchDefaults)))invalid();
    if(input.searchDefaults!==undefined){
      if(!map(input.searchDefaults))invalid();
      store.search??={};
      for(const [role,choice] of Object.entries(input.searchDefaults)){
        if(!searchRoles.includes(role)||envLocked(role,env))invalid();
        if(choice===null){delete store.search[role];continue;}
        const entry=store.entries.find(c=>c.id===choice?.connectionId);
        if(!entry?.api_key||!searchSupported(entry.base_url,role)||!clean(choice.model,256)||input.searchConsent?.[role]!==true)
          invalid('Confirm the search provider and model');
        store.search[role]={connectionId:entry.id,model:choice.model.trim()};
      }
    }
    for(const [role,choice] of Object.entries(input.defaults)){
      const entry=selected(store,role,choice,true);
      if(envLocked(role,env))invalid('Role locked by environment');
      store.defaults[role]={connectionId:entry.id,model:choice.model.trim()};
    }
  }else{
    const edit=input.connectionEdit;
    if(!map(edit)||!['add','update','remove'].includes(edit.action))invalid();
    const old=store.entries.find(c=>c.id===edit.id);
    if(edit.action!=='add'&&!old)invalid('Connection no longer exists');
    const used=roles.filter(role=>old&&store.defaults[role]?.connectionId===old.id);
    if(edit.action==='remove'){
      const linked=searchRoles.filter(r=>store.search?.[r]?.connectionId===old.id);
      if(linked.length&&edit.clearDefaults!==true)invalid('Disconnect search first');
      for(const r of linked)delete store.search[r];
      if(used.length&&edit.clearDefaults!==true)invalid('Choose another default before removing this connection');
      for(const role of used){
        delete store.defaults[role];
        const section=payload[role]??={};
        delete section.api_key;
        section.base_url='';
        section.model='';
        section.disconnected=true;
      }
      store.entries=store.entries.filter(c=>c!==old);
    }else{
      const adding=edit.action==='add';
      if(adding&&edit.id!==undefined)invalid();
      const name=clean(edit.name??old?.name,96),base_url=address(edit.base_url??old?.base_url);
      if(!name||store.entries.some(c=>c!==old&&c.name.toLowerCase()===name.toLowerCase()))invalid('Choose a unique connection name');
      const api_key=edit.api_key===undefined||edit.api_key===''?old?.api_key:clean(edit.api_key,8192);
      if(!api_key)invalid('Enter a new API key');
      if(old&&old.base_url!==base_url)invalid('Add a separate connection for another endpoint');
      const supported=known[base_url]?.[1]??roles.filter(r=>r==='llm'||mediaAdapter(base_url,r));
      const list=edit.roles??old?.roles??supported;
      if(!Array.isArray(list)||!list.length||list.some(r=>!supported.includes(r)&&!old?.roles.includes(r))||
        used.some(role=>!list.includes(role)))invalid('Check supported roles and defaults');
      const entry={id:old?.id??randomUUID(),name,base_url,api_key,roles:[...new Set(list)]};
      if(old)store.entries[store.entries.indexOf(old)]=entry;
      else store.entries.push(entry);
    }
  }
  store.revision=randomUUID();
  payload.studio_connections=store;
  // Existing runtime consumers still read role sections. Secrets live only in the registry.
  for(const [role,choice] of Object.entries(store.defaults)){
    const entry=selected(store,role,choice);
    const section=payload[role]??={};
    delete section.disconnected;
    section.model=choice.model;section.base_url=entry.base_url;
    if(role==='llm'&&input.defaults?.llm)section.model_provider='openai';
    delete section.api_key;
  }
}

export function materialize(payload){
  const store=payload.studio_connections;
  if(!store)return payload;
  const copy={...payload};
  for(const [role,choice] of Object.entries(store.defaults)){
    const entry=selected(store,role,choice);
    copy[role]={...payload[role],model:choice.model,base_url:endpoint(entry.base_url,role),api_key:entry.api_key};
  }
  for(const [role,choice] of Object.entries(store.search??{})){
    const entry=store.entries.find(c=>c.id===choice.connectionId);
    if(!entry?.api_key||!searchSupported(entry.base_url,role))invalid();
    copy[role]={model_provider:'openai',model:choice.model,base_url:endpoint(entry.base_url,role),api_key:entry.api_key};
  }
  return copy;
}
