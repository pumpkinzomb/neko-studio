import {describe, expect, it} from 'vitest';
import {
  DIRECTOR_LIMITS,
  DIRECTOR_MAX_BEATS,
  DIRECTOR_MAX_DURATION,
  DIRECTOR_MIN_DURATION,
  DIRECTOR_PRESETS,
} from '../director-core.mjs';
import {checkAnswer, checkServerPlan, directorRequest} from './director';
import {DICTIONARIES, ENGLISH, LOCALES, type MessageKey} from './i18n';
import {buildPrompt, MAX_BEATS, MAX_DURATION, MAX_FIELD_LENGTH, MIN_DURATION, PRESET_IDS, samePlan, validatePlan} from './shotPlan';

function ids() {
  let n = 0;
  return () => `id${++n}`;
}

const request = directorRequest('  A cat finds a lost key  ', 'anime', 4, 'ko');
const answer = {
  scene: '고양이가 웅덩이에서 열쇠를 찾는다.',
  style: '2D 애니메이션',
  subject: '흰 가슴털의 작은 회색 고양이',
  background: '새벽의 조용한 돌길',
  beats: [
    {start: 0, end: 1.5, camera: '로우 와이드', action: '웅덩이로 걸어간다'},
    {start: 1.5, end: 4, camera: '천천히 푸시 인', action: '열쇠를 꺼내고 올려다본다'},
  ],
  sound: '',
  avoid: '글자',
};

describe('director request from editor settings', () => {
  it('trims the idea and falls back to the preset length when the editor length is invalid', () => {
    expect(request).toEqual({idea: 'A cat finds a lost key', preset: 'anime', duration: 4, language: 'ko'});
    expect(directorRequest('x', 'ad', Number.NaN, 'en').duration).toBe(10);
    expect(directorRequest('x', 'film', 2.5, 'en').duration).toBe(8);
  });

  it('shares limits with the editor', () => {
    expect(DIRECTOR_PRESETS).toEqual([...PRESET_IDS]);
    expect(DIRECTOR_MAX_BEATS).toBe(MAX_BEATS);
    expect(DIRECTOR_MIN_DURATION).toBe(MIN_DURATION);
    expect(DIRECTOR_MAX_DURATION).toBe(MAX_DURATION);
    for (const limit of Object.values(DIRECTOR_LIMITS)) expect(limit).toBeLessThanOrEqual(MAX_FIELD_LENGTH);
  });
});

describe('candidate check', () => {
  it('turns a valid answer into an error-free editor plan with fresh ids', () => {
    const result = checkAnswer(JSON.stringify(answer), request, ids());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.version).toBe(1);
    expect(result.plan.preset).toBe('anime');
    expect(result.plan.duration).toBe(4);
    expect(result.plan.beats.map((beat) => beat.id)).toEqual(['id1', 'id2']);
    expect(validatePlan(result.plan).filter((issue) => issue.severity === 'error')).toEqual([]);
    // The candidate preview reuses the existing prompt layouts.
    expect(buildPrompt('seedance', result.plan, 'ko')).toContain('[0초–1.5초]');
    expect(buildPrompt('magi', result.plan, 'ko')).toContain('구간 2 (1.5초–4초)');
  });

  it('rejects the same mistakes for pasted and server answers', () => {
    const broken = {...answer, beats: [answer.beats[0]]};
    expect(checkAnswer(JSON.stringify(broken), request)).toMatchObject({ok: false, code: 'timeline'});
    expect(checkServerPlan({...broken, preset: 'anime', duration: 4}, request)).toMatchObject({ok: false, code: 'timeline'});
    expect(checkAnswer('not json', request)).toMatchObject({ok: false, code: 'json'});
  });

  it('accepts a server plan only for the request that was sent', () => {
    const plan = {...answer, preset: 'anime', duration: 4};
    expect(checkServerPlan(plan, request).ok).toBe(true);
    expect(checkServerPlan({...plan, duration: 6}, request).ok).toBe(false);
    expect(checkServerPlan({...plan, preset: 'film'}, request).ok).toBe(false);
    expect(checkServerPlan(null, request).ok).toBe(false);
    expect(checkServerPlan({...plan, extra: 1}, request)).toMatchObject({ok: false, code: 'unknownField'});
  });

  it('produces the same plan from the server and paste routes', () => {
    const a = checkAnswer(JSON.stringify(answer), request);
    const b = checkServerPlan({...answer, preset: 'anime', duration: 4}, request);
    expect(a.ok && b.ok && samePlan(a.plan, b.plan)).toBe(true);
  });
});

describe('director messages', () => {
  it('have a message for every answer issue and server error code', () => {
    const codes = ['json', 'tooLarge', 'unknownField', 'missingField', 'fieldType', 'fieldEmpty', 'fieldTooLong', 'beatCount', 'beatTime', 'timeline', 'editor'];
    const errors = ['notConfigured', 'timeout', 'unreachable', 'auth', 'rateLimited', 'provider', 'badResponse', 'tooLarge', 'busy', 'network', 'invalidPlan', 'internal'];
    for (const locale of LOCALES) {
      for (const code of codes) expect(DICTIONARIES[locale][`director.invalid.${code}` as MessageKey], `${locale}:${code}`).toBeTruthy();
      for (const code of errors) expect(DICTIONARIES[locale][`director.error.${code}` as MessageKey], `${locale}:${code}`).toBeTruthy();
    }
    expect(ENGLISH['director.consentBody']).toContain('{host}');
  });
});
