import {describe, expect, it} from 'vitest';
import {DEFAULT_SIZES, exportDestinations, fitSizes, fitsView, inFilter, mediaFilters, readSizes, viewLabel} from './editorLayout';
import {UNSUPPORTED, exportChoice, type RenderState} from './renderDevice';

const online: RenderState = {supported: true, online: true, devices: [], jobs: []};
const offline: RenderState = {supported: true, online: false, devices: [], jobs: []};
const base = {linkedLocal: false, onLocalhost: false, missingLocal: 0, clips: 3, serverClips: 500};

describe('fitSizes', () => {
  it('uses defaults for missing or broken values', () => {
    expect(fitSizes({}, {width: 1440, height: 900})).toEqual(DEFAULT_SIZES);
    expect(fitSizes(readSizes('{oops'), {width: 1440, height: 900})).toEqual(DEFAULT_SIZES);
    expect(fitSizes({media: Number.NaN, inspector: -3}, {width: 1440, height: 900})).toEqual(DEFAULT_SIZES);
  });
  it('clamps each panel to its limits', () => {
    expect(fitSizes({media: 10, inspector: 9999, timeline: 9999}, {width: 2560, height: 1440})).toEqual({media: 200, inspector: 560, timeline: 720});
  });
  it('keeps room for the player on small windows', () => {
    const s = fitSizes({media: 500, inspector: 500, timeline: 700}, {width: 1100, height: 700});
    expect(1100 - s.media - s.inspector).toBeGreaterThanOrEqual(360 - 1);
    expect(s.timeline).toBe(700 - 52 - 240);
  });
});

describe('media filters', () => {
  const files = [
    {path: 'local/a.mp4', kind: 'video' as const},
    {path: 'uploads/b.png', kind: 'image' as const},
    {path: 'uploads/c.mp3', kind: 'audio' as const},
    {path: 'production/vimax/scene_1/shots/1/video.mp4', kind: 'video' as const},
  ];
  it('hides empty categories and counts the rest', () => {
    expect(mediaFilters(files)).toEqual([{id: 'all', count: 4}, {id: 'video', count: 1}, {id: 'image', count: 1}, {id: 'audio', count: 1}, {id: 'ai', count: 1}]);
    expect(mediaFilters([files[1]])).toEqual([{id: 'all', count: 1}, {id: 'image', count: 1}]);
    expect(mediaFilters([])).toEqual([]);
  });
  it('keeps generated clips out of the video filter', () => {
    expect(inFilter(files[3], 'video')).toBe(false);
    expect(inFilter(files[3], 'ai')).toBe(true);
  });
});

describe('view labels', () => {
  it('uses plain names in both languages', () => {
    expect(viewLabel('none', true)).toBe('원본 비율');
    expect(viewLabel('shorts', false)).toBe('YouTube Shorts · 9:16');
  });
  it('matches formats to the framing of the edit view', () => {
    expect(fitsView('none', 'none')).toBe(true);
    expect(fitsView('none', 'reels')).toBe(false);
    expect(fitsView('shorts', 'tiktok')).toBe(true);
  });
});

describe('exportDestinations', () => {
  it('leads with the render PC when it is online', () => {
    const r = exportDestinations({...base, render: online});
    expect(r.recommended).toBe('pc');
    expect(r.options.map(o => o.id)).toEqual(['pc', 'server']);
  });
  it('uses the server when no render PC is online and the media is on the server', () => {
    expect(exportDestinations({...base, render: offline}).recommended).toBe('server');
    expect(exportDestinations({...base, render: UNSUPPORTED}).recommended).toBe('server');
  });
  it('queues for the PC when device-linked files cannot be rendered here', () => {
    const r = exportDestinations({...base, render: offline, linkedLocal: true});
    expect(r.recommended).toBe('pc-queue');
    expect(r.options).toContainEqual({id: 'server', available: false, reason: 'linked-local'});
    expect(r.options).toContainEqual({id: 'local', available: false, reason: 'not-localhost'});
  });
  it('uses the local engine on a personal Studio with linked files', () => {
    expect(exportDestinations({...base, render: UNSUPPORTED, linkedLocal: true, onLocalhost: true}).recommended).toBe('local');
    expect(exportDestinations({...base, render: UNSUPPORTED, linkedLocal: true, onLocalhost: true, missingLocal: 2}))
      .toEqual({options: [{id: 'local', available: false, reason: 'missing-local'}, {id: 'server', available: false, reason: 'linked-local'}], recommended: null});
  });
  it('refuses server exports above the clip limit', () => {
    expect(exportDestinations({...base, render: UNSUPPORTED, clips: 501}).recommended).toBe(null);
  });
  it('agrees with exportChoice on whether the PC leads', () => {
    for (const render of [online, offline, UNSUPPORTED]) for (const linkedLocal of [true, false]) for (const onLocalhost of [true, false]) {
      const r = exportDestinations({...base, render, linkedLocal, onLocalhost});
      const pc = r.recommended === 'pc' || r.recommended === 'pc-queue';
      if (exportChoice(render, linkedLocal, onLocalhost) === 'pc') expect(pc).toBe(true);
    }
  });
});
