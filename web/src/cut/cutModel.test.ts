import {describe, expect, it} from 'vitest';
import type {Production} from '../production';
import {
  clampTransition,
  cutLayout,
  cutProductionId,
  cutShots,
  cutStorageKey,
  formatCutTime,
  parseSavedTransitions,
  readSavedTransitions,
  resolveTransitions,
  rulerTicks,
  setTransition,
  transitionCap,
  transitionKey,
  writeSavedTransitions,
} from './cutModel';

function production(scenes: number[][]): Production {
  return {
    scenes: scenes.map((shots, s) => ({
      id: 's' + s, title: 'Scene ' + s, setting: '', summary: '',
      shots: shots.map((duration, t) => ({id: `t${s}_${t}`, plan: {duration}})),
    })),
  } as unknown as Production;
}

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}

describe('cutShots', () => {
  it('flattens scenes in order with ms lengths and board directories', () => {
    const shots = cutShots(production([[4, 2.5], [6]]));
    expect(shots.map((s) => [s.id, s.number, s.durationMs, s.sceneIndex, s.boardDir])).toEqual([
      ['t0_0', 1, 4000, 0, 'production/vimax/scene_0/shots/0'],
      ['t0_1', 2, 2500, 0, 'production/vimax/scene_0/shots/1'],
      ['t1_0', 3, 6000, 1, 'production/vimax/scene_1/shots/0'],
    ]);
  });

  it('treats invalid lengths as zero', () => {
    expect(cutShots(production([[Number.NaN, -1]])).map((s) => s.durationMs)).toEqual([0, 0]);
  });
});

describe('clampTransition', () => {
  it('forces cuts to 0 ms', () => {
    expect(clampTransition({type: 'cut', durationMs: 900}, 4000, 4000)).toEqual({type: 'cut', durationMs: 0});
  });

  it('rounds and keeps durations within 100..1500', () => {
    expect(clampTransition({type: 'dissolve', durationMs: 20}, 8000, 8000)).toEqual({type: 'dissolve', durationMs: 100});
    expect(clampTransition({type: 'wipeleft', durationMs: 9000}, 8000, 8000)).toEqual({type: 'wipeleft', durationMs: 1500});
    expect(clampTransition({type: 'black', durationMs: 412.6}, 8000, 8000)).toEqual({type: 'black', durationMs: 413});
  });

  it('caps at half the shorter shot', () => {
    expect(transitionCap(1200, 5000)).toBe(600);
    expect(clampTransition({type: 'slideright', durationMs: 1000}, 1200, 5000)).toEqual({type: 'slideright', durationMs: 600});
  });

  it('falls back to a cut when 100 ms does not fit', () => {
    expect(clampTransition({type: 'dissolve', durationMs: 100}, 150, 5000)).toEqual({type: 'cut', durationMs: 0});
  });

  it('rejects unknown types and fills a default length', () => {
    expect(clampTransition({type: 'spin' as never, durationMs: 500}, 4000, 4000)).toEqual({type: 'cut', durationMs: 0});
    expect(clampTransition({type: 'dissolve'}, 4000, 4000)).toEqual({type: 'dissolve', durationMs: 500});
  });
});

describe('transitions and layout', () => {
  const shots = cutShots(production([[4, 2], [3]]));

  it('resolves n-1 transitions from keys of adjacent stable ids', () => {
    let saved = setTransition({}, 't0_1', 't1_0', {type: 'dissolve', durationMs: 1400});
    saved = setTransition(saved, 't0_0', 't1_0', {type: 'black', durationMs: 500}); // not adjacent: ignored
    expect(resolveTransitions(shots, saved)).toEqual([
      {type: 'cut', durationMs: 0},
      {type: 'dissolve', durationMs: 1000},
    ]);
    expect(resolveTransitions(shots.slice(0, 1), saved)).toEqual([]);
  });

  it('removes the entry when a join goes back to a cut', () => {
    const saved = setTransition({[transitionKey('a', 'b')]: {type: 'dissolve', durationMs: 300}}, 'a', 'b', {type: 'cut', durationMs: 0});
    expect(saved).toEqual({});
  });

  it('subtracts every non-cut transition, black included, from the total', () => {
    const layout = cutLayout(shots, [{type: 'black', durationMs: 500}, {type: 'dissolve', durationMs: 1000}]);
    expect(layout.rawMs).toBe(9000);
    expect(layout.totalMs).toBe(7500);
    expect(layout.clips.map((c) => [c.startMs, c.endMs])).toEqual([[0, 4000], [3500, 5500], [4500, 7500]]);
  });

  it('is empty for no shots', () => {
    expect(cutLayout([], [])).toEqual({clips: [], totalMs: 0, rawMs: 0});
  });
});

describe('storage', () => {
  it('keys by project and production', () => {
    expect(cutStorageKey('my project', 's1')).toBe('neko-studio.cut.v1.my%20project.s1');
    expect(cutStorageKey('', 's1')).toBe('neko-studio.cut.v1._scratch.s1');
    expect(cutProductionId(production([[1]]))).toBe('s0');
  });

  it('round-trips and drops malformed entries', () => {
    const storage = memoryStorage();
    const key = cutStorageKey('p', 's0');
    expect(writeSavedTransitions(storage, key, {'a>b': {type: 'wipeleft', durationMs: 700}})).toBe(true);
    expect(readSavedTransitions(storage, key)).toEqual({'a>b': {type: 'wipeleft', durationMs: 700}});
    expect(writeSavedTransitions(storage, key, {})).toBe(true);
    expect(storage.data.has(key)).toBe(false);
    expect(parseSavedTransitions(JSON.stringify({
      'a>b': {type: 'dissolve', durationMs: 300},
      'c>d': {type: 'cut', durationMs: 0},
      'e>f': {type: 'dissolve', durationMs: 2000},
      'g>h': {type: 'dissolve', durationMs: 300.5},
      nokey: {type: 'dissolve', durationMs: 300},
    }))).toEqual({'a>b': {type: 'dissolve', durationMs: 300}});
    expect(parseSavedTransitions('not json')).toEqual({});
    expect(parseSavedTransitions('[]')).toEqual({});
  });

  it('survives a throwing storage', () => {
    const broken = {getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); }, removeItem: () => undefined};
    expect(readSavedTransitions(broken, 'k')).toEqual({});
    expect(writeSavedTransitions(broken, 'k', {'a>b': {type: 'dissolve', durationMs: 300}})).toBe(false);
  });
});

describe('display', () => {
  it('formats time as m:ss.t', () => {
    expect(formatCutTime(0)).toBe('0:00.0');
    expect(formatCutTime(64500)).toBe('1:04.5');
    expect(formatCutTime(59990)).toBe('1:00.0');
  });

  it('picks a tick step wide enough for labels', () => {
    expect(rulerTicks(3000, 0.1)).toEqual({step: 1000, ticks: [0, 1000, 2000, 3000]});
    expect(rulerTicks(20000, 0.02).step).toBe(5000);
  });
});
