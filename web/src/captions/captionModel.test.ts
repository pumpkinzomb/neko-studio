import {describe, expect, it} from 'vitest';
import {
  activeCues,
  buildSubtitles,
  captionStorageKey,
  countIssues,
  draftCue,
  formatTime,
  formatTimestamp,
  layoutShots,
  orderCues,
  parseStoredCues,
  parseTime,
  readCues,
  subtitleBlobParts,
  subtitleFileName,
  validateCues,
  writeCues,
  type CaptionShot,
  type CaptionStorage,
  type Cue,
} from './captionModel';

const shots: CaptionShot[] = [
  {id: 'a', label: 'Shot 1', seconds: 4},
  {id: 'b', label: 'Shot 2', seconds: 3.5},
  {id: 'c', label: 'Shot 3', seconds: 5},
];

function cue(id: string, shotId: string, startMs: number, endMs: number, text = `line ${id}`): Cue {
  return {id, shotId, startMs, endMs, text};
}

function memoryStorage(): CaptionStorage & {data: Map<string, string>} {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const codes = (issues: Map<string, {code: string}[]>, id: string) => (issues.get(id) ?? []).map((value) => value.code).sort();

describe('time text', () => {
  it('formats SRT and WebVTT timestamps', () => {
    expect(formatTimestamp(0, ',')).toBe('00:00:00,000');
    expect(formatTimestamp(3_723_045, ',')).toBe('01:02:03,045');
    expect(formatTimestamp(7_500, '.')).toBe('00:00:07.500');
    expect(formatTimestamp(-5, '.')).toBe('00:00:00.000');
  });

  it('parses seconds, decimal commas and clock forms', () => {
    expect(parseTime('4')).toBe(4000);
    expect(parseTime(' 2.5 ')).toBe(2500);
    expect(parseTime('2,25')).toBe(2250);
    expect(parseTime('0.007')).toBe(7);
    expect(parseTime('1:02.5')).toBe(62_500);
    expect(parseTime('1:00:00')).toBe(3_600_000);
    expect(parseTime('75')).toBe(75_000);
  });

  it('rejects malformed and negative times', () => {
    for (const bad of ['', '-1', 'abc', '1:60', '1:61:00', '1.2345', '1..2', '1:2:3:4', '١٢']) expect(parseTime(bad)).toBeNull();
  });

  it('round-trips the editable form', () => {
    for (const ms of [0, 7, 250, 4000, 59_999, 62_500, 3_600_000, 3_661_001]) expect(parseTime(formatTime(ms))).toBe(ms);
  });
});

describe('shot layout', () => {
  it('lays shots end to end and treats invalid lengths as zero', () => {
    const spans = layoutShots([...shots, {id: 'd', label: 'Bad', seconds: Number.NaN}, {id: 'e', label: 'Neg', seconds: -2}]);
    expect(spans.get('b')).toMatchObject({offsetMs: 4000, durationMs: 3500, index: 1});
    expect(spans.get('c')?.offsetMs).toBe(7500);
    expect(spans.get('d')).toMatchObject({offsetMs: 12_500, durationMs: 0});
    expect(spans.get('e')?.offsetMs).toBe(12_500);
  });

  it('moves cues with their shot when an upstream shot changes length', () => {
    const cues = [cue('1', 'b', 500, 1500)];
    expect(orderCues(cues, shots)[0].absStartMs).toBe(4500);
    const longer = [{...shots[0], seconds: 6}, shots[1], shots[2]];
    expect(orderCues(cues, longer)[0]).toMatchObject({absStartMs: 6500, absEndMs: 7500});
    const reordered = [shots[1], shots[0], shots[2]];
    expect(orderCues(cues, reordered)[0].absStartMs).toBe(500);
  });
});

describe('validation', () => {
  it('accepts clean cues', () => {
    const issues = validateCues([cue('1', 'a', 0, 2000), cue('2', 'a', 2000, 4000), cue('3', 'b', 0, 1000)], shots);
    expect(issues.size).toBe(0);
  });

  it('flags every problem without dropping the cue', () => {
    const cues = [
      cue('missing', 'gone', 0, 1000),
      cue('empty', 'a', 0, 500, ' \n  '),
      cue('backwards', 'c', 3000, 2000),
      cue('late', 'b', 3500, 4000),
      cue('arrow', 'c', 4000, 4500, 'a --> b'),
      cue('long', 'c', 4500, 4900, 'x'.repeat(501)),
    ];
    const issues = validateCues(cues, shots);
    expect(codes(issues, 'missing')).toEqual(['missingShot']);
    expect(codes(issues, 'empty')).toEqual(['emptyText']);
    expect(codes(issues, 'backwards')).toEqual(['badRange']);
    expect(codes(issues, 'late')).toEqual(['startsAfterShot']);
    expect(codes(issues, 'arrow')).toEqual(['arrow']);
    expect(codes(issues, 'long')).toEqual(['textTooLong']);
    expect(countIssues(issues)).toEqual({errors: 6, warnings: 0});
  });

  it('warns when a shot got shorter under a cue and about overlaps across shots', () => {
    const cues = [cue('spill', 'a', 3000, 5000), cue('next', 'b', 0, 1000), cue('far', 'c', 0, 500)];
    const issues = validateCues(cues, shots);
    expect(codes(issues, 'spill')).toEqual(['endsAfterShot', 'overlap']);
    expect(codes(issues, 'next')).toEqual(['overlap']);
    expect(issues.get('far')).toBeUndefined();
    expect(countIssues(issues)).toEqual({errors: 0, warnings: 2});
  });

  it('treats touching cues as not overlapping and finds overlaps beyond the next neighbour', () => {
    const issues = validateCues([cue('long', 'c', 0, 5000), cue('x', 'c', 1000, 1500), cue('y', 'c', 3000, 3500), cue('z', 'a', 0, 1000), cue('t', 'a', 1000, 2000)], shots);
    expect(codes(issues, 'long')).toEqual(['overlap']);
    expect(codes(issues, 'x')).toEqual(['overlap']);
    expect(codes(issues, 'y')).toEqual(['overlap']);
    expect(issues.has('z')).toBe(false);
    expect(issues.has('t')).toBe(false);
  });

  it('warns about more than two lines but ignores blank lines', () => {
    const issues = validateCues([cue('three', 'a', 0, 1000, 'one\ntwo\nthree'), cue('blank', 'a', 1000, 2000, 'one\n\n\ntwo')], shots);
    expect(codes(issues, 'three')).toEqual(['tooManyLines']);
    expect(issues.has('blank')).toBe(false);
  });
});

describe('preview', () => {
  it('shows the cues covering a production time', () => {
    const cues = [cue('1', 'a', 0, 1000), cue('2', 'b', 0, 1000), cue('3', 'gone', 0, 99_000), cue('4', 'b', 500, 400)];
    expect(activeCues(cues, shots, 4000).map((value) => value.id)).toEqual(['2']);
    expect(activeCues(cues, shots, 999).map((value) => value.id)).toEqual(['1']);
    expect(activeCues(cues, shots, 1000)).toEqual([]);
  });
});

describe('export', () => {
  const cues = [
    cue('late', 'b', 0, 1500, 'Second\nline two'),
    cue('first', 'a', 250, 2000, '안녕하세요 & <반가워요>'),
  ];

  it('writes SRT in production order with multiline text', () => {
    const result = buildSubtitles('srt', cues, shots);
    expect(result).toEqual({
      ok: true,
      count: 2,
      text: '1\n00:00:00,250 --> 00:00:02,000\n안녕하세요 & <반가워요>\n\n2\n00:00:04,000 --> 00:00:05,500\nSecond\nline two\n',
    });
  });

  it('writes WebVTT with a header and escaped text', () => {
    const result = buildSubtitles('vtt', cues, shots);
    expect(result.ok && result.text).toBe(
      'WEBVTT\n\n1\n00:00:00.250 --> 00:00:02.000\n안녕하세요 &amp; &lt;반가워요&gt;\n\n2\n00:00:04.000 --> 00:00:05.500\nSecond\nline two\n',
    );
  });

  it('drops blank lines inside a cue so they cannot end it early', () => {
    const result = buildSubtitles('srt', [cue('1', 'a', 0, 1000, 'top  \r\n\r\nbottom\n')], shots);
    expect(result.ok && result.text).toBe('1\n00:00:00,000 --> 00:00:01,000\ntop\nbottom\n');
  });

  it('refuses to export while any cue has an error', () => {
    expect(buildSubtitles('srt', [...cues, cue('bad', 'gone', 0, 1000)], shots)).toEqual({ok: false, blocked: 1});
    expect(buildSubtitles('vtt', [cue('e', 'a', 0, 1000, '')], shots)).toEqual({ok: false, blocked: 1});
  });

  it('exports warnings as written', () => {
    const result = buildSubtitles('srt', [cue('spill', 'a', 3000, 5000, 'x'), cue('n', 'b', 0, 500, 'y')], shots);
    expect(result.ok && result.count).toBe(2);
    expect(result.ok && result.text).toContain('00:00:03,000 --> 00:00:05,000');
  });

  it('handles an empty list', () => {
    expect(buildSubtitles('vtt', [], shots)).toEqual({ok: true, count: 0, text: 'WEBVTT\n\n'});
    expect(buildSubtitles('srt', [], shots)).toEqual({ok: true, count: 0, text: ''});
  });

  it('marks SRT as UTF-8 with a byte order mark', () => {
    expect(subtitleBlobParts('srt', 'x')).toEqual(['﻿', 'x']);
    expect(subtitleBlobParts('vtt', 'x')).toEqual(['x']);
  });

  it('builds a safe file name', () => {
    expect(subtitleFileName('My: Film/Cut?', 'srt')).toBe('My Film Cut.srt');
    expect(subtitleFileName('단편 영화', 'vtt')).toBe('단편 영화.vtt');
    expect(subtitleFileName('  ...  ', 'vtt')).toBe('subtitles.vtt');
  });
});

describe('new cues', () => {
  const spans = layoutShots(shots);

  it('follows the last cue of the shot', () => {
    const made = draftCue(spans.get('a')!, [cue('1', 'a', 0, 1200), cue('2', 'b', 0, 3000)], 'n');
    expect(made).toEqual({id: 'n', shotId: 'a', startMs: 1200, endMs: 3200, text: ''});
  });

  it('starts at the playhead when it is inside the shot and stays within the shot', () => {
    expect(draftCue(spans.get('b')!, [], 'n', 6500)).toMatchObject({startMs: 2500, endMs: 3500});
    expect(draftCue(spans.get('b')!, [], 'n', 100)).toMatchObject({startMs: 0, endMs: 2000});
  });

  it('keeps a full shot inside its bounds', () => {
    expect(draftCue(spans.get('b')!, [cue('1', 'b', 0, 3500)], 'n')).toMatchObject({startMs: 1500, endMs: 3500});
  });
});

describe('storage', () => {
  it('keeps each project and production separate', () => {
    expect(captionStorageKey('p/1', 'x')).not.toBe(captionStorageKey('p', '1/x'));
    const storage = memoryStorage();
    writeCues(storage, 'p1', 'w1', [cue('1', 'a', 0, 1000)]);
    writeCues(storage, 'p1', 'w2', [cue('2', 'a', 0, 1000)]);
    expect(readCues(storage, 'p1', 'w1').map((value) => value.id)).toEqual(['1']);
    expect(readCues(storage, 'p1', 'w2').map((value) => value.id)).toEqual(['2']);
    expect(readCues(storage, 'p2', 'w1')).toEqual([]);
  });

  it('keeps cues whose shot is gone and skips malformed entries', () => {
    const raw = JSON.stringify({
      version: 1,
      cues: [cue('1', 'gone', 0, 1000), {id: '2', shotId: 'a', startMs: -1, endMs: 5, text: ''}, {id: '3'}, cue('1', 'a', 0, 1), null, cue('4', 'a', 0, 1000.5)],
    });
    expect(parseStoredCues(raw).map((value) => value.id)).toEqual(['1']);
  });

  it('ignores unreadable or foreign data', () => {
    expect(parseStoredCues('{')).toEqual([]);
    expect(parseStoredCues(JSON.stringify({version: 99, cues: []}))).toEqual([]);
    expect(parseStoredCues(JSON.stringify([cue('1', 'a', 0, 1)]))).toEqual([]);
  });

  it('clears the slot when the last cue is removed and survives a failing store', () => {
    const storage = memoryStorage();
    writeCues(storage, 'p', 'w', [cue('1', 'a', 0, 1000)]);
    writeCues(storage, 'p', 'w', []);
    expect(storage.data.size).toBe(0);
    const broken: CaptionStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => undefined,
    };
    expect(writeCues(broken, 'p', 'w', [cue('1', 'a', 0, 1)])).toBe(false);
    expect(readCues(broken, 'p', 'w')).toEqual([]);
    expect(writeCues(undefined, 'p', 'w', [])).toBe(false);
  });
});

it('keeps the clip duration but subtracts the dissolve from following captions',()=>{
  const shots=[{id:'a',label:'A',seconds:3,overlapMs:400},{id:'b',label:'B',seconds:2}];
  expect(layoutShots(shots).get('a')?.durationMs).toBe(3000);
  expect(layoutShots(shots).get('b')?.offsetMs).toBe(2600);
  const result=buildSubtitles('srt',[{id:'c',shotId:'b',startMs:200,endMs:1500,text:'빛'}],shots);
  expect(result.ok && result.text).toContain('00:00:02,800 --> 00:00:04,100');
});
