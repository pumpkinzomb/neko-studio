// Several accounts per channel. The server lists them; which one is used is an
// explicit choice held by each panel and never carried over to another account.
import {CHANNELS, channelView, type Channel, type ChannelAccount, type ChannelStatus, type ChannelView, type PublishStatus} from './publishCore';

/** `ask` stays set once a choice was needed, so a last remaining account is not picked for the user. */
export type Target = {binding?: string; ask: boolean};
export type Targets = Partial<Record<Channel, Target>>;

/** Servers from before multiple accounts send no list; they keep the single-connection screens. */
export function listsAccounts(status: ChannelStatus | undefined): boolean {
  return !!status?.available && Array.isArray(status.accounts);
}

export function accountsOf(status: ChannelStatus): ChannelAccount[] {
  if (Array.isArray(status.accounts)) {
    const seen = new Set<string>();
    return status.accounts.filter(({binding}) => !!binding && !seen.has(binding) && !!seen.add(binding));
  }
  return status.connected && status.binding
    ? [{binding: status.binding, label: status.label ?? '', connected: true, analytics: status.analytics, expiresAt: status.expiresAt}]
    : [];
}

/** Applies a fresh status to the choices. An account that is gone leaves no choice behind. */
export function reconcileTargets(targets: Targets, channels: PublishStatus['channels']): Targets {
  const next: Targets = {};
  for (const channel of CHANNELS) {
    const status = channels[channel];
    if (!listsAccounts(status)) continue;
    const accounts = accountsOf(status);
    if (!accounts.length) continue;
    const before = targets[channel];
    const ask = accounts.length > 1 || !!before?.ask;
    if (before?.binding) {
      next[channel] = accounts.some(a => a.binding === before.binding) ? {binding: before.binding, ask} : {ask: true};
    } else next[channel] = ask ? {ask} : {binding: accounts[0].binding, ask};
  }
  return next;
}

/** The channel as seen through one account. Without a choice there is nothing connected to act on. */
export function targetStatus(status: ChannelStatus, target: Target | undefined): ChannelStatus {
  if (!listsAccounts(status)) return status;
  const {available, maxBytes, reason, openAt, quota, sandbox, accounts} = status;
  const account = accountsOf(status).find(a => a.binding === target?.binding);
  return {available, maxBytes, reason, openAt, quota, sandbox, accounts,
    ...(account ?? {connected: false, ...(accountsOf(status).length ? {} : {reconnect: status.reconnect})})};
}

/** One state for the whole channel: connected while any of its accounts is. */
export function overallView(status: ChannelStatus, lapsed = false): ChannelView {
  if (!listsAccounts(status)) return channelView(status, lapsed);
  const views = accountsOf(status).map(accountView);
  return views.includes('connected') ? 'connected' : views.length || status.reconnect ? 'reconnect' : 'ready';
}

export function accountView(account: ChannelAccount): 'connected' | 'reconnect' {
  return account.connected && account.label ? 'connected' : 'reconnect';
}

/** The account a sign-in produced. Every successful sign-in issues a new binding; a reconnect also retires the old one. */
export function signedIn(status: ChannelStatus, attempt: {before: readonly string[]; replaces?: string}): ChannelAccount | undefined {
  const accounts = accountsOf(status);
  if (attempt.replaces && accounts.some(a => a.binding === attempt.replaces)) return undefined;
  return accounts.find(a => a.connected && !attempt.before.includes(a.binding));
}

const nameKey = (label: string) => label.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

/** Short code for accounts whose names look the same. It does not depend on list order, so removing one never renames another. */
export function accountTag(account: ChannelAccount, accounts: readonly ChannelAccount[]): string {
  const twins = accounts.filter(a => a.binding !== account.binding && nameKey(a.label ?? '') === nameKey(account.label ?? ''));
  if (!twins.length) return '';
  let size = 4;
  while (size < account.binding.length && twins.some(a => a.binding.slice(-size).toLowerCase() === account.binding.slice(-size).toLowerCase())) size++;
  return '#' + account.binding.slice(-size);
}

/** The same wording in the list, the confirmation and the result. */
export function accountName(account: ChannelAccount, accounts: readonly ChannelAccount[], ko: boolean): string {
  const tag = accountTag(account, accounts);
  return (account.label || (ko ? '이름을 확인할 수 없는 계정' : 'Unnamed account')) + (tag && ' ' + tag);
}

export function nextExpiry({channels}: PublishStatus): number | undefined {
  const times = CHANNELS.flatMap(c => [channels[c], ...(channels[c].accounts ?? [])])
    .flatMap(s => s.connected && s.expiresAt ? [s.expiresAt] : []);
  return times.length ? Math.min(...times) : undefined;
}

/** Ends every sign-in that is due, keeping expired accounts listed so they can be reconnected or removed. */
export function expireStatus(status: PublishStatus, at: number): PublishStatus {
  const due = (s: {connected: boolean; expiresAt?: number}) => s.connected && !!s.expiresAt && s.expiresAt <= at;
  const channels = {...status.channels};
  for (const channel of CHANNELS) {
    const s = channels[channel];
    const accounts = s.accounts?.map(a => due(a) ? {binding: a.binding, label: a.label, analytics: a.analytics, connected: false, reconnect: true} : a);
    channels[channel] = due(s)
      ? {available: s.available, connected: false, reconnect: true, maxBytes: s.maxBytes, quota: s.quota, sandbox: s.sandbox, ...(accounts ? {accounts} : {})}
      : {...s, ...(accounts ? {accounts} : {})};
  }
  return {...status, channels};
}
