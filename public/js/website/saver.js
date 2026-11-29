// Autosave for the page editor. `change(doc)` is called after every edit; 1.5 s after the last one the
// draft is sent with the version (`rev`) it started from. Before each send the page is also kept in the
// browser's storage, so a lost connection or a closed tab loses nothing; it is cleared once saved.
//   saved | waiting (a change is queued) | saving | retrying (offline or a server hiccup) | conflict (someone else
//   saved first: nothing more is sent) | rejected (the server refused it, e.g. too big: nothing more is sent)
// Everything outside (timers, storage, the network) is passed in, so the rules are tested without a browser.
// Drafts kept in the browser are keyed by account and page, and all of them are removed at sign-out, so a shared
// computer never shows one person's unsaved page to the next.
export const DRAFT_PREFIX = 'mb-site-draft:';
export function clearSiteDrafts(storage) {
  try {
    const keys = [];
    for (let i = 0; i < (storage?.length ?? 0); i++) { const k = storage.key(i); if (typeof k === 'string' && k.startsWith(DRAFT_PREFIX)) keys.push(k); }
    keys.forEach((k) => storage.removeItem(k));
  } catch { /* storage may be blocked */ }
}

export function createSaver({ pageId, userId = 'x', rev, send, storage = null, delay = 1500, retries = [2000, 5000, 15000], timers = { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t) }, onState = () => {}, onSaved = () => {} }) {
  const key = `${DRAFT_PREFIX}${userId}:${pageId}`;
  let state = 'saved';
  let latest = null;
  let version = 0; // counts edits, so a save knows whether newer edits arrived while it was in flight
  let timer = null;
  let inFlight = false;
  let attempt = 0;
  let currentRev = rev;
  let info = {};

  const set = (s, extra = {}) => { state = s; info = extra; onState(s, extra); };
  const keep = (doc) => { try { storage?.setItem(key, JSON.stringify({ rev: currentRev, doc })); } catch { /* storage may be blocked or full */ } };
  const forget = () => { try { storage?.removeItem(key); } catch { /* nothing to do */ } };
  const schedule = (ms) => { timers.clear(timer); timer = timers.set(run, ms); };

  async function run() {
    timer = null;
    if (inFlight || latest == null || state === 'conflict' || state === 'rejected') return;
    const doc = latest;
    const sentVersion = version;
    inFlight = true;
    keep(doc);
    set('saving');
    try {
      const res = await send(doc, currentRev);
      inFlight = false;
      attempt = 0;
      currentRev = res.rev;
      const newer = version !== sentVersion;
      if (!newer) { forget(); latest = null; }
      onSaved({ rev: res.rev, doc: res.doc, problems: res.problems || [], newer });
      if (newer) { keep(latest); set('waiting'); schedule(delay); } else set('saved');
    } catch (e) {
      inFlight = false;
      if (e?.status === 409) { set('conflict', { rev: e.data?.rev, message: e.message }); return; }
      if (e?.status >= 400 && e?.status < 500 && e.status !== 408 && e.status !== 429) { set('rejected', { message: e.message }); return; }
      const wait = retries[Math.min(attempt, retries.length - 1)];
      attempt++;
      set('retrying', { message: e?.message || '', in: wait });
      schedule(wait);
    }
  }

  return {
    change(doc) {
      latest = doc;
      version++;
      if (state === 'conflict' || state === 'rejected') { keep(doc); return; } // kept here, not sent
      if (state !== 'saving') set('waiting');
      schedule(delay);
    },
    // Save now (a Preview click, leaving the page).
    flush() { timers.clear(timer); return run(); },
    retry() { if (state === 'rejected' || state === 'retrying') { attempt = 0; state = 'waiting'; schedule(0); } },
    get state() { return state; },
    get info() { return info; },
    get rev() { return currentRev; },
    get unsaved() { return latest != null; },
    // What an earlier visit left behind, if anything: { rev, doc }.
    pending() { try { const v = JSON.parse(storage?.getItem(key) || 'null'); return v && v.doc ? v : null; } catch { return null; } },
    discardPending: forget,
  };
}
