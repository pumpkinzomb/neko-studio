import {describe, expect, it} from 'vitest';
import {GRID, duneProfile, sampleDunes, type DuneSample} from './windField';

const W = 640;
const H = 800;
const light = (x: number, y: number, t: number) => sampleDunes(x, y, t, {light: 0, hue: 0}).light;

function grid(t: number): number[] {
  const out: number[] = [];
  for (let y = GRID / 2; y < H; y += GRID) for (let x = GRID / 2; x < W; x += GRID) out.push(light(x, y, t));
  return out;
}

/** Crest positions (px) along a straight line through the view. */
function crests(x0: number, y0: number, dx: number, dy: number, t: number): number[] {
  const step = 3;
  const found: number[] = [];
  let prev = light(x0, y0, t);
  let rising = false;
  for (let d = step; ; d += step) {
    const x = x0 + dx * d;
    const y = y0 + dy * d;
    if (x < 0 || y < 0 || x > W || y > H) break;
    const v = light(x, y, t);
    if (v < prev && rising && prev > 0.7) found.push(d - step);
    rising = v > prev;
    prev = v;
  }
  return found;
}

const times = [0, 7, 19, 43, 88, 160];

describe('dune light field', () => {
  it('stays within 0..1 and is deterministic', () => {
    for (const t of times) {
      for (let i = 0; i < 200; i++) {
        const s: DuneSample = sampleDunes(i * 37.3, i * 19.1, t, {light: 0, hue: 0});
        expect(s.light).toBeGreaterThanOrEqual(0);
        expect(s.light).toBeLessThanOrEqual(1);
        expect(s.hue).toBeGreaterThanOrEqual(0);
        expect(s.hue).toBeLessThanOrEqual(1);
        expect(sampleDunes(i * 37.3, i * 19.1, t, {light: 0, hue: 0})).toEqual(s);
      }
    }
  });

  it('is not a dark field: plenty of light reaches the dots', () => {
    for (const t of times) {
      const g = grid(t);
      expect(g.reduce((a, b) => a + b, 0) / g.length).toBeGreaterThan(0.25);
      expect(g.filter((v) => v > 0.7).length / g.length).toBeGreaterThan(0.05);
    }
  });

  it('shows two or three oblique ridges at 640x800', () => {
    for (const t of times) {
      // Down the middle column and across the middle row: crests cut both, so they run diagonally.
      const down = crests(W / 2, 0, 0, 1, t).length;
      const across = crests(0, H / 2, 1, 0, t).length;
      expect(down).toBeGreaterThanOrEqual(1);
      expect(down + across).toBeGreaterThanOrEqual(2);
      expect(down).toBeLessThanOrEqual(5);
    }
  });

  it('moves visibly within two seconds without flicker', () => {
    for (const t of times) {
      const a = grid(t);
      const frame = grid(t + 1 / 30);
      const later = grid(t + 2);
      const maxFrameStep = Math.max(...a.map((v, i) => Math.abs(v - frame[i])));
      const meanTwoSeconds = a.reduce((sum, v, i) => sum + Math.abs(v - later[i]), 0) / a.length;
      expect(maxFrameStep).toBeLessThan(0.06);
      expect(meanTwoSeconds).toBeGreaterThan(0.06);
    }
  });

  it('is spatially smooth between neighbouring dots', () => {
    for (const t of times) {
      for (let y = GRID / 2; y < H; y += GRID * 2) {
        for (let x = GRID / 2; x < W - GRID; x += GRID * 2) {
          expect(Math.abs(light(x, y, t) - light(x + GRID, y, t))).toBeLessThan(0.6);
        }
      }
    }
  });

  it('spaces ridges unevenly in place and over time, so they never read as stripes', () => {
    const gaps: number[] = [];
    for (const t of times) {
      for (const x0 of [W * 0.2, W * 0.5, W * 0.8]) {
        const c = crests(x0, 0, 0, 1, t);
        for (let i = 1; i < c.length; i++) gaps.push(c[i] - c[i - 1]);
      }
    }
    expect(gaps.length).toBeGreaterThan(4);
    expect(Math.max(...gaps) / Math.min(...gaps)).toBeGreaterThan(1.5);
  });

  it('reshapes rather than sliding as one piece', () => {
    // If the field only translated, some shift of the earlier frame would match the later one.
    const t = 30;
    const later = (x: number, y: number) => light(x, y, t + 3);
    let best = Infinity;
    for (let sx = -60; sx <= 60; sx += 6) {
      for (let sy = -60; sy <= 60; sy += 6) {
        let err = 0;
        let n = 0;
        for (let y = 100; y < H - 100; y += GRID) {
          for (let x = 100; x < W - 100; x += GRID, n++) err += Math.abs(light(x - sx, y - sy, t) - later(x, y));
        }
        best = Math.min(best, err / n);
      }
    }
    expect(best).toBeGreaterThan(0.03);
  });
});

describe('dune profile', () => {
  const cycle = (skew: number, sharp: number) => Array.from({length: 400}, (_, i) => duneProfile(i / 400, skew, sharp));

  it('has a thin bright crest over a broad gentle slope', () => {
    const c = cycle(0.62, 15);
    expect(Math.max(...c)).toBeGreaterThan(0.95);
    expect(c.filter((v) => v > 0.75).length / c.length).toBeLessThan(0.15);
    expect(c.filter((v) => v > 0.15).length / c.length).toBeGreaterThan(0.4);
  });

  it('rises slowly on the windward side and falls quickly into a soft trough', () => {
    const c = cycle(0.62, 15);
    const crest = c.indexOf(Math.max(...c));
    const rise = crest - c.findIndex((v) => v > 0.1);
    const fall = c.findIndex((v, i) => i > crest && v < 0.1) - crest;
    expect(rise).toBeGreaterThan(fall * 1.5);
  });

  it('is continuous across cycles', () => {
    expect(Math.abs(duneProfile(0.9999, 0.6, 15) - duneProfile(1.0001, 0.6, 15))).toBeLessThan(1e-3);
  });
});
