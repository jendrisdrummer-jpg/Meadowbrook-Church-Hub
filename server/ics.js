// Reading an iCalendar (.ics) file, such as Google Calendar's export or its secret iCal address, by hand: no
// dependency, no regular expression that can backtrack badly (lines are walked with indexOf and loops).
//
// What comes out is plain, bounded text, ready to store: titles on one line, descriptions as plain text, times kept
// in the event's own zone. The reader keeps only the properties it needs (UID, RECURRENCE-ID, SUMMARY, DTSTART, DTEND,
// DURATION, LOCATION, DESCRIPTION, RRULE, EXDATE, STATUS, CLASS). It never keeps ATTENDEE, ORGANIZER, ATTACH,
// X-ALT-DESC or any other X- property (names and email addresses of people, links to files), and an event marked
// PRIVATE or CONFIDENTIAL is reduced to "Busy" with no place or description at all.
//
// One event it can't read (an unknown time zone, a date nobody could mean) is skipped and counted under a short code;
// the rest still load. A file that isn't a calendar, or is over the limits below, is refused as a whole.
import { parseIcsDateTime } from './recur.js';
import { validZone, wallToMs, msToWall, instantText, pad } from './tz.js';

export const ICS_LIMITS = {
  maxChars: 6_000_000, // the fetch stops at 5 MB; this is a second wall
  maxEvents: 5000,
  maxProps: 200, // lines inside one event
  maxLine: 8192, // characters in one property once unfolded
  maxFolded: 75, // physical lines folded into one property
  maxTitle: 200,
  maxLocation: 300,
  maxDescription: 2000,
  maxUid: 255,
  maxExdates: 500,
  maxNesting: 8,
  minYear: 1970,
  maxYear: 2100,
};

export class IcsError extends Error {
  constructor(code) { super(code); this.code = code; }
}

// Only these event properties are read; everything else is counted and dropped.
const KEEP = new Set(['UID', 'RECURRENCE-ID', 'SUMMARY', 'DTSTART', 'DTEND', 'DURATION', 'LOCATION', 'DESCRIPTION', 'RRULE', 'EXDATE', 'STATUS', 'CLASS']);
// Structural properties: if one is too long to trust, the event is skipped; a long title or description is cut instead.
const TEXTY = new Set(['SUMMARY', 'DESCRIPTION', 'LOCATION']);

// ---------------------------------------------------------------- lines
// "Unfolding": a line that starts with a space or tab continues the one before it.
function logicalLines(text) {
  const out = [];
  let cur = null;
  let folds = 0;
  const push = () => { if (cur) out.push(cur); };
  let pos = 0;
  while (pos <= text.length) {
    // The next line break (CRLF, LF or a lone CR).
    let end = pos;
    while (end < text.length && text.charCodeAt(end) !== 10 && text.charCodeAt(end) !== 13) end++;
    const line = text.slice(pos, end);
    pos = end + (text.charCodeAt(end) === 13 && text.charCodeAt(end + 1) === 10 ? 2 : 1);
    if (line.length && (line[0] === ' ' || line[0] === '\t') && cur) {
      folds++;
      if (folds >= ICS_LIMITS.maxFolded) cur.tooLong = true;
      if (!cur.tooLong && cur.text.length + line.length - 1 <= ICS_LIMITS.maxLine) cur.text += line.slice(1);
      else cur.tooLong = true;
    } else if (line.length) {
      push();
      cur = { text: line.length > ICS_LIMITS.maxLine ? line.slice(0, ICS_LIMITS.maxLine) : line, tooLong: line.length > ICS_LIMITS.maxLine };
      folds = 0;
    }
  }
  push();
  return out;
}

// Just the property name at the start of a line ("DTSTART" from "DTSTART;TZID=...:..."), upper-cased.
function propName(text) {
  let end = 0;
  while (end < text.length && end < 41 && text[end] !== ';' && text[end] !== ':') end++;
  return text.slice(0, end).toUpperCase();
}

