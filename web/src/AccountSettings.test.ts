import {describe, expect, it} from 'vitest';
import {accountLabels, accountMenuPlacement} from './AccountSettings';

const t = (key: string) => key;

describe('accountLabels', () => {
  it('names the sign-in method, including the local dev sign-in', () => {
    expect(accountLabels({name: 'dev-local', provider: 'dev', displayName: 'Dev (local)', email: ''}, t as never))
      .toMatchObject({primary: 'Dev (local)', secondary: 'account.dev'});
    expect(accountLabels({name: 'id-abc', provider: 'google', email: 'a@nekochat.xyz'}, t as never))
      .toMatchObject({primary: 'a@nekochat.xyz', secondary: 'account.google'});
    expect(accountLabels({name: 'alice', provider: 'password'}, t as never)).toMatchObject({primary: '@alice', secondary: 'account.password'});
  });
});

describe('accountMenuPlacement', () => {
  const chip = {left: 10, top: 840, bottom: 888};
  it('opens beside the rail, bottom-aligned with the chip', () => {
    expect(accountMenuPlacement(chip, 52, {width: 1440, height: 900})).toEqual({left: 60, bottom: 12});
  });
  it('opens beside the expanded sidebar too', () => {
    expect(accountMenuPlacement(chip, 288, {width: 1440, height: 900})).toEqual({left: 296, bottom: 12});
  });
  it('opens above the chip inside the drawer when there is no room beside it', () => {
    expect(accountMenuPlacement({left: 10, top: 780, bottom: 830}, 360, {width: 390, height: 844})).toEqual({left: 10, bottom: 70});
  });
});
