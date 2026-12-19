// Local-only stores for the single-user Studio (server.mjs without an account
// server): SQLite files inside the workspace. Same shape as
// createPgStores().forAccount() in db/stores.mjs; callers always `await`.
import {createConversationStore} from './conversation-store.mjs';
import {createEditStore} from './edit-store.mjs';
import {usageStore} from './pd-usage.mjs';

export function createLocalStores(root) {
  const open = new Map();
  const once = (key, make) => open.get(key) ?? open.set(key, make()).get(key);
  return {
    accountId: null,
    edits: (scope = 'snapshot') => once('edits:' + scope, () => createEditStore(root, scope)),
    conversations: () => once('conversations', () => createConversationStore(root)),
    usage: () => once('usage', () => usageStore(root)),
    close() { for (const store of open.values()) store.close(); open.clear(); },
  };
}
