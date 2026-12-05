// The Hub's own events, as the calendar sees them: reading one window of dates (repeats worked out on the way), saving an
// event with its calendars and people, suggestions, cancelling, and keeping the old "published" flags honest. Who may see or
// change what is decided in calendar-access.js; every function here that returns events takes the viewer's `access`.
import { tx } from './db.js';
import { HttpError, bad, forbidden, int, str, required, oneOf, isDateTime, isDate } from './http.js';
import { canCampus } from './auth.js';
import { isAppImage } from '../public/js/app-widgets.js';
import { cleanQuestions, EVENT_TYPES } from './questions.js';
import { expand, parseRule, ruleWords, parseDay, dayText } from './recur.js';
import { msToWall, wallToMs, pad, validZone } from './tz.js';

export const MAX_RANGE_DAYS = 400;
const MAX_OCCURRENCES = 3000;
const WORK_BUDGET = 200_000;
const KINDS = ['event', 'closure', 'away', 'rental'];
export const EVENT = 'SELECT e.*, c.name campus_name, c.short_name campus_short FROM events e LEFT JOIN campuses c ON c.id = e.campus_id';

const hm = (w) => `${pad(w.y, 4)}-${pad(w.mo)}-${pad(w.d)}T${pad(w.h)}:${pad(w.mi)}`;

// ---------------------------------------------------------------- time zones
// A campus's own zone, else the first campus's, else UTC. Never a fixed zone.
export function zoneFor(db, campusId) {
  const own = campusId != null ? db.prepare('SELECT timezone FROM campuses WHERE id = ?').get(campusId)?.timezone : null;
  if (own && validZone(own)) return own;
  const first = db.prepare('SELECT timezone FROM campuses ORDER BY sort, id LIMIT 1').get()?.timezone;
  return first && validZone(first) ? first : 'UTC';
}

// ---------------------------------------------------------------- repeats
// The editor offers a few simple repeats; the server turns them into a small RRULE (recur.js reads it back).
const FREQ = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' };
const DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

export function buildRule(repeat, startsAt) {
  if (!repeat || !repeat.freq) return { rrule: '', until: '' };
  const freq = FREQ[repeat.freq];
  if (!freq) throw bad('Pick how it repeats: daily, weekly, monthly or yearly.');
  const interval = Math.max(1, Math.min(52, Math.trunc(Number(repeat.interval) || 1)));
  const day = startsAt.slice(0, 10);
  const n = parseDay(day);
  const dow = new Date(n * 864e5).getUTCDay();
  const dom = Number(day.slice(8, 10));
  const parts = [`FREQ=${freq}`];
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (freq === 'WEEKLY') {
    const days = [...new Set((Array.isArray(repeat.days) ? repeat.days : [dow]).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))];
    parts.push(`BYDAY=${(days.length ? days : [dow]).sort((a, b) => a - b).map((d) => DOW[d]).join(',')}`);
  } else if (freq === 'MONTHLY') {
    if (repeat.by === 'weekday') parts.push(`BYDAY=${dom > 28 ? -1 : Math.ceil(dom / 7)}${DOW[dow]}`);
    else parts.push(`BYMONTHDAY=${dom}`);
  } else if (freq === 'YEARLY') {
    parts.push(`BYMONTH=${Number(day.slice(5, 7))}`, `BYMONTHDAY=${dom}`);
  }
  let until = '';
  if (repeat.end === 'until') {
    if (!isDate(repeat.until) || repeat.until < day) throw bad('The last date has to be on or after the first one.');
    if (repeat.until > '2100-12-31') throw bad('Pick a last date before 2100.');
    until = repeat.until;
    parts.push(`UNTIL=${until.replaceAll('-', '')}`);
  } else if (repeat.end === 'count') {
    const c = Math.trunc(Number(repeat.count));
    if (!Number.isInteger(c) || c < 1 || c > 500) throw bad('Pick how many times, from 1 to 500.');
    parts.push(`COUNT=${c}`);
  }
  const rrule = parts.join(';');
  if (!parseRule(rrule).ok) throw bad('That repeat isn’t one the calendar can do.');
  return { rrule, until };
}

