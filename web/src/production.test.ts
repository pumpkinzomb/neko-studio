import {describe, expect, it} from 'vitest';
import {DIRECTOR_PRESETS} from '../director-core.mjs';
import {
  checkProductionAnswer,
  checkServerProduction,
  findShot,
  formatTimecode,
  openShot,
  parseProduction,
  productionFromServer,
  productionIdentity,
  productionKey,
  readProduction,
  readShotEdits,
  replaceShot,
  SAMPLE_SECONDS,
  sampleAnswer,
  sampleRequest,
  serializeProduction,
  shotTimeline,
  totalSeconds,
  writeProduction,
  writeShotEdit,
  type Production,
} from './production';
import {buildPrompt, draftKey, openDraft, readDraft, samePlan, validatePlan, writeDraft, type DraftStorage} from './shotPlan';

function memoryStorage(): DraftStorage & {data: Map<string, string>} {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

function ids() {
  let n = 0;
  return (prefix: string) => `${prefix}${++n}`;
}

function sample(locale: 'en' | 'ko' = 'ko'): Production {
  const result = checkProductionAnswer(sampleAnswer(locale), sampleRequest(locale), ids());
  if (!result.ok) throw new Error(`sample rejected: ${result.code} ${result.path}`);
  return result.production;
}

describe('local sample', () => {
  it('passes the same check as a model answer in both languages and runs exactly 74 seconds', () => {
    for (const locale of ['en', 'ko'] as const) {
      const production = sample(locale);
      expect(production.targetSeconds).toBe(SAMPLE_SECONDS);
      expect(totalSeconds(production)).toBe(74);
      expect(production.scenes.length).toBeGreaterThanOrEqual(3);
      const timeline = shotTimeline(production);
      expect(timeline[0].start).toBe(0);
      expect(timeline[timeline.length - 1].end).toBe(74);
      for (const entry of timeline) expect(validatePlan(entry.shot.plan).filter((issue) => issue.severity === 'error')).toEqual([]);
    }
    expect(sample('ko').title).toBe('옆집의 바다');
  });

  it('tells the story beats in order with sound cues', () => {
    const text = shotTimeline(sample('en')).map((entry) => entry.shot.plan.beats[0].action).join(' | ');
    const order = ['tail flicks twice', 'scoops the fish', 'seawater seeps', 'peeks into the leak', 'tears the wet wallpaper', 'shoal', 'whale',
      'reflected in his eye', 'indistinct shadow', 'knocks twice on the wall', 'reply from inside the same wall', 'ripples', 'pours the fish back',
      'empty red basin slides', 'giant red basin', 'one window lit'];
    let at = -1;
    for (const cue of order) {
      const next = text.indexOf(cue, at + 1);
      expect(next, cue).toBeGreaterThan(at);
      at = next;
    }
    expect(shotTimeline(sample('en')).every((entry) => entry.shot.plan.sound)).toBe(true);
    expect(text).not.toMatch(/front door|doormat/i);
    expect(sample('en').avoid).toMatch(/Dialogue/);
  });

  it('is a live-action film of 4 scenes and 14 shots', () => {
    for (const locale of ['en', 'ko'] as const) {
      const production = sample(locale);
      expect(production.preset).toBe('film');
      expect(production.scenes).toHaveLength(4);
      expect(shotTimeline(production)).toHaveLength(14);
    }
  });
});

describe('production to shot plans', () => {
  it('turns each shot into a one-moment plan carrying the fixed elements', () => {
    const production = sample('en');
    const first = shotTimeline(production)[0];
    expect(first.shot.plan).toMatchObject({
      preset: 'film',
      duration: 5,
      scene: production.scenes[0].summary,
      style: production.style,
      subject: production.continuity,
      background: production.scenes[0].setting,
      avoid: production.avoid,
    });
    expect(first.shot.plan.beats).toEqual([expect.objectContaining({start: 0, end: 5})]);
    expect(buildPrompt('seedance', first.shot.plan, 'en')).toContain('[0s–5s]');
    expect(buildPrompt('magi', first.shot.plan, 'en')).toContain(production.continuity);
  });

  it('keeps the shot id stable when a shot is saved and moves later timecodes', () => {
    const production = sample('en');
    const second = shotTimeline(production)[1];
    const edited = replaceShot(production, second.shot.id, {...second.shot.plan, duration: 6, beats: [{...second.shot.plan.beats[0], end: 6}]});
    expect(findShot(edited, second.shot.id)?.shot.plan.duration).toBe(6);
    expect(shotTimeline(edited)[2].start).toBe(shotTimeline(production)[2].start + 2);
    expect(totalSeconds(edited)).toBe(76);
    expect(production.scenes[0].shots[1].plan.duration).toBe(4);
  });

  it('rechecks a server production against what was sent', () => {
    const request = sampleRequest('en');
    const value = {...JSON.parse(sampleAnswer('en')), preset: request.preset, duration: request.duration};
    expect(checkServerProduction(value, request).ok).toBe(true);
    expect(checkServerProduction({...value, duration: 60}, request)).toMatchObject({ok: false});
    expect(checkServerProduction([], request)).toMatchObject({ok: false, code: 'json'});
    expect(DIRECTOR_PRESETS).toContain(request.preset);
  });

  it('formats timecodes', () => {
    expect(formatTimecode(0)).toBe('0:00');
    expect(formatTimecode(74)).toBe('1:14');
    expect(formatTimecode(9.5)).toBe('0:09.5');
  });
});

describe('production storage', () => {
  it('round-trips and isolates productions by project', () => {
    const storage = memoryStorage();
    const production = sample();
    expect(writeProduction(storage, 'p1', production)).toBe(true);
    expect(readProduction(storage, 'p1')).toEqual(production);
    expect(readProduction(storage, 'p2')).toBeNull();
    expect(readProduction(storage, '')).toBeNull();
    expect(productionKey('')).not.toBe(productionKey('p1'));
  });

  it('never touches the standalone shot draft', () => {
    const storage = memoryStorage();
    const draft = openDraft(storage, 'p1', 'en').plan;
    writeDraft(storage, 'p1', 'saved', {...draft, scene: 'My own draft'});
    const production = sample();
    writeProduction(storage, 'p1', production);
    const shot = shotTimeline(production)[0].shot;
    writeShotEdit(storage, 'p1', shot.id, {...shot.plan, sound: 'Changed'});
    writeProduction(storage, 'p1', replaceShot(production, shot.id, {...shot.plan, sound: 'Changed'}));
    expect(readDraft(storage, 'p1', 'saved')?.scene).toBe('My own draft');
    expect([...storage.data.keys()].filter((key) => key.startsWith(draftKey('p1', 'saved')))).toHaveLength(1);
  });

  it('rejects malformed stored productions', () => {
    const production = sample();
    expect(parseProduction('nope')).toBeNull();
    expect(parseProduction(JSON.stringify({...production, version: 2}))).toBeNull();
    expect(parseProduction(JSON.stringify({...production, targetSeconds: 1000}))).toBeNull();
    expect(parseProduction(JSON.stringify({...production, scenes: []}))).toBeNull();
    const broken = JSON.parse(serializeProduction(production));
    broken.scenes[0].shots[0].plan.beats = 'x';
    expect(parseProduction(JSON.stringify(broken))).toBeNull();
  });

  it('parks interrupted shot edits per shot and restores them', () => {
    const storage = memoryStorage();
    const production = sample();
    const [a, b] = shotTimeline(production).map((entry) => entry.shot);
    writeShotEdit(storage, 'p1', a.id, {...a.plan, sound: 'Edited A'});
    writeShotEdit(storage, 'p1', b.id, {...b.plan, sound: 'Edited B'});
    expect(Object.keys(readShotEdits(storage, 'p1')).sort()).toEqual([a.id, b.id].sort());
    expect(readShotEdits(storage, 'p2')).toEqual({});
    const opened = openShot(storage, 'p1', production, a.id);
    expect(opened).toMatchObject({restored: true, hasSaved: true});
    expect(opened?.plan.sound).toBe('Edited A');
    expect(samePlan(opened!.baseline, a.plan)).toBe(true);
    writeShotEdit(storage, 'p1', a.id, null);
    expect(openShot(storage, 'p1', production, a.id)).toMatchObject({restored: false});
    writeShotEdit(storage, 'p1', b.id, null);
    expect([...storage.data.keys()].some((key) => key.includes('unsaved-shots'))).toBe(false);
    expect(openShot(storage, 'p1', production, 'missing')).toBeNull();
  });
});

describe('server production payload', () => {
  it('accepts a saved plan, a project without one, and rejects anything else', () => {
    const production = sample();
    const fromWire = productionFromServer(JSON.parse(serializeProduction(production)));
    expect(fromWire).toEqual(production);
    expect(productionIdentity(fromWire!)).toBe(production.scenes[0].id);
    expect(productionFromServer(null)).toBeNull();
    expect(productionFromServer(undefined)).toBeUndefined();
    expect(productionFromServer('x')).toBeUndefined();
    expect(productionFromServer({...production, scenes: []})).toBeUndefined();
  });

  it('keeps the identity when a shot is saved, so updates address the same project', () => {
    const production = sample();
    const shot = shotTimeline(production)[2].shot;
    const edited = replaceShot(production, shot.id, {...shot.plan, sound: 'Gulls'});
    expect(productionIdentity(edited)).toBe(productionIdentity(production));
  });
});
