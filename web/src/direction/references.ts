// Shared reference operations and v1 browser storage for migration and standalone drafts.
// Pure: no React, no DOM, no network.
import type {Locale} from '../i18n';
import type {Artifact} from '../types';

export const REFERENCE_KINDS = ['character', 'product', 'location', 'prop'] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

export type ReferenceAsset = {path: string; kind: ReferenceKind; note: string};
export type ReferenceTray = {assets: ReferenceAsset[]};
export type RefStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const MAX_TRAY_ASSETS = 48;
export const MAX_SHOT_REFERENCES = 9;
export const MAX_NOTE_LENGTH = 280;
const STORAGE_VERSION = 1;
const DRAFT_SHOT = '_draft';
const IMAGE_PATH = /^uploads\/[^/\\]+\.(png|jpe?g|webp|gif|avif)$/i;

import {generatedAsset} from '../../asset-paths.mjs';
export function isUploadImagePath(path: unknown): path is string {
  return typeof path === 'string' && IMAGE_PATH.test(path) && !path.includes('..') && !/[\u0000-\u001f]/.test(path);
}

export function isReferenceImagePath(path: unknown): path is string {
  return isUploadImagePath(path) || (typeof path === 'string' && generatedAsset(path) && /\.(png|jpe?g|webp|gif)$/i.test(path));
}

export function fileName(path: string) {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** No tray without a real project: the scratch planner has no uploads folder. */
export function hasReferenceScope(projectId: string | undefined): projectId is string {
  return !!projectId && projectId.trim() === projectId;
}

export function trayKey(projectId: string) {
  return `neko-studio.direction.v${STORAGE_VERSION}.tray.${encodeURIComponent(projectId)}`;
}

/** `shotId` is the production shot open in the editor, or undefined for the standalone draft. */
export function bindingKey(projectId: string, shotId: string | undefined) {
  return `neko-studio.direction.v${STORAGE_VERSION}.shot.${encodeURIComponent(projectId)}.${encodeURIComponent(shotId || DRAFT_SHOT)}`;
}

function cleanNote(note: unknown) {
  return typeof note === 'string' ? note.slice(0, MAX_NOTE_LENGTH) : '';
}

function isKind(kind: unknown): kind is ReferenceKind {
  return (REFERENCE_KINDS as readonly unknown[]).includes(kind);
}

function parseJson(raw: string | null | undefined): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** Keeps every well-formed asset; drops the rest instead of discarding the tray. */
export function parseTray(raw: string | null | undefined): ReferenceTray {
  const value = parseJson(raw);
  const list = value && typeof value === 'object' && Array.isArray((value as {assets?: unknown}).assets) ? (value as {assets: unknown[]}).assets : [];
  const seen = new Set<string>();
  const assets: ReferenceAsset[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const {path, kind, note} = item as Record<string, unknown>;
    if (!isReferenceImagePath(path) || seen.has(path)) continue;
    seen.add(path);
    assets.push({path, kind: isKind(kind) ? kind : 'character', note: cleanNote(note)});
    if (assets.length >= MAX_TRAY_ASSETS) break;
  }
  return {assets};
}

export function parseBinding(raw: string | null | undefined): string[] {
  const value = parseJson(raw);
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isReferenceImagePath))].slice(0, MAX_SHOT_REFERENCES);
}

export function trayAdd(tray: ReferenceTray, path: string, kind: ReferenceKind = 'character'): ReferenceTray {
  if (!isReferenceImagePath(path) || tray.assets.some((asset) => asset.path === path) || tray.assets.length >= MAX_TRAY_ASSETS) return tray;
  return {assets: [...tray.assets, {path, kind, note: ''}]};
}

export function trayUpdate(tray: ReferenceTray, path: string, change: Partial<Omit<ReferenceAsset, 'path'>>): ReferenceTray {
  return {
    assets: tray.assets.map((asset) => asset.path !== path ? asset : {
      path,
      kind: change.kind !== undefined && isKind(change.kind) ? change.kind : asset.kind,
      note: change.note !== undefined ? cleanNote(change.note) : asset.note,
    }),
  };
}

