import {describe, expect, it} from 'vitest';
import {checkTimeline} from '../timeline.mjs';
import {reviewPosition,planCutSeed, reviewExport, seedFromExport, seedFromShots, type SeedShot} from './cutSeed';
import {arrangement} from './manualModel';
import type {Artifact} from './types';

const file = (path: string, kind: Artifact['kind'] = 'video', updatedAt = '2026-12-01T00:00:00Z'): Artifact =>
  ({path, name: path.split('/').pop()!, kind, size: 10, updatedAt, url: 'https://media.test/' + path});
const shots: SeedShot[] = [
  {id: 'a', name: '1 · Fish', durationMs: 5000, boardDir: 'production/vimax/scene_0/shots/0'},
  {id: 'b', name: '2 · Wall', durationMs: 4000, boardDir: 'production/vimax/scene_0/shots/1'},
  {id: 'c', name: '3 · Sea', durationMs: 6000, boardDir: 'production/vimax/scene_1/shots/0'},
];

describe('reviewExport', () => {
  it('prefers the newest cut export', () => {
    const files = [file('exports/cut-old.mp4', 'video', '2026-01-01'), file('exports/cut-new.mp4', 'video', '2026-02-01'), file('exports/other.mp4', 'video', '2026-03-01')];
    expect(reviewExport(files)?.path).toBe('exports/cut-new.mp4');
    expect(reviewExport([file('exports/other.mp4')])?.path).toBe('exports/other.mp4');
    expect(reviewExport([file('uploads/a.mp4')])).toBeUndefined();
  });
});

describe('planCutSeed', () => {
  it('uses shot videos when every timed shot has one', () => {
    const files = shots.map(s => file(s.boardDir + '/video.mp4'));
    const plan = planCutSeed(shots, [...files, file('exports/cut-1.mp4')]);
    expect(plan?.kind).toBe('shots');
    expect(plan?.shots.map(s => (s as {path: string}).path)).toEqual(files.map(f => f.path));
  });
  it('falls back to the latest export when a shot video is missing', () => {
    const plan = planCutSeed(shots, [file(shots[0].boardDir + '/video.mp4'), file('exports/cut-1.mp4')]);
    expect(plan).toMatchObject({kind: 'export', source: {path: 'exports/cut-1.mp4'}});
  });
  it('offers nothing without shots or media', () => {
    expect(planCutSeed(shots, [])).toBeNull();
    expect(planCutSeed([{...shots[0], durationMs: 0}], [file('exports/cut-1.mp4')])).toBeNull();
  });
});

describe('seedFromShots', () => {
  it('makes one valid clip per shot with the review in/out points', () => {
    let n = 0;
    const withPaths = shots.map(s => ({...s, path: s.boardDir + '/video.mp4'}));
    const draft = seedFromShots(withPaths, {[withPaths[2].path]: 4500}, () => 'id-' + n++);
    expect(() => checkTimeline(draft)).not.toThrow();
    expect(draft.clips.map(c => [c.name, c.path, c.startMs, c.durationMs])).toEqual([
      ['1 · Fish', withPaths[0].path, 0, 5000], ['2 · Wall', withPaths[1].path, 0, 4000], ['3 · Sea', withPaths[2].path, 0, 4500]]);
    expect(new Set(draft.clips.map(c => c.id)).size).toBe(3);
  });
});

describe('seedFromExport', () => {
  it('splits the export at the shot boundaries', () => {
    const draft = seedFromExport('uploads/cut-1.mp4', 15000, shots);
    expect(() => checkTimeline(draft)).not.toThrow();
    expect(draft.clips.map(c => [c.name, c.startMs, c.durationMs])).toEqual([['1 · Fish', 0, 5000], ['2 · Wall', 5000, 4000], ['3 · Sea', 9000, 6000]]);
    expect(arrangement(draft.clips).total).toBe(15000);
  });
  it('keeps the export length when it differs from the plan', () => {
    const draft = seedFromExport('uploads/cut-1.mp4', 12000, shots);
    expect(draft.clips.map(c => c.durationMs)).toEqual([5000, 4000, 3000]);
    expect(() => checkTimeline(draft)).not.toThrow();
    const short = seedFromExport('uploads/cut-1.mp4', 7000, shots);
    expect(short.clips.map(c => c.durationMs)).toEqual([5000, 2000]);
  });
  it('refuses an export without length', () => {
    expect(() => seedFromExport('uploads/cut-1.mp4', 0, shots)).toThrow();
  });
});


it('keeps the reviewed cut even with newer exports or separate shot videos',()=>{
  const path='exports/cut-old.mp4';
  const files=[file(path),file('exports/cut-new.mp4','video','2026-12-03'),...shots.map(s=>file(s.boardDir+'/video.mp4'))];
  expect(planCutSeed(shots,files,path)).toMatchObject({kind:'export',source:{path}});
  expect(planCutSeed(shots,files,'exports/cut-missing.mp4')).toBeNull();
  const draft=seedFromExport(path,15000,shots);
  expect(()=>checkTimeline(draft)).not.toThrow();
  for(const bad of ['exports/notes.mp4','exports/cut-x.json','exports/../cut-x.mp4','exports/cut-x.mp4/other'])
    expect(()=>checkTimeline({...draft,clips:[{...draft.clips[0],path:bad}]})).toThrow();
  const {starts,total}=arrangement(draft.clips);
  expect(reviewPosition(draft.clips,starts,'c',9400,total)).toBe(9400);
  expect(reviewPosition(draft.clips,starts,draft.clips[2].id,0,total)).toBe(9000);
  expect(reviewPosition(draft.clips,starts,undefined,16000,total)).toBe(14999);
});