// "NAME;PARAM=a;PARAM2=\"b;c\":value" -> { name, params: {PARAM: 'a'}, value }, or null for a line that isn't one.
function parseLine(text) {
  let i = 0;
  let inQuote = false;
  let colon = -1;
  for (; i < text.length; i++) {
    const c = text[i];
    if (c === '"') inQuote = !inQuote;
    else if (c === ':' && !inQuote) { colon = i; break; }
  }
  if (colon < 1) return null;
  const head = text.slice(0, colon);
  const value = text.slice(colon + 1);
  // Split the head on semicolons that are outside quotes.
  const parts = [];
  let start = 0;
  inQuote = false;
  for (let j = 0; j < head.length; j++) {
    if (head[j] === '"') inQuote = !inQuote;
    else if (head[j] === ';' && !inQuote) { parts.push(head.slice(start, j)); start = j + 1; }
  }
  parts.push(head.slice(start));
  const name = parts[0].toUpperCase();
  if (name.length > 40) return null;
  const params = {};
  for (const p of parts.slice(1, 12)) {
    const eq = p.indexOf('=');
    if (eq < 1) continue;
    let v = p.slice(eq + 1);
    if (v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"') v = v.slice(1, -1);
    params[p.slice(0, eq).toUpperCase()] = v.slice(0, 80);
  }
  return { name, params, value };
}

// ---------------------------------------------------------------- text
function unescapeText(v) {
  let out = '';
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if (c === '\\' && i + 1 < v.length) {
      const n = v[++i];
      out += n === 'n' || n === 'N' ? '\n' : n;
    } else out += c;
  }
  return out;
}

// Characters that can hide or reorder text: bidi controls, zero-width marks, the byte-order mark, line and paragraph
// separators (U+2028/2029 act as line breaks in some places).
const hidden = (code) => (code >= 0x200b && code <= 0x200f) || (code >= 0x202a && code <= 0x202e) || (code >= 0x2060 && code <= 0x2064)
  || (code >= 0x2066 && code <= 0x2069) || code === 0xfeff || code === 0x2028 || code === 0x2029 || code === 0x00ad;

// One line of plain text: every control character and line break becomes a space, hidden characters go.
export function cleanLine(raw, max) {
  let out = '';
  let lastSpace = true;
  for (const ch of unescapeText(raw)) {
    const code = ch.codePointAt(0);
    if (hidden(code)) continue;
    const space = code < 32 || code === 127 || (code >= 0x80 && code < 0xa0) || ch === ' ';
    if (space) { if (!lastSpace) out += ' '; lastSpace = true; } else { out += ch; lastSpace = false; }
    if (out.length >= max + 1) break;
  }
  return out.trim().slice(0, max);
}

// Several lines of plain text (a description): line breaks kept, other controls and hidden characters removed.
export function cleanBlock(raw, max) {
  let out = '';
  let prev = '';
  for (const ch of unescapeText(raw.length > max * 4 ? raw.slice(0, max * 4) : raw)) {
    const code = ch.codePointAt(0);
    if (hidden(code)) continue;
    let c = ch;
    if (code === 13) c = '\n';
    else if (code === 9) c = ' ';
    else if ((code < 32 && code !== 10) || code === 127 || (code >= 0x80 && code < 0xa0)) continue;
    if (c === '\n' && prev === '\n' && out.endsWith('\n\n')) continue; // at most one blank line in a row
    out += c;
    prev = c;
    if (out.length >= max + 40) break;
  }
  return out.trim().slice(0, max);
}

const cleanUid = (v) => {
  let out = '';
  for (const ch of v) { const c = ch.codePointAt(0); if (c > 31 && c !== 127 && !hidden(c)) out += ch; if (out.length >= ICS_LIMITS.maxUid) break; }
  return out.trim();
};

// ---------------------------------------------------------------- dates
// A DTSTART-like property -> { dateOnly, y, mo, d, h, mi, s, zone, floating } (zone '' = floating), or throws a code.
function readStamp(p, eventZone) {
  const v = p.value.trim();
  const dateOnly = String(p.params.VALUE || '').toUpperCase() === 'DATE' || v.length === 8;
  const t = parseIcsDateTime(v);
  if (!t) throw new IcsError('bad_date');
  if (t.y < ICS_LIMITS.minYear || t.y > ICS_LIMITS.maxYear) throw new IcsError('date_out_of_range');
  if (dateOnly) return { dateOnly: true, ...t, zone: '' };
  let zone;
  if (t.z) zone = 'UTC';
  else if (p.params.TZID !== undefined) {
    if (!validZone(p.params.TZID)) throw new IcsError('unknown_timezone');
    zone = p.params.TZID;
  } else zone = eventZone; // floating: the event's own zone
  return { ...t, dateOnly: false, zone };
}
const stampMs = (st, zone) => wallToMs(st.y, st.mo, st.d, st.h, st.mi, st.s, zone || st.zone);
const dayText = (st) => `${pad(st.y, 4)}-${pad(st.mo)}-${pad(st.d)}`;
const wallText = (w) => `${pad(w.y, 4)}-${pad(w.mo)}-${pad(w.d)}T${pad(w.h)}:${pad(w.mi)}:${pad(w.s)}`;

