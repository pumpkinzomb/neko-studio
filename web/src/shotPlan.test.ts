import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {ENGLISH, LOCALES, type MessageKey} from './i18n';
import {
  appendBeat,
  buildMagiPrompt,
  buildPrompt,
  buildSeedancePrompt,
  distributeBeats,
  draftKey,
  hasErrors,
  MAX_BEATS,
  moveBeat,
  openDraft,
  parsePlan,
  PRESET_IDS,
  PROMPT_TARGETS,
  readTarget,
  writeTarget,
  presetPlan,
  readDraft,
  samePlan,
  serializePlan,
  validatePlan,
  writeDraft,
  type DraftStorage,
  type IssueCode,
  type ShotPlan,
} from './shotPlan';
import {shotModel} from '../shot-models.mjs';

function ids() {
  let n = 0;
  return () => `id${++n}`;
}

function memoryStorage(): DraftStorage & {data: Map<string, string>} {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

function plan(overrides: Partial<ShotPlan> = {}): ShotPlan {
  return {
    version: 1,
    preset: 'film',
    scene: 'A cat crosses a quiet street',
    duration: 6,
    style: 'Live action',
    subject: 'A gray cat',
    background: 'Empty street at dawn',
    beats: [
      {id: 'a', start: 0, end: 3, camera: 'Wide shot', action: 'The cat walks in'},
      {id: 'b', start: 3, end: 6, camera: 'Close-up', action: 'It looks at the camera'},
    ],
    sound: 'Birdsong',
    avoid: 'Text, people',
    ...overrides,
  };
}

const codes = (p: ShotPlan) => validatePlan(p).map((issue) => issue.code);

describe('presets', () => {
  it('are valid, distinct starting points in every locale', () => {
    for (const locale of LOCALES) {
      const scenes = new Set<string>();
      for (const id of PRESET_IDS) {
        const p = presetPlan(id, locale, ids());
        expect(p.preset).toBe(id);
        expect(validatePlan(p), `${locale}:${id}`).toEqual([]);
        scenes.add(p.scene);
      }
      expect(scenes.size).toBe(PRESET_IDS.length);
    }
  });

  it('cover the full shot length with contiguous beats', () => {
    for (const id of PRESET_IDS) {
      const p = presetPlan(id, 'en', ids());
      expect(p.beats[0].start).toBe(0);
      expect(p.beats.at(-1)!.end).toBe(p.duration);
    }
  });
});

describe('validatePlan', () => {
  it('accepts a complete plan', () => {
    expect(validatePlan(plan())).toEqual([]);
  });

  it('requires a scene and a whole-second length in range', () => {
    expect(codes(plan({scene: '   '}))).toContain('sceneMissing');
    for (const duration of [0, 61, 2.5, Number.NaN]) {
      expect(codes(plan({duration})), String(duration)).toContain('durationInvalid');
    }
  });

  it('flags beats outside the shot, reversed, overlapping or empty', () => {
    const issues = validatePlan(plan({
      beats: [
        {id: 'a', start: 0, end: 4, camera: 'Wide', action: ''},
        {id: 'b', start: 3, end: 6, camera: '', action: ''},
        {id: 'c', start: 5, end: 4, camera: 'x', action: ''},
        {id: 'd', start: 1, end: 9, camera: 'x', action: ''},
      ],
      duration: 6,
    }));
    expect(issues).toContainEqual(expect.objectContaining({code: 'beatOverlap', beat: 1}));
    expect(issues).toContainEqual(expect.objectContaining({code: 'beatEmpty', beat: 1}));
    expect(issues).toContainEqual(expect.objectContaining({code: 'beatRange', beat: 2}));
    expect(issues).toContainEqual(expect.objectContaining({code: 'beatRange', beat: 3}));
    expect(hasErrors(issues)).toBe(true);
  });

  it('only warns about gaps, early endings and missing anchors', () => {
    const issues = validatePlan(plan({
      subject: '',
      background: '',
      beats: [
        {id: 'a', start: 1, end: 2, camera: 'Wide', action: ''},
        {id: 'b', start: 3, end: 5, camera: 'Close', action: ''},
      ],
    }));
    expect(issues.map((issue) => issue.code).sort()).toEqual(['backgroundMissing', 'subjectMissing', 'timelineGap', 'timelineShort']);
    expect(hasErrors(issues)).toBe(false);
  });

  it('requires at least one beat and caps the count', () => {
    expect(codes(plan({beats: []}))).toContain('noBeats');
    const many = Array.from({length: MAX_BEATS + 1}, (_, i) => ({id: String(i), start: i * 0.5, end: i * 0.5 + 0.5, camera: 'c', action: ''}));
    expect(codes(plan({beats: many, duration: 60}))).toContain('tooManyBeats');
  });

  it('has a message for every issue code in English', () => {
    const all: IssueCode[] = ['sceneMissing', 'durationInvalid', 'noBeats', 'tooManyBeats', 'beatRange', 'beatOverlap', 'beatEmpty',
      'fieldTooLong', 'timelineGap', 'timelineShort', 'subjectMissing', 'backgroundMissing'];
    for (const code of all) expect(ENGLISH[`planner.issue.${code}` as MessageKey], code).toBeTruthy();
    for (const id of PRESET_IDS) {
      expect(ENGLISH[`planner.preset.${id}` as MessageKey]).toBeTruthy();
      expect(ENGLISH[`planner.preset.${id}.hint` as MessageKey]).toBeTruthy();
    }
    for (const target of PROMPT_TARGETS) {
      expect(ENGLISH[`planner.target.${target}` as MessageKey]).toBeTruthy();
      expect(ENGLISH[`planner.target.${target}.hint` as MessageKey]).toBeTruthy();
    }
  });
});

describe('beat editing', () => {
  it('appends a beat after the last one, clamped to the shot length', () => {
    const next = appendBeat(plan({beats: [{id: 'a', start: 0, end: 5, camera: 'c', action: ''}]}), ids());
    expect(next.beats.at(-1)).toEqual({id: 'id1', start: 5, end: 6, camera: '', action: ''});
    const full = {...plan(), beats: Array.from({length: MAX_BEATS}, (_, i) => ({id: String(i), start: 0, end: 1, camera: '', action: ''}))};
    expect(appendBeat(full)).toBe(full);
  });

  it('splits time evenly and ends exactly at the shot length', () => {
    const p = distributeBeats(plan({duration: 10, beats: [
      {id: 'a', start: 0, end: 1, camera: 'a', action: ''},
      {id: 'b', start: 1, end: 2, camera: 'b', action: ''},
      {id: 'c', start: 2, end: 3, camera: 'c', action: ''},
    ]}));
    expect(p.beats.map((b) => [b.start, b.end])).toEqual([[0, 3.5], [3.5, 6.5], [6.5, 10]]);
    expect(codes(p)).toEqual([]);
  });

  it('moves content between slots while keeping the timeline ordered', () => {
    const moved = moveBeat(plan(), 1, -1);
    expect(moved.beats.map((b) => [b.id, b.start, b.end])).toEqual([['b', 0, 3], ['a', 3, 6]]);
    expect(moveBeat(plan(), 0, -1)).toEqual(plan());
  });
});

describe('prompt layouts', () => {
  it('MAGI repeats anchors per segment and leaves sound out', () => {
    const text = buildMagiPrompt(plan(), 'en');
    const lines = text.split('\n');
    expect(lines[0]).toBe('A cat crosses a quiet street. Live action.');
    expect(lines[1]).toBe('Segment 1 (0s–3s): The cat walks in. Camera: Wide shot. Keep the same subject: A gray cat. Same setting: Empty street at dawn.');
    expect(lines[2]).toMatch(/^Segment 2 \(3s–6s\): .*Keep the same subject: A gray cat\./);
    expect(lines.at(-1)).toBe('Avoid: Text, people.');
    expect(text).not.toContain('Birdsong');
  });

  it('Seedance states anchors once, then timecodes, sound and exclusions', () => {
    const text = buildSeedancePrompt(plan(), 'en');
    expect(text).toBe([
      'A cat crosses a quiet street.',
      'Style: Live action.\nMain subject (keep consistent): A gray cat.\nSetting (keep consistent): Empty street at dawn.',
      '[0s–3s] Camera: Wide shot. The cat walks in.\n[3s–6s] Camera: Close-up. It looks at the camera.',
      'Sound: Birdsong.',
      'Avoid: Text, people.',
    ].join('\n\n'));
    expect(text.match(/A gray cat/g)).toHaveLength(1);
  });

  it('the two layouts differ for the same plan', () => {
    expect(buildPrompt('magi', plan(), 'en')).not.toBe(buildPrompt('seedance', plan(), 'en'));
  });

  it('uses Korean labels and keeps existing sentence endings', () => {
    const text = buildSeedancePrompt(plan({scene: '고양이가 길을 건넌다.', sound: ''}), 'ko');
    expect(text.startsWith('고양이가 길을 건넌다.\n')).toBe(true);
    expect(text).toContain('[0초–3초] 카메라: Wide shot.');
    expect(text).not.toContain('사운드');
    expect(text).toContain('금지: Text, people.');
  });

  it('collapses whitespace, formats half seconds and skips empty parts', () => {
    const text = buildMagiPrompt(plan({
      style: '',
      subject: '',
      background: '',
      avoid: '  ',
      beats: [{id: 'a', start: 0, end: 1.5, camera: '', action: '  The cat\n  jumps  '}],
    }), 'en');
    expect(text).toBe('A cat crosses a quiet street.\nSegment 1 (0s–1.5s): The cat jumps.');
  });

  it('adds no generation parameters', () => {
    for (const target of PROMPT_TARGETS) {
      const text = buildPrompt(target, plan(), 'en');
      expect(text).not.toMatch(/--\w|\b(fps|seed|resolution|aspect|ratio|cfg)\b|\$/i);
    }
  });
});

describe('local drafts', () => {
  it('round-trips a plan, including cleared number fields', () => {
    const original = plan({duration: Number.NaN});
    const parsed = parsePlan(serializePlan(original))!;
    expect(Number.isNaN(parsed.duration)).toBe(true);
    expect(samePlan(parsed, original)).toBe(true);
  });

  it('rejects malformed or foreign data', () => {
    for (const raw of [null, '', '{', '[]', '{"version":2}', JSON.stringify({...plan(), preset: 'music'}),
      JSON.stringify({...plan(), scene: 3}), JSON.stringify({...plan(), beats: [{start: '0', end: 1, camera: '', action: ''}]})]) {
      expect(parsePlan(raw), String(raw)).toBeNull();
    }
  });

  it('assigns ids to stored beats that lack them', () => {
    const raw = JSON.stringify({...plan(), beats: [{start: 0, end: 6, camera: 'c', action: 'a'}]});
    expect(parsePlan(raw, ids())!.beats[0].id).toBe('id1');
  });

  it('ignores beat ids when comparing', () => {
    const other = {...plan(), beats: plan().beats.map((b) => ({...b, id: b.id + 'x'}))};
    expect(samePlan(plan(), other)).toBe(true);
    expect(samePlan(plan(), plan({sound: 'Rain'}))).toBe(false);
    const {scene, ...rest} = plan();
    expect(samePlan(plan(), {...rest, scene} as ShotPlan)).toBe(true);
  });

  it('keeps drafts separate per project and slot', () => {
    expect(draftKey('p1', 'saved')).not.toBe(draftKey('p2', 'saved'));
    expect(draftKey('p1', 'saved')).not.toBe(draftKey('p1', 'unsaved'));
    expect(draftKey('', 'saved')).toBe(draftKey('_scratch', 'saved'));
    const storage = memoryStorage();
    writeDraft(storage, 'p1', 'saved', plan({scene: 'one'}));
    writeDraft(storage, 'p2', 'saved', plan({scene: 'two'}));
    expect(readDraft(storage, 'p1', 'saved')!.scene).toBe('one');
    expect(readDraft(storage, 'p2', 'saved')!.scene).toBe('two');
    expect(readDraft(storage, 'p3', 'saved')).toBeNull();
  });

  it('reports storage failures instead of throwing', () => {
    const failing: DraftStorage = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('quota'); },
      removeItem: () => { throw new Error('denied'); },
    };
    expect(writeDraft(failing, 'p', 'saved', plan())).toBe(false);
    expect(writeDraft(undefined, 'p', 'saved', plan())).toBe(false);
    expect(readDraft(failing, 'p', 'saved')).toBeNull();
  });
});

