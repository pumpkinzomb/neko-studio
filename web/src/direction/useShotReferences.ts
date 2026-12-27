import {useProjectReferences} from './useProjectReferences';
import {shotBinding} from './projectReferences';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {getArtifacts, uploadWorkspaceFile} from '../api';
import {
  bindingAttach,
  bindingDetach,
  bindingKey,
  bindingMove, bindingReplace,
  hasReferenceScope,
  isUploadImagePath,
  mutateBinding, mutateTray, trayKey,
  readReferenceSnapshot,
  resolveReferences,
  trayAdd,
  trayRemove,
  trayUpdate,
  uploadImages,
  type ReferenceAsset,
  type ReferenceTray,
  type RefStorage,
  type ResolvedReference,
} from './references';

function browserStorage(): RefStorage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

type Files = {status: 'idle' | 'loading' | 'ready' | 'error'; images: Map<string, string> | null};
export type ReferenceProblem = {key: 'uploadFailed' | 'notImage' | 'storageFailed'; name?: string; reason?: string};

const EMPTY_TRAY: ReferenceTray = {assets: []};

export function useShotReferences(projectId:string,shotId:string|undefined,productionIds:string[],registrationOnly=false) {
  const storage = useMemo(browserStorage, []);
  const scoped = hasReferenceScope(projectId);
  const [revision, setRevision] = useState(0);
  const [files, setFiles] = useState<Files>({status: scoped ? 'loading' : 'idle', images: null});
  const [uploading, setUploading] = useState(false);
  const [noteEdit,setNoteEdit]=useState<{path:string;value:string;version:number;original:string}>();
  const [problem, setProblem] = useState<ReferenceProblem>();
  const request = useRef(0);
  const uploadBusy = useRef(false);

  const project=useProjectReferences(projectId,productionIds,storage,uploadBusy);
  const server=project.data;
  const draft=!shotId&&!registrationOnly;
  const snapshot=useMemo(()=>draft?readReferenceSnapshot(storage,projectId,[undefined]):undefined,[draft,storage,projectId,revision]);
  const localTray=draft&&!productionIds.length;
  const tray=useMemo(()=>{
    return localTray?snapshot?.tray??EMPTY_TRAY:server??EMPTY_TRAY;
  },[localTray,snapshot,server]);
  const binding=shotId&&server?shotBinding(server,shotId):snapshot?.bindings.get('_draft')??[];
  const missing=draft?[]:shotId?project.missing.filter(id=>id===shotId):project.missing;
  const storageReady=!!server&&!project.error&&(!draft||!!snapshot)&&problem?.key!=='storageFailed';
  function isCurrent(){
    if(noteEdit||!storageReady||!project.isCurrent()||uploadBusy.current||missing.length)return false;
    if(shotId)return productionIds.includes(shotId);
    const latest=readReferenceSnapshot(storage,projectId,[undefined]);
    return !!latest&&JSON.stringify(latest.bindings.get('_draft'))===JSON.stringify(binding)&&
      (!localTray||JSON.stringify(latest.tray)===JSON.stringify(snapshot?.tray));
  }

  const refresh = useCallback(async () => {
    if (!scoped) return;
    const mine = ++request.current;
    setFiles((current) => ({...current, status: 'loading'}));
    try {
      const {artifacts} = await getArtifacts(projectId);
      if (mine === request.current) setFiles({status: 'ready', images: uploadImages(artifacts)});
    } catch {
      if (mine === request.current) setFiles({status: 'error', images: null});
    }
  }, [projectId, scoped]);

  useEffect(() => {
    void refresh();
    // Bumping the counter makes any reply still in flight land nowhere.
    const onFocus=()=>void refresh();
    window.addEventListener('focus',onFocus);
    return () => { request.current += 1; window.removeEventListener('focus',onFocus); };
  }, [refresh]);

  useEffect(() => {
    if (!scoped) return;
    const onStorage=(event:StorageEvent)=>{
      if(event.key===null||event.key===trayKey(projectId)||event.key===bindingKey(projectId,undefined))setRevision(value=>value+1);
    };
    window.addEventListener('storage',onStorage);
    return()=>window.removeEventListener('storage',onStorage);
  },[projectId,scoped]);

  const resolved = useMemo<ResolvedReference[]>(() => {
    const references = resolveReferences(binding, tray, files.images);
    // A file not listed yet while a reload runs is unconfirmed, not gone.
    return files.status === 'loading' ? references.map((reference) => reference.status === 'missing' ? {...reference, status: 'unknown' as const} : reference) : references;
  }, [binding, tray, files]);

  const changeTray=(change:(tray:ReferenceTray)=>ReferenceTray)=>{
    if(!server)return;
    if(localTray){
      const ok=mutateTray(storage,projectId,change);
      if(!ok)setProblem({key:'storageFailed'});
      setRevision(value=>value+1);
      return;
    }
    const {assets}=change(server);
    return project.save({action:'save',assets});
  };
  function changeBinding(change:(paths:string[])=>string[]){
    if(!storageReady||project.busy)return;
    if(shotId){
      void project.save({action:'save',bindings:{[shotId]:change(binding)}});
    }else if(draft){
      if(!mutateBinding(storage,projectId,undefined,change))setProblem({key:'storageFailed'});
      setRevision(value=>value+1);
    }
  }

  /** Only files the person picked are uploaded; each lands in this project's tray. */
  async function upload(list: FileList | File[]) {
    if (!scoped || !storageReady || project.busy || uploadBusy.current) return;
    const owner = projectId;
    const paths:string[]=[];
    uploadBusy.current = true;
    setUploading(true);
    setProblem(undefined);
    try {
      for (const file of Array.from(list)) {
        if (!file.type.startsWith('image/') || !isUploadImagePath('uploads/' + file.name.replace(/[/\\]/g, '_'))) {
          setProblem({key: 'notImage', name: file.name});
          continue;
        }
        try {
          const {file: stored} = await uploadWorkspaceFile(owner, file);
          if (isUploadImagePath(stored.path)) paths.push(stored.path);
          else setProblem({key: 'notImage', name: file.name});
        } catch (failure) {
          setProblem({key: 'uploadFailed', reason: failure instanceof Error ? failure.message : String(failure)});
        }
      }
      if(paths.length)await changeTray(tray=>paths.reduce((result,path)=>trayAdd(result,path),tray));
    } finally {
      uploadBusy.current = false;
      setUploading(false);
      void refresh();
    }
  }

  return {
    scoped,
    revision,
    referenceVersion:server?.version,
    storageReady,
    localTray,
    hasData:!!server,
    legacy:project.legacy,
    busy:project.busy,
    noteEdit,
    editNote:(asset:ReferenceAsset,value:string)=>{
      setNoteEdit(old=>value===asset.note?undefined:old?.path===asset.path?{...old,value}:
        {path:asset.path,value,version:server?.version??0,original:asset.note});
    },
    cancelNote:()=>setNoteEdit(undefined),
    saveNote:async()=>{
      if(!noteEdit||!server||project.busy||!storageReady)return;
      const asset=tray.assets.find(row=>row.path===noteEdit.path);
      if(!asset||asset.note!==noteEdit.original||server.version!==noteEdit.version)return;
      const saved=await changeTray(current=>trayUpdate(current,noteEdit.path,{note:noteEdit.value}));
      const confirmed=localTray?readReferenceSnapshot(storage,projectId,[])?.tray:saved;
      if(confirmed?.assets.some(row=>row.path===noteEdit.path&&row.note===noteEdit.value))setNoteEdit(undefined);
    },
    error:project.error,
    missing,
    accept:()=>project.accept(missing),
    isCurrent,
    recheckStorage:()=>{setProblem(undefined);setRevision(value=>value+1);project.recheck();},
    readShots:(ids:string[])=>new Map<string,string[]>(server?ids.map(id=>[id,shotBinding(server,id)]):[]),
    replaceForShots:async(ids:string[],from:string,to:string)=>{
      if(files.status!=='ready'||!files.images?.has(to)||project.missing.length)return [];
      const data=await project.save({action:'replace',shots:ids,from,to});
      if(!data||!server)return [];
      return ids.filter(id=>JSON.stringify(shotBinding(data,id))===JSON.stringify(bindingReplace(shotBinding(server,id),from,to)));
    },
    tray,
    binding,
    resolved,
    files,
    uploading,
    problem,
    clearProblem: () => setProblem(undefined),
    refresh,
    upload,
    addToTray: (path: string) => changeTray((current) => trayAdd(current, path)),
    updateAsset: (path: string, change: Partial<Omit<ReferenceAsset, 'path'>>) => changeTray((current) => trayUpdate(current, path, change)),
    removeMissing: (paths:string[]) => changeTray(current=>({assets:current.assets.filter(asset=>!paths.includes(asset.path))})),
    removeFromTray: (path: string) => changeTray((current) => trayRemove(current, path)),
    attach: (path: string) => changeBinding((current) => bindingAttach(current, path)),
    detach: (path: string) => changeBinding((current) => bindingDetach(current, path)),
    replace:(from:string,to:string)=>changeBinding(current=>bindingReplace(current,from,to)),
    move: (path: string, offset: -1 | 1) => changeBinding((current) => bindingMove(current, current.indexOf(path), offset)),
  };
}

export type ShotReferences = ReturnType<typeof useShotReferences>;
