import {describe, expect, it} from 'vitest';
import {accountLabels} from './AccountSettings';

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
