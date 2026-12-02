// The member app sends leaders into the Hub (Take attendance, Schedule, People...). A phone has no way back from
// there (and the iPhone shell has no browser Back), so a Hub opened that way remembers it, shows a "Back to the
// app" bar, and makes Home mean the app. The app's links end in `?from=app`; the Hub keeps it in sessionStorage
// (this tab only, so a bookmark on a laptop behaves normally) and takes it off the address.
const KEY = 'mb.fromApp';
export const APP_MARK = 'from=app';

const read = () => { try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; } };
const write = (on) => { try { if (on) sessionStorage.setItem(KEY, '1'); else sessionStorage.removeItem(KEY); } catch { /* private window */ } };

// Call once, before the first route. Returns true while this tab came from the app.
export function takeAppMarker() {
  const m = location.hash.match(/^(#[^?]*)\?(.*)$/);
  if (m) {
    const rest = m[2].split('&').filter(Boolean);
    if (rest.includes(APP_MARK)) {
      write(true);
      const left = rest.filter((p) => p !== APP_MARK).join('&');
      history.replaceState(null, '', `${location.pathname}${location.search}${m[1]}${left ? `?${left}` : ''}`);
    }
  }
  return read();
}
export const cameFromApp = read;
export const forgetApp = () => write(false);

// Adds the marker to a Hub address built by the member app (`hash` is '' or '#/page').
export const withAppMarker = (hash) => `${hash || '#/'}${(hash || '').includes('?') ? '&' : '?'}${APP_MARK}`;