// The editor's view of a stored rule (only rules this module wrote, or ones in the same subset).
export function repeatOf(rrule) {
  const p = rrule ? parseRule(rrule) : null;
  if (!p?.ok) return null;
  const r = p.rule;
  const out = { freq: r.freq.toLowerCase(), interval: r.interval, end: r.count ? 'count' : r.until ? 'until' : 'never' };
  if (r.freq === 'WEEKLY') out.days = (r.byday || []).map((b) => b.dow);
  if (r.freq === 'MONTHLY') out.by = r.byday ? 'weekday' : 'date';
  if (r.count) out.count = r.count;
  if (r.until) out.until = `${pad(r.until.y, 4)}-${pad(r.until.mo)}-${pad(r.until.d)}`;
  return out;
}

// The same rule but ending the day before `day` (for "this and following": the old series stops, a new one begins).
function endedBefore(rrule, day) {
  const last = dayText(parseDay(day) - 1).replaceAll('-', '');
  return `${rrule.split(';').filter((x) => !x.startsWith('UNTIL=') && !x.startsWith('COUNT=')).join(';')};UNTIL=${last}`;
}

// ---------------------------------------------------------------- legacy flags (rollback safety, F1)
// events.published and events.visibility are what the older code reads. They are set only while the event is live,
// not private, not waiting for a release, and on a public or members calendar, so an older version of the program can never
// show a team-only, private or unreleased event.
export function syncFlags(db, eventId) {
  const e = db.prepare(`SELECT e.status, e.private, e.release_id, e.calendar_id, r.released_at FROM events e LEFT JOIN calendar_releases r ON r.id = e.release_id WHERE e.id = ?`).get(eventId);
  if (!e) return;
  const open = e.status === 'live' && !e.private && (e.release_id == null || e.released_at != null);
  let pub = false;
  let mem = false;
  if (open) {
    const rows = db.prepare(`SELECT c.audience FROM calendars c WHERE c.archived = 0 AND (c.id = ? OR c.id IN (SELECT calendar_id FROM event_calendars WHERE event_id = ?))`).all(e.calendar_id, eventId);
    pub = rows.some((c) => c.audience === 'public');
    mem = rows.some((c) => c.audience === 'members');
  }
  db.prepare('UPDATE events SET published = ?, visibility = ? WHERE id = ?').run(pub || mem ? 1 : 0, pub ? 'public' : 'members', eventId);
}

// ---------------------------------------------------------------- reading a window of dates
const rangeOf = (from, to, zone) => {
  const [fy, fmo, fd] = [Number(from.slice(0, 4)), Number(from.slice(5, 7)), Number(from.slice(8, 10))];
  const toN = parseDay(to) + 1;
  const [ty, tmo, td] = dayText(toN).split('-').map(Number);
  return { fromDay: parseDay(from), toDay: toN, fromMs: wallToMs(fy, fmo, fd, 0, 0, 0, zone), toMs: wallToMs(ty, tmo, td, 0, 0, 0, zone) };
};

// Occurrences of one event row inside the window. Returns the plain shapes the pages use (same as the Google copy's).
function occurrencesOf(e, zone, range, exceptions, budget) {
  const allDay = Boolean(e.all_day);
  const startDay = e.starts_at.slice(0, 10);
  const endDay = (e.ends_at || e.starts_at).slice(0, 10);
  const ev = {
    all_day: allDay, tzid: zone, rrule: e.rrule, exdates: [],
    starts_at: allDay ? startDay : `${e.starts_at.slice(0, 16)}:00`,
    ends_at: allDay ? dayText(parseDay(endDay < startDay ? startDay : endDay) + 1) : e.ends_at ? `${e.ends_at.slice(0, 16)}:00` : null,
  };
  const { occurrences, info } = expand(ev, range, { cap: 1000, budget });
  // A series with no end stops five years after it starts, however far the window reaches.
  const open = e.rrule && !/UNTIL=|COUNT=/.test(e.rrule);
  const limit = open ? dayText(parseDay(startDay) + 5 * 366) : null;
  const out = [];
  for (const o of occurrences) {
    let starts; let ends; let endDate;
    if (allDay) { starts = o.startDay; ends = o.endDay; endDate = dayText(parseDay(o.endDay) - 1); }
    else { starts = hm(msToWall(o.startMs, zone)); ends = hm(msToWall(o.endMs, zone)); endDate = ends.slice(0, 10); }
    const on = starts.slice(0, 10);
    if (limit && on > limit) continue;
    const ex = exceptions.get(e.id)?.get(on);
    if (ex?.skip) continue;
    const occ = { on_date: on, starts_at: starts, ends_at: ends, end_date: endDate, title: e.title, location: e.location, cancelled: e.status === 'cancelled' };
    if (ex) {
      if (ex.cancelled) occ.cancelled = true;
      if (ex.title) occ.title = ex.title;
      if (ex.location != null && ex.location !== '') occ.location = ex.location;
      if (!allDay && ex.starts_at) {
        const len = Math.max(0, Date.parse(`${ends}:00Z`) - Date.parse(`${starts}:00Z`));
        occ.starts_at = ex.starts_at.slice(0, 16);
        occ.ends_at = ex.ends_at ? ex.ends_at.slice(0, 16) : new Date(Date.parse(`${occ.starts_at}:00Z`) + len).toISOString().slice(0, 16);
        occ.end_date = occ.ends_at.slice(0, 10);
      }
    }
    out.push(occ);
  }
  return { occurrences: out, budgetHit: Boolean(info.budgetHit) };
}

