// Pure wind model for the chat dot field. No DOM: the canvas component only
// samples it, so the motion can be tested without a browser.
//
// A gust is a soft, curved front that crosses the screen. Each dot is rooted
// on its grid point and bends toward the local front normal while the front
// passes, then eases back. Bending rises quickly and recovers slowly, so a
// passing front leaves a short, settling wake instead of a moving stripe.

export const GRID = 21;
/** Longest tip extension in CSS px at full bend. */
export const MAX_BEND_PX = 4.5;

export interface Gust {
  born: number;
  /** Unit travel direction. */
  ux: number;
  uy: number;
  /** Front position along u at `born`. */
  start: number;
  speed: number;
  /** Front thickness (Gaussian sigma) in px. */
  depth: number;
  /** Centre and half-width of the gust across its travel direction. */
  across: number;
  span: number;
  /** Front curvature: amplitude and wavenumber along the front. */
  bow: number;
  wave: number;
  phase: number;
  strength: number;
  /** Time at which the front has left the viewport. */
  ends: number;
  /** 0..1 position in the teal → blue → violet palette. */
  hue: number;
}

export type Rng = () => number;

export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (rng: Rng, lo: number, hi: number) => lo + (hi - lo) * rng();

/** Prevailing wind heading in radians: roughly left to right, slowly veering. */
export function prevailingAngle(t: number): number {
  return 0.32 + 0.28 * Math.sin(t * 0.045) + 0.12 * Math.sin(t * 0.11 + 1.3);
}

/**
 * Starts a gust just outside the viewport. The opening gust aims at the middle
 * of the view and starts closer, so the field moves within the first moments.
 */
export function spawnGust(rng: Rng, t: number, width: number, height: number, opening = false): Gust {
  const angle = prevailingAngle(t) + between(rng, -0.22, 0.22);
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  // Project the viewport onto the travel axis (u) and the front axis (v = -uy, ux).
  const alongMin = Math.min(0, width * ux) + Math.min(0, height * uy);
  const alongMax = Math.max(0, width * ux) + Math.max(0, height * uy);
  const acrossMin = Math.min(0, -width * uy) + Math.min(0, height * ux);
  const acrossMax = Math.max(0, -width * uy) + Math.max(0, height * ux);
  const depth = between(rng, 60, 110);
  const speed = between(rng, 230, 330);
  const bow = between(rng, 24, 70);
  const start = alongMin - depth * (opening ? 1.2 : 2.2) - (opening ? 0 : bow);
  const travel = alongMax + depth * 3 + bow - start;
  const [lo, hi] = opening ? [0.35, 0.65] : [0.1, 0.9];
  return {
    born: t,
    ux,
    uy,
    start,
    speed,
    depth,
    across: acrossMin + (acrossMax - acrossMin) * between(rng, lo, hi),
    span: between(rng, 240, 520),
    bow,
    wave: (Math.PI * 2) / between(rng, 520, 900),
    phase: between(rng, 0, Math.PI * 2),
    strength: between(rng, 0.55, 1),
    ends: t + travel / speed,
    hue: rng(),
  };
}

/** Seconds of calm before the next gust; occasionally a longer pause. */
export function nextGustDelay(rng: Rng, liveliness = 1): number {
  const pause = rng() < 0.25 ? between(rng, 3, 6) : 0;
  return (between(rng, 0.9, 2.8) + pause) / Math.max(0.5, liveliness);
}

export interface WindSample {
  x: number;
  y: number;
  hue: number;
}

/**
 * Adds a gust's push at (x, y) into `out` and returns its magnitude. The push
 * points along the local normal of the curved front, so neighbouring dots lean
 * in slightly different directions and the whole patch reads as one curve.
 */
export function addGust(g: Gust, x: number, y: number, t: number, out: WindSample): number {
  const vx = -g.uy;
  const vy = g.ux;
  const q = x * vx + y * vy;
  const lateral = (q - g.across) / g.span;
  if (lateral > 2.6 || lateral < -2.6) return 0;
  const front = g.start + g.speed * (t - g.born) + g.bow * Math.sin(g.wave * q + g.phase);
  const s = (x * g.ux + y * g.uy - front) / g.depth;
  if (s > 3 || s < -3) return 0;
  const amount = g.strength * Math.exp(-s * s - lateral * lateral);
  const slope = g.bow * g.wave * Math.cos(g.wave * q + g.phase);
  const nx = g.ux - slope * vx;
  const ny = g.uy - slope * vy;
  const inv = amount / Math.hypot(nx, ny);
  out.x += nx * inv;
  out.y += ny * inv;
  out.hue += amount * (g.hue + 0.18 * Math.sin(q * 0.004 + g.phase));
  return amount;
}

/** Faint, slowly wandering breeze between gusts. */
export function addBreeze(x: number, y: number, t: number, out: WindSample): number {
  const field = Math.sin(x * 0.0061 - t * 0.42 + Math.sin(y * 0.0043 + t * 0.13) * 1.7) * Math.sin(y * 0.0052 + t * 0.21 + 0.8);
  const amount = 0.16 * Math.max(0, field - 0.35);
  if (amount <= 0) return 0;
  const angle = prevailingAngle(t);
  out.x += Math.cos(angle) * amount;
  out.y += Math.sin(angle) * amount;
  out.hue += amount * (0.5 + 0.5 * Math.sin(x * 0.002 + t * 0.07));
  return amount;
}

/** Samples total wind at a point. `out.hue` ends up as the weighted palette position. */
export function sampleWind(gusts: readonly Gust[], x: number, y: number, t: number, out: WindSample): WindSample {
  out.x = 0;
  out.y = 0;
  out.hue = 0;
  let weight = addBreeze(x, y, t, out);
  for (const g of gusts) weight += addGust(g, x, y, t, out);
  const mag = Math.hypot(out.x, out.y);
  if (mag > 1) {
    out.x /= mag;
    out.y /= mag;
  }
  out.hue = weight > 0 ? out.hue / weight : 0.5;
  return out;
}

export const BEND_RISE_SECONDS = 0.16;
export const BEND_SETTLE_SECONDS = 0.95;

/**
 * Moves one bend component toward its target. Leaning in is quick; settling
 * back is slow, which staggers recovery behind the front.
 */
export function stepBend(current: number, target: number, rising: boolean, dt: number): number {
  const tau = rising ? BEND_RISE_SECONDS : BEND_SETTLE_SECONDS;
  return current + (target - current) * (1 - Math.exp(-dt / tau));
}

/** Keeps the live gust list and spawns new gusts on a varied rhythm. */
export class Wind {
  gusts: Gust[] = [];
  private next = 0.1;
  private opened = false;
  private readonly rng: Rng;

  constructor(rng: Rng) {
    this.rng = rng;
  }

  advance(t: number, width: number, height: number, liveliness = 1): readonly Gust[] {
    while (t >= this.next) {
      this.gusts.push(spawnGust(this.rng, this.next, width, height, !this.opened));
      this.opened = true;
      this.next += nextGustDelay(this.rng, liveliness);
    }
    this.gusts = this.gusts.filter((g) => g.ends > t);
    return this.gusts;
  }
}
