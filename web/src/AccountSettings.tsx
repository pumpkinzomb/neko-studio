import {useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {ChevronsUpDown, LogOut, Settings} from 'lucide-react';
import {AccountEntry} from './AccountEntry';
import {useI18n} from './LocaleContext';
import type {Translate} from './i18n';

/** Display identity from /api/account. The provider fields come only from a verified ID token. */
export type Account = {name: string; provider: 'password' | 'google' | 'apple' | 'social' | 'dev'; displayName?: string; email?: string};

export const isAccountMode = () => location.hostname.endsWith('.localhost') || !!document.querySelector('meta[name=neko-account]');

let request: Promise<Account | null> | undefined;
export function useAccount(enabled: boolean) {
  const [account, setAccount] = useState<Account | null>();
  useEffect(() => {
    if (!enabled) return;
    request ??= fetch('/api/account', {cache: 'no-store'}).then(r => r.ok ? r.json() : null).catch(() => null);
    let live = true;
    void request.then(value => { if (live) setAccount(value); });
    return () => { live = false; };
  }, [enabled]);
  return account;
}

/**
 * Primary and secondary labels. Social accounts have an internal `id-<hash>`
 * name: never the primary label, only a muted line when nothing else is known.
 */
export function accountLabels(account: Account | null | undefined, t: Translate) {
  if (!account) return {primary: '', secondary: '', initial: ''};
  if (account.provider === 'password') return {primary: '@' + account.name, secondary: t('account.password'), initial: account.name[0]?.toUpperCase() ?? ''};
  const kind = t(account.provider === 'google' ? 'account.google' : account.provider === 'apple' ? 'account.apple' : account.provider === 'dev' ? 'account.dev' : 'account.social');
  const primary = account.displayName || account.email || kind;
  const secondary = account.displayName ? account.email || kind : account.email ? kind : account.name;
  return {primary, secondary, initial: (account.displayName || account.email || kind)[0]?.toUpperCase() ?? ''};
}

/** Settings › Account, in the same layout as General. */
export function AccountSettings() {
  const {t} = useI18n();
  const signedIn = isAccountMode();
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const account = useAccount(signedIn);
  if (!signedIn && !local) return null;
  const labels = signedIn ? accountLabels(account, t) : {primary: t('account.guest'), secondary: '', initial: ''};
  return <section className="config-section account-settings">
    <header><h2>{t('account.title')}</h2><p>{t(signedIn ? 'account.description' : 'account.localDescription')}</p></header>
    <div className="config-fields">
      <div className="config-field-wide account-identity">
        <span className="account-avatar" aria-hidden="true">{labels.initial}</span>
        <span className="account-names"><strong>{labels.primary}</strong>{labels.secondary && <small>{labels.secondary}</small>}</span>
        {signedIn
          ? <div className="account-signout">
              <form method="post" action="/auth/logout"><button className="studio-secondary" type="submit">{t('account.signOut')}</button></form>
              <form method="post" action="/auth/logout?scope=all"><button className="studio-secondary" type="submit" title={t('account.signOutEverywhereHint')}>{t('account.signOutEverywhere')}</button></form>
            </div>
          : <AccountEntry settings/>}
      </div>
    </div>
  </section>;
}

/** Where the account popover opens: beside the sidebar, bottom-aligned with the chip, or above the chip when there is no room. */
export function accountMenuPlacement(chip: {left: number; top: number; bottom: number}, sidebarRight: number, viewport: {width: number; height: number}, menuWidth = 240) {
  const gap = 8;
  const beside = sidebarRight + gap;
  if (beside + menuWidth <= viewport.width - gap) return {left: beside, bottom: Math.max(gap, viewport.height - chip.bottom)};
  return {left: Math.max(gap, Math.min(chip.left, viewport.width - menuWidth - gap)), bottom: Math.max(gap, viewport.height - chip.top + 6)};
}

/** Account chip at the bottom of the sidebar. The menu is a popover with the identity, Settings and Sign out. */
export function SidebarAccount({onSettings}: {onSettings: () => void}) {
  const {t} = useI18n();
  const account = useAccount(true);
  const labels = accountLabels(account, t);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{left: number; bottom: number}>();
  const root = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const button = chip.current;
      if (!button) return;
      const sidebar = button.closest('.sidebar')?.getBoundingClientRect() ?? button.getBoundingClientRect();
      setPlace(accountMenuPlacement(button.getBoundingClientRect(), sidebar.right, {width: window.innerWidth, height: window.innerHeight}));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    const close = (event: Event) => {
      const target = event.target as Node;
      if (!root.current?.contains(target) && !menu.current?.contains(target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      chip.current?.focus();
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, [open]);
  function arrows(event: ReactKeyboardEvent) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  }
  const name = [labels.primary, labels.secondary].filter(Boolean).join(' · ');
  return <div className="primary-nav sidebar-account" ref={root}>
    {open && createPortal(<div className="sidebar-account-menu" role="menu" ref={menu} aria-label={t('account.menu')} onKeyDown={arrows}
      style={place ? {left: place.left, bottom: place.bottom} : {visibility: 'hidden'}}>
      <div className="sidebar-account-who">
        <span className="account-avatar" aria-hidden="true">{labels.initial}</span>
        <span className="account-names"><strong>{labels.primary}</strong>{labels.secondary && <small>{labels.secondary}</small>}</span>
      </div>
      <button type="button" role="menuitem" onClick={() => { setOpen(false); onSettings(); }}><Settings size={16} aria-hidden="true"/><span>{t('nav.settings')}</span></button>
      <form method="post" action="/auth/logout"><button type="submit" role="menuitem"><LogOut size={16} aria-hidden="true"/><span>{t('account.signOut')}</span></button></form>
    </div>, document.body)}
    <button ref={chip} type="button" className={open ? 'is-active' : ''} aria-haspopup="menu" aria-expanded={open} aria-label={t('account.menu') + (name ? ' · ' + name : '')}
      title={name || undefined} onClick={() => setOpen(v => !v)}>
      <span className="account-avatar" aria-hidden="true">{labels.initial}</span>
      <span className="account-names"><strong>{labels.primary}</strong>{labels.secondary && <small>{labels.secondary}</small>}</span>
      <ChevronsUpDown size={14} aria-hidden="true"/>
    </button>
  </div>;
}