// Each row's occurrences in the window, for routes that want the whole event beside the date (the app's /events).
export function expandRows(db, rows, from, to) {
  const exceptions = exceptionMap(db, rows.filter((e) => e.rrule).map((e) => e.id));
  const ranges = new Map();
  const budget = { left: WORK_BUDGET };
  const out = [];
  for (const e of rows) {
    const zone = zoneFor(db, e.campus_id);
    const range = ranges.get(zone) || ranges.set(zone, rangeOf(from, to, zone)).get(zone);
    const { occurrences } = occurrencesOf(e, zone, range, exceptions, budget);
    for (const o of occurrences) { if (out.length < MAX_OCCURRENCES) out.push({ e, o }); }
  }
  return out;
}

function exceptionMap(db, ids) {
  const map = new Map();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    for (const x of db.prepare(`SELECT * FROM event_exceptions WHERE event_id IN (${chunk.map(() => '?').join(',')})`).all(...chunk)) {
      if (!map.has(x.event_id)) map.set(x.event_id, new Map());
      map.get(x.event_id).set(x.on_date, x);
    }
  }
  return map;
}

// The Hub's events in a window (from and to are "YYYY-MM-DD", both included), already filtered to what this viewer may see.
// Private ones the viewer may not open come back as "Busy". Suggestions and declined ones are never on the calendar.
export function hubRows(db, to, from, statuses = "'live', 'cancelled', 'draft'") {
  return db.prepare(`${EVENT} WHERE e.archived = 0 AND e.status IN (${statuses}) AND substr(e.starts_at, 1, 10) <= ?
    AND ((e.rrule = '' AND substr(COALESCE(e.ends_at, e.starts_at), 1, 10) >= ?) OR (e.rrule != '' AND (e.recur_until = '' OR e.recur_until >= ?)))
    ORDER BY e.starts_at LIMIT 6000`).all(to, from, from);
}

export function hubOccurrences(db, access, from, to, { campusId = null, calendarIds = null } = {}) {
  const rows = hubRows(db, to, from);
  const seen = access.filterEvents(rows).filter((e) => (campusId == null || e.campus_id == null || e.campus_id === campusId));
  const exceptions = exceptionMap(db, seen.filter((e) => e.rrule).map((e) => e.id));
  const zones = new Map();
  const ranges = new Map();
  const budget = { left: WORK_BUDGET };
  const out = [];
  let truncated = false;
  const colour = (id) => access.calendar(id)?.color || '';
  for (const e of seen) {
    if (truncated) break;
    const zone = zones.get(e.campus_id) || zones.set(e.campus_id, zoneFor(db, e.campus_id)).get(e.campus_id);
    const range = ranges.get(zone) || ranges.set(zone, rangeOf(from, to, zone)).get(zone);
    const { occurrences, budgetHit } = occurrencesOf(e, zone, range, exceptions, budget);
    if (budgetHit) truncated = true;
    const shown = access.calendarsOf(e).filter((id) => access.seesCalendar(access.calendar(id)) || access.wideEditor);
    if (calendarIds && !shown.some((id) => calendarIds.includes(id))) continue;
    const busy = access.presentation(e) === 'busy';
    for (const o of occurrences) {
      if (out.length >= MAX_OCCURRENCES) { truncated = true; break; }
      const base = {
        id: `h${e.id}:${o.on_date}`, hub: true, event_id: busy ? null : e.id, on_date: o.on_date,
        title: busy ? 'Busy' : o.title, location: busy ? '' : o.location, all_day: Boolean(e.all_day),
        starts_at: o.starts_at, ends_at: o.ends_at, end_date: o.end_date,
        status: e.status, cancelled: o.cancelled, busy, kind: e.kind,
        repeats: Boolean(e.rrule), repeats_words: e.rrule && !busy ? ruleWords(e.rrule) : '',
        campus_id: e.campus_id, campus_name: e.campus_short || e.campus_name || '', calendar_id: e.calendar_id, calendars: shown,
        color: colour(e.calendar_id), signup: busy ? false : Boolean(e.signup), release_id: e.release_id,
        can_edit: !busy && access.canEdit(e), unreleased: access.unreleased(e),
      };
      if (!busy) base.description = str(e.description, 2000);
      out.push(base);
    }
  }
  out.sort((a, b) => a.starts_at.slice(0, 10).localeCompare(b.starts_at.slice(0, 10)) || Number(b.all_day) - Number(a.all_day) || a.starts_at.localeCompare(b.starts_at) || a.title.localeCompare(b.title));
  return { events: out, truncated };
}

