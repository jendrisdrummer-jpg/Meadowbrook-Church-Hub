// Repeating events, hand-written (no dependency). It reads a small, safe subset of iCalendar RRULE and works out the
// dates inside a window, on demand, so nothing is stored per occurrence. Pure: dates and the zone come in, dates go out.
//
// Supported: FREQ=DAILY|WEEKLY|MONTHLY|YEARLY, INTERVAL, COUNT or UNTIL, BYDAY (plain weekdays; ordinals like 2TU and
// -1SU for monthly and yearly), BYMONTHDAY, BYMONTH, BYSETPOS (with BYDAY), WKST. Anything else (BYWEEKNO, BYYEARDAY,
// hourly rules, RDATE) comes back as { ok: false }, and the page shows the first date with "Repeats: see Google".
// Every number has a bound and every loop has a ceiling, so a hostile or odd rule can't hang the server.
import { wallToMs, instantText, pad } from './tz.js';

export const LIMITS = {
  maxRuleLength: 500,
  maxParts: 40,
  maxInterval: 366,
  maxCount: 3660,
  maxYear: 2100, // UNTIL and the last date ever produced
  maxPeriods: 20000, // loop ceiling for one series in one request
};

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const FREQS = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
const KNOWN = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS', 'WKST']);

const no = (reason) => ({ ok: false, reason });
const isInt = (s, lo, hi) => {
  if (s.length === 0 || s.length > 6) return null;
  let i = 0;
  if (s[0] === '+' || s[0] === '-') i = 1;
  if (i === s.length) return null;
  for (let j = i; j < s.length; j++) if (s[j] < '0' || s[j] > '9') return null;
  const n = Number(s);
  return n >= lo && n <= hi ? n : null;
};
const intList = (v, lo, hi, max) => {
  const parts = v.split(',');
  if (parts.length > max) return null;
  const out = [];
  for (const p of parts) {
    const n = isInt(p, lo, hi);
    if (n === null || n === 0) return null;
    out.push(n);
  }
  return out;
};

// "20271231", "20271231T235959" or "20271231T235959Z" -> { y, mo, d, h, mi, s, z }, or null.
export function parseIcsDateTime(v) {
  if (typeof v !== 'string' || (v.length !== 8 && v.length !== 15 && v.length !== 16)) return null;
  const digits = (a, b) => { for (let i = a; i < b; i++) if (v[i] < '0' || v[i] > '9') return false; return true; };
  if (!digits(0, 8)) return null;
  const out = { y: Number(v.slice(0, 4)), mo: Number(v.slice(4, 6)), d: Number(v.slice(6, 8)), h: 0, mi: 0, s: 0, z: false, dateOnly: v.length === 8 };
  if (v.length > 8) {
    if (v[8] !== 'T' || !digits(9, 15)) return null;
    out.h = Number(v.slice(9, 11)); out.mi = Number(v.slice(11, 13)); out.s = Number(v.slice(13, 15));
    if (v.length === 16) { if (v[15] !== 'Z') return null; out.z = true; }
  }
  if (out.mo < 1 || out.mo > 12 || out.d < 1 || out.h > 23 || out.mi > 59 || out.s > 60) return null;
  if (out.d > new Date(Date.UTC(out.y, out.mo, 0)).getUTCDate()) return null;
  if (out.s === 60) out.s = 59;
  return out;
}

