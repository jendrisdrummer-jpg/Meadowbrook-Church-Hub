// Calendar (Phase 0): the read-only "From Google" copy of the church's Google calendar. Everyone who may see it
// reads it here; admins can refresh it, confirm an empty answer, and choose who sees it. Nothing here writes to Google,
// and nothing here ever returns the calendar's secret address (it lives only in the MB_CALENDAR_SOURCE_URL environment
// variable; see server/calendar-source.js).
import { Router } from 'express';
import { requireRole } from '../auth.js';
import { audit, bad, forbidden, isDate, str } from '../http.js';
import { canSeeGoogle, canRefreshGoogle, canConfigureGoogle, googleVisibleTo, VISIBLE_TO } from '../calendar-access.js';
import { sourceConfigured, sourceStatus, sourceRow, refreshSource, listOccurrences, displayZone, errorWords, MAX_RANGE_DAYS, MIN_BETWEEN_MANUAL_MS, SOURCE_ID } from '../calendar-source.js';
import { parseDay, dayText } from '../recur.js';
import { msToWall, pad } from '../tz.js';

// `fetching`: test settings for the fetch (time and size limits, a stand-in for fetch, the environment).
export default function calendarRoutes(db, { now = () => new Date(), fetching = {} } = {}) {
  const r = Router();

  // The copy, for a window of dates. Staff and up by default (an admin can narrow it to admins or widen it to leaders).
  r.get('/calendar/google', requireRole('leader'), (req, res) => {
    if (!canSeeGoogle(db, req.user)) throw forbidden();
    const zone = displayZone(db);
    const t = msToWall(now().getTime(), zone);
    const today = `${pad(t.y, 4)}-${pad(t.mo)}-${pad(t.d)}`;
    const from = req.query.from === undefined ? today : String(req.query.from);
    const to = req.query.to === undefined ? dayText(parseDayOr(from, today) + 60) : String(req.query.to);
    if (!isDate(from) || !isDate(to)) throw bad('Dates look like 2027-01-31.');
    if (parseDay(to) < parseDay(from)) throw bad('The end date comes before the start date.');
    if (parseDay(to) - parseDay(from) >= MAX_RANGE_DAYS) throw bad(`Ask for ${MAX_RANGE_DAYS} days or fewer at a time.`);
    const copy = listOccurrences(db, from, to);
    const source = sourceStatus(db, fetching.env);
    const admin = canRefreshGoogle(req.user);
    res.json({
      source: { ...source, ...(canConfigureGoogle(req.user) ? { visible_to: googleVisibleTo(db) } : {}) },
      can: { refresh: admin, configure: canConfigureGoogle(req.user) },
      from, to, today, zone: copy.zone, truncated: copy.truncated, events: copy.events,
    });
  });

  // "Refresh now". At most one real fetch every few seconds: pressing it twice answers from the first.
  r.post('/calendar/google/refresh', requireRole('admin'), async (req, res) => {
    if (!canRefreshGoogle(req.user)) throw forbidden();
    const env = fetching.env || process.env;
    if (!sourceConfigured(env)) return res.json({ ok: false, code: 'not_configured', error: errorWords('not_configured'), source: sourceStatus(db, env) });
    const last = Date.parse(sourceRow(db).last_fetch_at || '');
    if (Number.isFinite(last) && now().getTime() - last < MIN_BETWEEN_MANUAL_MS && now().getTime() >= last) {
      const s = sourceStatus(db, env);
      return res.json({ ok: !s.error_code, code: s.error_code, error: s.error, held: s.held, recent: true, source: s });
    }
    const result = await refreshSource(db, { now, ...fetching });
    audit(db, req, 'calendar.google.refresh', result.ok ? 'ok' : result.code);
    res.json({ ok: result.ok, code: result.code, error: errorWords(result.code), held: result.held, source: sourceStatus(db, env) });
  });

  // An empty answer was held; an admin says it's real. Church-wide admins only: it empties the whole calendar for everyone.
  r.post('/calendar/google/confirm-empty', requireRole('admin'), async (req, res) => {
    if (!canConfigureGoogle(req.user)) throw forbidden();
    if (!sourceRow(db).held_at) throw bad('There’s no empty answer waiting to be confirmed.');
    const result = await refreshSource(db, { now, ...fetching, acceptEmpty: true });
    audit(db, req, 'calendar.google.confirm_empty', result.ok ? 'ok' : result.code);
    res.json({ ok: result.ok, code: result.code, error: errorWords(result.code), held: result.held, source: sourceStatus(db, fetching.env || process.env) });
  });

  // Who sees the Google copy, and what it is called. Church-wide admins only.
  r.patch('/calendar/google/settings', requireRole('admin'), (req, res) => {
    if (!canConfigureGoogle(req.user)) throw forbidden();
    const { visible_to: visible, name } = req.body || {};
    const changes = [];
    if (visible !== undefined) {
      if (!VISIBLE_TO.includes(visible)) throw bad('Choose admins only, staff and up, or leaders and up.');
      db.prepare('UPDATE calendar_sources SET visible_to = ? WHERE id = ?').run(visible, SOURCE_ID);
      changes.push(`visible_to=${visible}`);
    }
    if (name !== undefined) {
      const clean = str(name, 60).replace(/[\r\n\t]+/g, ' ').trim();
      if (!clean) throw bad('Give the calendar a name, up to 60 letters.');
      db.prepare('UPDATE calendar_sources SET name = ? WHERE id = ?').run(clean, SOURCE_ID);
      changes.push('name');
    }
    if (changes.length) audit(db, req, 'calendar.google.settings', changes.join(','));
    res.json({ ok: true, source: { ...sourceStatus(db, fetching.env), visible_to: googleVisibleTo(db) } });
  });

  return r;
}

const parseDayOr = (text, fallback) => parseDay(isDate(text) ? text : fallback);