// ---------------------------------------------------------------- one event, as the viewer may see it
export function parseEvent(e) {
  return { ...e, all_day: Boolean(e.all_day), published: Boolean(e.published), signup: Boolean(e.signup), questions: JSON.parse(e.questions || '[]') };
}

export function eventDetail(db, access, e, onDate = '') {
  const full = access.presentation(e) === 'full';
  const editor = access.canEdit(e);
  const cal = access.calendarsOf(e).map((id) => access.calendar(id)).filter((c) => c && (access.seesCalendar(c) || access.wideEditor));
  const out = {
    id: e.id, title: e.title, description: e.description, image: e.image, location: e.location, address: e.address,
    campus_id: e.campus_id, campus_name: e.campus_short || e.campus_name || '', all_day: Boolean(e.all_day),
    starts_at: e.starts_at, ends_at: e.ends_at, status: e.status, kind: e.kind, private: e.private, release_id: e.release_id,
    repeats: Boolean(e.rrule), repeats_words: e.rrule ? ruleWords(e.rrule) : '', repeat: repeatOf(e.rrule),
    // Only the calendars this viewer can see (F13), and the teams among them.
    calendars: cal.filter((c) => !c.team_id).map((c) => ({ id: c.id, name: c.name, color: c.color, home: c.id === e.calendar_id })),
    teams: cal.filter((c) => c.team_id).map((c) => ({ id: c.team_id, name: c.name, calendar_id: c.id })),
    signup: Boolean(e.signup), price_cents: e.price_cents, can_edit: editor, on_date: onDate, unreleased: access.unreleased(e),
    release: e.release_id != null && access.planner(e.release_id) ? db.prepare('SELECT id, name, release_at, released_at FROM calendar_releases WHERE id = ?').get(e.release_id) || null : null,
    calendar_id: access.calendar(e.calendar_id) && (access.seesCalendar(access.calendar(e.calendar_id)) || access.wideEditor) ? e.calendar_id : null,
  };
  if (!full) return { id: null, title: 'Busy', starts_at: e.starts_at, ends_at: e.ends_at, all_day: Boolean(e.all_day), busy: true, status: e.status };
  if (onDate && e.rrule) {
    const ex = db.prepare('SELECT * FROM event_exceptions WHERE event_id = ? AND on_date = ?').get(e.id, onDate);
    out.occurrence = ex ? { skip: Boolean(ex.skip), cancelled: Boolean(ex.cancelled), title: ex.title, location: ex.location, starts_at: ex.starts_at, ends_at: ex.ends_at } : null;
  }
  if (editor) {
    // Notes and the sign-up settings are for people who can edit the event (F14).
    out.notes = e.notes;
    out.capacity = e.capacity; out.max_per = e.max_per; out.signup_closes = e.signup_closes; out.questions = JSON.parse(e.questions || '[]');
    out.copy_rule = e.copy_rule;
  }
  if (access.detailAllowed(e) && e.private) {
    out.people = db.prepare(`SELECT p.id, COALESCE(NULLIF(p.nickname, ''), p.first_name) || ' ' || p.last_name name FROM event_people ep JOIN people p ON p.id = ep.person_id WHERE ep.event_id = ? ORDER BY p.last_name LIMIT 50`).all(e.id);
  }
  if (e.status === 'suggested' || e.status === 'declined') {
    out.review_note = e.review_note;
    if (editor) out.suggested_by = db.prepare(`SELECT COALESCE(NULLIF(p.nickname, ''), p.first_name) || ' ' || p.last_name name, u.email FROM users u LEFT JOIN people p ON p.id = u.person_id WHERE u.id = ?`).get(e.suggested_by) || null;
  }
  return out;
}