export function parseRule(text) {
  if (typeof text !== 'string' || !text.trim()) return no('empty');
  if (text.length > LIMITS.maxRuleLength) return no('too_long');
  const parts = text.trim().split(';');
  if (parts.length > LIMITS.maxParts) return no('too_many_parts');
  const raw = {};
  for (const part of parts) {
    const i = part.indexOf('=');
    if (i < 1) return no('malformed');
    const name = part.slice(0, i).toUpperCase();
    if (!KNOWN.has(name)) return no(`unsupported_${name.slice(0, 20).replace(/[^A-Z]/g, '')}`);
    if (Object.hasOwn(raw, name)) return no('duplicate');
    raw[name] = part.slice(i + 1).toUpperCase();
  }
  if (!FREQS.includes(raw.FREQ)) return no('unsupported_freq');
  const rule = { freq: raw.FREQ, interval: 1, count: null, until: null, byday: null, bymonthday: null, bymonth: null, bysetpos: null, wkst: 1 };
  if (raw.INTERVAL !== undefined) {
    rule.interval = isInt(raw.INTERVAL, 1, LIMITS.maxInterval);
    if (rule.interval === null || raw.INTERVAL[0] === '-' || raw.INTERVAL[0] === '+') return no('bad_interval');
  }
  if (raw.COUNT !== undefined) {
    rule.count = isInt(raw.COUNT, 1, LIMITS.maxCount);
    if (rule.count === null || raw.COUNT[0] === '-' || raw.COUNT[0] === '+') return no('bad_count');
  }
  if (raw.UNTIL !== undefined) {
    if (rule.count !== null) return no('count_and_until');
    const u = parseIcsDateTime(raw.UNTIL);
    if (!u) return no('bad_until');
    // Past 2100 is the same as "no end" for us: clamp rather than refuse.
    rule.until = u.y > LIMITS.maxYear ? { y: LIMITS.maxYear, mo: 12, d: 31, h: 23, mi: 59, s: 59, z: true, dateOnly: false } : u;
  }
  if (raw.WKST !== undefined) {
    const w = DAY_CODES.indexOf(raw.WKST);
    if (w < 0) return no('bad_wkst');
    rule.wkst = w;
  }
  if (raw.BYDAY !== undefined) {
    const items = raw.BYDAY.split(',');
    if (items.length > 50) return no('bad_byday');
    rule.byday = [];
    for (const it of items) {
      if (it.length < 2) return no('bad_byday');
      const dow = DAY_CODES.indexOf(it.slice(-2));
      if (dow < 0) return no('bad_byday');
      const ordText = it.slice(0, -2);
      const ord = ordText === '' ? 0 : isInt(ordText, -53, 53);
      if (ord === null || (ordText !== '' && ord === 0)) return no('bad_byday');
      rule.byday.push({ dow, ord });
    }
  }
  if (raw.BYMONTHDAY !== undefined) { rule.bymonthday = intList(raw.BYMONTHDAY, -31, 31, 31); if (!rule.bymonthday) return no('bad_bymonthday'); }
  if (raw.BYMONTH !== undefined) { rule.bymonth = intList(raw.BYMONTH, 1, 12, 12); if (!rule.bymonth || rule.bymonth.some((n) => n < 0)) return no('bad_bymonth'); }
  if (raw.BYSETPOS !== undefined) { rule.bysetpos = intList(raw.BYSETPOS, -31, 31, 10); if (!rule.bysetpos) return no('bad_bysetpos'); }

  const ordinals = rule.byday?.some((b) => b.ord !== 0);
  if (rule.bysetpos && (!rule.byday || ordinals || !['MONTHLY', 'YEARLY'].includes(rule.freq))) return no('unsupported_bysetpos');
  if (rule.freq === 'DAILY' && ordinals) return no('unsupported_ordinal');
  if (rule.freq === 'WEEKLY' && (ordinals || rule.bymonthday)) return no('unsupported_combination');
  if (rule.freq === 'MONTHLY' && ordinals && rule.bymonthday) return no('unsupported_combination');
  if (rule.freq === 'YEARLY') {
    if (ordinals && (!rule.bymonth || rule.bymonthday)) return no('unsupported_combination');
    if (rule.byday && !ordinals && !rule.bymonthday && !rule.bysetpos) return no('unsupported_combination'); // "every Tuesday of the year"
    if (rule.byday && !rule.bymonth) return no('unsupported_combination');
  }
  return { ok: true, rule };
}

