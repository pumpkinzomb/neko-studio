import {describe, expect, it} from 'vitest';
import {UNSUPPORTED, exportChoice, jobLine, missingNames, parseRenderState, playLink, pollDelay, visibleJobs, type RenderJob, type RenderState} from './renderDevice';
import {createError} from './PcRender';

const ko = (a: string) => a, en = (_: string, b: string) => b;
const NOW = Date.parse('2026-12-19T12:00:00Z');
const job = (over: Partial<RenderJob> = {}): RenderJob => ({id: 'a'.repeat(16), projectId: 'p1', label: 'shorts', status: 'queued', stage: null, done: 0, total: 3,
  result: null, error: null, missing: null, createdAt: NOW - 1000, updatedAt: NOW - 1000, ...over});
const state = (over: Partial<RenderState> = {}): RenderState => ({supported: true, online: false, devices: [], jobs: [], ...over});

describe('render PC state', () => {
  it('hides the feature on a personal Studio and keeps the last state on errors', () => {
    expect(parseRenderState(404, null)).toBe(UNSUPPORTED);
    expect(parseRenderState(500, {})).toBe(null);
    expect(parseRenderState(200, {jobs: 'x'})).toBe(null);
    expect(parseRenderState(200, {online: true, devices: [], jobs: []})).toEqual(state({online: true}));
  });

  it('leads with the PC when one is online, or when device-linked files cannot render elsewhere', () => {
    expect(exportChoice(UNSUPPORTED, true, false)).toBe('server');
    expect(exportChoice(state({online: true}), false, true)).toBe('pc');
    expect(exportChoice(state(), true, false)).toBe('pc');
    expect(exportChoice(state(), true, true)).toBe('server');
    expect(exportChoice(state(), false, false)).toBe('server');
  });

  it('polls fast only while a job moves', () => {
    expect(pollDelay(state({jobs: [job({status: 'rendering'})]}))).toBe(2000);
    expect(pollDelay(state({jobs: [job({status: 'done'})]}))).toBe(10000);
  });

  it('shows one recent row per template', () => {
    const jobs = [job({id: '1'.repeat(16), status: 'rendering'}), job({id: '2'.repeat(16), status: 'done'}),
      job({id: '3'.repeat(16), label: 'reels', status: 'done', createdAt: NOW - 7 * 3600_000}), job({id: '4'.repeat(16), label: 'tiktok', status: 'failed', createdAt: NOW - 7 * 3600_000})];
    expect(visibleJobs(state({jobs}), ['4'.repeat(16)], NOW).map(j => j.id)).toEqual(['1'.repeat(16), '4'.repeat(16)]);
  });

  it('describes every status in both languages', () => {
    expect(jobLine(job(), ko)).toBe('대기 중 · PC가 가져가길 기다려요');
    expect(jobLine(job({status: 'rendering', stage: 'render', done: 1}), en)).toBe('Rendering on your PC · 1/3');
    expect(jobLine(job({status: 'rendering', stage: 'media'}), ko)).toBe('PC에서 미디어 준비 중');
    expect(jobLine(job({status: 'done', result: {width: 1, height: 1, fps: 24, durationMs: 1, bytes: 1, sha256: '', filename: 'shorts-1.mp4'}}), ko)).toBe('PC에 저장됨: shorts-1.mp4');
    expect(jobLine(job({status: 'failed', error: 'device_lost'}), en)).toBe('Stopped: the PC went offline');
    const id = 'local/' + 'b'.repeat(64) + '.mp4';
    const failed = job({status: 'failed', error: 'missing_media: Not found', missing: [id, 'local/' + 'c'.repeat(64) + '.png']});
    expect(missingNames(failed, [{name: 'Beach take', path: id}])).toEqual(['Beach take']);
    expect(jobLine(failed, ko, [{name: 'Beach take', path: id}])).toBe('PC에서 찾지 못한 파일 · 2 (Beach take) · 렌더러에서 folders add로 원본 폴더를 연결하세요');
    expect(jobLine(job({status: 'canceled'}), en)).toBe('Canceled');
  });

  it('explains create errors', () => {
    expect(createError(Object.assign(new Error('missing_media'), {missing: ['uploads/a.mp4']}), en)).toBe('Some files are missing on the server · uploads/a.mp4');
    expect(createError(new Error('too_many_jobs'), ko)).toContain('진행 중인 PC 작업이 너무 많아요');
  });
});

describe('playing a PC result', () => {
  const result = {width: 1280, height: 720, fps: 24, durationMs: 2000, bytes: 10, sha256: 'a'.repeat(64), filename: 'none.mp4'};
  const url = 'http://127.0.0.1:51234/r/' + 'A'.repeat(43) + '.mp4';
  it('offers the render PC link only while it is valid', () => {
    expect(playLink(job({status: 'done', result: {...result, localUrl: url, localUntil: NOW + 1}}), NOW)).toBe(url);
    expect(playLink(job({status: 'done', result: {...result, localUrl: url, localUntil: NOW}}), NOW)).toBeNull();
    expect(playLink(job({status: 'done', result}), NOW)).toBeNull();
    expect(playLink(job({status: 'done', result: {...result, localUrl: 'https://evil.example/x.mp4', localUntil: NOW + 1}}), NOW)).toBeNull();
    expect(playLink(job({status: 'failed', result: {...result, localUrl: url, localUntil: NOW + 1}}), NOW)).toBeNull();
  });
  it('names the field a refused job could not use', () => {
    expect(createError(Object.assign(new Error('invalid_job'), {field: 'look.safe'}), ko)).toContain('look.safe');
    expect(createError(Object.assign(new Error('invalid_job'), {field: 'look.safe'}), en)).toBe('The PC renderer cannot read this edit setting · look.safe');
  });
});