// ---------------------------------------------------------------- calendars an event is on
// The calendar a team owns, made on first use for a team created after the calendars were first set up.
export function teamCalendar(db, teamId) {
  const have = db.prepare('SELECT id FROM calendars WHERE team_id = ?').get(teamId);
  if (have) return have.id;
  const t = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId);
  if (!t) throw bad('That team wasn’t found.');
  const id = Number(db.prepare("INSERT INTO calendars (name, color, campus_id, team_id, kind, audience, sort) VALUES (?, ?, ?, ?, 'team', 'rules', 100)").run(t.name.slice(0, 60), t.color || '', t.campus_id, t.id).lastInsertRowid);
  db.prepare("INSERT INTO calendar_rules (calendar_id, action, subject, value) VALUES (?, 'see', 'team', ?)").run(id, String(t.id));
  return id;
}

function defaultHome(db, visibility) {
  const audience = visibility === 'members' ? 'members' : 'public';
  const id = db.prepare("SELECT id FROM calendars WHERE archived = 0 AND kind = 'events' AND audience = ? ORDER BY sort, id LIMIT 1").get(audience)?.id;
  return id ?? db.prepare("SELECT id FROM calendars WHERE archived = 0 AND kind = 'events' ORDER BY sort, id LIMIT 1").get()?.id ?? null;
}

