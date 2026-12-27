import {afterEach, describe, expect, it, vi} from 'vitest';
import {buildProductionStoryboard, getProductionStoryboard} from './api';
import {checkProductionAnswer, sampleAnswer, sampleRequest} from './production';
import {shotDependencies} from './shotDependencies';
import {boardView, checkBoardState, isProductionBoardPath, preferProductionBoards, productionShotForBoardPath, type BoardState} from './studioBoard';
import type {Artifact} from './types';

const board = (state: BoardState['state'], extra: Partial<BoardState> = {}): BoardState =>
  ({state, sceneCount: 3, shotCount: 7, dependencyCount: 4, duration: 30.25, changedShots: 0, ...extra});

function file(path: string): Artifact {
  const name = path.split('/').at(-1)!;
  return {path, name, kind: 'document', size: 2, updatedAt: '2026-12-18T00:00:00.000Z', url: '/api/artifact?session=p&path=' + encodeURIComponent(path)} as Artifact;
}

function production() {
  let n = 0;
  const result = checkProductionAnswer(sampleAnswer('en'), sampleRequest('en'), (kind) => `${kind}${++n}`);
  if (!result.ok) throw new Error('sample production did not check');
  return result.production;
}

afterEach(() => vi.unstubAllGlobals());

describe('board state contract', () => {
  it('accepts only the documented states and counts', () => {
    expect(checkBoardState({...board('ready'), extra: true})).toEqual(board('ready'));
    for (const state of ['missing', 'ready', 'stale', 'conflict'] as const) expect(checkBoardState(board(state))?.state).toBe(state);
    expect(checkBoardState({...board('ready'), state: 'building'})).toBeNull();
    expect(checkBoardState({...board('ready'), changedShots: -1})).toBeNull();
    expect(checkBoardState({...board('ready'), duration: Number.NaN})).toBeNull();
    expect(checkBoardState({error: 'x'})).toBeNull();
    expect(checkBoardState([board('ready')])).toBeNull();
  });
});

describe('workflow control', () => {
  it('offers a build only when missing or stale, and never while busy', () => {
    expect(boardView({phase: 'loading'}).action).toBeUndefined();
    expect(boardView({phase: 'ready', board: board('ready')}).action).toBeUndefined();
    expect(boardView({phase: 'building', previous: board('stale')}).action).toBeUndefined();
    expect(boardView({phase: 'loading'})).toMatchObject({busy: true, canOpen: false});
    expect(boardView({phase: 'ready', board: board('missing')})).toMatchObject({message: 'board.missing', canOpen: false, action: {kind: 'build', label: 'board.build'}});
    expect(boardView({phase: 'ready', board: board('ready')})).toMatchObject({tone: 'ready', message: 'board.ready', canOpen: true,
      params: {scenes: 3, shots: 7, links: 4, seconds: 30.3}});
    expect(boardView({phase: 'building', previous: board('stale')})).toMatchObject({busy: true, canOpen: true});
    expect(boardView({phase: 'building'})).toMatchObject({busy: true, canOpen: false});
  });

  it('shows stale changes and conflicts with their counts', () => {
    expect(boardView({phase: 'ready', board: board('stale', {changedShots: 2})})).toMatchObject({tone: 'warning', message: 'board.stale',
      params: {changed: 2}, action: {kind: 'build', label: 'board.update'}, canOpen: true});
    expect(boardView({phase: 'ready', board: board('stale', {changedShots: 1})}).message).toBe('board.staleOne');
    // A conflict is never overwritten from here: the user checks again or inspects the boards.
    expect(boardView({phase: 'ready', board: board('conflict')})).toMatchObject({tone: 'danger', action: {kind: 'status'}, canOpen: true});
  });

  it('retries the step that failed and keeps a built board openable', () => {
    expect(boardView({phase: 'error', failed: 'build', error: 'nope', previous: board('stale')})).toMatchObject({
      tone: 'danger', message: 'board.buildFailed', params: {reason: 'nope'}, action: {kind: 'retry'}, canOpen: true});
    expect(boardView({phase: 'error', failed: 'status', error: 'offline'})).toMatchObject({message: 'board.statusFailed', canOpen: false});
  });
});

