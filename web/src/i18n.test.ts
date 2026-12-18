import {describe, expect, it} from 'vitest';
import {applyLocale, createTranslator, DICTIONARIES, ENGLISH, interpolate, LOCALES, resolveLocale, translator, type MessageKey} from './i18n';
import {narrativeLabel, narrativeSections} from './narrative';
import {dependencyReasonLabel, sceneLabel, shotDependencies} from './shotDependencies';
import type {Artifact} from './types';

const keys = Object.keys(ENGLISH) as MessageKey[];
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('locale selection', () => {
  it('defaults to English and honors only a saved supported choice', () => {
    expect(resolveLocale(null)).toBe('en');
    expect(resolveLocale(undefined)).toBe('en');
    expect(resolveLocale('fr')).toBe('en');
    expect(resolveLocale('ko')).toBe('ko');
    expect(resolveLocale('en')).toBe('en');
  });

  it('sets the document language', () => {
    const root = {lang: 'en'};
    applyLocale('ko', root);
    expect(root.lang).toBe('ko');
  });
});

describe('dictionaries', () => {
  it('translate every English key into every locale with the same placeholders', () => {
    for (const locale of LOCALES) {
      for (const key of keys) {
        const value = DICTIONARIES[locale][key];
        expect(value, `${locale}:${key}`).toBeTruthy();
        expect(placeholders(value!), `${locale}:${key}`).toEqual(placeholders(ENGLISH[key]));
      }
    }
  });

  it('keep the brand name untranslated', () => {
    expect(translator('ko')('brand.name')).toBe('Neko Studio');
    expect(translator('ko')('composer.label')).toContain('Neko Studio');
  });

  it('fall back to English for a missing entry, then to the key', () => {
    const t = createTranslator({'nav.settings': '설정'});
    expect(t('nav.settings')).toBe('설정');
    expect(t('nav.projects')).toBe('Projects');
    expect(createTranslator({}, {})('nav.projects')).toBe('nav.projects');
  });

  it('interpolate parameters without touching unknown placeholders', () => {
    expect(interpolate('Delete {name}', {name: '{weird} $& name'})).toBe('Delete {weird} $& name');
    expect(interpolate('{a} and {b}', {a: 1})).toBe('1 and {b}');
    expect(translator('ko')('time.minutes', {n: 5})).toBe('5분');
  });
});

describe('localized artifact labels', () => {
  const ko = translator('ko');
  const doc = (path: string) => ({path, kind: 'document'} as Artifact);

  it('labels narratives and scenes in Korean while keeping English as the default', () => {
    expect(narrativeLabel(doc('idea2video/story.txt'), ko)).toBe('스토리');
    expect(narrativeLabel(doc('novel2video/scenes/event_2/scene_0.json'), ko)).toBe('이벤트 3 · 씬 1');
    expect(narrativeLabel(doc('idea2video/story.txt'))).toBe('Story');
    expect(narrativeSections({idx: 1, script: 'Line'}, ko)).toEqual([{heading: '씬 2', text: 'Line'}]);
    expect(sceneLabel('novel2video/event_0/scene_1/storyboard.json', ko)).toBe('이벤트 1 · 씬 2');
    expect(sceneLabel('novel2video/event_0/scene_1/storyboard.json', ko, true)).toBe('E1 · S2');
  });

  it('localizes shot titles and dependency reasons without changing their ids', () => {
    const graph = shotDependencies({'idea2video/scene_0/storyboard.json': [{idx: 0, visual_desc: '고양이가 걷는다'}]}, 'p', ko);
    expect(graph.shots[0]).toMatchObject({title: '샷 01', scene: '씬 1', description: '고양이가 걷는다', id: 'idea2video/scene_0/shots/0'});
    expect(dependencyReasonLabel('Parent camera', ko)).toBe('상위 카메라');
    expect(dependencyReasonLabel('unknown reason', ko)).toBe('unknown reason');
  });
});

it('keeps legacy branding out of display copy in every locale', () => {
  for (const locale of LOCALES) {
    for (const key of keys) expect(translator(locale)(key)).not.toMatch(/\bvimax\b/i);
  }
});
