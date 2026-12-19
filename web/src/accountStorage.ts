// All accounts share one origin, so they share one localStorage. In account
// mode every key the app writes is stored under "neko:<account>:" instead, so
// drafts, layout and per-project preferences never cross accounts. Theme and
// language stay global: they are chosen before anyone signs in.

import {LOCALE_STORAGE_KEY} from './i18n';
import {THEME_STORAGE_KEY} from './theme';

const GLOBAL_KEYS = new Set([THEME_STORAGE_KEY, LOCALE_STORAGE_KEY]);

export function scopedKey(account: string, key: string) {
  return GLOBAL_KEYS.has(key) ? key : `neko:${account}:${key}`;
}

/** A Storage that reads and writes only one account's keys of `backing`. */
export function scopedStorage(backing: Storage, account: string): Storage {
  const prefix = `neko:${account}:`;
  const own = () => {
    const keys: string[] = [];
    for (let i = 0; i < backing.length; i++) {
      const k = backing.key(i);
      if (k?.startsWith(prefix)) keys.push(k.slice(prefix.length));
    }
    return keys;
  };
  const target = {
    getItem: (key: string) => backing.getItem(scopedKey(account, String(key))),
    setItem: (key: string, value: string) => backing.setItem(scopedKey(account, String(key)), String(value)),
    removeItem: (key: string) => backing.removeItem(scopedKey(account, String(key))),
    key: (index: number) => own()[index] ?? null,
    clear: () => { for (const k of own()) backing.removeItem(prefix + k); },
    get length() { return own().length; },
  };
  return target as Storage;
}

/** The signed-in account id the worker put in <meta name="neko-account">, or null outside account mode. */
export function currentAccount(doc: Document = document): string | null {
  const value = doc.querySelector('meta[name=neko-account]')?.getAttribute('content') ?? '';
  return /^[a-z][a-z0-9-]{2,29}$/.test(value) ? value : null;
}

/** Replaces window.localStorage and sessionStorage with account-scoped views. Call before rendering. */
export function installAccountStorage(account: string) {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    let backing: Storage;
    try { backing = window[name]; } catch { continue; }
    const scoped = scopedStorage(backing, account);
    Object.defineProperty(window, name, {configurable: true, get: () => scoped});
  }
}
