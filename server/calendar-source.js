// The Hub's read-only copy of the church's Google calendar (Phase 0 of the calendar plan).
//
// The source is Google's "secret address in iCal format", kept ONLY in the Render environment variable
// MB_CALENDAR_SOURCE_URL. Anyone holding it can read the whole calendar, so it is treated as a password:
//   - it is never stored in the database, written to a log or the audit trail, put in an error message, or sent to a page;
//     failures are recorded as short codes ("http_404", "timeout", "too_big", "parse_failed") and nothing else;
//   - only https://calendar.google.com addresses are fetched, and a redirect to any other host is refused;
//   - every fetch has a time limit and a size limit;
//   - only GET is ever sent. There is no code here that writes to Google, and the address couldn't anyway.
// A good fetch replaces the stored copy in one transaction. A failed fetch, or one that suddenly comes back empty,
// keeps the last good copy (an empty answer waits for an admin to confirm).
// MB_CALENDAR_TEST_BASE (tests only) swaps the address's origin for a stand-in server; it is ignored on a live
// server (RENDER or NODE_ENV=production), exactly like MB_DEV_LOGIN.
import { tx } from './db.js';
import { isOffline } from './offline.js';
import { publicDemoOn } from './demo-profile.js';
import { readCalendar, IcsError } from './ics.js';
import { expand, ruleWords, parseDay, dayText } from './recur.js';
import { validZone, wallToMs, msToWall, pad } from './tz.js';

export const SOURCE_ID = 1;
export const GOOGLE_HOST = 'calendar.google.com';
export const FETCH_LIMITS = { timeoutMs: 30_000, maxBytes: 5 * 1024 * 1024, maxHops: 3 };
export const REFRESH_EVERY_MS = 15 * 60e3;
export const MIN_BETWEEN_MANUAL_MS = 15e3; // "Refresh now" pressed twice in a row does one fetch

// ---------------------------------------------------------------- configuration
export const sourceUrl = (env = process.env) => String(env.MB_CALENDAR_SOURCE_URL ?? '').trim();
export const sourceConfigured = (env = process.env) => !publicDemoOn() && Boolean(sourceUrl(env));

const liveServer = (env) => Boolean(env.RENDER) || env.NODE_ENV === 'production';
export const testBaseRequested = (env = process.env) => Boolean(String(env.MB_CALENDAR_TEST_BASE ?? '').trim());
export const testBaseAllowed = (env = process.env) => testBaseRequested(env) && !liveServer(env);

// What goes wrong, in words a church office can act on. Keyed by the short code that is stored.
export function errorWords(code) {
  if (!code) return '';
  if (code.startsWith('http_') || code === 'network' || code === 'timeout') return 'Google didn’t answer';
  return ({
    not_configured: 'The calendar address hasn’t been added yet',
    bad_address: 'The saved calendar address isn’t one the Hub can use',
    redirect_refused: 'Google tried to send the Hub somewhere else, so it stopped',
    too_big: 'Google’s calendar file was bigger than the Hub can read',
    too_many_events: 'Google’s calendar has more events than the Hub can read',
    parse_failed: 'Google sent something that isn’t a calendar',
    held_empty: 'Google sent an empty calendar, so the Hub kept the last copy until an admin confirms',
    offline: 'This copy of the Hub is in offline mode',
  })[code] || 'Something went wrong while reading the calendar';
}

class FetchError extends Error {
  constructor(code) { super(code); this.code = code; }
}

// The address to request: the saved one, or (tests only) the same path on the stand-in server.
// Errors carry a code, never the address.
function effectiveUrl(env) {
  let u;
  try { u = new URL(sourceUrl(env)); } catch { throw new FetchError('bad_address'); }
  if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== GOOGLE_HOST || u.username || u.password || (u.port && u.port !== '443')) throw new FetchError('bad_address');
  if (!testBaseAllowed(env)) return u;
  try {
    const base = new URL(String(env.MB_CALENDAR_TEST_BASE).trim());
    return new URL(`${u.pathname}${u.search}`, base);
  } catch { throw new FetchError('bad_address'); }
}