// ---------------------------------------------------------------- saving
// Turns what a form sent into columns and links, checking every rule on the way. `old` is the saved event on an edit.
// mode 'edit' (editors and planners) or 'suggest' (everyone else: no private, notes, sign-ups, price).
export function prepare(db, req, access, b, old = null, mode = 'edit', { planner = false } = {}) {
  const user = req.user;
  const suggest = mode === 'suggest';
  const f = {};
  f.title = required(b.title ?? old?.title, 'Title').slice(0, 140);
  f.description = str(b.description ?? old?.description, 8000);
  const image = b.image ?? old?.image ?? '';
  if (image && !isAppImage(image)) throw bad('Pictures are uploaded here in the hub.');
  f.image = image;
  f.location = str(b.location ?? old?.location, 140);
  f.address = str(b.address ?? old?.address, 240);
  f.campus_id = b.campus_id !== undefined ? int(b.campus_id) : old?.campus_id ?? null;
  if (f.campus_id && !db.prepare('SELECT 1 FROM campuses WHERE id = ?').get(f.campus_id)) throw bad('Unknown campus.');
  f.all_day = (b.all_day ?? old?.all_day) ? 1 : 0;
  f.starts_at = b.starts_at ?? old?.starts_at;
  if (!isDateTime(f.starts_at)) throw bad('Pick when the event starts.');
  f.ends_at = (b.ends_at !== undefined ? b.ends_at : old?.ends_at) || null;
  if (f.ends_at && (!isDateTime(f.ends_at) || f.ends_at < f.starts_at)) throw bad('The end has to be after the start.');
  f.kind = oneOf(b.kind ?? old?.kind, KINDS, 'event');

  // Where it may be: suggestions only at campuses the person works at; editors by the editor rules (church-wide needs no campus limit).
  if (suggest ? !canCampus(user, f.campus_id) : !access.campusOk(f.campus_id)) throw new HttpError(403, f.campus_id == null ? 'Church-wide events need an editor who covers every campus.' : 'That campus isn’t one of yours.');

  // Repeat: structured from the form, turned into the small rule here.
  if (b.repeat !== undefined || old == null || b.starts_at !== undefined) {
    const repeat = b.repeat !== undefined ? b.repeat : repeatOf(old?.rrule);
    const built = buildRule(repeat, f.starts_at);
    f.rrule = built.rrule;
    f.recur_until = built.until;
  } else { f.rrule = old.rrule; f.recur_until = old.recur_until; }

  if (suggest) {
    f.private = ''; f.notes = ''; f.signup = 0; f.capacity = null; f.max_per = 10; f.signup_closes = null; f.price_cents = 0; f.questions = '[]';
  } else {
    // A planner of a batch who is not a Calendar editor can't change private, notes, sign-ups or price (they keep what they were).
    const bb = planner ? {} : b;
    f.private = oneOf(bb.private ?? old?.private, ['', 'busy', 'hidden'], '');
    f.notes = str(bb.notes ?? old?.notes, 2000);
    f.signup = (bb.signup ?? old?.signup) ? 1 : 0;
    const cap = bb.capacity !== undefined ? int(bb.capacity, 'Spots') : old?.capacity ?? null;
    if (cap !== null && cap < 1) throw bad('Spots must be at least 1, or blank for no limit.');
    f.capacity = cap;
    f.max_per = Math.min(50, Math.max(1, int(bb.max_per ?? old?.max_per ?? 10, 'People per sign-up') || 1));
    f.signup_closes = (bb.signup_closes !== undefined ? bb.signup_closes : old?.signup_closes) || null;
    if (f.signup_closes && !isDateTime(f.signup_closes)) throw bad('Pick when sign-ups close.');
    const price = bb.price !== undefined ? Math.round(Number(String(bb.price || 0).replace(/[$,\s]/g, '')) * 100) : old?.price_cents ?? 0;
    if (!Number.isFinite(price) || price < 0 || price > 1_000_000) throw bad('Check the price.');
    if (price && price < 100) throw bad('Paid events cost at least $1.');
    f.price_cents = price;
    f.questions = JSON.stringify(cleanQuestions(bb.questions ?? (old?.questions ? JSON.parse(old.questions) : []), EVENT_TYPES));
    if (f.signup && f.rrule) throw bad('Sign-ups are for single events. Turn off repeating, or make each date its own event.');
    if (f.signup && f.private) throw bad('A private event can’t take sign-ups.');
  }

  // Status: editors choose live or draft (a suggestion stays "suggested" until someone approves it).
  if (suggest) f.status = 'suggested';
  else if (old?.status === 'suggested' || old?.status === 'declined') f.status = old.status;
  else if (old?.status === 'cancelled' && b.status === undefined && b.published === undefined) f.status = 'cancelled';
  else {
    const want = b.status !== undefined ? b.status : b.published !== undefined ? (b.published ? 'live' : 'draft') : old?.status ?? 'draft';
    f.status = oneOf(want, ['live', 'draft'], 'draft');
  }

  // Calendars. A suggestion may only hint at a calendar the person can already see. Editors pick calendars they may add to
  // (ones the event is already on stay as they are).
  const have = new Set(old ? access.calendarsOf({ ...old, also_calendar_ids: undefined }) : []);
  let home = b.calendar_id !== undefined ? int(b.calendar_id) : old?.calendar_id ?? null;
  const also = new Set((Array.isArray(b.also_calendar_ids) ? b.also_calendar_ids : old ? db.prepare('SELECT calendar_id FROM event_calendars WHERE event_id = ?').all(old.id).map((r) => r.calendar_id).filter((id) => !db.prepare('SELECT 1 FROM calendars WHERE id = ? AND team_id IS NOT NULL').get(id)) : []).map(Number).filter(Number.isInteger));
  const teamIds = Array.isArray(b.team_ids) ? b.team_ids.map(Number).filter(Number.isInteger)
    : old ? db.prepare('SELECT c.team_id FROM event_calendars ec JOIN calendars c ON c.id = ec.calendar_id WHERE ec.event_id = ? AND c.team_id IS NOT NULL').all(old.id).map((r) => r.team_id) : [];
  if (suggest) {
    if (home != null && !access.seesCalendar(access.calendar(home))) home = null;
    also.clear();
  } else {
    if (home == null) home = defaultHome(db, b.visibility ?? old?.visibility);
    if (home == null) throw bad('Pick a calendar for this event.');
    for (const t of new Set(teamIds)) also.add(teamCalendar(db, t));
    for (const id of [home, ...also]) {
      if (!access.calendar(id)) throw bad('That calendar wasn’t found.');
      // A planner of an unreleased batch (not an editor) may use any calendar they can see; editors, any they may add to.
      if (!have.has(id) && !(planner ? access.seesCalendar(access.calendar(id)) : access.addableCalendar(access.calendar(id)))) throw forbidden();
    }
    also.delete(home);
  }
  f.calendar_id = home;
  // The release batch: planners put an event in a batch that hasn't gone out; taking it out (live early) is for editors.
  let releaseId = suggest ? old?.release_id ?? null : b.release_id !== undefined ? int(b.release_id) : old?.release_id ?? null;
  if (releaseId !== (old?.release_id ?? null)) {
    if (releaseId != null) {
      const rel = db.prepare('SELECT id, released_at FROM calendar_releases WHERE id = ?').get(releaseId);
      if (!rel || rel.released_at) throw bad('That release has already gone out, or wasn’t found. Add the event to the calendar directly.');
      if (!access.planner(releaseId)) throw new HttpError(404, 'That release wasn’t found.');
    }
    if (old?.release_id != null && access.unreleased(old) && releaseId == null && !access.editor) throw new HttpError(403, 'Only calendar editors can make an event live before its release.');
  }
  f.release_id = releaseId;
  const people = suggest || !f.private ? [] : [...new Set((Array.isArray(b.people) ? b.people : old ? db.prepare('SELECT person_id FROM event_people WHERE event_id = ?').all(old.id).map((r) => r.person_id) : []).map(Number).filter(Number.isInteger))].slice(0, 50);
  for (const pid of people) if (!db.prepare('SELECT 1 FROM people WHERE id = ?').get(pid)) throw bad('One of the people named wasn’t found.');
  return { fields: f, also: [...also], people };
}

