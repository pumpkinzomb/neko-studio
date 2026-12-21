import {randomBytes} from 'node:crypto';

// Ephemeral rendezvous only. The browser and the renderer must be signed in
// to the same account. No local URLs, file names or media in the job store.
export function sourceBridge(wake, timeout = 9500) {
  const pending = new Map();
  return {
    request(account, ids, projectId) {
      if (!ids.length || pending.has(account)) return null;
      return new Promise(resolve => {
        const timer = setTimeout(() => finish(null), timeout);
        function finish(value) {
          clearTimeout(timer);
          pending.delete(account);
          resolve(value);
        }
        pending.set(account, {ids, finish, projectId});
        wake(account);
      });
    },
    claim(account, port) {
      const entry = pending.get(account);
      if (!entry || !Number.isInteger(port) || port < 1024 || port > 65535) return null;
      const token = randomBytes(32).toString('hex');
      entry.finish({port, token, ids: entry.ids});
      return {token, ids: entry.ids, projectId: entry.projectId};
    },
  };
}
