// Preview-only safe zones for vertical platforms. These are deliberately
// conservative approximations of where each app's own UI tends to sit; the
// platforms do not publish exact, stable numbers and their layouts change.
// Nothing here is drawn into an exported video.

export const SAFE_PLATFORMS = ['off', 'shorts', 'reels', 'tiktok'] as const;
export type SafePlatform = (typeof SAFE_PLATFORMS)[number];

/** Fractions of the visible video frame (0–1) that app UI may cover. */
export type SafeInsets = {top: number; bottom: number; left: number; right: number};

const NONE: SafeInsets = {top: 0, bottom: 0, left: 0, right: 0};

// Measured against a 1080×1920 frame, rounded up so the safe box errs small.
// shorts: top ≈ 230px, bottom ≈ 500px, right action rail ≈ 175px.
// reels:  top ≈ 270px, bottom ≈ 520px, right action rail ≈ 165px.
// tiktok: top ≈ 250px, bottom ≈ 500px, right action rail ≈ 185px.
const INSETS: Record<Exclude<SafePlatform, 'off'>, SafeInsets> = {
  shorts: {top: 0.12, bottom: 0.26, left: 0.05, right: 0.16},
  reels: {top: 0.14, bottom: 0.27, left: 0.06, right: 0.15},
  tiktok: {top: 0.13, bottom: 0.26, left: 0.06, right: 0.17},
};

export function isSafePlatform(value: unknown): value is SafePlatform {
  return typeof value === 'string' && (SAFE_PLATFORMS as readonly string[]).includes(value);
}

/** Base inset fractions for a platform. `off` is all zeros. Returns a copy. */
export function safeInsets(platform: SafePlatform): SafeInsets {
  return {...(platform === 'off' ? NONE : INSETS[platform])};
}

/** Extra margin the user can add on every side, as a fraction of the frame. */
export const MAX_EXTRA_MARGIN = 0.1;
export const EXTRA_MARGIN_STEP = 0.01;

export function clampExtraMargin(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  const clamped = Math.min(MAX_EXTRA_MARGIN, Math.max(0, n));
  return Math.round(clamped / EXTRA_MARGIN_STEP) * EXTRA_MARGIN_STEP;
}

/**
 * Platform insets widened by `extra` on each side. Opposite sides never
 * overlap: each pair is capped so at least 10% of the frame stays safe.
 */
export function adjustedInsets(platform: SafePlatform, extra: number): SafeInsets {
  const base = safeInsets(platform);
  if (platform === 'off') return base;
  const add = clampExtraMargin(extra);
  const pair = (a: number, b: number): [number, number] => {
    const x = a + add;
    const y = b + add;
    const over = x + y - 0.9;
    if (over <= 0) return [x, y];
    return [x - (over * x) / (x + y), y - (over * y) / (x + y)];
  };
  const [top, bottom] = pair(base.top, base.bottom);
  const [left, right] = pair(base.left, base.right);
  return {top, bottom, left, right};
}

export type Rect = {x: number; y: number; width: number; height: number};

/**
 * The rectangle `object-fit: contain` paints media into, inside a box of
 * `boxWidth × boxHeight`. Returns null until intrinsic dimensions are known.
 */
export function containRect(boxWidth: number, boxHeight: number, mediaWidth: number, mediaHeight: number): Rect | null {
  if (!(boxWidth > 0 && boxHeight > 0 && mediaWidth > 0 && mediaHeight > 0)) return null;
  const scale = Math.min(boxWidth / mediaWidth, boxHeight / mediaHeight);
  const width = mediaWidth * scale;
  const height = mediaHeight * scale;
  return {x: (boxWidth - width) / 2, y: (boxHeight - height) / 2, width, height};
}

/** The safe rectangle inside a painted frame, in the frame's own coordinates. */
export function safeRect(frame: Rect, insets: SafeInsets): Rect {
  return {
    x: frame.x + frame.width * insets.left,
    y: frame.y + frame.height * insets.top,
    width: frame.width * Math.max(0, 1 - insets.left - insets.right),
    height: frame.height * Math.max(0, 1 - insets.top - insets.bottom),
  };
}

export type SafeAreaPrefs = {platform: SafePlatform; extra: number};
export const DEFAULT_SAFE_PREFS: SafeAreaPrefs = {platform: 'off', extra: 0};

export function safeAreaStorageKey(projectId: string) {
  return 'neko-studio-safe-area.' + projectId;
}

/** Tolerant reader: anything unrecognised falls back to the overlay being off. */
export function parseSafePrefs(raw: string | null | undefined): SafeAreaPrefs {
  if (!raw) return {...DEFAULT_SAFE_PREFS};
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== 'object') return {...DEFAULT_SAFE_PREFS};
    const record = data as Record<string, unknown>;
    return {
      platform: isSafePlatform(record.platform) ? record.platform : 'off',
      extra: clampExtraMargin(record.extra),
    };
  } catch {
    return {...DEFAULT_SAFE_PREFS};
  }
}

export function serializeSafePrefs(prefs: SafeAreaPrefs): string {
  return JSON.stringify({platform: prefs.platform, extra: clampExtraMargin(prefs.extra)});
}

/** Whether a vertical-platform overlay suits this frame; wide frames get a hint. */
export function isPortrait(width: number, height: number) {
  return width > 0 && height > 0 && height > width;
}
