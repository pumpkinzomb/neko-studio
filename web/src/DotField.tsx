import {useEffect, useRef} from 'react';
import {dotAlpha, GRID, sampleLight, tempoAt, type LightSample} from './windField';

const FRAME_MS = 1000 / 30;
const MAX_DPR = 2;
const DOT_RADIUS = 1;
const STYLE_REFRESH_MS = 400;
const HUE_STEPS = 32;
const LIGHT_STEPS = 6;

interface Look {
  base: string;
  /** [light step][hue step]: dim dots lean to the neutral tone, lit ones to the palette. */
  hues: string[][];
  glow: number;
  liveliness: number;
}

function readLook(el: Element): Look {
  const css = getComputedStyle(el);
  const rgb = (name: string, fallback: string) => (css.getPropertyValue(name).trim() || fallback).split(/[\s,]+/).map(Number);
  const num = (name: string, fallback: number) => {
    const value = Number.parseFloat(css.getPropertyValue(name));
    return Number.isFinite(value) ? value : fallback;
  };
  const tone = rgb('--dot-tone', '48 62 79');
  const stops = [rgb('--dot-teal', '62 172 176'), rgb('--dot-blue', '64 116 238'), rgb('--dot-violet', '140 104 226')];
  const hues: string[][] = [];
  for (let l = 0; l < LIGHT_STEPS; l++) {
    // Shadows keep a neutral tint; only lit dots carry the palette colour.
    const tint = 0.35 + (0.65 * l) / (LIGHT_STEPS - 1);
    const row: string[] = [];
    for (let i = 0; i < HUE_STEPS; i++) {
      const p = (i / (HUE_STEPS - 1)) * (stops.length - 1);
      const a = stops[Math.floor(p)];
      const b = stops[Math.min(stops.length - 1, Math.floor(p) + 1)];
      const f = p - Math.floor(p);
      row.push(`rgb(${a.map((v, k) => Math.round(tone[k] + (v + (b[k] - v) * f - tone[k]) * tint)).join(' ')})`);
    }
    hues.push(row);
  }
  return {
    base: `rgb(${tone.join(' ')} / ${num('--dot-base', 0.07)})`,
    hues,
    glow: num('--dot-glow', 0.3),
    liveliness: num('--dot-wind', 1),
  };
}

/**
 * Fixed dots on a 21px grid that catch a slow, fluid afterglow whose pace
 * drifts gently (tempoAt) and whose brightest dots get a small lift (dotAlpha).
 * Dots never move or resize; only their colour and brightness change. Runs
 * entirely outside React state: one rAF loop at ~30fps, paused when hidden or
 * when the user prefers reduced motion.
 */
export function DotField({className, mode}: {className: string; mode: string}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sample: LightSample = {light: 0, hue: 0};
    let width = 0;
    let height = 0;
    let cols = 0;
    let rows = 0;
    let basePath = new Path2D();
    let look = readLook(canvas);
    let lookAt = 0;
    // Random start so each visit opens on a different stretch of light.
    let simTime = Math.random() * 600;
    // Separate random phase so the tempo swell is not tied to the light pattern.
    const tempoPhase = Math.random() * 600;
    let lastFrame = 0;
    let raf = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(width / GRID) + 1;
      rows = Math.ceil(height / GRID) + 1;
      basePath = new Path2D();
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = c * GRID + GRID / 2;
          const y = r * GRID + GRID / 2;
          basePath.moveTo(x + DOT_RADIUS, y);
          basePath.arc(x, y, DOT_RADIUS, 0, Math.PI * 2);
        }
      }
    };

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.globalAlpha = 1;
      ctx.fillStyle = look.base;
      ctx.fill(basePath);
      for (let r = 0; r < rows; r++) {
        const y = r * GRID + GRID / 2;
        for (let c = 0; c < cols; c++) {
          const x = c * GRID + GRID / 2;
          sampleLight(x, y, simTime, sample);
          const alpha = dotAlpha(look.glow, sample.light);
          if (alpha < 0.02) continue;
          ctx.fillStyle = look.hues[Math.round(sample.light * (LIGHT_STEPS - 1))][Math.round(sample.hue * (HUE_STEPS - 1))];
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(x, y, DOT_RADIUS, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const elapsed = now - lastFrame;
      if (lastFrame && elapsed < FRAME_MS - 2) return;
      // Clamp so a stalled tab or debugger pause does not fling the field.
      const dt = lastFrame ? Math.min(0.1, elapsed / 1000) : 1 / 30;
      lastFrame = now;
      simTime += dt * look.liveliness * tempoAt(tempoPhase + now / 1000);
      if (now - lookAt > STYLE_REFRESH_MS) {
        look = readLook(canvas);
        lookAt = now;
      }
      draw();
    };

    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      lastFrame = 0;
    };
    const sync = () => {
      stop();
      if (motion.matches || document.hidden) {
        look = readLook(canvas);
        draw();
      } else {
        raf = requestAnimationFrame(frame);
      }
    };

    const observer = new ResizeObserver(() => {
      resize();
      if (!raf) draw();
    });
    observer.observe(canvas);
    // The static frame (reduced motion) has no loop to pick up theme changes.
    const themeWatch = new MutationObserver(() => {
      if (!raf) sync();
    });
    themeWatch.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme', 'class']});
    resize();
    sync();
    motion.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      stop();
      observer.disconnect();
      themeWatch.disconnect();
      motion.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  return <canvas ref={ref} aria-hidden="true" data-mode={mode} className={className} />;
}