// ---------------------------------------------------------------- date arithmetic on whole days (UTC midnight, no clocks)
const DAY = 864e5;
const dayNum = (y, mo, d) => Date.UTC(y, mo - 1, d) / DAY;
const dayParts = (n) => { const dt = new Date(n * DAY); return { y: dt.getUTCFullYear(), mo: dt.getUTCMonth() + 1, d: dt.getUTCDate(), dow: dt.getUTCDay() }; };
const daysIn = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate();
export const dayText = (n) => { const p = dayParts(n); return `${pad(p.y, 4)}-${pad(p.mo)}-${pad(p.d)}`; };
export const parseDay = (text) => dayNum(Number(text.slice(0, 4)), Number(text.slice(5, 7)), Number(text.slice(8, 10)));

// The days of one month a rule picks (ascending day-of-month numbers).
function monthDays(rule, y, mo, startDom) {
  const n = daysIn(y, mo);
  let days;
  if (rule.bymonthday) {
    days = [...new Set(rule.bymonthday.map((v) => (v > 0 ? v : n + 1 + v)).filter((v) => v >= 1 && v <= n))];
    if (rule.byday) { const set = new Set(rule.byday.map((b) => b.dow)); days = days.filter((d) => set.has(dayParts(dayNum(y, mo, d)).dow)); }
  } else if (rule.byday) {
    days = [];
    for (const { dow, ord } of rule.byday) {
      const all = [];
      for (let d = 1; d <= n; d++) if (dayParts(dayNum(y, mo, d)).dow === dow) all.push(d);
      if (ord === 0) days.push(...all);
      else { const pick = ord > 0 ? all[ord - 1] : all[all.length + ord]; if (pick) days.push(pick); }
    }
    days = [...new Set(days)];
  } else {
    days = startDom <= n ? [startDom] : []; // the 31st skips short months, as calendars do
  }
  days.sort((a, b) => a - b);
  if (rule.bysetpos) {
    days = [...new Set(rule.bysetpos.map((p) => (p > 0 ? days[p - 1] : days[days.length + p])).filter((v) => v !== undefined))].sort((a, b) => a - b);
  }
  return days;
}