export function trayRemove(tray: ReferenceTray, path: string): ReferenceTray {
  return {assets: tray.assets.filter((asset) => asset.path !== path)};
}

export function bindingAttach(binding: string[], path: string): string[] {
  if (!isReferenceImagePath(path) || binding.includes(path) || binding.length >= MAX_SHOT_REFERENCES) return binding;
  return [...binding, path];
}

export function bindingDetach(binding: string[], path: string): string[] {
  return binding.filter((item) => item !== path);
}

export function bindingReplace(binding:string[],from:string,to:string){
  if(!binding.includes(from)||binding.includes(to)||!isReferenceImagePath(to))return binding;
  return binding.map(p=>p===from?to:p);
}

export function bindingMove(binding: string[], index: number, offset: -1 | 1): string[] {
  const to = index + offset;
  if (index < 0 || index >= binding.length || to < 0 || to >= binding.length) return binding;
  const next = [...binding];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

// ---------------------------------------------------------------------------
// Storage. Every write re-reads the latest value first, so another tab or an
// upload that finished late cannot be overwritten by a stale copy.

export function readTray(storage: RefStorage | undefined, projectId: string): ReferenceTray {
  try {
    return parseTray(storage?.getItem(trayKey(projectId)));
  } catch {
    return {assets: []};
  }
}

export function readBinding(storage: RefStorage | undefined, projectId: string, shotId: string | undefined): string[] {
  try {
    return parseBinding(storage?.getItem(bindingKey(projectId, shotId)));
  } catch {
    return [];
  }
}

/** Returns false when the browser refuses to store the change. */
export function mutateTray(storage: RefStorage | undefined, projectId: string, change: (tray: ReferenceTray) => ReferenceTray): boolean {
  if (!storage || !hasReferenceScope(projectId)) return false;
  try {
    const current = readReferenceSnapshot(storage, projectId, []);
    if (!current) return false;
    const next = change(current.tray);
    if (next.assets.length) storage.setItem(trayKey(projectId), JSON.stringify(next));
    else storage.removeItem(trayKey(projectId));
    return true;
  } catch {
    return false;
  }
}

export function mutateBinding(storage: RefStorage | undefined, projectId: string, shotId: string | undefined, change: (binding: string[]) => string[]): boolean {
  if (!storage || !hasReferenceScope(projectId)) return false;
  try {
    const current = readReferenceSnapshot(storage,projectId,[shotId]);
    if (!current) return false;
    const next = change(current.bindings.get(shotId??DRAFT_SHOT) ?? []);
    if (next.length) storage.setItem(bindingKey(projectId, shotId), JSON.stringify(next));
    else storage.removeItem(bindingKey(projectId, shotId));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Resolving against the project's files.

/** Upload images the server listed, by project-relative path → thumbnail URL. */
export function uploadImages(artifacts: readonly Artifact[]): Map<string, string> {
  const images = new Map<string, string>();
  for (const artifact of artifacts) {
    if (artifact.kind === 'image' && isReferenceImagePath(artifact.path)) images.set(artifact.path, artifact.previewUrl || artifact.url);
  }
  return images;
}

/**
 * `ok`: in the tray and on disk. `missing`: the file is gone. `untracked`:
 * removed from the tray. `unknown`: the file list could not be loaded.
 */
export type ReferenceStatus = 'ok' | 'missing' | 'untracked' | 'unknown';
export type ResolvedReference = {path: string; name: string; asset?: ReferenceAsset; thumbnail?: string; status: ReferenceStatus};

export function resolveReferences(binding: readonly string[], tray: ReferenceTray, images: Map<string, string> | null): ResolvedReference[] {
  return binding.map((path) => {
    const asset = tray.assets.find((item) => item.path === path);
    const thumbnail = images?.get(path);
    const status: ReferenceStatus = !asset ? 'untracked' : !images ? 'unknown' : thumbnail ? 'ok' : 'missing';
    return {path, name: fileName(path), asset, thumbnail, status};
  });
}

/** Media accepted by the existing motion reference-to-keyframe workflow. */
export function supportsMotionReferences(references: readonly ResolvedReference[]) {
  return references.length <= MAX_SHOT_REFERENCES && references.every(r => r.status === 'ok' && r.asset && /\.(png|webp|jpe?g)$/i.test(r.path));
}

type BlockLabels = {heading: string; image: string; file: string; kinds: Record<ReferenceKind, string>};

const BLOCK_LABELS: Record<Locale, BlockLabels> = {
  en: {
    heading: 'Reference images (not included in this text; add them to the generator in this order):',
    image: 'Image',
    file: 'file',
    kinds: {character: 'Character', product: 'Product', location: 'Location', prop: 'Prop'},
  },
  ko: {
    heading: '참고 이미지 (이 텍스트에는 포함되지 않음; 생성 도구에 아래 순서대로 직접 추가):',
    image: '이미지',
    file: '파일',
    kinds: {character: '캐릭터', product: '제품', location: '장소', prop: '소품'},
  },
};

/**
 * The block appended to the copyable prompt. Only references confirmed on disk
 * are numbered, and only file names appear, never a path outside the project.
 */
export function referenceBlock(references: readonly ResolvedReference[], locale: Locale): string {
  const label = BLOCK_LABELS[locale];
  const usable = references.filter((reference) => reference.status === 'ok' && reference.asset);
  if (!usable.length) return '';
  const lines = usable.map((reference, index) => {
    const asset = reference.asset!;
    const note = asset.note.replace(/\s+/g, ' ').trim();
    return `[${label.image} ${index + 1}] ${label.kinds[asset.kind]}${note ? ` — ${note}` : ''} (${label.file}: ${reference.name})`;
  });
  return [label.heading, ...lines].join('\n');
}

export function withReferences(prompt: string, block: string) {
  return block ? `${prompt}\n\n${block}` : prompt;
}

export type ReferenceSnapshot = {tray:ReferenceTray; bindings:Map<string,string[]>};
export function readReferenceSnapshot(storage:RefStorage | undefined, projectId:string, ids:readonly (string|undefined)[]): ReferenceSnapshot | undefined {
  if(!storage||!hasReferenceScope(projectId))return undefined;
  try {
    const raw=storage.getItem(trayKey(projectId));
    if(raw!==null&&!Array.isArray((JSON.parse(raw) as ReferenceTray | null)?.assets))return undefined;
    const bindings=new Map<string,string[]>();
    for(const id of ids){
      const value=storage.getItem(bindingKey(projectId,id));
      if(value!==null){
        const parsed:unknown=JSON.parse(value);
        if(!Array.isArray(parsed)||!parsed.every(isReferenceImagePath)||parsed.length>MAX_SHOT_REFERENCES||new Set(parsed).size!==parsed.length)return undefined;
      }
      bindings.set(id??DRAFT_SHOT,parseBinding(value));
    }
    return {tray:parseTray(raw),bindings};
  }catch{return undefined;}
}

/** Each shot is its own local write. Failed or stale shots can be selected again after re-reading. */
export function replaceReferenceBindings(storage:RefStorage | undefined, projectId:string, ids:readonly string[], from:string,to:string, expected:ReadonlyMap<string,string[]>) {
  const changed:string[]=[];
  if(!storage)return changed;
  for(const id of new Set(ids)){
    const snapshot=readReferenceSnapshot(storage,projectId,[id]);
    const previous=snapshot?.bindings.get(id);
    if(!previous||JSON.stringify(previous)!==JSON.stringify(expected.get(id))||!snapshot?.tray.assets.some(asset=>asset.path===to))continue;
    const next=bindingReplace(previous,from,to);
    if(next===previous)continue;
    try{
      storage.setItem(bindingKey(projectId,id),JSON.stringify(next));
      changed.push(id);
    }catch{/* The old binding remains available for a deliberate retry. */}
  }
  return changed;
}