function writeLinks(db, id, also, people) {
  db.prepare('DELETE FROM event_calendars WHERE event_id = ?').run(id);
  for (const c of also) db.prepare('INSERT OR IGNORE INTO event_calendars (event_id, calendar_id) VALUES (?, ?)').run(id, c);
  db.prepare('DELETE FROM event_people WHERE event_id = ?').run(id);
  for (const p of people) db.prepare('INSERT OR IGNORE INTO event_people (event_id, person_id) VALUES (?, ?)').run(id, p);
}

// Insert without a transaction of its own (for callers already inside one).
function insertRaw(db, req, prepared, extra = {}) {
  const f = { ...prepared.fields, ...extra };
  const keys = Object.keys(f);
  const id = Number(db.prepare(`INSERT INTO events (${keys.join(', ')}, created_by, updated_at) VALUES (${keys.map(() => '?').join(', ')}, ?, datetime('now'))`).run(...Object.values(f), req.user.id).lastInsertRowid);
  writeLinks(db, id, prepared.also, prepared.people);
  syncFlags(db, id);
  return id;
}
export const insertEvent = (db, req, prepared, extra = {}) => tx(db, () => insertRaw(db, req, prepared, extra));

// Saves an edit. scope: 'all' (default), 'this' (one date of a repeating event) or 'following' (this date and the rest).
// Returns the id of the event now holding the changed dates.
export function updateEvent(db, req, access, old, b, { scope = 'all', onDate = '' } = {}) {
  const repeating = Boolean(old.rrule);
  if (scope !== 'all' && !repeating) scope = 'all';
  if (scope !== 'all' && !(isDate(onDate))) throw bad('Say which date you mean.');
  if (scope === 'following' && onDate <= old.starts_at.slice(0, 10)) scope = 'all';
  if (scope === 'this') {
    // One date only: its own title, place and time. Nothing else about a series changes for one date.
    const day = onDate;
    const ex = { title: str(b.title, 140) || null, location: b.location !== undefined ? str(b.location, 140) : null, starts_at: null, ends_at: null };
    if (b.starts_at && !old.all_day) {
      if (!isDateTime(b.starts_at)) throw bad('Pick when it starts.');
      if (b.ends_at && (!isDateTime(b.ends_at) || b.ends_at < b.starts_at)) throw bad('The end has to be after the start.');
      ex.starts_at = b.starts_at; ex.ends_at = b.ends_at || null;
    }
    db.prepare(`INSERT INTO event_exceptions (event_id, on_date, skip, cancelled, starts_at, ends_at, title, location) VALUES (?, ?, 0, 0, ?, ?, ?, ?)
      ON CONFLICT(event_id, on_date) DO UPDATE SET skip = 0, starts_at = excluded.starts_at, ends_at = excluded.ends_at, title = excluded.title, location = excluded.location`)
      .run(old.id, day, ex.starts_at, ex.ends_at, ex.title, ex.location);
    db.prepare("UPDATE events SET seq = seq + 1, updated_at = datetime('now') WHERE id = ?").run(old.id);
    return old.id;
  }
  const planner = !access.editor && access.unreleased(old) && access.canEdit(old);
  const prepared = prepare(db, req, access, b, old, access.editor || planner ? 'edit' : 'suggest', { planner });
  if (scope === 'following') {
    if (/COUNT=/.test(old.rrule)) throw bad('This repeat ends after a number of times, so change all of them, or only this one.');
    const f = prepared.fields;
    return tx(db, () => {
      db.prepare("UPDATE events SET rrule = ?, recur_until = ?, seq = seq + 1, updated_at = datetime('now') WHERE id = ?").run(endedBefore(old.rrule, onDate), dayText(parseDay(onDate) - 1), old.id);
      // The new series starts on this date, at the time the form gives for it.
      const startsAt = `${onDate}T${f.starts_at.slice(11)}`;
      const endsAt = f.ends_at ? `${dayText(parseDay(onDate) + (parseDay(f.ends_at.slice(0, 10)) - parseDay(f.starts_at.slice(0, 10))))}T${f.ends_at.slice(11)}` : null;
      const built = b.repeat !== undefined ? buildRule(b.repeat, startsAt) : { rrule: old.rrule, until: old.recur_until };
      const id = insertRaw(db, req, { ...prepared, fields: { ...f, starts_at: startsAt, ends_at: endsAt, rrule: built.rrule, recur_until: built.until } }, { series_of: old.id });
      db.prepare('UPDATE event_exceptions SET event_id = ? WHERE event_id = ? AND on_date >= ?').run(id, old.id, onDate);
      syncFlags(db, old.id);
      return id;
    });
  }
  tx(db, () => {
    const keys = Object.keys(prepared.fields);
    db.prepare(`UPDATE events SET ${keys.map((k) => `${k} = ?`).join(', ')}, seq = seq + 1, updated_at = datetime('now') WHERE id = ?`).run(...Object.values(prepared.fields), old.id);
    writeLinks(db, old.id, prepared.also, prepared.people);
    syncFlags(db, old.id);
  });
  return old.id;
}

