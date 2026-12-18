import {useEffect, useRef} from 'react';
import {GRID, MAX_BEND_PX, Wind, createRng, sampleWind, stepBend, type WindSample} from './windField';

const FRAME_MS = 1000 / 30;
const MAX_DPR = 2;
const DOT_RADIUS = 1;
const STYLE_REFRESH_MS = 400;
const HUE_STEPS = 12;

interface Look {
  base: string;
  hues: string[];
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
  const hues: string[] = [];
  for (let i = 0; i < HUE_STEPS; i++) {
    const p = (i / (HUE_STEPS - 1)) * (stops.length - 1);
    const a = stops[Math.floor(p)];
    const b = stops[Math.min(stops.length - 1, Math.floor(p) + 1)];
    const f = p - Math.floor(p);
    hues.push(`rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(' ')})`);
  }
  return {
    base: `rgb(${tone.join(' ')} / ${num('--dot-base', 0.07)})`,
    hues,
    glow: num('--dot-glow', 0.3),
    liveliness: num('--dot-wind', 1),
  };
}

/**
 * Rooted dots on a 21px grid that lean briefly as soft gusts pass. Runs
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
    const wind = new Wind(createRng((Date.now() ^ 0x5f3759df) >>> 0));
    const sample: WindSample = {x: 0, y: 0, hue: 0};
    let width = 0;
    let height = 0;
    let cols = 0;
    let rows = 0;
    let bendX = new Float32Array(0);
    let bendY = new Float32Array(0);
    let basePath = new Path2D();
    let look = readLook(canvas);
    let lookAt = 0;
    let simTime = 0;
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
      bendX = new Float32Array(cols * rows);
      bendY = new Float32Array(cols * rows);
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

    const draw = (dt: number) => {
      ctx.clearRect(0, 0, width, height);
      ctx.globalAlpha = 1;
      ctx.fillStyle = look.base;
      ctx.fill(basePath);
      if (dt <= 0) return;

      const gusts = wind.advance(simTime, width, height, look.liveliness);
      for (let r = 0, i = 0; r < rows; r++) {
        const y = r * GRID + GRID / 2;
        for (let c = 0; c < cols; c++, i++) {
          const x = c * GRID + GRID / 2;
          sampleWind(gusts, x, y, simTime, sample);
          const bx = bendX[i];
          const by = bendY[i];
          const rising = sample.x * sample.x + sample.y * sample.y > bx * bx + by * by;
          const nx = stepBend(bx, sample.x, rising, dt);
          const ny = stepBend(by, sample.y, rising, dt);
          bendX[i] = nx;
          bendY[i] = ny;
          const bend = Math.hypot(nx, ny);
          if (bend < 0.035) continue;

          // Root stays on the grid point; the tip stretches downwind and thins.
          const reach = bend * MAX_BEND_PX;
          const hue = Math.min(HUE_STEPS - 1, Math.max(0, Math.round(sample.hue * (HUE_STEPS - 1))));
          ctx.fillStyle = look.hues[hue];
          ctx.globalAlpha = Math.min(1, look.glow * (0.35 + 1.5 * bend));
          ctx.beginPath();
          ctx.ellipse(x + (nx / bend) * reach * 0.5, y + (ny / bend) * reach * 0.5, DOT_RADIUS + reach * 0.5, DOT_RADIUS * (1 - 0.3 * bend), Math.atan2(ny, nx), 0, Math.PI * 2);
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
      simTime += dt;
      if (now - lookAt > STYLE_REFRESH_MS) {
        look = readLook(canvas);
        lookAt = now;
      }
      draw(dt);
    };

    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      lastFrame = 0;
    };
    const sync = () => {
      stop();
      if (motion.matches || document.hidden) {
        bendX.fill(0);
        bendY.fill(0);
        look = readLook(canvas);
        draw(0);
      } else {
        raf = requestAnimationFrame(frame);
      }
    };

    const observer = new ResizeObserver(() => {
      resize();
      if (!raf) draw(0);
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