// ---------------------------------------------------------------- expansion
// ev: { starts_at, ends_at, all_day, tzid, rrule, exdates }. starts_at is "YYYY-MM-DD" (all day) or the wall-clock
// "YYYY-MM-DDTHH:MM:SS" in ev.tzid. range: { fromMs, toMs, fromDay, toDay } (instants for timed events, whole-day
// numbers for all-day ones; half-open). Returns occurrences that overlap the range, oldest first:
//   timed:   { key, startMs, endMs }          key is the start instant, "YYYY-MM-DDTHH:MM:SSZ"
//   all day: { key, startDay, endDay }        key is the first date; endDay is exclusive ("YYYY-MM-DD")
// `info.repeatsUnsupported` is true when the rule is outside the subset (only the first date is returned then).
// `budget` ({ left }) is shared by every series in one request: each loop period spends one, and when it runs out the series
// stops and `info.budgetHit` is set, so a calendar full of long or never-matching rules can't hold the server.
export function expand(ev, range, { cap = 1000, budget = null } = {}) {
  const allDay = Boolean(ev.all_day);
  const startDate = parseDay(ev.starts_at);
  const timeOfDay = allDay ? null : { h: Number(ev.starts_at.slice(11, 13)), mi: Number(ev.starts_at.slice(14, 16)), s: Number(ev.starts_at.slice(17, 19)) || 0 };
  const startMsFirst = allDay ? null : wallToMs(...ymd(ev.starts_at), timeOfDay.h, timeOfDay.mi, timeOfDay.s, ev.tzid);
  // Length of one occurrence: whole days for all-day events, milliseconds for timed ones.
  let length;
  if (allDay) length = Math.max(1, Math.min(366, Math.round((parseDay(ev.ends_at || ev.starts_at) - startDate)) || 1));
  else {
    const endMs = ev.ends_at ? wallToMs(...ymd(ev.ends_at), Number(ev.ends_at.slice(11, 13)), Number(ev.ends_at.slice(14, 16)), Number(ev.ends_at.slice(17, 19)) || 0, ev.tzid) : startMsFirst;
    length = Math.max(0, Math.min(endMs - startMsFirst, 366 * DAY));
  }
  const exdates = new Set(ev.exdates || []);
  const info = { repeatsUnsupported: false };
  const out = [];

  const make = (dateN, ms) => {
    if (allDay) return { key: dayText(dateN), startDay: dayText(dateN), endDay: dayText(dateN + length), _s: dateN, _e: dateN + length };
    return { key: instantText(ms), startMs: ms, endMs: ms + length, _s: ms, _e: ms + length };
  };
  const overlaps = (o) => (allDay ? o._s < range.toDay && o._e > range.fromDay : o._s < range.toMs && (o._e > range.fromMs || o._s >= range.fromMs));
  const excluded = (o, dateN) => exdates.has(o.key) || exdates.has(dayText(dateN));
  const done = (o) => { delete o._s; delete o._e; return o; };

  const parsed = ev.rrule ? parseRule(ev.rrule) : null;
  if (!parsed || !parsed.ok) {
    if (ev.rrule) info.repeatsUnsupported = true;
    const o = make(startDate, startMsFirst);
    if (overlaps(o) && !excluded(o, startDate)) out.push(done(o));
    return { occurrences: out, info };
  }
  const rule = parsed.rule;

  // UNTIL as a limit on an occurrence's start.
  const untilDay = rule.until ? dayNum(rule.until.y, rule.until.mo, rule.until.d) : null;
  const untilMs = rule.until && !allDay
    ? (rule.until.z ? Date.UTC(rule.until.y, rule.until.mo - 1, rule.until.d, rule.until.h, rule.until.mi, rule.until.s)
      : wallToMs(rule.until.y, rule.until.mo, rule.until.d, rule.until.dateOnly ? 23 : rule.until.h, rule.until.dateOnly ? 59 : rule.until.mi, rule.until.dateOnly ? 59 : rule.until.s, ev.tzid))
    : null;
  const lastDay = dayNum(LIMITS.maxYear, 12, 31);

  const sp = dayParts(startDate);
  // Where to start looping: with COUNT every occurrence from the start must be counted; otherwise skip ahead.
  const targetDay = Math.floor(((allDay ? range.fromDay * DAY : range.fromMs) - (allDay ? length * DAY : length)) / DAY) - 3;
  const ws0 = startDate - ((sp.dow - rule.wkst + 7) % 7);
  const m0 = sp.y * 12 + sp.mo - 1;
  let i = 0;
  if (rule.count === null && targetDay > startDate) {
    const t = dayParts(targetDay);
    const est = rule.freq === 'DAILY' ? (targetDay - startDate) / rule.interval
      : rule.freq === 'WEEKLY' ? (targetDay - ws0) / (7 * rule.interval)
        : rule.freq === 'MONTHLY' ? ((t.y * 12 + t.mo - 1) - m0) / rule.interval
          : (t.y - sp.y) / rule.interval;
    i = Math.max(0, Math.floor(est) - 1);
  }

  let counted = 0;
  let periods = 0;
  const months = rule.bymonth ? new Set(rule.bymonth) : null;
  const weekdays = rule.byday ? new Set(rule.byday.map((b) => b.dow)) : null;

  // Days well before the window are only counted (for COUNT), never turned into instants: the zone maths is the slow part.
  const lengthDays = allDay ? length : Math.ceil(length / DAY);
  const windowFrom = Math.floor((allDay ? range.fromDay * DAY : range.fromMs) / DAY) - lengthDays - 2;
  const windowTo = Math.ceil((allDay ? range.toDay * DAY : range.toMs) / DAY) + 2;

  for (; periods < LIMITS.maxPeriods; i++, periods++) {
    if (budget && --budget.left < 0) return { occurrences: out, info: { ...info, budgetHit: true } };
    let cands; // whole-day numbers in this period, ascending
    if (rule.freq === 'DAILY') {
      const n = startDate + i * rule.interval;
      if (n > lastDay) break;
      const p = dayParts(n);
      cands = (!months || months.has(p.mo)) && (!weekdays || weekdays.has(p.dow))
        && (!rule.bymonthday || rule.bymonthday.some((v) => (v > 0 ? v : daysIn(p.y, p.mo) + 1 + v) === p.d)) ? [n] : [];
    } else if (rule.freq === 'WEEKLY') {
      const ws = ws0 + 7 * rule.interval * i;
      if (ws > lastDay) break;
      const dows = rule.byday ? [...weekdays] : [sp.dow];
      cands = dows.map((dw) => ws + ((dw - rule.wkst + 7) % 7)).sort((a, b) => a - b).filter((n) => !months || months.has(dayParts(n).mo));
    } else if (rule.freq === 'MONTHLY') {
      const mi = m0 + i * rule.interval;
      const y = Math.floor(mi / 12);
      const mo = (mi % 12) + 1;
      if (y > LIMITS.maxYear) break;
      cands = !months || months.has(mo) ? monthDays(rule, y, mo, sp.d).map((d) => dayNum(y, mo, d)) : [];
    } else {
      const y = sp.y + i * rule.interval;
      if (y > LIMITS.maxYear) break;
      cands = [];
      for (const mo of (rule.bymonth ? [...rule.bymonth].sort((a, b) => a - b) : [sp.mo])) cands.push(...monthDays(rule, y, mo, sp.d).map((d) => dayNum(y, mo, d)));
    }
    for (const n of cands) {
      if (n < startDate) continue;
      if (n > lastDay || (untilDay !== null && n > untilDay)) return { occurrences: out, info };
      counted++;
      if (rule.count !== null && counted > rule.count) return { occurrences: out, info };
      if (n < windowFrom) continue; // before the window: counted, nothing more
      if (n > windowTo) return { occurrences: out, info };
      const o = make(n, allDay ? null : wallToMs(...ymd(dayText(n)), timeOfDay.h, timeOfDay.mi, timeOfDay.s, ev.tzid));
      if (!allDay && untilMs !== null && o.startMs > untilMs) return { occurrences: out, info };
      if (allDay ? o._s >= range.toDay : o._s >= range.toMs) return { occurrences: out, info };
      if (overlaps(o) && !excluded(o, n)) {
        out.push(done(o));
        if (out.length >= cap) return { occurrences: out, info: { ...info, capped: true } };
      }
    }
    // Months and years keep going; a rule that can never match (the 30th of February) ends at the ceiling above.
  }
  return { occurrences: out, info };
}