// GET the calendar text. Redirects are followed by hand and only within the same host; the body is read in pieces
// and stopped at the size limit. `cond` carries the previous ETag / Last-Modified (kept in memory only).
async function fetchText(env, { timeoutMs, maxBytes, fetchFn, cond }) {
  let url = effectiveUrl(env);
  const origin = url.origin;
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    for (let hop = 0; ; hop++) {
      const headers = { accept: 'text/calendar, text/plain;q=0.5', 'user-agent': 'ChurchHub-Calendar/1' };
      if (cond?.etag) headers['if-none-match'] = cond.etag;
      if (cond?.lastModified) headers['if-modified-since'] = cond.lastModified;
      const res = await fetchFn(url, { method: 'GET', redirect: 'manual', headers, signal });
      if (res.status >= 300 && res.status < 400 && res.status !== 304) {
        res.body?.cancel?.().catch(() => {});
        const loc = res.headers.get('location');
        let next;
        try { next = new URL(loc, url); } catch { throw new FetchError('redirect_refused'); }
        if (next.origin !== origin || hop >= FETCH_LIMITS.maxHops) throw new FetchError('redirect_refused');
        url = next;
        continue;
      }
      if (res.status === 304) { res.body?.cancel?.().catch(() => {}); return { notModified: true }; }
      if (!res.ok) { res.body?.cancel?.().catch(() => {}); throw new FetchError(`http_${res.status}`); }
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > maxBytes) { res.body?.cancel?.().catch(() => {}); throw new FetchError('too_big'); }
      const chunks = [];
      let total = 0;
      for await (const chunk of res.body) {
        total += chunk.length;
        if (total > maxBytes) { res.body.cancel?.().catch(() => {}); throw new FetchError('too_big'); }
        chunks.push(chunk);
      }
      return { text: Buffer.concat(chunks).toString('utf8'), etag: res.headers.get('etag') || '', lastModified: res.headers.get('last-modified') || '' };
    }
  } catch (e) {
    if (e instanceof FetchError) throw e;
    // Never e.message: Node's messages can carry the address. Only the kind of failure is kept.
    throw new FetchError(signal.aborted || e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'timeout' : 'network');
  }
}

// ---------------------------------------------------------------- refreshing
const memory = new WeakMap(); // per database: { running, cond, url }, nothing here is ever saved
const mem = (db) => { let m = memory.get(db); if (!m) { m = { running: null, cond: null, url: '' }; memory.set(db, m); } return m; };

export const sourceRow = (db) => db.prepare('SELECT * FROM calendar_sources WHERE id = ?').get(SOURCE_ID);

// One refresh at a time (the second caller gets the first one's answer). Never throws: the answer is
// { ok, code, held, unchanged }. `acceptEmpty` is the admin's "yes, Google's calendar really is empty now".
export function refreshSource(db, { now = () => new Date(), env = process.env, timeoutMs = FETCH_LIMITS.timeoutMs, maxBytes = FETCH_LIMITS.maxBytes, fetchFn = globalThis.fetch, acceptEmpty = false } = {}) {
  const m = mem(db);
  if (m.running) return m.running;
  m.running = run(db, m, { now, env, timeoutMs, maxBytes, fetchFn, acceptEmpty }).finally(() => { m.running = null; });
  return m.running;
}

