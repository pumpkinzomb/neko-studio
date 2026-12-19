import {describe, expect, it} from 'vitest';
import {scopedStorage} from './accountStorage';
import {THEME_STORAGE_KEY} from './theme';

class Memory implements Storage {
  data = new Map<string, string>();
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
}

describe('account-scoped storage', () => {
  it('keeps two accounts on one origin apart and leaves theme global', () => {
    const backing = new Memory();
    const a = scopedStorage(backing, 'id-aaa'), b = scopedStorage(backing, 'id-bbb');
    a.setItem('neko.manual.v1.p1', 'draft A');
    expect(b.getItem('neko.manual.v1.p1')).toBeNull();
    b.setItem('neko.manual.v1.p1', 'draft B');
    expect(a.getItem('neko.manual.v1.p1')).toBe('draft A');
    expect(a.length).toBe(1);
    expect(a.key(0)).toBe('neko.manual.v1.p1');
    a.setItem(THEME_STORAGE_KEY, 'dark');
    expect(b.getItem(THEME_STORAGE_KEY)).toBe('dark');
    a.clear();
    expect(a.getItem('neko.manual.v1.p1')).toBeNull();
    expect(b.getItem('neko.manual.v1.p1')).toBe('draft B');
  });
});