// Cancelling is never a quiet delete: the event stays, struck through. One date of a repeating event, or the whole thing.
export function cancelEvent(db, old, { scope = 'all', onDate = '' } = {}) {
  if (old.rrule && scope === 'this') {
    if (!isDate(onDate)) throw bad('Say which date you mean.');
    db.prepare(`INSERT INTO event_exceptions (event_id, on_date, skip, cancelled) VALUES (?, ?, 0, 1) ON CONFLICT(event_id, on_date) DO UPDATE SET skip = 0, cancelled = 1`).run(old.id, onDate);
  } else {
    db.prepare("UPDATE events SET status = 'cancelled' WHERE id = ?").run(old.id);
  }
  db.prepare("UPDATE events SET seq = seq + 1, updated_at = datetime('now') WHERE id = ?").run(old.id);
  syncFlags(db, old.id);
}

// Events with paid sign-ups are hidden instead of deleted, so the payments stay on record.
export function deleteEvent(db, e) {
  if (db.prepare('SELECT 1 FROM event_signups WHERE event_id = ? AND amount_cents > 0 LIMIT 1').get(e.id)) db.prepare("UPDATE events SET archived = 1, published = 0, status = 'draft' WHERE id = ?").run(e.id);
  else db.prepare('DELETE FROM events WHERE id = ?').run(e.id);
}

// "Duplicate": a draft copy with a new id. Never copies sign-ups, payments or import ids (F15). The copy stays in the same release batch (and so stays hidden until it goes out), never live early.
export function duplicateEvent(db, req, e) {
  const copy = {
    title: `${e.title} (copy)`.slice(0, 140), description: e.description, image: e.image, location: e.location, address: e.address, campus_id: e.campus_id,
    starts_at: e.starts_at, ends_at: e.ends_at, all_day: e.all_day, calendar_id: e.calendar_id, status: 'draft', private: e.private, kind: e.kind,
    rrule: e.rrule, recur_until: e.recur_until, copy_rule: e.copy_rule, easter_offset: e.easter_offset, notes: e.notes, source: 'hub', release_id: e.release_id,
  };
  const also = db.prepare('SELECT calendar_id FROM event_calendars WHERE event_id = ?').all(e.id).map((r) => r.calendar_id);
  const people = db.prepare('SELECT person_id FROM event_people WHERE event_id = ?').all(e.id).map((r) => r.person_id);
  return insertEvent(db, req, { fields: copy, also, people });
}
