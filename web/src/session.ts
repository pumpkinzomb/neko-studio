// Account mode: an expired or revoked session answers 401 on every /api/ call.
// Instead of each screen silently showing "No preview" or an empty list, the
// whole app goes back to the sign-in page as soon as any call sees a 401.

/** True when a same-origin Studio API response means "signed out". */
export function isSignedOut(requestUrl: string, status: number, origin: string): boolean {
  if (status !== 401) return false;
  let url: URL;
  try { url = new URL(requestUrl, origin); } catch { return false; }
  return url.origin === origin && url.pathname.startsWith('/api/');
}

let leaving = false;
/** Leaves for the sign-in page once; later 401s while navigating are ignored. */
export function goToSignIn(target = '/') {
  if (leaving) return;
  leaving = true;
  window.location.replace(target);
}

/** Wraps window.fetch once. Call before rendering the app, in account mode only. */
export function installSessionGuard(target = '/') {
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const response = await original(input, init);
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (isSignedOut(url, response.status, window.location.origin)) goToSignIn(target);
    return response;
  };
}

/** For EventSource errors, which carry no status: asks the server whether the session is still live. */
export function checkSession() {
  return fetch('/api/account', {cache: 'no-store'}).then(() => undefined, () => undefined);
}