describe('openDraft', () => {
  it('starts a new project from the film preset with nothing to protect', () => {
    const opened = openDraft(memoryStorage(), 'p1', 'en', ids());
    expect(opened.restored).toBe(false);
    expect(opened.hasSaved).toBe(false);
    expect(opened.plan.preset).toBe('film');
    expect(samePlan(opened.plan, opened.baseline)).toBe(true);
  });

  it('opens the saved draft', () => {
    const storage = memoryStorage();
    writeDraft(storage, 'p1', 'saved', plan());
    const opened = openDraft(storage, 'p1', 'en');
    expect(opened.hasSaved).toBe(true);
    expect(samePlan(opened.plan, plan())).toBe(true);
  });

  it('restores interrupted edits over the saved draft, for that project only', () => {
    const storage = memoryStorage();
    writeDraft(storage, 'p1', 'saved', plan());
    writeDraft(storage, 'p1', 'unsaved', plan({scene: 'edited'}));
    const opened = openDraft(storage, 'p1', 'en');
    expect(opened.restored).toBe(true);
    expect(opened.plan.scene).toBe('edited');
    expect(opened.baseline.scene).toBe(plan().scene);
    expect(openDraft(storage, 'p2', 'en').restored).toBe(false);
  });

  it('drops an interrupted copy that matches the baseline', () => {
    const storage = memoryStorage();
    writeDraft(storage, 'p1', 'saved', plan());
    writeDraft(storage, 'p1', 'unsaved', plan());
    expect(openDraft(storage, 'p1', 'en').restored).toBe(false);
    expect(storage.data.has(draftKey('p1', 'unsaved'))).toBe(false);
  });
});

