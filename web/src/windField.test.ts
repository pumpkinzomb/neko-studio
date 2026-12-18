import {describe, expect, it} from 'vitest';
import {dotAlpha, GRID, HIGHLIGHT_LIFT, noise, sampleLight, tempoAt, type LightSample} from './windField';

const W = 640;
const H = 800;
const light = (x: number, y: number, t: number) => sampleLight(x, y, t, {light: 0, hue: 0}).light;

function grid(t: number): number[] {
  const out: number[] = [];
  for (let y = GRID / 2; y < H; y += GRID) for (let x = GRID / 2; x < W; x += GRID) out.push(light(x, y, t));
  return out;
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const meanAbsDiff = (a: number[], b: number[]) => mean(a.map((v, i) => Math.abs(v - b[i])));

/** Shift (px) that best maps a region at `t` onto the same region at `t + dt`. */
function localShift(cx: number, cy: number, t: number, dt: number): [number, number] {
  let best = Infinity;
  let shift: [number, number] = [0, 0];
  for (let sx = -30; sx <= 30; sx += 3) {
    for (let sy = -30; sy <= 30; sy += 3) {
      let err = 0;
      for (let y = cy - 60; y <= cy + 60; y += 10) {
        for (let x = cx - 60; x <= cx + 60; x += 10) err += (light(x - sx, y - sy, t) - light(x, y, t + dt)) ** 2;
      }
      if (err < best) {
        best = err;
        shift = [sx, sy];
      }
    }
  }
  return shift;
}

/** Lengths (px) of lit stretches along a horizontal line. */
function litRuns(y: number, t: number, from: number, to: number): number[] {
  const runs: number[] = [];
  let start = -1;
  for (let x = from; x <= to; x += 3) {
    const lit = light(x, y, t) > 0.6;
    if (lit && start < 0) start = x;
    if (!lit && start >= 0) {
      if (start > from) runs.push(x - start);
      start = -1;
    }
  }
  return runs;
}

const times = [0, 7, 19, 43, 88, 160];

describe('afterglow light field', () => {
  it('stays within 0..1 and is deterministic', () => {
    for (const t of times) {
      for (let i = 0; i < 200; i++) {
        const s: LightSample = sampleLight(i * 37.3, i * 19.1, t, {light: 0, hue: 0});
        expect(s.light).toBeGreaterThanOrEqual(0.08);
        expect(s.light).toBeLessThanOrEqual(1);
        expect(s.hue).toBeGreaterThanOrEqual(0);
        expect(s.hue).toBeLessThanOrEqual(1);
        expect(sampleLight(i * 37.3, i * 19.1, t, {light: 0, hue: 0})).toEqual(s);
      }
    }
  });

  it('keeps lit areas, mid tones and quiet shadow all on screen', () => {
    for (const t of times) {
      const g = grid(t);
      expect(mean(g)).toBeGreaterThan(0.2);
      expect(mean(g)).toBeLessThan(0.65);
      expect(g.filter((v) => v > 0.7).length / g.length).toBeGreaterThan(0.04);
      expect(g.filter((v) => v < 0.25).length / g.length).toBeGreaterThan(0.1);
      // Most dots sit between the extremes: a soft sheen, not hard blobs.
      expect(g.filter((v) => v > 0.2 && v < 0.85).length / g.length).toBeGreaterThan(0.35);
    }
  });

  it('has soft edges: neighbouring dots differ gently', () => {
    const steps: number[] = [];
    for (const t of times) {
      for (let y = GRID / 2; y < H; y += GRID) {
        for (let x = GRID / 2; x < W - GRID; x += GRID) {
          steps.push(Math.abs(light(x, y, t) - light(x + GRID, y, t)), Math.abs(light(x, y, t) - light(x, y + GRID, t)));
        }
      }
    }
    steps.sort((a, b) => a - b);
    expect(steps[Math.floor(steps.length * 0.95)]).toBeLessThan(0.18);
    expect(steps[steps.length - 1]).toBeLessThan(0.4);
  });

  it('changes visibly within two seconds without flicker', () => {
    for (const t of times) {
      const a = grid(t);
      const frame = grid(t + 1 / 30);
      const maxFrameStep = Math.max(...a.map((v, i) => Math.abs(v - frame[i])));
      expect(maxFrameStep).toBeLessThan(0.04);
      expect(meanAbsDiff(a, grid(t + 2))).toBeGreaterThan(0.06);
      // Still calm: most of the view keeps its light over two seconds.
      expect(meanAbsDiff(a, grid(t + 2))).toBeLessThan(0.25);
    }
  });

  it('does not pulse as a whole: local changes cancel out across the view', () => {
    // A desktop-sized view, so it holds enough pools for the average to mean something.
    const wide = (t: number) => {
      const out: number[] = [];
      for (let y = GRID / 2; y < 1000; y += GRID) for (let x = GRID / 2; x < 1600; x += GRID) out.push(light(x, y, t));
      return out;
    };
    for (const t of times) {
      const a = wide(t);
      const later = wide(t + 2);
      expect(Math.abs(mean(later) - mean(a))).toBeLessThan(0.35 * meanAbsDiff(a, later));
    }
  });

  it('flows in different local directions rather than one shared heading', () => {
    // Average the unit direction of each region's local motion. One shared heading
    // (the old dune drift scored 0.76) keeps this near 1; scattered local flow keeps it low.
    let sumX = 0;
    let sumY = 0;
    let n = 0;
    for (const t of [11, 57, 130, 240]) {
      for (const cy of [140, 400, 660]) {
        for (const cx of [140, 500]) {
          const [sx, sy] = localShift(cx, cy, t, 2);
          const r = Math.hypot(sx, sy);
          if (r < 3) continue;
          sumX += sx / r;
          sumY += sy / r;
          n++;
        }
      }
    }
    expect(n).toBeGreaterThan(12);
    expect(Math.hypot(sumX, sumY) / n).toBeLessThan(0.5);
  });

  it('reshapes rather than sliding as one piece', () => {
    // If the field only translated, some shift of the earlier frame would match the later one.
    const t = 30;
    let best = Infinity;
    for (let sx = -60; sx <= 60; sx += 6) {
      for (let sy = -60; sy <= 60; sy += 6) {
        let err = 0;
        let n = 0;
        for (let y = 100; y < H - 100; y += GRID) {
          for (let x = 100; x < W - 100; x += GRID, n++) err += Math.abs(light(x - sx, y - sy, t) - light(x, y, t + 3));
        }
        best = Math.min(best, err / n);
      }
    }
    expect(best).toBeGreaterThan(0.04);
  });

  it('has no dominant ridge orientation', () => {
    // Structure tensor over many views: ridges in one heading push coherence towards 1.
    for (const t of times) {
      let xx = 0;
      let yy = 0;
      let xy = 0;
      for (let y = 10; y < 2400; y += 14) {
        for (let x = 10; x < 2400; x += 14) {
          const gx = light(x + 2, y, t) - light(x - 2, y, t);
          const gy = light(x, y + 2, t) - light(x, y - 2, t);
          xx += gx * gx;
          yy += gy * gy;
          xy += gx * gy;
        }
      }
      const coherence = Math.sqrt((xx - yy) ** 2 + 4 * xy * xy) / (xx + yy);
      expect(coherence).toBeLessThan(0.2);
    }
  });

  it('has lit areas of very different widths, some thin and some broad', () => {
    const runs: number[] = [];
    for (const t of times) for (const y of [100, 700, 1300, 1900]) runs.push(...litRuns(y, t, 0, 2400));
    expect(runs.length).toBeGreaterThan(10);
    expect(Math.max(...runs) / Math.min(...runs)).toBeGreaterThan(4);
  });

  it('does not repeat at any dune-like spacing', () => {
    // Lags start past the width of one patch; a repeating ridge would correlate strongly near its spacing.
    const line = Array.from({length: 1200}, (_, i) => light(i * 3, 333, 21));
    const m = mean(line);
    const centred = line.map((v) => v - m);
    const energy = centred.reduce((a, v) => a + v * v, 0);
    for (let lag = 180; lag <= 600; lag += 6) {
      let c = 0;
      for (let i = 0; i + lag < centred.length; i++) c += centred[i] * centred[i + lag];
      expect(c / energy).toBeLessThan(0.45);
    }
  });

  it('keeps colour near the middle of the palette and unrelated to brightness', () => {
    const hues: number[] = [];
    const lights: number[] = [];
    for (const t of times) {
      for (let y = 10; y < 2400; y += 40) {
        for (let x = 10; x < 2400; x += 40) {
          const s = sampleLight(x, y, t, {light: 0, hue: 0});
          hues.push(s.hue);
          lights.push(s.light);
        }
      }
    }
    expect(Math.abs(mean(hues) - 0.5)).toBeLessThan(0.08);
    const hm = mean(hues);
    const lm = mean(lights);
    let cov = 0;
    let hv = 0;
    let lv = 0;
    for (let i = 0; i < hues.length; i++) {
      cov += (hues[i] - hm) * (lights[i] - lm);
      hv += (hues[i] - hm) ** 2;
      lv += (lights[i] - lm) ** 2;
    }
    expect(Math.abs(cov / Math.sqrt(hv * lv))).toBeLessThan(0.2);
    // Neighbouring dots never jump hue: no colour bands.
    for (let x = 0; x < 2000; x += GRID) {
      const a = sampleLight(x, 500, 40, {light: 0, hue: 0}).hue;
      const b = sampleLight(x + GRID, 500, 40, {light: 0, hue: 0}).hue;
      expect(Math.abs(a - b)).toBeLessThan(0.05);
    }
  });
});

describe('noise', () => {
  it('stays in range and is continuous', () => {
    for (let i = 0; i < 2000; i++) {
      const x = i * 1.37;
      const y = i * 0.71;
      const v = noise(x, y, i * 0.13, 3);
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
      expect(Math.abs(noise(x + 1e-4, y, i * 0.13, 3) - v)).toBeLessThan(1e-3);
    }
  });

  it('does not flatten the whole slice at integer time', () => {
    // An axis-aligned lattice would make every slice at integer z far flatter: a field-wide pulse.
    const spreadAt = (z: number) => {
      let s = 0;
      for (let y = 0; y < 20; y += 0.37) for (let x = 0; x < 20; x += 0.37) s += noise(x, y, z, 9) ** 2;
      return s;
    };
    expect(spreadAt(5) / spreadAt(5.5)).toBeGreaterThan(0.7);
    expect(spreadAt(5) / spreadAt(5.5)).toBeLessThan(1.4);
  });
});

describe('dot finishing', () => {
  it('lifts only highlights, by about ten percent at the peak', () => {
    const plain = (light: number) => 0.3 * (0.3 + 1.7 * light);
    for (const light of [0.08, 0.3, 0.5, 0.55]) expect(dotAlpha(0.3, light)).toBeCloseTo(plain(light), 10);
    expect(dotAlpha(0.3, 1) / plain(1)).toBeCloseTo(1 + HIGHLIGHT_LIFT, 10);
    expect(dotAlpha(0.3, 0.8)).toBeGreaterThan(plain(0.8));
    expect(dotAlpha(0.6, 1)).toBeLessThanOrEqual(1);
  });

  it('keeps brightness rising smoothly with light', () => {
    let previous = dotAlpha(0.3, 0);
    for (let light = 0.01; light <= 1; light += 0.01) {
      const alpha = dotAlpha(0.3, light);
      expect(alpha).toBeGreaterThan(previous);
      expect(alpha - previous).toBeLessThan(0.012);
      previous = alpha;
    }
  });

  it('varies the tempo gently and smoothly', () => {
    let min = Infinity;
    let max = -Infinity;
    let previous = tempoAt(0);
    for (let s = 0; s <= 3000; s += 0.5) {
      const tempo = tempoAt(s);
      min = Math.min(min, tempo);
      max = Math.max(max, tempo);
      expect(Math.abs(tempo - previous)).toBeLessThan(0.012);
      previous = tempo;
    }
    expect(min).toBeGreaterThan(0.85);
    expect(max).toBeLessThan(1.15);
    expect(max - min).toBeGreaterThan(0.15);
  });
});