// "PT1H30M", "P1D", "P2W" -> milliseconds (0 to a year), or null.
function durationMs(v) {
  let i = 0;
  let sign = 1;
  if (v[i] === '-') { sign = -1; i++; } else if (v[i] === '+') i++;
  if (v[i] !== 'P') return null;
  i++;
  let total = 0;
  let inTime = false;
  let num = '';
  let any = false;
  for (; i < v.length; i++) {
    const c = v[i];
    if (c >= '0' && c <= '9') { num += c; if (num.length > 4) return null; continue; }
    if (c === 'T' && !inTime && num === '') { inTime = true; continue; }
    if (num === '') return null;
    const n = Number(num);
    num = '';
    any = true;
    if (!inTime && c === 'W') total += n * 7 * 864e5;
    else if (!inTime && c === 'D') total += n * 864e5;
    else if (inTime && c === 'H') total += n * 3600e3;
    else if (inTime && c === 'M') total += n * 60e3;
    else if (inTime && c === 'S') total += n * 1e3;
    else return null;
  }
  if (num !== '' || !any) return null;
  total *= sign;
  return Math.abs(total) <= 366 * 864e5 ? total : null;
}

// ---------------------------------------------------------------- events
function buildEvent(props, exdateProps, calZone) {
  const get = (n) => props.get(n);
  const start = get('DTSTART');
  if (!start) throw new IcsError('no_start');
  // Floating times (no zone) take the calendar's own zone, else UTC.
  const floatZone = calZone || 'UTC';
  const st = readStamp(start, floatZone);
  const allDay = st.dateOnly;
  const ev = { uid: '', recurrence_id: '', title: '', starts_at: '', ends_at: '', all_day: allDay ? 1 : 0, tzid: allDay ? '' : st.zone, location: '', description: '', rrule: '', exdates: [], status: 'CONFIRMED', private: 0 };

  if (allDay) {
    ev.starts_at = dayText(st);
    const startDay = Date.UTC(st.y, st.mo - 1, st.d);
    let endDay = startDay + 864e5;
    const end = get('DTEND');
    if (end) {
      const en = readStamp(end, floatZone);
      const e = Date.UTC(en.y, en.mo - 1, en.d);
      if (e > startDay) endDay = e;
    } else if (get('DURATION')) {
      const d = durationMs(get('DURATION').value.trim());
      if (d && d >= 864e5) endDay = startDay + Math.round(d / 864e5) * 864e5;
    }
    endDay = Math.min(endDay, startDay + 366 * 864e5);
    ev.ends_at = new Date(endDay).toISOString().slice(0, 10);
  } else {
    ev.starts_at = wallText(st);
    const startMs = stampMs(st);
    let endMs = startMs;
    const end = get('DTEND');
    if (end) {
      const en = readStamp(end, st.zone);
      if (!en.dateOnly) { const m = stampMs(en); if (m > startMs) endMs = m; }
    } else if (get('DURATION')) {
      const d = durationMs(get('DURATION').value.trim());
      if (d && d > 0) endMs = startMs + d;
    }
    ev.ends_at = wallText(msToWall(endMs, st.zone));
  }

  const keyOf = (stamp) => (allDay || stamp.dateOnly ? dayText(stamp) : instantText(stampMs(stamp)));
  const rid = get('RECURRENCE-ID');
  if (rid) ev.recurrence_id = keyOf(readStamp(rid, allDay ? floatZone : st.zone));
  for (const p of exdateProps) {
    for (const piece of p.value.split(',')) {
      if (ev.exdates.length >= ICS_LIMITS.maxExdates) break;
      const t = piece.trim();
      if (!t) continue;
      ev.exdates.push(keyOf(readStamp({ ...p, value: t }, allDay ? floatZone : st.zone)));
    }
  }

  const klass = (get('CLASS')?.value || '').trim().toUpperCase();
  ev.private = klass === 'PRIVATE' || klass === 'CONFIDENTIAL' ? 1 : 0;
  const status = (get('STATUS')?.value || '').trim().toUpperCase();
  ev.status = ['CONFIRMED', 'TENTATIVE', 'CANCELLED'].includes(status) ? status : 'CONFIRMED';
  ev.uid = cleanUid(get('UID')?.value || '');
  if (ev.private) {
    ev.title = 'Busy'; // a private event never keeps its details
  } else {
    ev.title = cleanLine(get('SUMMARY')?.value || '', ICS_LIMITS.maxTitle) || '(No title)';
    ev.location = cleanLine(get('LOCATION')?.value || '', ICS_LIMITS.maxLocation);
    ev.description = cleanBlock(get('DESCRIPTION')?.value || '', ICS_LIMITS.maxDescription);
  }
  const rr = (get('RRULE')?.value || '').trim();
  if (rr) {
    let safe = rr.length <= 500;
    for (let i = 0; safe && i < rr.length; i++) { const c = rr[i]; if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || '=;,+-'.includes(c))) safe = false; }
    ev.rrule = safe ? rr : 'X=UNREADABLE'; // stored as something parseRule refuses: the page shows "Repeats: see Google"
  }
  return ev;
}

