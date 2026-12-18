// The offline ViMax storyboard built from a project's saved production
// (web/production-storyboard.mjs). Its files under production/vimax/ are
// read-only suggestions: the production stays the source of truth, edited in
// the Shot editor, and nothing here generates media.
import type {MessageKey, MessageParams} from './i18n';
import type {Production} from './production';
import type {Artifact} from './types';

export const BOARD_ROOT = 'production/vimax/';

export type BoardState = {
  state: 'missing' | 'ready' | 'stale' | 'conflict';
  sceneCount: number;
  shotCount: number;
  dependencyCount: number;
  duration: number;
  changedShots: number;
};

const STATES = new Set(['missing', 'ready', 'stale', 'conflict']);
const COUNTS = ['sceneCount', 'shotCount', 'dependencyCount', 'duration', 'changedShots'] as const;

/** A board state from the server, or null when it does not match the contract. */
export function checkBoardState(value: unknown): BoardState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.state !== 'string' || !STATES.has(record.state)) return null;
  const state = {state: record.state} as BoardState;
  for (const field of COUNTS) {
    const count = record[field];
    if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) return null;
    state[field] = count;
  }
  return state;
}

export function isProductionBoardPath(path: string) {
  return path.startsWith(BOARD_ROOT);
}

/**
 * A production project shows only its own board: when production/vimax/ holds
 * storyboards, other workflow boards stay in the Files tab instead of
 * interleaving a second "Scene 1".
 */
export function preferProductionBoards(files: Artifact[]): Artifact[] {
  const own = files.filter((f) => isProductionBoardPath(f.path));
  return own.some((f) => f.name.toLowerCase() === 'storyboard.json') ? own : files;
}

/** The production shot a board shot folder was built from (zero-based scene_i/shots/j). */
export function productionShotForBoardPath(production: Production | null | undefined, path: string): string | undefined {
  const match = path.match(/^production\/vimax\/scene_(\d+)\/shots\/(\d+)(?:\/|$)/);
  if (!production || !match) return undefined;
  return production.scenes[Number(match[1])]?.shots[Number(match[2])]?.id;
}

export type BoardPhase =
  | {phase: 'loading'}
  | {phase: 'building'; previous?: BoardState}
  | {phase: 'ready'; board: BoardState}
  | {phase: 'error'; error: string; failed: 'status' | 'build'; previous?: BoardState};

export type BoardView = {
  tone: 'muted' | 'ready' | 'warning' | 'danger';
  message: MessageKey;
  params?: MessageParams;
  /** Explicit user action offered next; none means only opening the boards. */
  action?: {kind: 'build' | 'status' | 'retry'; label: MessageKey};
  /** The boards exist and can be opened in the Artifacts panel. */
  canOpen: boolean;
  busy: boolean;
};

function summary(board: BoardState): MessageParams {
  return {
    scenes: board.sceneCount, shots: board.shotCount, links: board.dependencyCount,
    seconds: Math.round(board.duration * 10) / 10, changed: board.changedShots,
  };
}

/** What the workflow control shows for a board phase. */
export function boardView(current: BoardPhase): BoardView {
  if (current.phase === 'loading') return {tone: 'muted', message: 'board.checking', canOpen: false, busy: true};
  if (current.phase === 'building') {
    return {tone: 'muted', message: 'board.building', canOpen: !!current.previous && current.previous.state !== 'missing', busy: true};
  }
  if (current.phase === 'error') {
    return {tone: 'danger', message: current.failed === 'build' ? 'board.buildFailed' : 'board.statusFailed',
      params: {reason: current.error}, action: {kind: 'retry', label: 'board.retry'},
      canOpen: !!current.previous && current.previous.state !== 'missing', busy: false};
  }
  const {board} = current;
  const params = summary(board);
  switch (board.state) {
    case 'missing':
      return {tone: 'muted', message: 'board.missing', params, action: {kind: 'build', label: 'board.build'}, canOpen: false, busy: false};
    case 'ready':
      return {tone: 'ready', message: 'board.ready', params, canOpen: true, busy: false};
    case 'stale':
      return {tone: 'warning', message: board.changedShots === 1 ? 'board.staleOne' : 'board.stale', params,
        action: {kind: 'build', label: 'board.update'}, canOpen: true, busy: false};
    case 'conflict':
      return {tone: 'danger', message: 'board.conflict', params, action: {kind: 'status', label: 'board.checkAgain'}, canOpen: true, busy: false};
  }
}
