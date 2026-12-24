import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {getArtifacts, uploadWorkspaceFile} from '../api';
import {
  bindingAttach,
  bindingDetach,
  bindingKey,
  bindingMove, bindingReplace,
  hasReferenceScope,
  isUploadImagePath,
  mutateBinding,
  mutateTray,
  readBinding,
  readTray,
  resolveReferences,
  trayAdd,
  trayKey,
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

/**
 * Tray and binding are read from storage on every revision, so storage stays
 * the single source of truth across tabs, shots and late upload replies.
 */
export function useShotReferences(projectId: string, shotId: string | undefined) {
  const storage = useMemo(browserStorage, []);
  const scoped = hasReferenceScope(projectId);
  const [revision, setRevision] = useState(0);
  const [files, setFiles] = useState<Files>({status: scoped ? 'loading' : 'idle', images: null});
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<ReferenceProblem>();
  const request = useRef(0);
  const uploadBusy = useRef(false);

  const tray = useMemo(() => scoped ? readTray(storage, projectId) : EMPTY_TRAY, [storage, projectId, scoped, revision]);
  const binding = useMemo(() => scoped ? readBinding(storage, projectId, shotId) : [], [storage, projectId, shotId, scoped, revision]);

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
    return () => { request.current += 1; };
  }, [refresh]);

  useEffect(() => {
    if (!scoped) return;
    const trayEntry = trayKey(projectId);
    const shotEntry = bindingKey(projectId, shotId);
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === trayEntry || event.key === shotEntry) setRevision((value) => value + 1);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [projectId, shotId, scoped]);

  const resolved = useMemo<ResolvedReference[]>(() => {
    const references = resolveReferences(binding, tray, files.images);
    // A file not listed yet while a reload runs is unconfirmed, not gone.
    return files.status === 'loading' ? references.map((reference) => reference.status === 'missing' ? {...reference, status: 'unknown' as const} : reference) : references;
  }, [binding, tray, files]);

  function commit(ok: boolean) {
    if (!ok) setProblem({key: 'storageFailed'});
    setRevision((value) => value + 1);
  }

  const changeTray = (change: (tray: ReferenceTray) => ReferenceTray) => commit(mutateTray(storage, projectId, change));
  const changeBinding = (change: (binding: string[]) => string[]) => commit(mutateBinding(storage, projectId, shotId, change));

  /** Only files the person picked are uploaded; each lands in this project's tray. */
  async function upload(list: FileList | File[]) {
    if (!scoped || uploadBusy.current) return;
    const owner = projectId;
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
          if (isUploadImagePath(stored.path)) commit(mutateTray(storage, owner, (tray) => trayAdd(tray, stored.path)));
          else setProblem({key: 'notImage', name: file.name});
        } catch (failure) {
          setProblem({key: 'uploadFailed', reason: failure instanceof Error ? failure.message : String(failure)});
        }
      }
    } finally {
      uploadBusy.current = false;
      setUploading(false);
      void refresh();
    }
  }

  return {
    scoped,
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
    removeFromTray: (path: string) => changeTray((current) => trayRemove(current, path)),
    attach: (path: string) => changeBinding((current) => bindingAttach(current, path)),
    detach: (path: string) => changeBinding((current) => bindingDetach(current, path)),
    replace:(from:string,to:string)=>changeBinding(current=>bindingReplace(current,from,to)),
    move: (path: string, offset: -1 | 1) => changeBinding((current) => bindingMove(current, current.indexOf(path), offset)),
  };
}

export type ShotReferences = ReturnType<typeof useShotReferences>;