describe('shot provider choice', () => {
  const KEY = 'neko-studio.shot-plan.target';
  const store = (data: Record<string, string> = {}) => ({
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => { data[key] = value; },
  });
  it('starts new shots on Seedance, with or without storage', () => {
    expect(readTarget(store())).toBe('seedance');
    expect(readTarget(undefined)).toBe('seedance');
    expect(readTarget(store({[KEY]: 'gone'}))).toBe('seedance');
    expect(readTarget({getItem() { throw new Error('blocked'); }})).toBe('seedance');
  });
  it('keeps a provider someone chose, including MAGI chosen before the default changed', () => {
    expect(readTarget(store({[KEY]: 'magi'}))).toBe('magi');
    const storage = store();
    writeTarget(storage, 'magi');
    expect(readTarget(storage)).toBe('magi');
  });
  it('names a version and allows 30 seconds only when Studio knows the model', () => {
    expect(shotModel('seedance')).toEqual({name: 'Seedance 2.5', model: 'dreamina-seedance-2-5-260628', max: 30});
    expect(shotModel('seedance', 'ep-mine')).toEqual({name: 'Seedance', model: 'ep-mine', max: 15});
    expect(shotModel('magi', 'ep-mine')).toEqual({name: 'MAGI-2', model: 'magi-2', max: 30});
  });
});

