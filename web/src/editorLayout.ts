// Presentation rules of the full-screen manual editor: panel sizes, media filters,
// plain view labels and the export destination. No timeline data is read or written here.
import type {RenderState} from './renderDevice';
import type {Target} from './manualModel';
import type {Artifact} from './types';

export type PanelSizes = {media: number; inspector: number; timeline: number};
export const DEFAULT_SIZES: PanelSizes = {media: 288, inspector: 340, timeline: 320};
const LIMITS = {media: [200, 520], inspector: [260, 560], timeline: [180, 720]} as const;
/** The player keeps at least this much room next to and above the panels. */
export const PLAYER_MIN = {width: 360, height: 240};

/** Clamps stored or dragged panel sizes so the player keeps its minimum room in this viewport. */
export function fitSizes(wanted: Partial<PanelSizes>, viewport: {width: number; height: number}, chrome = {top: 52, ai: 0}): PanelSizes {
  const pick = (k: keyof PanelSizes) => {
    const v = Number(wanted[k]);
    const [min, max] = LIMITS[k];
    return Math.round(Math.max(min, Math.min(max, Number.isFinite(v) && v > 0 ? v : DEFAULT_SIZES[k])));
  };
  let {media, inspector, timeline} = {media: pick('media'), inspector: pick('inspector'), timeline: pick('timeline')};
  const spareWidth = viewport.width - chrome.ai - PLAYER_MIN.width - media - inspector;
  if (spareWidth < 0) {
    // Shrink both side panels in proportion, never below their minimum.
    const cut = -spareWidth, total = media + inspector;
    media = Math.max(LIMITS.media[0], Math.round(media - cut * media / total));
    inspector = Math.max(LIMITS.inspector[0], Math.round(inspector - cut * inspector / total));
  }
  timeline = Math.max(LIMITS.timeline[0], Math.min(timeline, viewport.height - chrome.top - PLAYER_MIN.height));
  return {media, inspector, timeline};
}

export function readSizes(raw: string | null): Partial<PanelSizes> {
  try {
    const value = JSON.parse(raw ?? 'null');
    return value && typeof value === 'object' ? value : {};
  } catch { return {}; }
}

export type MediaFilter = 'all' | 'video' | 'image' | 'audio' | 'ai';
import {isSound} from './tracks';
export const isGenerated = (f: Pick<Artifact, 'path'>) => /^uploads\/neko-(magi|seedance)-/.test(f.path) || f.path.startsWith('production/');
export function inFilter(f: Pick<Artifact, 'path' | 'kind'>, filter: MediaFilter) {
  if (filter === 'all') return true;
  if (filter === 'ai') return isGenerated(f);
  if (filter === 'audio') return isSound(f.path);
  if (filter === 'image') return f.kind === 'image';
  return f.kind === 'video' && !isGenerated(f);
}
/** Filter chips with their counts. Empty categories are left out; "All" is shown once there is any media. */
export function mediaFilters(assets: Pick<Artifact, 'path' | 'kind'>[]) {
  if (!assets.length) return [];
  const ids: MediaFilter[] = ['all', 'video', 'image', 'audio', 'ai'];
  return ids.map(id => ({id, count: assets.filter(f => inFilter(f, id)).length})).filter(x => x.id === 'all' || x.count > 0);
}

/** Plain names for the edit view (aspect) and export formats. */
export function viewLabel(target: Target, ko: boolean) {
  const names: Record<Target, [string, string]> = {
    none: ['원본 비율', 'Original ratio'],
    shorts: ['YouTube 쇼츠 · 9:16', 'YouTube Shorts · 9:16'],
    reels: ['인스타그램 릴스 · 9:16', 'Instagram Reels · 9:16'],
    tiktok: ['틱톡 · 9:16', 'TikTok · 9:16'],
  };
  return names[target][ko ? 0 : 1];
}
/** Formats that keep the framing of the current edit view: the original ratio alone, or the 9:16 family. */
export const fitsView = (view: Target, target: Target) => (view === 'none') === (target === 'none');

export type Destination = 'pc' | 'pc-queue' | 'local' | 'server';
export type DestinationReason = 'offline' | 'linked-local' | 'too-many-clips' | 'not-localhost' | 'no-local-files' | 'missing-local';
export type DestinationOption = {id: Destination; available: boolean; reason?: DestinationReason};

/**
 * Export destinations of this edit and the one picked automatically. Same paths as before:
 * pc/pc-queue → POST /api/render-jobs, local → /api/local-render, server → /api/cut.
 * The automatic pick follows exportChoice(): a render PC that is online (or the only way to
 * reach device-linked files) leads.
 */
export function exportDestinations({render, linkedLocal, onLocalhost, missingLocal, clips, serverClips}: {
  render: RenderState; linkedLocal: boolean; onLocalhost: boolean; missingLocal: number; clips: number; serverClips: number;
}): {options: DestinationOption[]; recommended: Destination | null} {
  const options: DestinationOption[] = [];
  if (render.supported) {
    options.push(render.online ? {id: 'pc', available: true} : {id: 'pc-queue', available: true, reason: 'offline'});
  }
  if (linkedLocal || onLocalhost) {
    options.push(!onLocalhost ? {id: 'local', available: false, reason: 'not-localhost'}
      : !linkedLocal ? {id: 'local', available: false, reason: 'no-local-files'}
        : missingLocal ? {id: 'local', available: false, reason: 'missing-local'}
          : {id: 'local', available: true});
  }
  options.push(linkedLocal ? {id: 'server', available: false, reason: 'linked-local'}
    : clips > serverClips ? {id: 'server', available: false, reason: 'too-many-clips'}
      : {id: 'server', available: true});
  const ok = (id: Destination) => options.some(o => o.id === id && o.available);
  const pcFirst = render.supported && (render.online || (linkedLocal && !onLocalhost));
  const order: Destination[] = pcFirst ? ['pc', 'pc-queue', 'local', 'server'] : ['local', 'server', 'pc', 'pc-queue'];
  return {options, recommended: order.find(ok) ?? null};
}
