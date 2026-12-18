// Pure dune-light model for the chat dot field. No DOM: the canvas component
// only samples it, so the motion can be tested without a browser.
//
// Dots never move or change size. Each dot only reads the light of an
// imagined sand surface beneath it: long, gentle lit slopes that rise to a thin
// crest, then fall into a soft shadowed trough. The surface is a warped phase
// field, so ridges bend, thicken, thin, drift apart and run together by place
// and over time instead of marching as even stripes.

export const GRID = 21;

/** Mean crest spacing in px along the ridge normal. */
export const DUNE_WAVELENGTH = 330;

export interface DuneSample {
  /** 0..1 light on the sand at this point. */
  light: number;
  /** 0..1 position in the teal → blue → violet palette. */
  hue: number;
}

const TAU = Math.PI * 2;

/** Smooth, low-cost pseudo-noise in [-1, 1]: three incommensurate waves bent by a fourth. */
function swell(x: number, y: number, t: number, seed: number): number {
  const bend = Math.sin(x * 0.0037 - y * 0.0029 + t * 0.11 + seed * 1.7);
  return (
    Math.sin(x * 0.0071 + y * 0.0042 + t * 0.23 + seed + bend * 1.3) * 0.45 +
    Math.sin(-x * 0.0049 + y * 0.0083 - t * 0.17 + seed * 2.3) * 0.35 +
    Math.sin(x * 0.0113 - y * 0.0061 + t * 0.29 + seed * 3.1 + bend) * 0.2
  );
}

/** Ridge-normal heading: oblique, veering slowly. */
export function duneHeading(t: number): number {
  return 0.62 + 0.1 * Math.sin(t * 0.041);
}

/**
 * Light profile of one dune ridge at phase `s` (one cycle per crest).
 * `skew` stretches the lit windward slope and steepens the lee; `sharp`
 * narrows the crest highlight.
 */
export function duneProfile(s: number, skew: number, sharp: number): number {
  const f = s - Math.floor(s);
  // Monotone remap: slow through the windward half, fast down the lee.
  const g = f - (skew / TAU) * (1 - Math.cos(TAU * f));
  const height = 0.5 - 0.5 * Math.cos(TAU * g);
  return 0.5 * height ** 1.4 + 0.5 * height ** sharp;
}

/** One warped dune family. Returns light in 0..1. */
function duneLayer(x: number, y: number, t: number, heading: number, wavelength: number, seed: number): number {
  // Domain warp at two scales, evolving at different rates.
  const wx = x + 62 * swell(x, y, t * 0.9, seed) + 18 * swell(x * 2.3, y * 2.3, t * 1.6, seed + 4);
  const wy = y + 62 * swell(y, -x, t * 0.8, seed + 2) + 18 * swell(y * 2.1, x * 2.1, t * 1.4, seed + 6);
  const along = wx * Math.cos(heading) + wy * Math.sin(heading);
  // Local spacing varies by ±~50% and breathes; the slow drift is a small share of the motion.
  const s = along / wavelength + 0.22 * swell(wx * 0.45, wy * 0.45, t * 0.5, seed + 8) - t * 0.045;
  const skew = 0.62 + 0.22 * swell(wx * 0.6, wy * 0.6, t * 0.7, seed + 10);
  const sharp = 15 + 11 * swell(wx * 0.8, wy * 0.8, t * 0.9, seed + 12);
  return duneProfile(s, skew, sharp);
}

/**
 * Samples dune light at a point. A second, finer family with a different
 * heading surfaces in patches, so crests split off and rejoin the main ridges.
 */
export function sampleDunes(x: number, y: number, t: number, out: DuneSample): DuneSample {
  const heading = duneHeading(t);
  const main = duneLayer(x, y, t, heading, DUNE_WAVELENGTH, 0);
  const patch = Math.max(0, swell(x * 0.55, y * 0.55, t * 0.6, 20) + 0.15);
  const branch = patch * 0.85 * duneLayer(x, y, t, heading + 0.38, DUNE_WAVELENGTH * 0.62, 30);
  // Screen blend keeps overlaps bright without clipping into flat white.
  const light = 1 - (1 - main) * (1 - Math.min(1, branch));
  out.light = 0.08 + 0.92 * light;
  const drift = 0.5 + 0.32 * swell(x * 0.4, y * 0.4, t * 0.35, 40);
  out.hue = Math.min(1, Math.max(0, drift - 0.18 * (light - 0.5)));
  return out;
}
