import {useEffect, useRef, useState} from 'react';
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

/** Account chip at the bottom of the sidebar: identity, then Settings and Sign out. */
export function SidebarAccount({onSettings}: {onSettings: () => void}) {
  const {t} = useI18n();
  const account = useAccount(true);
  const labels = accountLabels(account, t);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, [open]);
  return <div className="primary-nav sidebar-account" ref={root}>
    {open && <div className="sidebar-account-menu" role="menu">
      <button type="button" role="menuitem" onClick={() => { setOpen(false); onSettings(); }}><Settings size={16}/><span>{t('nav.settings')}</span></button>
      <form method="post" action="/auth/logout"><button type="submit" role="menuitem"><LogOut size={16}/><span>{t('account.signOut')}</span></button></form>
    </div>}
    <button type="button" className={open ? 'is-active' : ''} aria-haspopup="menu" aria-expanded={open} aria-label={t('account.menu')} onClick={() => setOpen(v => !v)}>
      <span className="account-avatar" aria-hidden="true">{labels.initial}</span>
      <span className="account-names"><strong>{labels.primary}</strong>{labels.secondary && <small>{labels.secondary}</small>}</span>
      <ChevronsUpDown size={14} aria-hidden="true"/>
    </button>
  </div>;
}
