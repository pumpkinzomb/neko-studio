import {describe, expect, it} from 'vitest';
import {applyDirection, composeDirection, DIRECTION_AXES, DIRECTION_OPTIONS, parseDirection, selectionFromCamera} from './cameraDirection';
import {DIRECTION_MESSAGES, directionText} from './messages';

describe('composeDirection', () => {
  it('joins one phrase per picked axis in a fixed order', () => {
    expect(composeDirection({move: 'push', size: 'cu', lens: '85'}, 'en')).toBe('Close-up, 85mm portrait lens, shallow depth of field, slow push-in');
  });

  it('leaves Auto axes out and is empty when everything is Auto', () => {
    expect(composeDirection({angle: 'low'}, 'en')).toBe('Low angle looking up');
    expect(composeDirection({}, 'en')).toBe('');
    expect(composeDirection({size: 'nope'}, 'ko')).toBe('');
  });

  it('writes Korean phrases for the Korean locale', () => {
    expect(composeDirection({size: 'ws', move: 'static'}, 'ko')).toBe('와이드 샷, 움직임 없는 고정 카메라');
  });
});

describe('parseDirection', () => {
  it('round-trips every option in both languages', () => {
    for (const axis of DIRECTION_AXES) {
      for (const option of DIRECTION_OPTIONS[axis]) {
        for (const locale of ['en', 'ko'] as const) {
          expect(parseDirection(composeDirection({[axis]: option.id}, locale))).toEqual({[axis]: option.id});
        }
      }
    }
  });

  it('reads a full line back', () => {
    const selection = {size: 'mcu', angle: 'ots', lens: '35', move: 'track'};
    expect(parseDirection(composeDirection(selection, 'en'))).toEqual(selection);
    expect(parseDirection(composeDirection(selection, 'ko'))).toEqual(selection);
  });

  it('does not claim human-written direction', () => {
    expect(parseDirection('Slow drift toward her hands as the rain starts')).toBeNull();
    expect(parseDirection('Close-up, she smiles')).toBeNull();
    expect(parseDirection('')).toBeNull();
  });

  it('takes the picker line from the end of the camera text only', () => {
    expect(selectionFromCamera('Keep the horizon level\nWide shot, slow push-in')).toEqual({size: 'ws', move: 'push'});
    expect(selectionFromCamera('Wide shot\nKeep the horizon level')).toEqual({});
  });
});

describe('applyDirection', () => {
  it('fills an empty camera field', () => {
    expect(applyDirection('  ', 'Wide shot')).toEqual({mode: 'set', camera: 'Wide shot'});
  });

  it('appends after human direction instead of replacing it', () => {
    expect(applyDirection('Follow the courier through the crowd', 'Wide shot, handheld')).toEqual({
      mode: 'append',
      camera: 'Follow the courier through the crowd\nWide shot, handheld',
    });
  });

  it('updates its own last line instead of stacking another', () => {
    const first = applyDirection('Follow the courier', composeDirection({size: 'ws'}, 'en')).camera;
    const second = applyDirection(first, composeDirection({size: 'cu', move: 'push'}, 'en'));
    expect(second).toEqual({mode: 'replace', camera: 'Follow the courier\nClose-up, slow push-in'});
  });

  it('never duplicates a line that is already there', () => {
    expect(applyDirection('Wide shot', 'wide shot.').mode).toBe('unchanged');
    expect(applyDirection('Wide shot\nKeep the horizon level', 'Wide shot').mode).toBe('unchanged');
    const once = applyDirection('Hold on her face', 'Close-up').camera;
    expect(applyDirection(once, 'Close-up')).toEqual({mode: 'unchanged', camera: once});
  });

  it('applies an edited preview line verbatim (whitespace collapsed)', () => {
    expect(applyDirection('', '  Close-up,   whip pan to the door ').camera).toBe('Close-up, whip pan to the door');
  });

  it('does nothing for an empty line or one that would overflow the field', () => {
    expect(applyDirection('Pan left', '   ')).toEqual({mode: 'empty', camera: 'Pan left'});
    expect(applyDirection('x'.repeat(10), 'Wide shot', 12)).toEqual({mode: 'tooLong', camera: 'x'.repeat(10)});
  });
});

describe('direction messages', () => {
  it('has the same keys in English and Korean', () => {
    expect(Object.keys(DIRECTION_MESSAGES.ko).sort()).toEqual(Object.keys(DIRECTION_MESSAGES.en).sort());
  });

  it('fills placeholders and keeps unknown ones', () => {
    expect(directionText('en')('picker.applied', {n: 2})).toBe('Added to beat 2 camera');
    expect(directionText('ko')('refs.attachFull')).toBe('샷당 최대 {max}개');
  });

  it('gives every option a short label in both languages', () => {
    for (const axis of DIRECTION_AXES) {
      for (const option of DIRECTION_OPTIONS[axis]) {
        expect(option.en.label.length).toBeLessThanOrEqual(14);
        expect(option.ko.label.length).toBeLessThanOrEqual(8);
      }
    }
  });
});