// Returns { events, zone, skipped: { code: count } }, or throws IcsError('parse_failed' | 'too_big' | 'too_many_events').
export function readCalendar(text) {
  if (typeof text !== 'string') throw new IcsError('parse_failed');
  if (text.length > ICS_LIMITS.maxChars) throw new IcsError('too_big');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = logicalLines(text);

  let sawCalendar = false;
  let calZone = '';
  const raw = []; // events as collected properties, built once the calendar's own zone is known
  const skipped = {};
  const skip = (code) => { skipped[code] = (skipped[code] || 0) + 1; };
  const stack = [];
  let cur = null; // { props: Map, exdates: [], count, bad }

  for (const ln of lines) {
    const p = parseLine(ln.text);
    if (!p) {
      // A line cut at the length limit may have lost its colon; if it was a property we rely on, the event can't be trusted.
      if (ln.tooLong && cur && stack.length === 2 && stack[1] === 'VEVENT') {
        const n = propName(ln.text);
        if (KEEP.has(n) && !TEXTY.has(n)) cur.bad = cur.bad || 'line_too_long';
      }
      continue;
    }
    if (p.name === 'BEGIN') {
      const what = p.value.trim().toUpperCase();
      if (stack.length >= ICS_LIMITS.maxNesting) throw new IcsError('parse_failed');
      if (what === 'VCALENDAR' && stack.length === 0) sawCalendar = true;
      stack.push(what);
      if (what === 'VEVENT' && stack.length === 2 && stack[0] === 'VCALENDAR') {
        if (raw.length >= ICS_LIMITS.maxEvents) throw new IcsError('too_many_events');
        cur = { props: new Map(), exdates: [], count: 0, bad: null };
      }
      continue;
    }
    if (p.name === 'END') {
      const what = p.value.trim().toUpperCase();
      if (what === 'VEVENT' && cur && stack.length === 2 && stack[1] === 'VEVENT') { raw.push(cur); cur = null; }
      if (stack[stack.length - 1] === what) stack.pop();
      continue;
    }
    if (!sawCalendar) continue;
    if (stack.length === 1 && stack[0] === 'VCALENDAR') {
      if (p.name === 'X-WR-TIMEZONE' && !calZone) { const z = p.value.trim(); if (validZone(z)) calZone = z; }
      continue;
    }
    if (!cur || stack.length !== 2 || stack[1] !== 'VEVENT') continue; // alarms, time zone definitions, other components
    cur.count++;
    if (cur.count > ICS_LIMITS.maxProps) { cur.bad = cur.bad || 'too_many_properties'; continue; }
    if (!KEEP.has(p.name)) continue; // ATTENDEE, ORGANIZER, ATTACH, X-ALT-DESC, X-anything: dropped here
    if (ln.tooLong && !TEXTY.has(p.name)) { cur.bad = cur.bad || 'line_too_long'; continue; }
    if (p.name === 'EXDATE') { if (cur.exdates.length < 50) cur.exdates.push(p); continue; }
    if (!cur.props.has(p.name)) cur.props.set(p.name, p);
  }
  if (!sawCalendar) throw new IcsError('parse_failed');

  const events = [];
  for (const r of raw) {
    if (r.bad) { skip(r.bad); continue; }
    try { events.push(buildEvent(r.props, r.exdates, calZone)); } catch (e) {
      if (e instanceof IcsError) skip(e.code); else skip('unreadable');
    }
  }
  // A changed copy of one date of a private series is private too, even when Google didn't repeat the CLASS on it.
  const privateSeries = new Set(events.filter((e) => e.private && !e.recurrence_id && e.uid).map((e) => e.uid));
  for (const e of events) {
    if (e.recurrence_id && !e.private && privateSeries.has(e.uid)) Object.assign(e, { private: 1, title: 'Busy', location: '', description: '' });
  }
  return { events, zone: calZone, skipped };
}