const ymd = (text) => [Number(text.slice(0, 4)), Number(text.slice(5, 7)), Number(text.slice(8, 10))];

// A plain-English line for a rule ("Monthly on the second Tuesday"), for the detail view.
const ORD = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth', '-1': 'last' };
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function ruleWords(text) {
  const p = parseRule(text);
  if (!p.ok) return 'Repeats: see Google';
  const { rule } = p;
  const days = rule.byday?.map((b) => (b.ord ? `the ${ORD[b.ord] || `${b.ord}th`} ${DAY_NAMES[b.dow]}` : `${DAY_NAMES[b.dow]}s`));
  let s;
  if (rule.freq === 'DAILY') s = rule.interval === 1 ? 'Daily' : `Every ${rule.interval} days`;
  else if (rule.freq === 'WEEKLY') s = `${rule.interval === 1 ? 'Weekly' : `Every ${rule.interval} weeks`}${days ? ` on ${days.join(', ')}` : ''}`;
  else if (rule.freq === 'MONTHLY') s = `${rule.interval === 1 ? 'Monthly' : `Every ${rule.interval} months`}${days ? ` on ${days.join(', ')}` : rule.bymonthday ? ` on day ${rule.bymonthday.join(', ')}` : ''}`;
  else s = rule.interval === 1 ? 'Yearly' : `Every ${rule.interval} years`;
  return s;
}
