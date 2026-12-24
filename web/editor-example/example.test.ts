import {expect, it} from 'vitest';
import {checkTimeline} from '../timeline.mjs';
import {arrangement} from '../src/manualModel';
import {peakWave} from '../src/musicMap';
import {CUTS, draft, exampleMap, messages, PLAYHEAD, REVISION} from './example';

it.each(['ko', 'en'] as const)('%s: the conversation matches the edit it is shown with', lang => {
  const edit = draft(lang), [ask, reply] = messages(lang);
  expect(() => checkTimeline(edit)).not.toThrow();
  expect([ask.role, reply.role]).toEqual(['user', 'assistant']);
  // The reply names the first two clips in timeline order.
  const at = edit.clips.slice(0, 2).map(c => reply.text.indexOf(c.name));
  expect(at[0]).toBeGreaterThan(-1);
  expect(at[1]).toBeGreaterThan(at[0]);
  expect(reply.meta).toMatchObject({revisionBefore: REVISION - 1, revisionAfter: REVISION});
  // The monitor rests on the second clip while its caption is up.
  const start = arrangement(edit.clips).starts[1], inside = PLAYHEAD - start;
  expect(inside).toBeLessThan(edit.clips[1].durationMs);
  expect(edit.clips[1].cues.some(q => q.startMs <= inside && inside < q.endMs)).toBe(true);
});

it('waveforms follow the captions, fall quiet between them and never repeat', () => {
  const edit = draft('ko');
  CUTS.forEach(({shot, ms}, i) => {
    const {wave} = exampleMap(shot, ms), loud = (from: number, to: number) => Math.max(...wave.subarray(from / 5, to / 5));
    expect(exampleMap(shot, ms).wave).toEqual(wave);
    expect(peakWave(wave, 0, ms / 1000, 200, 100, false).body).toMatch(/^M0 /);
    for (const q of edit.clips[i].cues) {
      expect(loud(q.startMs, q.endMs)).toBeGreaterThan(0.4);
      expect(loud(0, q.startMs - 100)).toBeLessThan(0.15);
    }
    // No lag lines the envelope up with itself, as a loop or a sine would.
    const env = Array.from({length: ms / 10}, (_, k) => wave[k * 2 + 1]), mean = env.reduce((a, b) => a + b) / env.length;
    const power = env.reduce((a, v) => a + (v - mean) ** 2, 0);
    for (let lag = 40; lag < env.length / 2; lag++)
      expect(env.slice(lag).reduce((a, v, k) => a + (v - mean) * (env[k] - mean), 0) / power).toBeLessThan(0.6);
  });
});
