import {describe, expect, it} from 'vitest';
import {LOCALES} from '../i18n';
import type {IssueCode} from './captionModel';
import {CAPTION_DICTIONARIES, captionTranslator, issueKey, type CaptionKey} from './captionText';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
const ISSUE_CODES: IssueCode[] = ['missingShot', 'emptyText', 'badRange', 'startsAfterShot', 'textTooLong', 'arrow', 'endsAfterShot', 'overlap', 'tooManyLines'];

describe('caption dictionaries', () => {
  const keys = Object.keys(CAPTION_DICTIONARIES.en) as CaptionKey[];

  it('translate every key into every app locale with the same placeholders', () => {
    for (const locale of LOCALES) {
      const dictionary = CAPTION_DICTIONARIES[locale];
      expect(Object.keys(dictionary).sort()).toEqual([...keys].sort());
      for (const key of keys) {
        expect(dictionary[key].trim(), `${locale}.${key}`).not.toBe('');
        expect(placeholders(dictionary[key]), `${locale}.${key}`).toEqual(placeholders(CAPTION_DICTIONARIES.en[key]));
      }
    }
  });

  it('has a message for every validation issue', () => {
    for (const code of ISSUE_CODES) expect(keys).toContain(issueKey(code));
  });

  it('interpolates parameters per locale', () => {
    expect(captionTranslator('en')('needsFix', {count: 3})).toBe('3 need fixing');
    expect(captionTranslator('ko')('needsFix', {count: 3})).toBe('3개 수정 필요');
    expect(captionTranslator('en')('cueLabel')).toBe('Cue {number}');
  });
});
