// Pure model for the filmstrip cut: shot order and length come from the
// production; transitions between adjacent shots are browser-local edits keyed
// by the two stable shot ids, so reordering or regenerating media never
// attaches a transition to the wrong cut.
import type {Production} from '../production';

export const TRANSITION_TYPES = ['cut', 'dissolve', 'black', 'wipeleft', 'slideright'] as const;
export type TransitionType = (typeof TRANSITION_TYPES)[number];
export type Transition = {type: TransitionType; durationMs: number};

export const MIN_TRANSITION_MS = 100;
export const MAX_TRANSITION_MS = 1500;
export const DEFAULT_TRANSITION_MS = 500;
export const CUT: Transition = Object.freeze({type: 'cut', durationMs: 0}) as Transition;

export type CutShot = {
  /** Stable production shot id. */
  id: string;
  sceneId: string;
  sceneIndex: number;
  sceneTitle: string;
  shotIndex: number;
  /** 1-based position in the whole cut. */
  number: number;
  durationMs: number;
  /** Board directory for this shot, as the studio board writes it (no trailing slash). */
  boardDir: string;
};

export function isTransitionType(value: unknown): value is TransitionType {
  return typeof value === 'string' && (TRANSITION_TYPES as readonly string[]).includes(value);
}

/** Every shot in cut order. Non-finite or negative lengths count as zero. */
export function cutShots(production: Production): CutShot[] {
  const out: CutShot[] = [];
  production.scenes.forEach((scene, sceneIndex) => scene.shots.forEach((shot, shotIndex) => {
    const seconds = shot.plan.duration;
    out.push({
      id: shot.id, sceneId: scene.id, sceneIndex, sceneTitle: scene.title, shotIndex, number: out.length + 1,
      durationMs: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0,
      boardDir: `production/vimax/scene_${sceneIndex}/shots/${shotIndex}`,
    });
  }));
  return out;
}

/** Longest transition allowed between two shots: half the shorter one, at most the global max. */
export function transitionCap(prevMs: number, nextMs: number) {
  return Math.min(MAX_TRANSITION_MS, Math.floor(Math.min(prevMs, nextMs) / 2));
}

/**
 * Brings any transition into range for the shots it joins. A cut is always 0 ms;
 * other types are whole milliseconds in 100..1500, capped at half the shorter shot.
 * When even 100 ms does not fit, the join falls back to a cut.
 */
export function clampTransition(value: Partial<Transition> | null | undefined, prevMs: number, nextMs: number): Transition {
  if (!value || !isTransitionType(value.type) || value.type === 'cut') return CUT;
  const cap = transitionCap(prevMs, nextMs);
  if (cap < MIN_TRANSITION_MS) return CUT;
  const raw = typeof value.durationMs === 'number' && Number.isFinite(value.durationMs) ? Math.round(value.durationMs) : DEFAULT_TRANSITION_MS;
  return {type: value.type, durationMs: Math.max(MIN_TRANSITION_MS, Math.min(cap, raw))};
}

export function transitionKey(prevId: string, nextId: string) {
  return prevId + '>' + nextId;
}

export type SavedTransitions = Record<string, Transition>;

/** The n-1 transitions for the cut, in order, each clamped to its neighbours. */
export function resolveTransitions(shots: CutShot[], saved: SavedTransitions): Transition[] {
  const out: Transition[] = [];
  for (let i = 0; i + 1 < shots.length; i++) {
    const a = shots[i], b = shots[i + 1];
    out.push(clampTransition(Object.hasOwn(saved, transitionKey(a.id, b.id)) ? saved[transitionKey(a.id, b.id)] : undefined, a.durationMs, b.durationMs));
  }
  return out;
}

/** Stores one join's transition; a cut removes the entry so storage only holds edits. */
export function setTransition(saved: SavedTransitions, prevId: string, nextId: string, value: Transition): SavedTransitions {
  const key = transitionKey(prevId, nextId);
  const next = {...saved};
  if (value.type === 'cut') delete next[key];
  else next[key] = {type: value.type, durationMs: value.durationMs};
  return next;
}

export type CutClip = {shot: CutShot; startMs: number; endMs: number};
export type CutLayout = {clips: CutClip[]; totalMs: number; rawMs: number};

/** Positions after overlaps: every non-cut transition, black included, overlaps its two shots by its length. */
export function cutLayout(shots: CutShot[], transitions: Transition[]): CutLayout {
  const clips: CutClip[] = [];
  let at = 0, rawMs = 0, totalMs = 0;
  shots.forEach((shot, i) => {
    if (i > 0) at -= transitions[i - 1]?.durationMs ?? 0;
    clips.push({shot, startMs: at, endMs: at + shot.durationMs});
    at += shot.durationMs;
    rawMs += shot.durationMs;
    totalMs = Math.max(totalMs, at);
  });
  return {clips, totalMs, rawMs};
}

// ---------------------------------------------------------------------------
// Browser-local persistence

type CutStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function cutStorageKey(projectId: string, productionId: string) {
  return `neko-studio.cut.v1.${encodeURIComponent(projectId || '_scratch')}.${encodeURIComponent(productionId)}`;
}

/** The production's stable identity, matching productionIdentity without throwing on an empty plan. */
export function cutProductionId(production: Production) {
  return production.scenes[0]?.id ?? '';
}

/** Keeps only well-formed entries; anything else in storage is ignored. */
export function parseSavedTransitions(raw: string | null | undefined): SavedTransitions {
  if (!raw) return {};
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return {}; }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: SavedTransitions = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!key.includes('>') || typeof entry !== 'object' || entry === null) continue;
    const {type, durationMs} = entry as Record<string, unknown>;
    if (!isTransitionType(type) || type === 'cut' || typeof durationMs !== 'number' || !Number.isInteger(durationMs)) continue;
    if (durationMs < MIN_TRANSITION_MS || durationMs > MAX_TRANSITION_MS) continue;
    out[key] = {type, durationMs};
  }
  return out;
}

export function readSavedTransitions(storage: CutStorage | undefined, key: string): SavedTransitions {
  try { return parseSavedTransitions(storage?.getItem(key)); } catch { return {}; }
}

export function writeSavedTransitions(storage: CutStorage | undefined, key: string, saved: SavedTransitions): boolean {
  if (!storage) return false;
  try {
    if (Object.keys(saved).length) storage.setItem(key, JSON.stringify(saved));
    else storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Display helpers

/** `m:ss.t`, e.g. 1:04.5. */
export function formatCutTime(ms: number) {
  const tenths = Math.max(0, Math.round(ms / 100));
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths % 10}`;
}

const TICK_STEPS = [500, 1000, 2000, 5000, 10000, 15000, 30000, 60000];

/** Ruler ticks at the smallest step that keeps labels at least `minGapPx` apart. */
export function rulerTicks(totalMs: number, pxPerMs: number, minGapPx = 56) {
  const step = TICK_STEPS.find((s) => s * pxPerMs >= minGapPx) ?? TICK_STEPS[TICK_STEPS.length - 1];
  const ticks: number[] = [];
  for (let at = 0; at <= totalMs; at += step) ticks.push(at);
  return {step, ticks};
}
