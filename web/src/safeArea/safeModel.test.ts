import {describe, expect, it} from 'vitest';
import {
  adjustedInsets,
  clampExtraMargin,
  containRect,
  isPortrait,
  parseSafePrefs,
  safeAreaStorageKey,
  safeInsets,
  safeRect,
  SAFE_PLATFORMS,
  serializeSafePrefs,
} from './safeModel';
import {describeInsets, safeText} from './safeAreaText';

describe('safeInsets', () => {
  it('is all zeros when off', () => {
    expect(safeInsets('off')).toEqual({top: 0, bottom: 0, left: 0, right: 0});
  });

  it('publishes the agreed render fractions', () => {
    expect(safeInsets('shorts')).toEqual({top: 0.12, bottom: 0.26, left: 0.05, right: 0.16});
    expect(safeInsets('reels')).toEqual({top: 0.14, bottom: 0.27, left: 0.06, right: 0.15});
    expect(safeInsets('tiktok')).toEqual({top: 0.13, bottom: 0.26, left: 0.06, right: 0.17});
  });

  it('keeps every platform conservative but leaves a usable centre', () => {
    for (const platform of SAFE_PLATFORMS) {
      if (platform === 'off') continue;
      const i = safeInsets(platform);
      expect(i.bottom).toBeGreaterThan(i.top);
      expect(i.right).toBeGreaterThan(i.left);
      expect(1 - i.top - i.bottom).toBeGreaterThan(0.5);
      expect(1 - i.left - i.right).toBeGreaterThan(0.7);
    }
  });

  it('returns a copy callers cannot use to mutate the table', () => {
    safeInsets('shorts').top = 0.9;
    expect(safeInsets('shorts').top).toBe(0.12);
  });
});

describe('adjustedInsets', () => {
  it('adds the clamped extra margin on every side', () => {
    const a = adjustedInsets('shorts', 0.02);
    expect(a.top).toBeCloseTo(0.14);
    expect(a.bottom).toBeCloseTo(0.28);
    expect(a.left).toBeCloseTo(0.07);
    expect(a.right).toBeCloseTo(0.18);
    expect(adjustedInsets('shorts', 5)).toEqual(adjustedInsets('shorts', 0.1));
  });

  it('never adds margin when the overlay is off', () => {
    expect(adjustedInsets('off', 0.1)).toEqual(safeInsets('off'));
  });

  it('caps opposite sides so the safe box never inverts', () => {
    for (const platform of SAFE_PLATFORMS) {
      const a = adjustedInsets(platform, 1);
      expect(a.top + a.bottom).toBeLessThanOrEqual(0.9 + 1e-9);
      expect(a.left + a.right).toBeLessThanOrEqual(0.9 + 1e-9);
    }
  });
});

describe('clampExtraMargin', () => {
  it('rejects junk and snaps to whole percent steps', () => {
    expect(clampExtraMargin(NaN)).toBe(0);
    expect(clampExtraMargin('0.05')).toBe(0);
    expect(clampExtraMargin(-1)).toBe(0);
    expect(clampExtraMargin(0.034)).toBeCloseTo(0.03);
    expect(clampExtraMargin(0.5)).toBeCloseTo(0.1);
  });
});

describe('containRect', () => {
  it('pillarboxes a 9:16 cut in a wide player', () => {
    expect(containRect(800, 450, 1080, 1920)).toEqual({x: 273.4375, y: 0, width: 253.125, height: 450});
  });

  it('letterboxes a 16:9 cut in a tall player', () => {
    expect(containRect(360, 640, 1920, 1080)).toEqual({x: 0, y: 218.75, width: 360, height: 202.5});
  });

  it('fills exactly when aspect ratios match', () => {
    expect(containRect(540, 960, 1080, 1920)).toEqual({x: 0, y: 0, width: 540, height: 960});
  });

  it('waits for metadata and a laid-out box', () => {
    expect(containRect(800, 450, 0, 0)).toBeNull();
    expect(containRect(0, 450, 1080, 1920)).toBeNull();
    expect(containRect(800, 450, NaN, 1920)).toBeNull();
  });
});

describe('safeRect', () => {
  it('insets the painted frame, not the player box', () => {
    const frame = {x: 100, y: 0, width: 200, height: 400};
    expect(safeRect(frame, {top: 0.1, bottom: 0.25, left: 0.05, right: 0.15})).toEqual({
      x: 110,
      y: 40,
      width: 160,
      height: 260,
    });
  });
});

describe('per-project prefs', () => {
  it('defaults to off', () => {
    expect(parseSafePrefs(null)).toEqual({platform: 'off', extra: 0});
    expect(parseSafePrefs('not json')).toEqual({platform: 'off', extra: 0});
    expect(parseSafePrefs('[]').platform).toBe('off');
    expect(parseSafePrefs('{"platform":"snapchat","extra":0.02}')).toEqual({platform: 'off', extra: 0.02});
  });

  it('round-trips a choice', () => {
    const raw = serializeSafePrefs({platform: 'tiktok', extra: 0.04});
    expect(parseSafePrefs(raw)).toEqual({platform: 'tiktok', extra: 0.04});
  });

  it('keys storage by project', () => {
    expect(safeAreaStorageKey('a')).not.toBe(safeAreaStorageKey('b'));
  });
});

describe('text', () => {
  it('has the same keys in English and Korean', () => {
    expect(Object.keys(safeText('ko')).sort()).toEqual(Object.keys(safeText('en')).sort());
  });

  it('describes reserved space in whole percents', () => {
    const en = safeText('en');
    expect(describeInsets(en, 'shorts', safeInsets('shorts'))).toContain('top 12%, bottom 26%, left 5%, right 16%');
    expect(describeInsets(en, 'off', safeInsets('off'))).toBe(en.offSummary);
    expect(describeInsets(safeText('ko'), 'reels', safeInsets('reels'))).toContain('위 14%');
  });

  it('flags wide frames', () => {
    expect(isPortrait(1080, 1920)).toBe(true);
    expect(isPortrait(1920, 1080)).toBe(false);
    expect(isPortrait(0, 0)).toBe(false);
  });
});