async function run(db, m, { now, env, timeoutMs, maxBytes, fetchFn, acceptEmpty }) {
  const stamp = () => now().toISOString();
  const fail = (code) => {
    const tried = code !== 'not_configured' && code !== 'offline'; // nothing was requested, so "last tried" stays as it was
    db.prepare(`UPDATE calendar_sources SET ${tried ? 'last_fetch_at = ?, ' : ''}error_code = ? WHERE id = ?`).run(...(tried ? [stamp()] : []), code, SOURCE_ID);
    // The code only. Never the address, never the error's own message.
    if (tried) console.warn(`Google calendar copy: refresh failed (${code}). The last good copy is kept.`);
    return { ok: false, code, held: false };
  };
  if (!sourceConfigured(env)) return fail('not_configured');
  if (isOffline()) return fail('offline');
  const before = sourceRow(db);
  let got;
  try {
    const url = sourceUrl(env);
    if (m.url !== url) { m.url = url; m.cond = null; } // a new address starts from scratch
    got = await fetchText(env, { timeoutMs, maxBytes, fetchFn, cond: acceptEmpty ? null : m.cond });
  } catch (e) {
    return fail(e instanceof FetchError ? e.code : 'network');
  }
  if (got.notModified) {
    // Unchanged since the last good copy. A held empty answer stays held.
    db.prepare("UPDATE calendar_sources SET last_fetch_at = ?, last_ok_at = CASE WHEN held_at IS NULL THEN ? ELSE last_ok_at END, error_code = CASE WHEN held_at IS NULL THEN '' ELSE error_code END WHERE id = ?").run(stamp(), stamp(), SOURCE_ID);
    const after = sourceRow(db);
    return { ok: !after.held_at, code: after.error_code, held: Boolean(after.held_at), unchanged: true };
  }
  let parsed;
  try { parsed = readCalendar(got.text); } catch (e) { return fail(e instanceof IcsError ? e.code : 'parse_failed'); }
  const skippedCount = Object.values(parsed.skipped).reduce((a, b) => a + b, 0);
  // A calendar that was full and suddenly shows nothing is far more likely to be a Google hiccup than a decision.
  if (parsed.events.length === 0 && before.event_count > 0 && !acceptEmpty) {
    db.prepare("UPDATE calendar_sources SET last_fetch_at = ?, held_at = COALESCE(held_at, ?), error_code = 'held_empty' WHERE id = ?").run(stamp(), stamp(), SOURCE_ID);
    console.warn('Google calendar copy: Google sent an empty calendar. The last good copy is kept until an admin confirms.');
    return { ok: false, code: 'held_empty', held: true };
  }
  const ins = db.prepare(`INSERT INTO calendar_source_events (source_id, uid, recurrence_id, title, starts_at, ends_at, all_day, tzid, location, description, rrule, exdates, status, private)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  tx(db, () => {
    db.prepare('DELETE FROM calendar_source_events WHERE source_id = ?').run(SOURCE_ID);
    for (const e of parsed.events) {
      ins.run(SOURCE_ID, e.uid, e.recurrence_id, e.title, e.starts_at, e.ends_at, e.all_day, e.tzid, e.location, e.description, e.rrule, JSON.stringify(e.exdates), e.status, e.private);
    }
    db.prepare("UPDATE calendar_sources SET last_fetch_at = ?, last_ok_at = ?, error_code = '', held_at = NULL, event_count = ?, tz = ?, row_errors = ? WHERE id = ?")
      .run(stamp(), stamp(), parsed.events.length, parsed.zone, JSON.stringify(parsed.skipped), SOURCE_ID);
  });
  if (!acceptEmpty) m.cond = { etag: got.etag, lastModified: got.lastModified };
  return { ok: true, code: '', held: false, events: parsed.events.length, skipped: skippedCount };
}

// ---------------------------------------------------------------- what the pages see
// Plain facts about the copy. Never the address, and not even whether it is a Google address.
export function sourceStatus(db, env = process.env) {
  const r = sourceRow(db);
  let skipped = 0;
  try { skipped = Object.values(JSON.parse(r.row_errors || '{}')).reduce((a, b) => a + Number(b), 0); } catch { /* none */ }
  return {
    configured: sourceConfigured(env),
    name: r.name,
    last_fetch_at: r.last_fetch_at,
    last_ok_at: r.last_ok_at,
    error_code: r.error_code,
    error: errorWords(r.error_code),
    held: Boolean(r.held_at),
    event_count: r.event_count,
    skipped,
  };
}

// The zone every time is shown in: the calendar's own, else the first campus's, else UTC. (PR 1 adds a church setting.)
export function displayZone(db) {
  const own = sourceRow(db)?.tz;
  if (own && validZone(own)) return own;
  const campus = db.prepare('SELECT timezone FROM campuses ORDER BY id LIMIT 1').get()?.timezone;
  return campus && validZone(campus) ? campus : 'UTC';
}

export const MAX_RANGE_DAYS = 400;
const MAX_OCCURRENCES = 3000;
const WORK_BUDGET = 200_000; // loop periods for the whole request, across every repeating event

const hm = (w) => `${pad(w.y, 4)}-${pad(w.mo)}-${pad(w.d)}T${pad(w.h)}:${pad(w.mi)}`;

// The events in a window of dates (from and to are "YYYY-MM-DD" in the display zone, both included). Repeats are
// worked out here, for this window only. Private events are already just "Busy" in storage; cancelled ones are left out.
export function listOccurrences(db, from, to) {
  const zone = displayZone(db);
  const rows = db.prepare('SELECT * FROM calendar_source_events WHERE source_id = ? ORDER BY id LIMIT 6000').all(SOURCE_ID);
  const fromN = parseDay(from);
  const toN = parseDay(to) + 1; // exclusive
  const [fy, fmo, fd] = [Number(from.slice(0, 4)), Number(from.slice(5, 7)), Number(from.slice(8, 10))];
  const [ty, tmo, td] = dayText(toN).split('-').map(Number);
  const range = { fromDay: fromN, toDay: toN, fromMs: wallToMs(fy, fmo, fd, 0, 0, 0, zone), toMs: wallToMs(ty, tmo, td, 0, 0, 0, zone) };

  // A changed copy of one date of a repeating event replaces that date of the series.
  const replaced = new Map();
  for (const r of rows) if (r.recurrence_id) { if (!replaced.has(r.uid)) replaced.set(r.uid, new Set()); replaced.get(r.uid).add(r.recurrence_id); }

  const out = [];
  let truncated = false;
  const budget = { left: WORK_BUDGET };
  for (const r of rows) {
    if (truncated) break;
    if (r.status === 'CANCELLED') continue;
    let exdates = [];
    try { exdates = JSON.parse(r.exdates || '[]'); } catch { /* none */ }
    const ev = { ...r, exdates, rrule: r.recurrence_id ? '' : r.rrule };
    const { occurrences, info } = expand(ev, range, { cap: 1000, budget });
    if (info.budgetHit) truncated = true;
    const skip = !r.recurrence_id ? replaced.get(r.uid) : null;
    for (const o of occurrences) {
      if (skip?.has(o.key)) continue;
      if (out.length >= MAX_OCCURRENCES) { truncated = true; break; }
      const base = {
        id: `${r.id}:${o.key}`, title: r.title, location: r.location, description: r.description,
        busy: Boolean(r.private), tentative: r.status === 'TENTATIVE', all_day: Boolean(r.all_day),
        repeats: Boolean(r.rrule && !r.recurrence_id), repeats_words: r.rrule && !r.recurrence_id ? ruleWords(r.rrule) : '',
        repeats_unsupported: info.repeatsUnsupported,
      };
      if (r.all_day) {
        out.push({ ...base, starts_at: o.startDay, ends_at: o.endDay, end_date: dayText(parseDay(o.endDay) - 1) });
      } else {
        out.push({ ...base, starts_at: hm(msToWall(o.startMs, zone)), ends_at: hm(msToWall(o.endMs, zone)), end_date: hm(msToWall(o.endMs, zone)).slice(0, 10) });
      }
    }
  }
  // Whole-day events lead each day, then by time, then by title.
  out.sort((a, b) => a.starts_at.slice(0, 10).localeCompare(b.starts_at.slice(0, 10)) || Number(b.all_day) - Number(a.all_day) || a.starts_at.localeCompare(b.starts_at) || a.title.localeCompare(b.title));
  return { zone, events: out, truncated };
}
