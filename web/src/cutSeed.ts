// Turn the reviewed cut (production shots mapped onto the chosen
// export) into a first manual timeline. Pure; the editor commits the result through its normal path.
import {splitClip, type Clip, type Draft} from './manualModel';
import type {Artifact} from './types';

export type SeedShot = {id: string; name: string; durationMs: number; boardDir: string};
export type CutSeedPlan =
  | {kind: 'shots'; shots: (SeedShot & {path: string})[]}
  | {kind: 'export'; shots: SeedShot[]; source: Artifact}
  | null;

const CUT = /^exports\/cut-[\w-]+\.mp4$/;
/** The export the review shows: the newest exports/cut-*.mp4, else the newest exported MP4. */
export function reviewExport(files: Artifact[]) {
  const videos = files.filter(f => f.kind === 'video' && /^exports\/[^/]+\.(mp4|mov|m4v|webm)$/i.test(f.path)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return videos.find(f => CUT.test(f.path)) ?? videos[0];
}

/**
 * With no explicit version, shot videos win when every timed shot has one
 * (board dir + /video.*); otherwise the latest export, split at the shot boundaries.
 */
export function planCutSeed(shots: SeedShot[], files: Artifact[], reviewedPath?: string): CutSeedPlan {
  const timed = shots.filter(s => s.durationMs > 0);
  if (!timed.length) return null;
  // An explicit review version wins even when other shot files exist.
  if(reviewedPath){
    const source=files.find(f=>f.kind==='video'&&f.path===reviewedPath&&CUT.test(f.path));
    return source?{kind:'export',source,shots:timed}:null;
  }
  const clipFor = (dir: string) => files.find(f => f.kind === 'video' && f.size > 0 && /^video\.(mp4|webm|mov|m4v)$/i.test(f.path.slice(dir.length + 1)) && f.path.startsWith(dir + '/'))?.path;
  const withClips = timed.map(s => ({...s, path: clipFor(s.boardDir)}));
  if (withClips.every(s => s.path)) return {kind: 'shots', shots: withClips as (SeedShot & {path: string})[]};
  const source = reviewExport(files);
  return source ? {kind: 'export', shots: timed, source} : null;
}

/** Bind an existing shot by identity. Recut timelines use the review time. */
export function reviewPosition(clips: Clip[], starts: number[], shot: string|undefined, at: number, total: number) {
  const i=shot?clips.findIndex(c=>c.id===shot):-1;
  if(i>=0 && (at<starts[i] || at>=starts[i]+clips[i].durationMs)) return starts[i];
  return Math.min(Math.max(0,Math.round(at)),Math.max(0,total-1));
}

const clip = (name: string, path: string, durationMs: number, newId: () => string): Clip =>
  ({name, id: newId(), path, startMs: 0, durationMs, fit: true, focusX: .5, pan: {x: .5, y: .5}, cues: []});

/** One clip per shot, in the review's order, from 0 to the planned length (clamped to the source when known). */
export function seedFromShots(shots: (SeedShot & {path: string})[], sourceMs: Record<string, number> = {}, newId: () => string = () => crypto.randomUUID()): Draft {
  const clips = shots.map(s => {
    const known = sourceMs[s.path];
    const length = known && known > 0 ? Math.min(s.durationMs, Math.round(known)) : s.durationMs;
    return clip(s.name, s.path, Math.max(100, length), newId);
  });
  return {version: 1, heading: '', clips, overlays: []};
}

/**
 * The whole export as one clip, split at the review's shot boundaries with splitClip().
 * Boundaries closer than 100 ms to an edge are skipped; clips are named after their shots.
 */
export function seedFromExport(path: string, exportMs: number, shots: SeedShot[]): Draft {
  const total = Math.round(exportMs);
  if (!(total >= 100)) throw Error('Export too short');
  let rest: Clip = clip(shots[0]?.name ?? 'Cut', path, total, () => crypto.randomUUID());
  const clips: Clip[] = [];
  let at = 0;
  for (let i = 0; i < shots.length - 1; i++) {
    at += shots[i].durationMs;
    const cut = at - (total - rest.durationMs);
    if (cut < 100 || rest.durationMs - cut < 100) continue;
    const [head, tail] = splitClip(rest, cut);
    clips.push({...head, name: shots[i].name});
    rest = {...tail, name: shots[i + 1].name};
  }
  clips.push(rest);
  return {version: 1, heading: '', clips, overlays: []};
}
