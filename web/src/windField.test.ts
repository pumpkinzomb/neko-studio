import {describe, expect, it} from 'vitest';
import {GRID, Wind, addGust, createRng, sampleWind, spawnGust, stepBend, type Gust, type WindSample} from './windField';

const W = 1280;
const H = 800;
const blank = (): WindSample => ({x: 0, y: 0, hue: 0});
const gustOnly = (g: Gust, x: number, y: number, t: number) => {
  const s = blank();
  addGust(g, x, y, t, s);
  return Math.hypot(s.x, s.y);
};

function peakOverGrid(gusts: readonly Gust[], t: number): number {
  let peak = 0;
  for (let y = GRID / 2; y < H; y += GRID) {
    for (let x = GRID / 2; x < W; x += GRID) {
      const s = sampleWind(gusts, x, y, t, blank());
      peak = Math.max(peak, Math.hypot(s.x, s.y));
    }
  }
  return peak;
}

describe('wind field', () => {
  it('is deterministic for a seed', () => {
    expect(spawnGust(createRng(7), 0, W, H)).toEqual(spawnGust(createRng(7), 0, W, H));
  });

  it('brings a noticeable gust into view within two seconds', () => {
    const wind = new Wind(createRng(3));
    let peak = 0;
    for (let t = 0; t <= 2; t += 1 / 30) peak = Math.max(peak, peakOverGrid(wind.advance(t, W, H), t));
    expect(peak).toBeGreaterThan(0.4);
  });

  it('varies gust heading, width and strength', () => {
    const rng = createRng(11);
    const gusts = Array.from({length: 12}, (_, i) => spawnGust(rng, i * 2, W, H));
    const spread = (pick: (g: Gust) => number) => Math.max(...gusts.map(pick)) - Math.min(...gusts.map(pick));
    expect(spread((g) => Math.atan2(g.uy, g.ux))).toBeGreaterThan(0.15);
    expect(spread((g) => g.span)).toBeGreaterThan(80);
    expect(spread((g) => g.strength)).toBeGreaterThan(0.15);
  });

  it('is spatially smooth: neighbouring dots feel nearly the same push', () => {
    const g = spawnGust(createRng(5), 0, W, H);
    for (let t = 0.5; t < g.ends; t += 0.25) {
      for (let y = GRID / 2; y < H; y += GRID * 3) {
        for (let x = GRID / 2; x < W - GRID; x += GRID * 3) {
          expect(Math.abs(gustOnly(g, x, y, t) - gustOnly(g, x + GRID, y, t))).toBeLessThan(0.4);
        }
      }
    }
  });

  it('is a passing patch, not a full-screen band', () => {
    const g = {...spawnGust(createRng(9), 0, W, H), across: 0, span: 260, ux: 1, uy: 0, bow: 0, start: 0, speed: 0, born: 0};
    expect(gustOnly(g, 0, 0, 0)).toBeGreaterThan(0.5);
    expect(gustOnly(g, 0, 900, 0)).toBe(0);
    expect(gustOnly(g, 400, 0, 0)).toBe(0);
  });

  it('never pushes past full bend', () => {
    const wind = new Wind(createRng(21));
    for (let t = 0; t < 30; t += 0.2) expect(peakOverGrid(wind.advance(t, W, H, 2), t)).toBeLessThanOrEqual(1 + 1e-9);
  });

  it('leaves calm stretches between gusts and retires gusts that have left the view', () => {
    const wind = new Wind(createRng(4));
    let calm = 0;
    let steps = 0;
    let max = 0;
    for (let t = 0; t < 120; t += 0.1, steps++) {
      const live = wind.advance(t, W, H);
      max = Math.max(max, live.length);
      const s = blank();
      const push = live.reduce((sum, g) => sum + addGust(g, W / 2, H / 2, t, s), 0);
      if (push < 0.05) calm++;
    }
    expect(calm / steps).toBeGreaterThan(0.5);
    expect(max).toBeLessThan(8);
  });
});

describe('dot bend', () => {
  const settle = (rising: boolean, seconds: number) => {
    let b = rising ? 0 : 1;
    for (let t = 0; t < seconds; t += 1 / 30) b = stepBend(b, rising ? 1 : 0, rising, 1 / 30);
    return b;
  };

  it('leans in quickly and recovers slowly', () => {
    expect(settle(true, 0.3)).toBeGreaterThan(0.8);
    expect(settle(false, 0.3)).toBeGreaterThan(0.6);
  });

  it('returns fully to rest', () => {
    expect(settle(false, 6)).toBeLessThan(0.01);
  });

  it('is frame-rate independent', () => {
    let a = 0;
    let b = 0;
    for (let i = 0; i < 30; i++) a = stepBend(a, 1, true, 1 / 30);
    for (let i = 0; i < 60; i++) b = stepBend(b, 1, true, 1 / 60);
    expect(Math.abs(a - b)).toBeLessThan(1e-6);
  });
});
