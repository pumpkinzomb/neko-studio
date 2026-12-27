import {afterEach, describe, expect, it, vi} from 'vitest';
import {accountName, accountsOf, expireStatus, listsAccounts, nextExpiry, overallView, reconcileTargets, signedIn, targetStatus} from './channelAccounts';
import {disconnectChannel, startConnect, verifyChannel} from './publishApi';
import type {ChannelAccount, ChannelStatus, PublishStatus} from './publishCore';

const base: ChannelStatus = {available: true, connected: false, maxBytes: 1};
const account = (binding: string, more: Partial<ChannelAccount> = {}): ChannelAccount => ({binding, label: binding, connected: true, ...more});
const listed = (...accounts: ChannelAccount[]): ChannelStatus => ({...base, accounts});
const channels = (youtube: ChannelStatus): PublishStatus['channels'] => ({youtube, instagram: base, tiktok: base});

describe('account choice', () => {
  it('uses a first single account but never one of several', () => {
    expect(reconcileTargets({}, channels(listed(account('a')))).youtube).toEqual({binding: 'a', ask: false});
    expect(reconcileTargets({}, channels(listed(account('a'), account('b')))).youtube).toEqual({ask: true});
  });

  it('does not move to the remaining or renewed account', () => {
    let targets = reconcileTargets({youtube: {binding: 'a', ask: true}}, channels(listed(account('b'))));
    expect(targets.youtube).toEqual({ask: true});
    targets = reconcileTargets(targets, channels(listed(account('b'))));
    expect(targets.youtube).toEqual({ask: true});
    expect(targetStatus(listed(account('b')), targets.youtube)).toMatchObject({connected: false});
    expect(targetStatus(listed(account('b')), targets.youtube).binding).toBeUndefined();
    expect(reconcileTargets({youtube: {binding: 'a', ask: false}}, channels(listed(account('a2')))).youtube).toEqual({ask: true});
    // Two unchosen accounts shrinking to one still need a choice.
    expect(reconcileTargets({youtube: {ask: true}}, channels(listed(account('a')))).youtube).toEqual({ask: true});
  });

  it('keeps a choice while its account stays listed, also after expiry', () => {
    const status = listed(account('a', {connected: false, reconnect: true}), account('b'));
    const {youtube} = reconcileTargets({youtube: {binding: 'a', ask: true}}, channels(status));
    expect(youtube?.binding).toBe('a');
    expect(targetStatus(status, youtube)).toMatchObject({binding: 'a', connected: false, reconnect: true});
  });

  it('leaves servers with one connection as they were', () => {
    const single: ChannelStatus = {...base, connected: true, binding: 'old', label: 'Old'};
    expect(listsAccounts(single)).toBe(false);
    expect(reconcileTargets({}, channels(single)).youtube).toBeUndefined();
    expect(targetStatus(single, undefined)).toBe(single);
    expect(accountsOf(single)).toHaveLength(1);
  });
});

describe('account state', () => {
  it('reads connection from the accounts, not the top level', () => {
    expect(overallView(listed(account('a'), account('b')))).toBe('connected');
    expect(overallView(listed(account('a', {connected: false})))).toBe('reconnect');
    expect(overallView(listed())).toBe('ready');
    expect(overallView({...listed(), reconnect: true})).toBe('reconnect');
    expect(targetStatus({...listed(), reconnect: true}, undefined).reconnect).toBe(true);
  });

  it('recognizes only a finished sign-in for the requested account', () => {
    const before = ['a', 'b'];
    expect(signedIn(listed(account('a'), account('b')), {before})).toBeUndefined();
    expect(signedIn(listed(account('a'), account('b'), account('c')), {before})?.binding).toBe('c');
    expect(signedIn(listed(account('a'), account('b'), account('c')), {before, replaces: 'a'})).toBeUndefined();
    expect(signedIn(listed(account('a2'), account('b')), {before, replaces: 'a'})?.binding).toBe('a2');
    expect(signedIn(listed(account('b')), {before, replaces: 'a'})).toBeUndefined();
  });

  it('expires accounts one by one and keeps them listed', () => {
    const status = {channels: channels({...listed(account('a', {expiresAt: 10}), account('b', {expiresAt: 20})), sandbox: true})};
    expect(nextExpiry(status)).toBe(10);
    const {youtube} = expireStatus(status, 10).channels;
    expect(youtube.accounts).toMatchObject([{binding: 'a', connected: false, reconnect: true}, {binding: 'b', connected: true}]);
    expect(youtube.sandbox).toBe(true);
    expect(nextExpiry(expireStatus(status, 20))).toBeUndefined();
  });

  it('tells equal names apart independent of order', () => {
    const [a, b, c] = [account('xx1234', {label: 'Neko'}), account('yy1234', {label: ' neko '}), account('zz', {label: 'Other'})];
    expect(accountName(a, [a, b, c], false)).toBe('Neko #x1234');
    expect(accountName(a, [c, b, a], false)).toBe('Neko #x1234');
    expect(accountName(b, [a, b, c], false)).toContain('#y1234');
    expect(accountName(c, [a, b, c], false)).toBe('Other');
  });
});

describe('account requests', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('names the account and mode, and sends neither to older servers', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    await startConnect('youtube', {mode: 'add'}, true);
    await startConnect('tiktok', {mode: 'reconnect', binding: 'a'});
    await startConnect('instagram', {}, true);
    await verifyChannel('youtube', 'a');
    await disconnectChannel('youtube', 'a');
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)))).toEqual([
      {channel: 'youtube', mode: 'add', analytics: true}, {channel: 'tiktok', mode: 'reconnect', binding: 'a'}, {channel: 'instagram'},
      {channel: 'youtube', binding: 'a'}, {channel: 'youtube', binding: 'a'},
    ]);
  });
});
