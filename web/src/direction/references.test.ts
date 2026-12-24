import {describe, expect, it} from 'vitest';
import type {Artifact} from '../types';
import {
  bindingAttach,
  bindingDetach,
  bindingKey,
  bindingMove, bindingReplace,
  hasReferenceScope,
  isUploadImagePath,
  MAX_SHOT_REFERENCES,
  mutateBinding,
  mutateTray,
  parseBinding,
  parseTray,
  readBinding,
  readTray,
  referenceBlock,
  resolveReferences,
  trayAdd,
  trayKey,
  trayRemove,
  trayUpdate,
  uploadImages,
  withReferences,
  type RefStorage,
} from './references';

function memoryStorage(): RefStorage & {data: Map<string, string>} {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

function artifact(path: string, kind: Artifact['kind'] = 'image'): Artifact {
  return {path, name: path.split('/').pop()!, kind, size: 1, updatedAt: '2026-01-01T00:00:00Z', url: `/api/artifact?session=p&path=${encodeURIComponent(path)}`};
}

it('replaces one shot slot without mutating shared bindings',()=>{
 const original=['uploads/a.png','uploads/b.png'];
 const sheet='idea2video/character_portraits/hero/turnaround.png';
 expect(bindingReplace(original,original[0],sheet)).toEqual([sheet,original[1]]);
 expect(bindingReplace(original,original[0],original[1])).toBe(original);
 expect(original[0]).toBe('uploads/a.png');
});
describe('upload paths', () => {
  it('accepts only flat upload images', () => {
    expect(isUploadImagePath('uploads/hero.png')).toBe(true);
    expect(isUploadImagePath('uploads/hero (2).JPG')).toBe(true);
    expect(isUploadImagePath('script2video/shots/1/first_frame.png')).toBe(false);
    expect(isUploadImagePath('uploads/nested/hero.png')).toBe(false);
    expect(isUploadImagePath('uploads/../secret.png')).toBe(false);
    expect(isUploadImagePath('/Users/me/uploads/hero.png')).toBe(false);
    expect(isUploadImagePath('uploads/notes.txt')).toBe(false);
    expect(isUploadImagePath(42)).toBe(false);
  });

  it('keeps upload images from the artifact list only', () => {
    const images = uploadImages([artifact('uploads/a.png'), artifact('uploads/clip.mp4', 'video'), artifact('idea2video/x.png')]);
    expect([...images.keys()]).toEqual(['uploads/a.png']);
  });

  it('requires a real project for any reference scope', () => {
    expect(hasReferenceScope('')).toBe(false);
    expect(hasReferenceScope(undefined)).toBe(false);
    expect(hasReferenceScope('session-1')).toBe(true);
  });
});

describe('tray and binding values', () => {
  it('drops malformed entries without losing the rest', () => {
    const tray = parseTray(JSON.stringify({assets: [
      {path: 'uploads/a.png', kind: 'prop', note: 'blue mug'},
      {path: '/etc/passwd.png', kind: 'prop'},
      {path: 'uploads/a.png', kind: 'character'},
      {path: 'uploads/b.webp', kind: 'alien', note: 7},
      null,
    ]}));
    expect(tray.assets).toEqual([
      {path: 'uploads/a.png', kind: 'prop', note: 'blue mug'},
      {path: 'uploads/b.webp', kind: 'character', note: ''},
    ]);
    expect(parseTray('{not json')).toEqual({assets: []});
    expect(parseBinding(JSON.stringify(['uploads/a.png', 'uploads/a.png', '../x.png', 'uploads/b.png']))).toEqual(['uploads/a.png', 'uploads/b.png']);
  });

  it('adds each asset once and edits it in place', () => {
    let tray = trayAdd({assets: []}, 'uploads/a.png');
    tray = trayAdd(tray, 'uploads/a.png', 'prop');
    expect(tray.assets).toHaveLength(1);
    tray = trayUpdate(tray, 'uploads/a.png', {kind: 'location', note: 'n'.repeat(400)});
    expect(tray.assets[0].kind).toBe('location');
    expect(tray.assets[0].note).toHaveLength(280);
    expect(trayRemove(tray, 'uploads/a.png').assets).toEqual([]);
  });

  it('keeps an ordered, duplicate-free, capped binding', () => {
    let binding: string[] = [];
    for (let i = 0; i < MAX_SHOT_REFERENCES + 2; i += 1) binding = bindingAttach(binding, `uploads/${i}.png`);
    expect(binding).toHaveLength(MAX_SHOT_REFERENCES);
    expect(bindingAttach(['uploads/a.png'], 'uploads/a.png')).toEqual(['uploads/a.png']);
    expect(bindingMove(['uploads/a.png', 'uploads/b.png'], 1, -1)).toEqual(['uploads/b.png', 'uploads/a.png']);
    expect(bindingMove(['uploads/a.png'], 0, -1)).toEqual(['uploads/a.png']);
    expect(bindingMove(['uploads/a.png'], -1, 1)).toEqual(['uploads/a.png']);
    expect(bindingDetach(['uploads/a.png', 'uploads/b.png'], 'uploads/a.png')).toEqual(['uploads/b.png']);
  });
});

describe('storage scopes', () => {
  it('isolates projects and shots, and the same asset can serve several shots', () => {
    const storage = memoryStorage();
    mutateTray(storage, 'p1', (tray) => trayAdd(tray, 'uploads/hero.png'));
    mutateBinding(storage, 'p1', 'shot-1', (binding) => bindingAttach(binding, 'uploads/hero.png'));
    mutateBinding(storage, 'p1', 'shot-2', (binding) => bindingAttach(binding, 'uploads/hero.png'));
    expect(readBinding(storage, 'p1', 'shot-1')).toEqual(['uploads/hero.png']);
    expect(readBinding(storage, 'p1', 'shot-2')).toEqual(['uploads/hero.png']);
    expect(readBinding(storage, 'p1', undefined)).toEqual([]);
    expect(readBinding(storage, 'p2', 'shot-1')).toEqual([]);
    expect(readTray(storage, 'p2').assets).toEqual([]);
    expect(bindingKey('p1', undefined)).not.toBe(bindingKey('p1', '_draft '));
    expect(trayKey('a.b')).not.toBe(trayKey('a'));
  });

  it('never writes without a real project', () => {
    const storage = memoryStorage();
    expect(mutateTray(storage, '', (tray) => trayAdd(tray, 'uploads/a.png'))).toBe(false);
    expect(mutateBinding(storage, '', undefined, (binding) => bindingAttach(binding, 'uploads/a.png'))).toBe(false);
    expect(storage.data.size).toBe(0);
  });

  it('merges with the latest stored value instead of a stale copy', () => {
    const storage = memoryStorage();
    mutateTray(storage, 'p', (tray) => trayAdd(tray, 'uploads/a.png'));
    // Another tab adds an asset in between.
    storage.setItem(trayKey('p'), JSON.stringify({assets: [...readTray(storage, 'p').assets, {path: 'uploads/b.png', kind: 'prop', note: ''}]}));
    mutateTray(storage, 'p', (tray) => trayUpdate(tray, 'uploads/a.png', {note: 'hat'}));
    expect(readTray(storage, 'p').assets.map((asset) => asset.path)).toEqual(['uploads/a.png', 'uploads/b.png']);
  });

  it('removes empty values and reports refused writes', () => {
    const storage = memoryStorage();
    mutateBinding(storage, 'p', 's', (binding) => bindingAttach(binding, 'uploads/a.png'));
    mutateBinding(storage, 'p', 's', () => []);
    expect(storage.data.size).toBe(0);
    const full: RefStorage = {getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => undefined};
    expect(mutateTray(full, 'p', (tray) => trayAdd(tray, 'uploads/a.png'))).toBe(false);
  });
});

describe('resolving and the prompt block', () => {
  const tray = {assets: [
    {path: 'uploads/hero.png', kind: 'character' as const, note: 'Red scarf,\n scar on left cheek'},
    {path: 'uploads/cafe.jpg', kind: 'location' as const, note: ''},
    {path: 'uploads/gone.png', kind: 'prop' as const, note: 'old key'},
  ]};
  const binding = ['uploads/gone.png', 'uploads/cafe.jpg', 'uploads/dropped.png', 'uploads/hero.png'];
  const images = uploadImages([artifact('uploads/hero.png'), artifact('uploads/cafe.jpg'), artifact('uploads/dropped.png')]);

  it('marks stale references instead of dropping them', () => {
    expect(resolveReferences(binding, tray, images).map((reference) => reference.status)).toEqual(['missing', 'ok', 'untracked', 'ok']);
    expect(resolveReferences(binding, tray, null).map((reference) => reference.status)).toEqual(['unknown', 'unknown', 'untracked', 'unknown']);
  });

  it('numbers only confirmed references, in shot order, with file names only', () => {
    const block = referenceBlock(resolveReferences(binding, tray, images), 'en');
    expect(block).toBe([
      'Reference images (not included in this text; add them to the generator in this order):',
      '[Image 1] Location (file: cafe.jpg)',
      '[Image 2] Character — Red scarf, scar on left cheek (file: hero.png)',
    ].join('\n'));
    expect(block).not.toContain('uploads/');
    expect(block).not.toMatch(/\/Users|[A-Z]:\\/);
    expect(block).not.toContain('gone.png');
  });

  it('localises the block and adds nothing when no reference is usable', () => {
    const block = referenceBlock(resolveReferences(['uploads/hero.png'], tray, images), 'ko');
    expect(block.split('\n')[1]).toBe('[이미지 1] 캐릭터 — Red scarf, scar on left cheek (파일: hero.png)');
    expect(referenceBlock(resolveReferences(['uploads/gone.png'], tray, images), 'en')).toBe('');
    expect(withReferences('PROMPT', '')).toBe('PROMPT');
    expect(withReferences('PROMPT', 'REFS')).toBe('PROMPT\n\nREFS');
  });
});