describe('board requests', () => {
  it('reads with GET and builds only with an explicit same-origin POST', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(board('ready')), {status: 200}));
    vi.stubGlobal('fetch', fetch);
    expect(await getProductionStoryboard('production-abc')).toEqual(board('ready'));
    expect(fetch).toHaveBeenLastCalledWith('/api/production-storyboard?sessionId=production-abc', expect.not.objectContaining({method: expect.anything()}));
    expect(await buildProductionStoryboard('production-abc')).toEqual(board('ready'));
    expect(fetch).toHaveBeenLastCalledWith('/api/production-storyboard', expect.objectContaining({
      method: 'POST', body: JSON.stringify({sessionId: 'production-abc'}), headers: expect.objectContaining({'Content-Type': 'application/json'})}));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('surfaces server errors and rejects malformed states', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({error: 'Wait for the current operation to finish.'}), {status: 409})));
    await expect(buildProductionStoryboard('p')).rejects.toThrow('Wait for the current operation to finish.');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({state: 'ready'}), {status: 200})));
    await expect(getProductionStoryboard('p')).rejects.toThrow('could not be read');
  });
});

describe('native boards of a production', () => {
  const vimax = ['production/vimax/manifest.json',
    ...[0, 1].flatMap((n) => [`production/vimax/scene_${n}/storyboard.json`, `production/vimax/scene_${n}/camera_tree.json`,
      `production/vimax/scene_${n}/shots/0/shot_description.json`])].map(file);

  it('shows only the production board when one exists', () => {
    const other = ['idea2video/scene_0/storyboard.json', 'production/production.json'].map(file);
    expect(preferProductionBoards([...other, ...vimax])).toEqual(vimax);
    expect(preferProductionBoards(other)).toEqual(other);
    // Files without a storyboard yet do not hide other boards.
    expect(preferProductionBoards([...other, file('production/vimax/manifest.json')])).toHaveLength(3);
    expect(isProductionBoardPath('production/vimax/scene_0/shots/0')).toBe(true);
    expect(isProductionBoardPath('production/production.json')).toBe(false);
  });

  it('uses manifest scene and shot identity, and requires a current board for writes', () => {
    const plan = production();
    const manifest = {shots:plan.scenes.map((scene,sceneIndex)=>({id:scene.shots[0].id,sceneId:scene.id,sceneIndex,
      shotIndex:0,file:`scene_${sceneIndex}/shots/0/shot_description.json`}))};
    const path='production/vimax/scene_0/shots/0/';
    const reordered={...plan,scenes:[...plan.scenes].reverse()};
    expect(productionShotForBoardPath(reordered,path,manifest,'ready')).toBe(plan.scenes[0].shots[0].id);
    expect(productionShotForBoardPath(reordered,path,manifest,'stale')).toBeUndefined();
    expect(productionShotForBoardPath(plan,path,undefined,'ready')).toBeUndefined();
    expect(productionShotForBoardPath(plan,path,{shots:[{...manifest.shots[0],sceneId:'different'}]},'ready')).toBeUndefined();
    expect(productionShotForBoardPath({...plan,scenes:plan.scenes.slice(1)},path,manifest,'ready')).toBeUndefined();
    expect(productionShotForBoardPath(plan,path,{shots:[...manifest.shots,manifest.shots[0]]},'ready')).toBeUndefined();
  });

  it('reads every scene and camera link of production boards in the shot graph', () => {
    const docs = {
      'production/vimax/scene_0/storyboard.json': [{idx: 0, visual_desc: 'Rain on a neon street'}, {idx: 1, visual_desc: 'A cat looks up'}],
      'production/vimax/scene_0/camera_tree.json': [{cam_idx: 0, active_shot_idxs: [0, 1], parent_cam_idx: null, parent_shot_idx: null}],
      'production/vimax/scene_1/storyboard.json': [{idx: 0, visual_desc: 'Dawn over the roofs'}],
    };
    const graph = shotDependencies(docs, 'p');
    expect(graph.shots.map((s) => [s.id, s.scene, s.description])).toEqual([
      ['production/vimax/scene_0/shots/0', 'Scene 1', 'Rain on a neon street'],
      ['production/vimax/scene_0/shots/1', 'Scene 1', 'A cat looks up'],
      ['production/vimax/scene_1/shots/0', 'Scene 2', 'Dawn over the roofs'],
    ]);
    expect(graph.edges).toEqual([{source: 'production/vimax/scene_0/shots/0', target: 'production/vimax/scene_0/shots/1', reasons: ['Shared camera reference']}]);
  });
});
