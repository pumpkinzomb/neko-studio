// Side-effect module, imported first by main.tsx (ES modules run in import order).
import {installSessionGuard} from './session';
import {currentAccount, installAccountStorage} from './accountStorage';

const account = currentAccount();
if (account || document.querySelector('meta[name=neko-account]')) installSessionGuard();
// One origin serves every account: keep each account's browser-local drafts apart.
if (account) installAccountStorage(account);
