// Calendar. Two things live here.
//   1. The Hub's own calendar (V1): hub calendars and events, the Calendar editor's routes, and suggestions from everyone else.
//      Every route that returns an event asks calendarAccess (server/calendar-access.js) and nothing else, so what a person may
//      see is decided in one place; every write checks the editor switch and campus reach.
//   2. Phase 0: the read-only "From Google" copy of the church's Google calendar. Everyone who may see it reads it here; admins can
//      refresh it, confirm an empty answer, and choose who sees it. Nothing here writes to Google, and nothing here ever returns
//      the calendar's secret address (it lives only in the MB_CALENDAR_SOURCE_URL environment variable; see server/calendar-source.js).
import { Router } from 'express';
import { requireRole, canCampus } from '../auth.js';
import { HttpError, audit, bad, forbidden, notFound, int, isDate, str, localNow } from '../http.js';
import { notify } from '../notify.js';
import { canSeeGoogle, canRefreshGoogle, canConfigureGoogle, googleVisibleTo, VISIBLE_TO, calendarAccess, isCalendarEditor, canSuggest, canOpenCalendar, requireCalendarEditor } from '../calendar-access.js';
import { EVENT, hubOccurrences, eventDetail, prepare, insertEvent, updateEvent, cancelEvent, deleteEvent, duplicateEvent, syncFlags, zoneFor, MAX_RANGE_DAYS as HUB_RANGE } from '../calendar-events.js';
import { sourceConfigured, sourceStatus, sourceRow, refreshSource, listOccurrences, displayZone, errorWords, MAX_RANGE_DAYS, MIN_BETWEEN_MANUAL_MS, SOURCE_ID } from '../calendar-source.js';
import { parseDay, dayText } from '../recur.js';
import { tx } from '../db.js';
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


  // ================================================================ the Hub's own calendar
  const signedIn = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Please sign in.' }));
  const today = (campusId = null) => localNow(zoneFor(db, campusId), now()).date;
  const eventRow = (id) => db.prepare(`${EVENT} WHERE e.id = ?`).get(id);
  // An event this person may see, or the same "wasn't found" as a missing one (an unreleased event gives nothing away).
  function load(req, access = calendarAccess(db, req.user)) {
    const e = eventRow(int(req.params.id));
    if (!e || e.archived || !access.eventVisible(e)) throw notFound('Event');
    return e;
  }
  const noEdit = () => new HttpError(403, 'Only calendar editors can do that. You can suggest an event instead.');
  const must = (access, e) => { if (!access.canEdit(e)) throw noEdit(); };
  const COLOR = /^#[0-9a-fA-F]{6}$/;

  // A window of the Hub's events, as this person may see them. Dates are the campuses' own.
  r.get('/calendar', signedIn, (req, res) => {
    const access = calendarAccess(db, req.user);
    const t = today();
    const from = req.query.from === undefined ? t : String(req.query.from);
    const to = req.query.to === undefined ? dayText(parseDayOr(from, t) + 60) : String(req.query.to);
    if (!isDate(from) || !isDate(to)) throw bad('Dates look like 2027-01-31.');
    if (parseDay(to) < parseDay(from)) throw bad('The end date comes before the start date.');
    if (parseDay(to) - parseDay(from) >= HUB_RANGE) throw bad(`Ask for ${HUB_RANGE} days or fewer at a time.`);
    const calendarIds = typeof req.query.calendars === 'string' && req.query.calendars ? req.query.calendars.split(',').map(Number).filter(Number.isInteger).slice(0, 100) : null;
    const campusId = req.query.campus ? int(req.query.campus) : null;
    const { events, truncated } = hubOccurrences(db, access, from, to, { campusId, calendarIds });
    const editor = access.editor;
    res.json({
      from, to, today: t, zone: zoneFor(db, campusId), events, truncated,
      calendars: access.visibleCalendars().map((c) => ({ id: c.id, name: c.name, color: c.color, kind: c.kind, audience: c.audience, campus_id: c.campus_id, team_id: c.team_id, can_add: access.addableCalendar(c) })),
      can: { edit: editor, suggest: canSuggest(db, req.user), open: canOpenCalendar(db, req.user), google: canSeeGoogle(db, req.user) },
      planning: access.plannedReleaseIds().length > 0,
      suggestions_waiting: editor ? suggestionRows(req, access).filter((e) => e.status === 'suggested').length : 0,
    });
  });

  // What the editor form needs: calendars this person may add to, teams to tag, and campuses.
  r.get('/calendar/calendars', signedIn, (req, res) => {
    const access = calendarAccess(db, req.user);
    const planning = db.prepare('SELECT 1 FROM calendar_releases WHERE released_at IS NULL').all().length > 0 && access.plannedReleaseIds().length > 0;
    // A planner who isn't an editor may put a batch's events on any calendar they can see.
    const cals = access.visibleCalendars().map((c) => ({ id: c.id, name: c.name, color: c.color, kind: c.kind, audience: c.audience, campus_id: c.campus_id, team_id: c.team_id, can_add: access.addableCalendar(c) || (planning && !access.editor) }));
    const teams = access.editor ? db.prepare('SELECT id, name, color, campus_id FROM teams WHERE archived = 0 ORDER BY name LIMIT 500').all() : [];
    const releases = db.prepare('SELECT id, name, release_at FROM calendar_releases WHERE released_at IS NULL ORDER BY release_at, id').all().filter((x) => access.planner(x.id));
    res.json({ calendars: cals, teams, releases, can: { edit: access.editor || releases.length > 0, suggest: canSuggest(db, req.user) } });
  });

  r.get('/calendar/events/:id', signedIn, (req, res) => {
    const access = calendarAccess(db, req.user);
    const e = load(req, access);
    res.json(eventDetail(db, access, e, isDate(req.query.on) ? String(req.query.on) : ''));
  });

  // New event. Calendar editors; and, for an event inside a release batch they plan, that batch's planning group.
  r.post('/calendar/events', signedIn, (req, res) => {
    const access = calendarAccess(db, req.user);
    const b = req.body || {};
    // Editors add events anywhere; the planning group of a batch that hasn't gone out adds events to that batch only.
    const rid = b.release_id != null ? int(b.release_id) : null;
    if (!access.editor && !(rid != null && access.planner(rid))) throw noEdit();
    const prepared = prepare(db, req, access, b, null, 'edit', { planner: !access.editor });
    const id = insertEvent(db, req, prepared);
    audit(db, req, 'calendar.event.create', { id, title: prepared.fields.title });
    res.status(201).json(eventDetail(db, access, eventRow(id)));
  });

  r.patch('/calendar/events/:id', signedIn, (req, res) => {
    const access = calendarAccess(db, req.user);
    const old = load(req, access);
    must(access, old);
    const b = req.body || {};
    const scope = ['all', 'this', 'following'].includes(b.scope) ? b.scope : 'all';
    if (b.price !== undefined && b.price_cents === undefined) {
      const price = Math.round(Number(String(b.price || 0).replace(/[$,\s]/g, '')) * 100);
      if (price !== old.price_cents && db.prepare("SELECT 1 FROM event_signups WHERE event_id = ? AND amount_cents > 0 AND status IN ('confirmed', 'pending')").get(old.id)) throw bad('People have already paid for this event, so its price can’t change.');
    }
    const id = updateEvent(db, req, access, old, b, { scope, onDate: String(b.on_date || '') });
    audit(db, req, 'calendar.event.update', { id: old.id, scope, ...(id !== old.id ? { new_id: id } : {}) });
    res.json(eventDetail(db, access, eventRow(id)));
  });

  r.delete('/calendar/events/:id', signedIn, (req, res) => {
    const access = calendarAccess(db, req.user);
    const e = load(req, access);
    must(access, e);
    deleteEvent(db, e);
    audit(db, req, 'calendar.event.delete', { id: e.id, title: e.title });
    res.json({ ok: true });
  });

  r.post('/calendar/events/:id/duplicate', signedIn, (req, res) => {
    const access = calendarAccess(db, req.user);
    const e = load(req, access);
    must(access, e);
    if (e.status === 'suggested' || e.status === 'declined') throw bad('Approve the suggestion first.');
    const id = duplicateEvent(db, req, e);
    audit(db, req, 'calendar.event.duplicate', { id, from: e.id });
    res.status(201).json(eventDetail(db, access, eventRow(id)));
  });

  // Cancelled events stay on the calendar, struck through. One date of a repeating event, or all of it.
  r.post('/calendar/events/:id/cancel', signedIn, (req, res) => {
    const access = calendarAccess(db, req.user);
    const e = load(req, access);
    must(access, e);
    if (e.status === 'suggested' || e.status === 'declined') throw bad('A suggestion can be declined, not cancelled.');
    if (access.unreleased(e)) throw bad('This event hasn’t been released yet. Delete it instead if it won’t happen.');
    const scope = req.body?.scope === 'this' ? 'this' : 'all';
    cancelEvent(db, e, { scope, onDate: String(req.body?.on_date || '') });
    audit(db, req, 'calendar.event.cancel', { id: e.id, scope, ...(scope === 'this' ? { on: req.body?.on_date } : {}) });
    res.json(eventDetail(db, access, eventRow(e.id), scope === 'this' ? String(req.body?.on_date || '') : ''));
  });

  // Bring a cancelled event back (a cancelled date of a repeating event too).
  r.post('/calendar/events/:id/reinstate', signedIn, (req, res) => {
    const access = calendarAccess(db, req.user);
    const e = load(req, access);
    must(access, e);
    if (req.body?.scope === 'this' && e.rrule) {
      if (!isDate(req.body.on_date)) throw bad('Say which date you mean.');
      db.prepare('UPDATE event_exceptions SET cancelled = 0 WHERE event_id = ? AND on_date = ?').run(e.id, req.body.on_date);
    } else if (e.status === 'cancelled') db.prepare("UPDATE events SET status = 'live' WHERE id = ?").run(e.id);
    db.prepare("UPDATE events SET seq = seq + 1, updated_at = datetime('now') WHERE id = ?").run(e.id);
    syncFlags(db, e.id);
    audit(db, req, 'calendar.event.reinstate', { id: e.id });
    res.json(eventDetail(db, access, eventRow(e.id)));
  });

  // ---------------------------------------------------------------- suggestions
  // Editors see every waiting suggestion in their reach (and recently declined ones); anyone else sees only their own.
  function suggestionRows(req, access) {
    const rows = db.prepare(`${EVENT} WHERE e.archived = 0 AND e.status IN ('suggested', 'declined') ORDER BY e.status = 'declined', e.created_at DESC, e.id DESC LIMIT 300`).all();
    return rows.filter((e) => access.eventVisible(e));
  }
  r.get('/calendar/suggestions', signedIn, (req, res) => {
    const access = calendarAccess(db, req.user);
    res.json({
      can: { review: access.editor, suggest: canSuggest(db, req.user) },
      suggestions: suggestionRows(req, access).slice(0, 100).map((e) => ({
        ...eventDetail(db, access, e),
        mine: e.suggested_by === req.user.id, created_at: e.created_at,
      })),
    });
  });

  // 20 a day per account. Counts everything suggested in the last 24 hours, approved or not.
  r.post('/calendar/suggestions', signedIn, (req, res) => {
    if (!canSuggest(db, req.user)) throw noEdit();
    const access = calendarAccess(db, req.user);
    if (db.prepare("SELECT COUNT(*) n FROM events WHERE suggested_by = ? AND created_at > datetime('now', '-1 day')").get(req.user.id).n >= 20) {
      return res.status(429).json({ error: 'That’s a lot of suggestions for one day. The editors will get to these first.' });
    }
    const prepared = prepare(db, req, access, req.body || {}, null, 'suggest');
    const id = insertEvent(db, req, prepared, { suggested_by: req.user.id });
    audit(db, req, 'calendar.suggestion.create', { id, title: prepared.fields.title });
    // Tell the editors who could act on it (no title on the lock screen).
    const campus = prepared.fields.campus_id;
    const editors = db.prepare("SELECT id, role, campus_ids FROM users WHERE active = 1 AND (calendar_editor = 1 OR role = 'admin') LIMIT 100").all()
      .filter((u) => { const ids = u.campus_ids ? JSON.parse(u.campus_ids) : null; return !ids || (campus != null && ids.includes(campus)); }).map((u) => u.id);
    notify(db, editors, { kind: 'calendar', title: `New event suggestion: ${prepared.fields.title}`, body: 'Open the Calendar to approve or decline it.', url: '/#/calendar/suggestions', push_title: 'New event suggestion', push_body: 'Someone suggested an event for the calendar.' });
    res.status(201).json(eventDetail(db, access, eventRow(id)));
  });

  function review(req, res, verdict) {
    const access = calendarAccess(db, req.user);
    const e = load(req, access);
    if (e.status !== 'suggested') throw bad('That one has already been dealt with.');
    must(access, e);
    if (verdict === 'approve') {
      const b = req.body || {};
      // The editor may fix details as they approve (a calendar must be chosen: the form always sends one).
      if (Object.keys(b).some((k) => !['scope', 'on_date'].includes(k))) updateEvent(db, req, access, e, { ...b, repeat: b.repeat });
      const fresh = eventRow(e.id);
      if (fresh.calendar_id == null || !access.calendar(fresh.calendar_id)) throw bad('Pick a calendar for it first.');
      if (!access.addableCalendar(access.calendar(fresh.calendar_id))) throw forbidden();
      db.prepare("UPDATE events SET status = 'live', review_note = '', seq = seq + 1, updated_at = datetime('now') WHERE id = ?").run(e.id);
      syncFlags(db, e.id);
    } else {
      db.prepare("UPDATE events SET status = 'declined', review_note = ?, updated_at = datetime('now') WHERE id = ?").run(str(req.body?.note, 280), e.id);
      syncFlags(db, e.id);
    }
    audit(db, req, `calendar.suggestion.${verdict}`, { id: e.id, title: e.title });
    // The person who suggested it hears either way.
    if (e.suggested_by && e.suggested_by !== req.user.id) {
      const note = str(req.body?.note, 280);
      notify(db, [e.suggested_by], verdict === 'approve'
        ? { kind: 'calendar', title: `Your event is on the calendar: ${e.title}`, body: '', url: '/#/calendar', app_url: `/app/#/events/${e.id}` }
        : { kind: 'calendar', title: `Your event suggestion wasn’t used: ${e.title}`, body: note, url: '/#/calendar/suggestions', app_url: '/app/' });
    }
    res.json(eventDetail(db, access, eventRow(e.id)));
  }
  r.post('/calendar/suggestions/:id/approve', signedIn, (req, res) => review(req, res, 'approve'));
  r.post('/calendar/suggestions/:id/decline', signedIn, (req, res) => review(req, res, 'decline'));

  // ---------------------------------------------------------------- calendars (settings)
  // Calendar editors make and change calendars. A campus-limited editor works only on calendars of their campuses.
  const calendarRow = (c) => {
    const rules = db.prepare("SELECT subject, value FROM calendar_rules WHERE calendar_id = ? AND action = 'see'").all(c.id);
    return { ...c, sensitive: Boolean(c.sensitive), archived: Boolean(c.archived),
      see_role: rules.find((x) => x.subject === 'role')?.value || '', see_team_ids: rules.filter((x) => x.subject === 'team').map((x) => Number(x.value)) };
  };
  const manageable = (user, c) => !user.campusIds || (c.campus_id != null && user.campusIds.includes(c.campus_id));

  r.get('/calendar/admin/calendars', requireCalendarEditor, (req, res) => {
    const rows = db.prepare('SELECT * FROM calendars ORDER BY archived, sort, name, id LIMIT 500').all();
    res.json({ calendars: rows.filter((c) => !req.user.campusIds || manageable(req.user, c) || c.audience !== 'rules').map((c) => ({ ...calendarRow(c), can_change: manageable(req.user, c) })),
      teams: db.prepare('SELECT id, name FROM teams WHERE archived = 0 ORDER BY name LIMIT 500').all(),
      editors: req.user.campusIds ? [] : db.prepare(`SELECT u.id, u.email, u.role, p.first_name, p.last_name FROM users u LEFT JOIN people p ON p.id = u.person_id WHERE u.active = 1 AND (u.calendar_editor = 1 OR u.role = 'admin') ORDER BY u.role != 'admin', u.email LIMIT 200`).all() });
  });

  function cleanCalendar(b, old, user) {
    const c = {};
    c.name = str(b.name ?? old?.name, 60).replace(/[\r\n\t]+/g, ' ').trim();
    if (!c.name) throw bad('Give the calendar a name, up to 60 letters.');
    c.color = b.color !== undefined ? str(b.color, 7) : old?.color ?? '';
    if (c.color && !COLOR.test(c.color)) throw bad('Pick a colour.');
    c.description = str(b.description ?? old?.description, 300);
    c.campus_id = b.campus_id !== undefined ? int(b.campus_id) : old?.campus_id ?? null;
    if (c.campus_id != null && !db.prepare('SELECT 1 FROM campuses WHERE id = ?').get(c.campus_id)) throw bad('Unknown campus.');
    if (user.campusIds && (c.campus_id == null || !user.campusIds.includes(c.campus_id))) throw noEdit();
    c.audience = b.audience ?? old?.audience ?? 'members';
    if (!['public', 'members', 'rules'].includes(c.audience)) throw bad('Choose who sees it: everyone, signed-in people, or only people you choose.');
    c.sensitive = (b.sensitive ?? old?.sensitive) ? 1 : 0;
    return c;
  }
  function saveRules(calendarId, b, user) {
    if (b.see_role === undefined && b.see_team_ids === undefined) return;
    db.prepare("DELETE FROM calendar_rules WHERE calendar_id = ? AND action = 'see' AND subject IN ('role', 'team')").run(calendarId);
    if (b.see_role && ['volunteer', 'leader', 'staff', 'admin'].includes(b.see_role)) db.prepare("INSERT INTO calendar_rules (calendar_id, action, subject, value) VALUES (?, 'see', 'role', ?)").run(calendarId, b.see_role);
    for (const t of new Set((Array.isArray(b.see_team_ids) ? b.see_team_ids : []).map(Number).filter(Number.isInteger))) {
      if (db.prepare('SELECT 1 FROM teams WHERE id = ?').get(t)) db.prepare("INSERT INTO calendar_rules (calendar_id, action, subject, value) VALUES (?, 'see', 'team', ?)").run(calendarId, String(t));
    }
  }
  const resync = (calendarId) => {
    for (const x of db.prepare('SELECT id FROM events WHERE calendar_id = ? UNION SELECT event_id FROM event_calendars WHERE calendar_id = ?').all(calendarId, calendarId)) syncFlags(db, x.id);
  };

  r.post('/calendar/admin/calendars', requireCalendarEditor, (req, res) => {
    const c = cleanCalendar(req.body || {}, null, req.user);
    const id = tx(db, () => {
      const made = Number(db.prepare("INSERT INTO calendars (name, color, description, campus_id, kind, audience, sensitive, sort) VALUES (?, ?, ?, ?, 'events', ?, ?, 50)").run(c.name, c.color, c.description, c.campus_id, c.audience, c.sensitive).lastInsertRowid);
      saveRules(made, req.body || {}, req.user);
      return made;
    });
    audit(db, req, 'calendar.create', { id, name: c.name });
    res.status(201).json(calendarRow(db.prepare('SELECT * FROM calendars WHERE id = ?').get(id)));
  });

  r.patch('/calendar/admin/calendars/:id', requireCalendarEditor, (req, res) => {
    const old = db.prepare('SELECT * FROM calendars WHERE id = ?').get(int(req.params.id));
    if (!old) throw notFound('Calendar');
    if (!manageable(req.user, old)) throw noEdit();
    const b = req.body || {};
    const c = cleanCalendar(old.team_id ? { ...b, campus_id: old.campus_id } : b, old, req.user);
    tx(db, () => {
      db.prepare('UPDATE calendars SET name = ?, color = ?, description = ?, campus_id = ?, audience = ?, sensitive = ?, archived = ? WHERE id = ?')
        .run(c.name, c.color, c.description, c.campus_id, c.audience, c.sensitive, b.archived === undefined ? old.archived : b.archived ? 1 : 0, old.id);
      // A team's calendar keeps seeing its own team; only others take new see-rules here.
      if (!old.team_id) saveRules(old.id, b, req.user);
      resync(old.id);
    });
    audit(db, req, b.archived !== undefined && Boolean(b.archived) !== Boolean(old.archived) ? 'calendar.archive' : 'calendar.update', { id: old.id, name: c.name });
    if (b.see_role !== undefined || b.see_team_ids !== undefined) audit(db, req, 'calendar.rule', { id: old.id });
    res.json(calendarRow(db.prepare('SELECT * FROM calendars WHERE id = ?').get(old.id)));
  });

  return r;
}

const parseDayOr = (text, fallback) => parseDay(isDate(text) ? text : fallback);
