// Pure afterglow model for the chat dot field. No DOM: the canvas component
// only samples it, so the motion can be tested without a browser.
//
// Dots never move or change size. Each dot only reads the light of a soft,
// fluid sheen, like low light lying on slow water. The sheen is smooth 3D
// gradient noise sliced through time, so patches gather and fade where they
// are instead of travelling as one wave. A slow, bounded flow field bends the
// sheen differently in every region, so light hands itself on to neighbours in
// many local directions at once. A third, very broad field decides where the
// light thins into narrow threads and where it spreads into wide pools.

export const GRID = 21;

export interface LightSample {
  /** 0..1 light at this point. */
  light: number;
  /** 0..1 position in the teal → blue → violet palette; stays near blue. */
  hue: number;
}

// Orthonormal rotation that tips time onto the lattice diagonal. Slicing an
// axis-aligned lattice along z would flatten the whole field every time z
// crosses an integer: a field-wide pulse.
const SKEW_XY = -0.211324865405187;
const ROOT3_INV = 0.577350269189626;

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function hash(i: number, j: number, k: number, seed: number): number {
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(k, 0x1b873593) ^ Math.imul(seed, 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) & 15;
}

/** Perlin's twelve cube-edge gradients (four repeated). */
function grad(h: number, x: number, y: number, z: number): number {
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

function lattice(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = fade(xf);
  const v = fade(yf);
  const w = fade(zf);
  const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
  const x00 = lerp(grad(hash(xi, yi, zi, seed), xf, yf, zf), grad(hash(xi + 1, yi, zi, seed), xf - 1, yf, zf), u);
  const x10 = lerp(grad(hash(xi, yi + 1, zi, seed), xf, yf - 1, zf), grad(hash(xi + 1, yi + 1, zi, seed), xf - 1, yf - 1, zf), u);
  const x01 = lerp(grad(hash(xi, yi, zi + 1, seed), xf, yf, zf - 1), grad(hash(xi + 1, yi, zi + 1, seed), xf - 1, yf, zf - 1), u);
  const x11 = lerp(
    grad(hash(xi, yi + 1, zi + 1, seed), xf, yf - 1, zf - 1),
    grad(hash(xi + 1, yi + 1, zi + 1, seed), xf - 1, yf - 1, zf - 1),
    u,
  );
  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w);
}

/**
 * Smooth noise in roughly [-1, 1] over the screen plane (x, y) and time z.
 * Moving z never translates the pattern on screen; it only reshapes it.
 */
export function noise(x: number, y: number, z: number, seed: number): number {
  const s2 = (x + y) * SKEW_XY;
  const zz = z * ROOT3_INV;
  return lattice(x + s2 + zz, y + s2 + zz, (x + y) * -ROOT3_INV + zz, seed);
}

/** Hermite step from 0 at `a` to 1 at `b`. */
function smoothstep(a: number, b: number, v: number): number {
  const f = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return f * f * (3 - 2 * f);
}

/**
 * Samples afterglow light at a point. Same (x, y, t) always gives the same
 * light. One call costs six noise lookups.
 */
export function sampleLight(x: number, y: number, t: number, out: LightSample): LightSample {
  // Bounded local drift: each region sways its own way and back, so light is
  // carried to neighbours without the field ever sliding as a whole.
  const fx = noise(x * 0.0024, y * 0.0024, t * 0.04, 1);
  const fy = noise(x * 0.0024, y * 0.0024, t * 0.04 + 17.3, 2);
  const wx = x + 90 * fx;
  const wy = y + 90 * fy;
  // Broad pools that swell and ebb slowly, and smaller patches that come and
  // go faster, folded by the pools so their edges curl.
  const pool = noise(wx / 260, wy / 260, t * 0.075, 3);
  const patch = noise(wx / 150 + pool * 0.35, wy / 150 - pool * 0.3, t * 0.17, 4);
  const v = pool * 0.6 + patch * 0.42;
  // Where `spread` is high the light widens into soft pools; where it is low
  // only the strongest patches show, as thinner, crisper threads.
  const spread = noise(x / 470, y / 470, t * 0.04, 5);
  const width = 0.4 + 0.14 * Math.max(-0.5, spread);
  const centre = 0.1 - 0.12 * spread;
  const light = smoothstep(centre - width, centre + width, v);
  out.light = 0.08 + 0.92 * light;
  // Colour wanders very slowly and independently of brightness, so no
  // coloured rims or bands form around the light.
  out.hue = Math.min(1, Math.max(0, 0.5 + 0.45 * noise(x / 640, y / 640, t * 0.025, 6)));
  return out;
}

/** Extra brightness for the most lit dots only; shadows and mid tones keep their level. */
export const HIGHLIGHT_LIFT = 0.1;

/**
 * Dot opacity for a light sample. Dim and mid dots follow the plain ramp;
 * from mid light upward a smooth lift adds up to HIGHLIGHT_LIFT (about 10%)
 * so highlights read with a little more contrast against the quiet field.
 */
export function dotAlpha(glow: number, light: number): number {
  const ramp = glow * (0.3 + 1.7 * light);
  return Math.min(1, ramp * (1 + HIGHLIGHT_LIFT * smoothstep(0.55, 1, light)));
}

/**
 * Playback rate for the field at wall-clock `seconds`, between roughly 0.86
 * and 1.14. Two slow, unrelated sine waves (about 41s and 73s) let the light
 * breathe a little faster or slower without a noticeable rhythm. The rate
 * changes by well under 1% per second, so the eye never sees it switch.
 */
export function tempoAt(seconds: number): number {
  return 1 + 0.09 * Math.sin((seconds * 2 * Math.PI) / 41) + 0.05 * Math.sin((seconds * 2 * Math.PI) / 73 + 1.3);
}
