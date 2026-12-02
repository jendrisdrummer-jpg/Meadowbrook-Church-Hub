// Calendar Phase 0, pure parts: time zones, the hand-written iCalendar reader (golden file and hostile input) and the
// repeat rules. Every date is fixed in the tests; nothing depends on today's date.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readCalendar, ICS_LIMITS, IcsError, cleanLine } from '../server/ics.js';
import { parseRule, expand, ruleWords, parseDay, LIMITS } from '../server/recur.js';
import { validZone, wallToMs, msToWall, instantText } from '../server/tz.js';

const golden = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'calendar', 'google-export.ics'), 'utf8');
const CHI = 'America/Chicago';
const byUid = (events, prefix) => events.filter((e) => e.uid.startsWith(prefix));
const range = (from, to) => ({ fromMs: Date.parse(from), toMs: Date.parse(to), fromDay: parseDay(from.slice(0, 10)), toDay: parseDay(to.slice(0, 10)) });
const keys = (ev, from, to, opts) => expand(ev, range(from, to), opts).occurrences.map((o) => o.key);
const wallOf = (ms) => { const w = msToWall(ms, CHI); return `${w.y}-${String(w.mo).padStart(2, '0')}-${String(w.d).padStart(2, '0')} ${String(w.h).padStart(2, '0')}:${String(w.mi).padStart(2, '0')}`; };
// A minimal calendar around some event lines, with CRLF line ends like a real export.
const cal = (...events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.map((e) => `BEGIN:VEVENT\r\n${e}\r\nEND:VEVENT\r\n`).join('')}END:VCALENDAR\r\n`;

// ---------------------------------------------------------------- time zones
test('time zones: only real zone names count, and DST is handled', () => {
  assert.equal(validZone(CHI), true);
  assert.equal(validZone('UTC'), true);
  assert.equal(validZone('Central Standard Time'), false, 'a Windows name is not an IANA zone');
  assert.equal(validZone('Nowhere/Land'), false);
  assert.equal(validZone('../../etc/passwd'), false);
  assert.equal(validZone(''), false);
  assert.equal(validZone('A'.repeat(200)), false);
  // 7 pm on a winter day and on a summer day are different instants.
  assert.equal(instantText(wallToMs(2027, 1, 12, 19, 0, 0, CHI)), '2027-01-13T01:00:00Z');
  assert.equal(instantText(wallToMs(2027, 7, 13, 19, 0, 0, CHI)), '2027-07-14T00:00:00Z');
  // The spring gap (2:30 doesn't exist on 14 March 2027) lands an hour later on the clock; the autumn repeat takes the first.
  assert.equal(wallOf(wallToMs(2027, 3, 14, 2, 30, 0, CHI)), '2027-03-14 03:30');
  assert.equal(instantText(wallToMs(2027, 11, 7, 1, 30, 0, CHI)), '2027-11-07T06:30:00Z');
});

// ---------------------------------------------------------------- the golden file
test('golden Google export: what is kept, what is dropped, what is skipped', () => {
  const r = readCalendar(golden);
  assert.equal(r.zone, CHI);
  assert.deepEqual(r.skipped, { unknown_timezone: 1 }, 'the event with an unknown zone is a clean row error; the rest still load');
  assert.equal(r.events.length, 15);
  const text = JSON.stringify(r);
  for (const dropped of ['pat@example.org', 'office@example.org', 'SECRETFILE', 'meet.google.com', '<html>', 'REQ-PARTICIPANT', 'Pat Example', 'X-GOOGLE']) {
    assert.ok(!text.includes(dropped), `${dropped} is dropped (ATTENDEE, ORGANIZER, ATTACH, X-ALT-DESC and every X- property)`);
  }
  assert.ok(!text.includes('Mountain Standard'), 'the unknown-zone event is not stored');

  const team = byUid(r.events, 'team-meeting')[0];
  assert.deepEqual({ ...team }, {
    uid: 'team-meeting-001@google.com', recurrence_id: '', title: 'Team meeting', starts_at: '2027-01-12T19:00:00', ends_at: '2027-01-12T20:30:00',
    all_day: 0, tzid: CHI, location: 'Fellowship hall, room 2', description: 'Monthly team meeting.\nBring your notes.',
    rrule: 'FREQ=MONTHLY;BYDAY=2TU', exdates: ['2027-03-10T01:00:00Z'], status: 'CONFIRMED', private: 0,
  });
  const moved = byUid(r.events, 'team-meeting')[1];
  assert.equal(moved.recurrence_id, '2027-04-14T00:00:00Z', 'the changed copy names the date it replaces (2027-04-13 7 pm Central, as an instant)');
  assert.equal(moved.title, 'Team meeting (moved to Wednesday)');

  // All-day: dates, with the end the day after (iCalendar's exclusive end).
  const xmas = byUid(r.events, 'christmas')[0];
  assert.deepEqual([xmas.all_day, xmas.starts_at, xmas.ends_at, xmas.tzid, xmas.rrule], [1, '2027-12-24', '2027-12-25', '', 'FREQ=YEARLY']);
  const retreat = byUid(r.events, 'retreat')[0];
  assert.deepEqual([retreat.starts_at, retreat.ends_at], ['2027-06-18', '2027-06-21']);
  // A time with Z keeps UTC; a floating time takes the calendar's own zone.
  assert.equal(byUid(r.events, 'utc')[0].tzid, 'UTC');
  assert.equal(byUid(r.events, 'floating')[0].tzid, CHI);

  // Private and confidential events keep nothing but their time.
  for (const id of ['private-006', 'confidential-007']) {
    const e = byUid(r.events, id)[0];
    assert.deepEqual([e.title, e.location, e.description, e.private], ['Busy', '', '', 1]);
  }
  assert.ok(!text.includes('Counseling') && !text.includes('Pastor') && !text.includes('Confidential notes') && !text.includes('Elder meeting'));

  // Hostile text: line breaks in a title become spaces, and the injected lines are only text.
  const inj = byUid(r.events, 'injection')[0];
  assert.ok(!/[\r\n\t]/.test(inj.title) && !/[\r\n\t]/.test(inj.location), 'a title and a place are one plain line');
  assert.match(inj.title, /^Youth night /);
  // The text that tried to be a property is only words inside the title and place; no property was created from it.
  assert.equal(inj.title, 'Youth night ATTENDEE:mailto:evil@example.org BEGIN:VEVENT X-EVIL:1');
  assert.equal(inj.location, 'Gym ATTACH:https://evil.example/x');
  assert.equal(r.events.length, 15, 'the injected BEGIN:VEVENT did not start another event');
  assert.equal(inj.description, 'Line one\nLine two\n\nLine three\\ with a backslash; and a semicolon', 'three blank lines shrink to one; escapes are undone');
  // Folded lines are joined; markup is kept as plain text (the page escapes it).
  assert.equal(byUid(r.events, 'folded')[0].title, 'A very long title that Google folds across lines because it is longer than seventy-five characters, with a tail.');
  assert.equal(byUid(r.events, 'folded')[0].description, '<script>alert(1)</script> and a "quote" & <b>bold</b>');
  assert.equal(byUid(r.events, 'cancelled')[0].status, 'CANCELLED');
});

test('golden file repeats: Monthly on the second Tuesday through 2027, with a skipped date and a moved one', () => {
  const r = readCalendar(golden);
  const master = byUid(r.events, 'team-meeting')[0];
  const got = keys(master, '2027-01-01T00:00:00Z', '2028-01-01T00:00:00Z');
  // Second Tuesdays at 7 pm Central: 01:00Z in winter, 00:00Z in summer; 9 March is skipped (EXDATE).
  assert.deepEqual(got, ['2027-01-13T01:00:00Z', '2027-02-10T01:00:00Z', '2027-04-14T00:00:00Z', '2027-05-12T00:00:00Z', '2027-06-09T00:00:00Z', '2027-07-14T00:00:00Z',
    '2027-08-11T00:00:00Z', '2027-09-15T00:00:00Z', '2027-10-13T00:00:00Z', '2027-11-10T01:00:00Z', '2027-12-15T01:00:00Z']);
  assert.equal(got.length, 11);
  assert.equal(ruleWords(master.rrule), 'Monthly on the second Tuesday');
  // The yearly all-day event, and a series that ends.
  assert.deepEqual(keys(byUid(r.events, 'christmas')[0], '2027-01-01T00:00:00Z', '2030-01-01T00:00:00Z'), ['2027-12-24', '2028-12-24', '2029-12-24']);
  assert.equal(keys(byUid(r.events, 'until')[0], '2027-01-01T00:00:00Z', '2028-01-01T00:00:00Z').length, 3, 'Thursdays 28 Jan, 4 Feb and 11 Feb, then UNTIL stops it');
  assert.equal(keys(byUid(r.events, 'count')[0], '2027-01-01T00:00:00Z', '2030-01-01T00:00:00Z').length, 3, 'COUNT=3');
  // A rule outside the subset, or with a silly bound, shows its first date only and says so.
  for (const id of ['badrule', 'unsupported']) {
    const e = byUid(r.events, id)[0];
    const out = expand(e, range('2027-01-01T00:00:00Z', '2028-01-01T00:00:00Z'));
    assert.equal(out.occurrences.length, 1);
    assert.equal(out.info.repeatsUnsupported, true);
    assert.equal(ruleWords(e.rrule), 'Repeats: see Google');
  }
});

// ---------------------------------------------------------------- hostile and oversized input
test('hostile input: line breaks, bidi and control characters, injected properties', () => {
  // A raw CR LF in the middle of a title starts a NEW line on the wire. Whatever follows is parsed as properties
  // (and dropped if unwanted), never as part of the title.
  const r = readCalendar(cal('UID:a\r\nDTSTART:20270301T100000Z\r\nSUMMARY:Hello\r\nATTENDEE;CN=Evil:mailto:evil@example.org\r\nX-ALT-DESC:<b>x</b>\r\nATTACH:https://evil.example/f'));
  assert.equal(r.events[0].title, 'Hello');
  assert.ok(!JSON.stringify(r).includes('evil'));
  // Escaped line breaks, a bidi override, a zero-width space, a bell and a lone CR are cleaned out of a one-line field.
  assert.equal(cleanLine('Sunday\\nBEGIN:VEVENT‮​evil\u0007\rend', 200), 'Sunday BEGIN:VEVENTevil end');
  // Text that merely looks like a folded line is joined, not executed.
  const folded = readCalendar(cal('UID:b\r\nDTSTART:20270301T100000Z\r\nSUMMARY:Part one\r\n ATTENDEE:mailto:evil@example.org'));
  assert.equal(folded.events[0].title, 'Part oneATTENDEE:mailto:evil@example.org', 'joined into the title as plain text');
  // A byte-order mark and bare LF line ends are fine.
  assert.equal(readCalendar(`﻿BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20270301T100000Z\nSUMMARY:LF only\nEND:VEVENT\nEND:VCALENDAR`).events[0].title, 'LF only');
});

test('hostile input: not a calendar, or over a limit', () => {
  for (const junk of ['', '<html><body>Sign in</body></html>', 'BEGIN:VEVENT\r\nEND:VEVENT\r\n', 'x'.repeat(100_000)]) {
    assert.throws(() => readCalendar(junk), (e) => e instanceof IcsError && e.code === 'parse_failed');
  }
  assert.throws(() => readCalendar(42), (e) => e.code === 'parse_failed');
  // Oversized: a second wall behind the fetch's 5 MB limit.
  assert.throws(() => readCalendar(`BEGIN:VCALENDAR\r\n${'X'.repeat(ICS_LIMITS.maxChars + 1)}`), (e) => e.code === 'too_big');
  // Too many events.
  const many = `BEGIN:VCALENDAR\r\n${'BEGIN:VEVENT\r\nDTSTART:20270301T100000Z\r\nEND:VEVENT\r\n'.repeat(ICS_LIMITS.maxEvents + 1)}END:VCALENDAR\r\n`;
  assert.throws(() => readCalendar(many), (e) => e.code === 'too_many_events');
  assert.equal(readCalendar(many.replace('BEGIN:VEVENT\r\nDTSTART:20270301T100000Z\r\nEND:VEVENT\r\n', '')).events.length, ICS_LIMITS.maxEvents, 'exactly the limit is fine');
  // Too many properties in one event: that event is skipped, the next one loads.
  const props = Array.from({ length: ICS_LIMITS.maxProps + 5 }, (_, i) => `X-JUNK-${i}:1`).join('\r\n');
  const r = readCalendar(cal(`DTSTART:20270301T100000Z\r\nSUMMARY:Too busy\r\n${props}`, 'DTSTART:20270302T100000Z\r\nSUMMARY:Fine'));
  assert.deepEqual(r.skipped, { too_many_properties: 1 });
  assert.deepEqual(r.events.map((e) => e.title), ['Fine']);
  // A start line that is too long to trust skips its event; a long description is cut, not refused.
  const longStart = readCalendar(cal(`DTSTART;X-PAD=${'a'.repeat(ICS_LIMITS.maxLine)}:20270301T100000Z\r\nSUMMARY:Long start`));
  assert.deepEqual(longStart.skipped, { line_too_long: 1 });
  const longDesc = readCalendar(cal(`DTSTART:20270301T100000Z\r\nSUMMARY:Long text\r\nDESCRIPTION:${'word '.repeat(5000)}`));
  assert.equal(longDesc.events[0].description.length <= ICS_LIMITS.maxDescription, true);
  assert.equal(longDesc.events[0].description.length > 1900, true);
  // Seventy-five or more folded lines in one property is too many.
  const folds = `DTSTART:20270301T100000Z\r\nSUMMARY:Folded\r\nDESCRIPTION:a${'\r\n b'.repeat(ICS_LIMITS.maxFolded + 5)}`;
  assert.equal(readCalendar(cal(folds)).events.length, 1, 'a text property is cut, not refused');
  assert.deepEqual(readCalendar(cal(`DTSTART:20270301T100000Z\r\nDTEND:20270301T110000Z${'\r\n 0'.repeat(ICS_LIMITS.maxFolded + 5)}`)).skipped, { line_too_long: 1 });
  // Dates nobody could mean, and a zone nobody has, are row errors.
  assert.deepEqual(readCalendar(cal('DTSTART:20270230T100000Z\r\nSUMMARY:Feb 30', 'DTSTART:99990101T100000Z', 'DTSTART:19000101T100000Z', 'SUMMARY:No start', 'DTSTART;TZID=Not/AZone:20270301T100000')).skipped,
    { bad_date: 1, date_out_of_range: 2, no_start: 1, unknown_timezone: 1 });
});

test('no regular-expression traps: pathological text is read in linear time', () => {
  const started = Date.now();
  // One enormous line with no break, a line made of quotes and semicolons, and a rule full of separators.
  assert.throws(() => readCalendar(`BEGIN:VCALENDAR${'a'.repeat(5_000_000)}`), (e) => e.code === 'parse_failed');
  readCalendar(cal(`DTSTART;${'A="x;'.repeat(3000)}:20270301T100000Z\r\nSUMMARY:Quotes`));
  readCalendar(cal(`DTSTART:20270301T100000Z\r\nRRULE:FREQ=MONTHLY;${'BYDAY=MO,'.repeat(2000)}`));
  readCalendar(cal(`DTSTART:20270301T100000Z\r\nSUMMARY:${'\\n'.repeat(4000)}${' '.repeat(4000)}!`));
  parseRule(`FREQ=DAILY;${'X'.repeat(100_000)}`);
  parseRule(`FREQ=WEEKLY;BYDAY=${'1MO,'.repeat(100_000)}`);
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
});

// ---------------------------------------------------------------- repeat rules
test('rule bounds: INTERVAL, COUNT, UNTIL and unsupported parts', () => {
  assert.equal(parseRule('FREQ=DAILY;INTERVAL=366').ok, true);
  for (const bad of ['FREQ=DAILY;INTERVAL=0', 'FREQ=DAILY;INTERVAL=367', 'FREQ=DAILY;INTERVAL=-1', 'FREQ=DAILY;INTERVAL=x', `FREQ=DAILY;COUNT=${LIMITS.maxCount + 1}`, 'FREQ=DAILY;COUNT=0',
    'FREQ=HOURLY', 'FREQ=MONTHLY;BYWEEKNO=3', 'FREQ=YEARLY;BYYEARDAY=100', 'FREQ=DAILY;UNTIL=soon', 'FREQ=DAILY;COUNT=2;UNTIL=20270101', 'FREQ=DAILY;FREQ=DAILY', 'INTERVAL=2', '',
    'FREQ=MONTHLY;BYDAY=XX', 'FREQ=MONTHLY;BYDAY=9TU;BYMONTHDAY=1', 'FREQ=MONTHLY;BYMONTHDAY=40', 'FREQ=MONTHLY;BYSETPOS=1', 'FREQ=WEEKLY;BYDAY=2TU']) {
    assert.equal(parseRule(bad).ok, false, bad);
  }
  assert.equal(parseRule(`FREQ=DAILY;COUNT=${LIMITS.maxCount}`).ok, true);
  assert.equal(parseRule('FREQ=MONTHLY;BYDAY=TU;BYSETPOS=2').ok, true, 'the other way Google can write "second Tuesday"');
  // UNTIL past 2100 is clamped to 2100, not refused, and nothing is ever produced after 2100.
  const far = parseRule('FREQ=YEARLY;UNTIL=29991231T000000Z');
  assert.equal(far.ok, true);
  assert.equal(far.rule.until.y, LIMITS.maxYear);
  const open = { starts_at: '2099-06-01T10:00:00', ends_at: '', tzid: 'UTC', rrule: 'FREQ=YEARLY' };
  assert.deepEqual(keys(open, '2099-01-01T00:00:00Z', '2200-01-01T00:00:00Z'), ['2099-06-01T10:00:00Z', '2100-06-01T10:00:00Z']);
});

test('repeat rules: second Tuesday, last Sunday, the 31st, 29 February, intervals, DST weeks', () => {
  const ev = (starts, rrule, extra = {}) => ({ starts_at: starts, ends_at: '', tzid: CHI, rrule, ...extra });
  // Second Tuesday of each month through 2027, all 12.
  assert.equal(keys(ev('2027-01-12T19:00:00', 'FREQ=MONTHLY;BYDAY=2TU'), '2027-01-01T00:00:00Z', '2028-01-01T00:00:00Z').length, 12);
  // Last Sunday of the month.
  assert.deepEqual(keys(ev('2027-01-31T10:00:00', 'FREQ=MONTHLY;BYDAY=-1SU'), '2027-01-01T00:00:00Z', '2027-05-01T00:00:00Z').map((k) => wallOf(Date.parse(k))),
    ['2027-01-31 10:00', '2027-02-28 10:00', '2027-03-28 10:00', '2027-04-25 10:00']);
  assert.deepEqual(keys(ev('2027-01-31T10:00:00', 'FREQ=MONTHLY;BYDAY=SU;BYSETPOS=-1'), '2027-01-01T00:00:00Z', '2027-05-01T00:00:00Z').length, 4);
  // The 31st skips short months; 29 February only comes in leap years.
  assert.deepEqual(keys(ev('2027-01-31T10:00:00', 'FREQ=MONTHLY'), '2027-01-01T00:00:00Z', '2027-09-01T00:00:00Z').map((k) => wallOf(Date.parse(k)).slice(0, 10)),
    ['2027-01-31', '2027-03-31', '2027-05-31', '2027-07-31', '2027-08-31']);
  assert.deepEqual(keys({ starts_at: '2028-02-29', ends_at: '2028-03-01', all_day: 1, rrule: 'FREQ=YEARLY' }, '2028-01-01T00:00:00Z', '2037-01-01T00:00:00Z'), ['2028-02-29', '2032-02-29', '2036-02-29']);
  // Every other week keeps its 7 pm on the clock across the DST change on 14 March 2027.
  const wk = keys(ev('2027-03-02T19:00:00', 'FREQ=WEEKLY;INTERVAL=2'), '2027-03-01T00:00:00Z', '2027-04-30T00:00:00Z');
  assert.deepEqual(wk.map((k) => wallOf(Date.parse(k))), ['2027-03-02 19:00', '2027-03-16 19:00', '2027-03-30 19:00', '2027-04-13 19:00', '2027-04-27 19:00']);
  assert.deepEqual(wk.slice(0, 2), ['2027-03-03T01:00:00Z', '2027-03-17T00:00:00Z'], 'the offset changed from -6 to -5 hours');
  // Two zones, one event time: 7 pm in Los Angeles is a different instant from 7 pm in Chicago.
  assert.equal(keys({ starts_at: '2027-07-01T19:00:00', ends_at: '', tzid: 'America/Los_Angeles', rrule: '' }, '2027-07-01T00:00:00Z', '2027-07-03T00:00:00Z')[0], '2027-07-02T02:00:00Z');
  // Weekly on several days, and a weekly event that starts mid-week.
  assert.equal(keys(ev('2027-01-03T09:00:00', 'FREQ=WEEKLY;BYDAY=SU,WE;COUNT=5'), '2027-01-01T00:00:00Z', '2027-12-31T00:00:00Z').length, 5);
  // A window in the middle of a long-running daily series is found without walking from 2010.
  const started = Date.now();
  assert.equal(keys(ev('2010-01-01T10:00:00', 'FREQ=DAILY'), '2027-01-01T00:00:00Z', '2027-02-12T00:00:00Z').length, 42);
  assert.ok(Date.now() - started < 500);
});

test('repeat rules: caps, a rule that never matches, and a window that starts mid-event', () => {
  const daily = { starts_at: '2027-01-01T10:00:00', ends_at: '', tzid: 'UTC', rrule: 'FREQ=DAILY' };
  const capped = expand(daily, range('2027-01-01T00:00:00Z', '2028-02-01T00:00:00Z'), { cap: 10 });
  assert.equal(capped.occurrences.length, 10);
  assert.equal(capped.info.capped, true);
  const started = Date.now();
  assert.deepEqual(keys({ starts_at: '2027-01-31T10:00:00', ends_at: '', tzid: 'UTC', rrule: 'FREQ=MONTHLY;BYMONTHDAY=30;BYMONTH=2' }, '2027-01-01T00:00:00Z', '2099-01-01T00:00:00Z'), []);
  assert.ok(Date.now() - started < 1000, 'it stops by itself');
  // A three-day all-day event is still on the page the day after it starts.
  const retreat = { starts_at: '2027-06-18', ends_at: '2027-06-21', all_day: 1, rrule: '' };
  assert.equal(expand(retreat, range('2027-06-20T00:00:00Z', '2027-06-21T00:00:00Z')).occurrences.length, 1);
  assert.equal(expand(retreat, range('2027-06-21T00:00:00Z', '2027-06-22T00:00:00Z')).occurrences.length, 0);
  // A date-only EXDATE removes a timed occurrence on that date.
  assert.deepEqual(keys({ starts_at: '2027-01-04T10:00:00', ends_at: '', tzid: 'UTC', rrule: 'FREQ=DAILY;COUNT=3', exdates: ['2027-01-05'] }, '2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z'),
    ['2027-01-04T10:00:00Z', '2027-01-06T10:00:00Z']);
});

test('an override of a private series is private too, even without its own CLASS', () => {
  const r = readCalendar(cal(
    'UID:p1\r\nDTSTART:20270301T100000Z\r\nRRULE:FREQ=WEEKLY\r\nCLASS:PRIVATE\r\nSUMMARY:Counseling with A',
    'UID:p1\r\nRECURRENCE-ID:20270308T100000Z\r\nDTSTART:20270308T120000Z\r\nSUMMARY:Counseling with A (moved)\r\nLOCATION:Study\r\nDESCRIPTION:Private notes',
    'UID:open\r\nRECURRENCE-ID:20270308T100000Z\r\nDTSTART:20270308T120000Z\r\nSUMMARY:Public change\r\nLOCATION:Hall',
  ));
  const [master, override, open] = r.events;
  assert.deepEqual([master.title, override.title, override.location, override.description, override.private], ['Busy', 'Busy', '', '', 1]);
  assert.deepEqual([open.title, open.location, open.private], ['Public change', 'Hall', 0], 'a different series is untouched');
  assert.ok(!JSON.stringify(r).includes('Counseling') && !JSON.stringify(r).includes('Private notes'));
});

test('a long COUNT series is counted cheaply and still right', () => {
  const ev = { starts_at: '2020-01-01T09:00:00', ends_at: '', tzid: CHI, rrule: 'FREQ=DAILY;COUNT=3660' };
  const started = Date.now();
  const got = keys(ev, '2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z');
  assert.equal(got.length, 31);
  assert.equal(got[0], '2027-01-01T15:00:00Z');
  assert.ok(Date.now() - started < 300);
  // The work budget stops a series that would spend more than the request has left.
  const budget = { left: 100 };
  const out = expand({ ...ev, starts_at: '2000-01-01T09:00:00' }, range('2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z'), { budget });
  assert.equal(out.info.budgetHit, true);
});