describe('how a choice, keyboard focus and a dialog action look', () => {
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
  const css = read('./styles.css');
  const rule = (selector: string) => css.slice(css.indexOf('\n' + selector + ' {'), css.indexOf('}', css.indexOf('\n' + selector + ' {')));

  it('marks the chosen starting template with a quiet surface and a check, and leaves the blue outline to focus', () => {
    const planner = read('./ShotPlanner.tsx');
    expect(planner).toMatch(/<input type="radio" name="planner-preset"/);
    expect(planner).toMatch(/<span className="planner-preset-check" aria-hidden="true"><Check /);
    const chosen = rule('.planner-preset:has(:checked)');
    expect(chosen).toContain('background:');
    expect(chosen).not.toMatch(/--blue|box-shadow/);
    // The mark's room is always kept, so choosing a template moves nothing.
    expect(rule('.planner-preset-check')).toContain('visibility: hidden');
    expect(css).toMatch(/\.planner-preset:has\(:focus-visible\),\n\.planner-targets label:has\(:focus-visible\) \{\n  outline: 2px solid var\(--blue\);/);
    expect(css.slice(css.lastIndexOf('@media (forced-colors: active)'))).toMatch(/\.planner-preset:has\(:checked\),[^}]*outline: 2px solid Highlight;/);
  });

  it('keeps shared dialog buttons on theme tokens, with no theme rule that can outrank a state', () => {
    expect(css).not.toMatch(/html\[data-theme='dark'\] \.dialog-actions button/);
    expect(rule('.dialog-actions button.danger')).toMatch(/color: var\(--dialog-on-accent\);\s+background: var\(--red\);/);
    expect(rule('.dialog-actions button.primary:hover:not(:disabled)')).toMatch(/color: var\(--dialog-on-accent\);\s+background: var\(--blue\);/);
    expect(rule('.dialog-actions button:focus-visible')).toContain('outline: 2px solid var(--blue)');
  });
});
