// Signing out: first take this device off the account's push list (so the next person to sign in here,
// or whoever holds the device, doesn't get the last account's notifications), then end the session.
// Push not being set up, offline, or slow never blocks signing out: the cleanup is tried for up to
// a couple of seconds and any failure is ignored. `disable` is push.js's disablePush.
export async function signOutRequest({ disable, fetchFn = fetch, waitMs = 2500 } = {}) {
  if (disable) {
    let timer;
    const stop = new Promise((resolve) => { timer = setTimeout(resolve, waitMs); });
    await Promise.race([Promise.resolve().then(disable).catch(() => {}), stop]);
    clearTimeout(timer);
  }
  return fetchFn('/auth/logout', { method: 'POST', headers: { 'x-mb': '1' } }).catch(() => {});
}

// Loads push.js only when signing out, and gives back its disablePush (or nothing if it won't load).
export const loadDisablePush = () => import('./push.js').then((m) => m.disablePush).catch(() => undefined);
