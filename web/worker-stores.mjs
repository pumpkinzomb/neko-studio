// Stores for a per-account project worker. The worker has no database
// credentials: every call goes over the fork IPC channel to the account
// server, which binds it to the worker's own account (serveWorkerStores).
// Same shape as createPgStores().forAccount() in db/stores.mjs.

const METHODS = {
  sources: ['list'],
  edits: ['read', 'version', 'readRevision', 'list', 'save', 'saveWith'],
  conversations: ['append', 'recent', 'range', 'get', 'count', 'summary', 'setSummary'],
  usage: ['record', 'summary'],
  skills: ['read','change','history','clear'],
  pdMemory: ['read', 'change', 'recall', 'adopted', 'clear', 'pendingRules', 'indexRules', 'episodes', 'experience', 'learned', 'lastOpen', 'question', 'genres', 'trace', 'viewed', 'rendered', 'measure', 'sweep', 'known', 'takeMerge', 'storeMerge', 'failMerge', 'readMerge', 'takeStretch', 'storeUnits', 'failStretch', 'workerSeen', 'prepareNote', 'offerNote', 'answerNote', 'ledger', 'consolidate'],
  knowledge: ['list', 'add', 'remove', 'search', 'pending', 'embed', 'conversationIndex', 'appendConversation'],
};
const TIMEOUT_MS = 120_000;

/** Only what pd-usage measure() reads. Keys and prompts never leave the worker. */
function usageArgs([project, kind, endpoint, payload, outcome]) {
  const u = payload?.usage;
  return [project, kind, {baseUrl: endpoint?.baseUrl, model: endpoint?.model},
    payload ? {model: payload.model, service_tier: payload.service_tier, usage: u} : undefined, outcome];
}

/** Child side. `channel` defaults to the process IPC channel. */
export function createWorkerStores(channel = process) {
  const pending = new Map();
  let next = 0;
  channel.on('message', (msg) => {
    if (msg?.type !== 'store-reply') return;
    const call = pending.get(msg.id);
    if (!call) return;
    pending.delete(msg.id);
    clearTimeout(call.timer);
    if (msg.ok) call.resolve(msg.value);
    else call.reject(Object.assign(new Error(msg.error?.message || 'Store unavailable'), msg.error ?? {}));
  });
  function call(store, method, args) {
    return new Promise((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('Store timeout')); }, TIMEOUT_MS);
      pending.set(id, {resolve, reject, timer});
      channel.send({type: 'store', id, store, method, args}, (error) => {
        if (!error) return;
        pending.delete(id);
        clearTimeout(timer);
        reject(error);
      });
    });
  }
  const proxy = (store, scope) => Object.fromEntries([...METHODS[store].map((m) => [m, (...args) =>
    call(store, m, store === 'usage' && m === 'record' ? usageArgs(args) : scope ? [scope, ...args] : args)]), ['close', () => {}]]);
  return {
    accountId: null,
    sources: proxy('sources'),
    edits: (scope = 'snapshot') => proxy('edits', scope),
    conversations: () => proxy('conversations'),
    usage: () => proxy('usage'),
    skills: () => proxy('skills'),
    pdMemory: () => proxy('pdMemory'),
    knowledge: () => proxy('knowledge'),
    close() {},
  };
}

/**
 * Parent side. Answers store calls from one worker with `stores`, the
 * forAccount() view of that worker's own account. Unknown calls are refused.
 */
export function serveWorkerStores(child, stores) {
  child.on('message', async (msg) => {
    if (msg?.type !== 'store') return;
    const reply = (body) => { if (child.connected) child.send({type: 'store-reply', id: msg.id, ...body}, () => {}); };
    try {
      if (!Object.hasOwn(METHODS, msg.store) || !METHODS[msg.store].includes(msg.method) || !Array.isArray(msg.args)) throw Object.assign(new Error('Unknown store call'), {statusCode: 400});
      let args = msg.args;
      let target;
      if(msg.store==='sources')target=stores.sources;
      else if (msg.store === 'edits') {
        const [scope, ...rest] = args;
        target = stores.edits(scope);
        args = rest;
      } else {
        const factory = stores[msg.store];
        if (typeof factory !== 'function') throw Object.assign(new Error('Store unavailable'), {statusCode: 503});
        target = factory();
      }
      if (typeof target[msg.method] !== 'function') throw Object.assign(new Error('Unknown store call'), {statusCode: 400});
      reply({ok: true, value: await target[msg.method](...args)});
    } catch (error) {
      const {statusCode, code, currentRevision} = error ?? {};
      reply({ok: false, error: {message: statusCode && statusCode < 500 ? String(error.message) : 'Store unavailable', statusCode, code, currentRevision}});
    }
  });
}
