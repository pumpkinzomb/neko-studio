import {bindingKey, isReferenceImagePath, MAX_NOTE_LENGTH, MAX_SHOT_REFERENCES, MAX_TRAY_ASSETS,
  readReferenceSnapshot, REFERENCE_KINDS, type ReferenceAsset, type RefStorage} from './references';

export type ProjectReferences = {
  version:number;
  imported:boolean;
  assets:ReferenceAsset[];
  bindings:Record<string,string[]>;
};
export type ReferenceEdit =
  | {action:'import'; assets:ReferenceAsset[]; bindings:Record<string,string[]>}
  | {action:'save'; assets:ReferenceAsset[]}
  | {action:'save'; bindings:Record<string,string[]>}
  | {action:'replace'; from:string; to:string; shots:string[]};

export function checkedReferences(state:ProjectReferences) {
  if(!Number.isSafeInteger(state?.version)||state.version<0||typeof state.imported!=='boolean'||
    !Array.isArray(state.assets)||state.assets.length>MAX_TRAY_ASSETS||
    !state.assets.every(a=>isReferenceImagePath(a?.path)&&REFERENCE_KINDS.includes(a.kind)&&typeof a.note==='string'&&a.note.length<=MAX_NOTE_LENGTH)||
    new Set(state.assets.map(a=>a.path)).size!==state.assets.length||
    !state.bindings||typeof state.bindings!=='object'||Array.isArray(state.bindings)||
    !Object.values(state.bindings).every(paths=>Array.isArray(paths)&&paths.length<=MAX_SHOT_REFERENCES&&
      paths.every(isReferenceImagePath)&&new Set(paths).size===paths.length))throw Error('invalid');
  return state;
}

export async function projectReferences(id:string,signal?:AbortSignal,edit?:ReferenceEdit & {version:number}) {
  const response=await fetch('/api/shot-references?session='+encodeURIComponent(id),{
    signal,cache:'no-store',mode:'same-origin',
    ...(edit?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(edit)}:{}),
  });
  if(!response.ok)throw Error(response.status===409?'conflict':response.status===404?'project':response.status===400?'invalid':'unavailable');
  const state=checkedReferences(await response.json());
  if(edit&&state.version<edit.version)throw Error('conflict');
  return state;
}

export function legacyReferences(storage:RefStorage|undefined,id:string,shots:string[]){
  const ids=shots.filter(shot=>shot&&shot!=='_draft');
  const source=readReferenceSnapshot(storage,id,ids);
  if(!source)throw Error('local');
  const bindings=Object.fromEntries([...source.bindings].filter(([,paths])=>paths.length));
  return {assets:source.tray.assets,bindings};
}

// Keep v1 intact. A receipt only acknowledges this browser's exact legacy list,
// so a later server edit or detach never triggers a second import.
export function migrationGaps(storage:RefStorage,id:string,legacy:Record<string,string[]>,state:ProjectReferences,accept=false){
  const missing:string[]=[];
  for(const [shot,paths] of Object.entries(legacy)){
    const key='migrated.'+bindingKey(id,shot);
    const raw=JSON.stringify(paths);
    if(storage.getItem(key)===raw)continue;
    const supplied=Object.hasOwn(state.bindings,shot)?state.bindings[shot]:[];
    if(accept||JSON.stringify(supplied)===raw)storage.setItem(key,raw);
    else missing.push(shot);
  }
  return missing;
}

export function shotBinding(state:ProjectReferences,shot:string){
  return Object.hasOwn(state.bindings,shot)?state.bindings[shot]:[];
}

export function confirmLegacyBindings(storage:RefStorage,id:string,ids:string[],displayed:ReturnType<typeof legacyReferences>,state:ProjectReferences){
  const current=legacyReferences(storage,id,ids);
  if(JSON.stringify(current.assets)!==JSON.stringify(displayed.assets)||
     ids.some(shot=>JSON.stringify(current.bindings[shot])!==JSON.stringify(displayed.bindings[shot])))return false;
  migrationGaps(storage,id,current.bindings,state,true);
  return true;
}
