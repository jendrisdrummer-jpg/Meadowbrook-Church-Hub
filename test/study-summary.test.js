// Bible studies "Share a summary": who may, the periods, the sheet (names, CSV escaping, formula safety, BOM),
// posting it in a chat with the file attached, and the audit trail. Fixed clock: Monday 15 June 2026 at the church,
// so "last week" is 7 to 13 June and "last month" is May 2026.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';
import { parseCsv, toCsv } from '../server/csv.js';

const TODAY = '2026-06-15';
let server, base, db, upDir;
const cookies = {};
const U = {};
const P = {};
const S = {};
let teamLeads, privateChat, teamChat;

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-summary-'));
  server = createApp({ db, uploadDir: upDir, now: () => new Date(`${TODAY}T17:00:00Z`) }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago');`);
  const person = (key, first, last, campus = 1) => { P[key] = Number(db.prepare('INSERT INTO people (first_name, last_name, email, campus_id) VALUES (?, ?, ?, ?)').run(first, last, `${key}@example.com`, campus).lastInsertRowid); };
  person('sarah', 'Sarah', 'Teacher'); person('tara', 'Tara', 'South', 2); person('john', 'John', 'Student'); person('sue', 'Sue', 'South', 2);
  person('evil', '=HYPERLINK("x")', 'O’Neil, Jr.'); person('tab', '+Plus', '@At');
  for (const k of ['admin', 'coord', 'northcoord', 'southcoord', 'staff', 'leader', 'vol', 'nadmin', 'lead']) person(k, k, 'User', k === 'southcoord' ? 2 : 1);
  for (const [key, role, campuses, flag, personKey] of [
    ['admin', 'admin', null, 0, 'admin'], ['nadmin', 'admin', '[1]', 0, 'nadmin'], ['coord', 'volunteer', null, 1, 'coord'], ['northcoord', 'volunteer', '[1]', 1, 'northcoord'],
    ['southcoord', 'volunteer', '[2]', 1, 'southcoord'], ['staff', 'staff', null, 0, 'staff'], ['leader', 'leader', null, 0, 'leader'], ['vol', 'volunteer', null, 0, 'vol'],
    ['sarah', 'volunteer', null, 0, 'sarah'], ['lead', 'volunteer', null, 0, 'lead']]) {
    const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, studies, person_id) VALUES (?, ?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, flag, P[personKey]).lastInsertRowid);
    U[key] = id;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
  const mat = Number(db.prepare("INSERT INTO study_materials (title) VALUES ('Foundations')").run().lastInsertRowid);
  const study = (key, teacher, campus) => {
    const id = Number(db.prepare('INSERT INTO studies (material_id, campus_id, started_on) VALUES (?, ?, ?)').run(mat, campus, '2026-01-05').lastInsertRowid);
    db.prepare("INSERT INTO study_people (study_id, person_id, role) VALUES (?, ?, 'teacher')").run(id, P[teacher]);
    S[key] = id;
  };
  study('north', 'sarah', 1); study('south', 'tara', 2);
  const sess = (st, on, teacher, students, material = 'Foundations', lesson = '', note = '') =>
    db.prepare('INSERT INTO study_sessions (study_id, held_on, material_title, lesson, note, students, logged_for, logged_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(S[st], on, material, lesson, note, JSON.stringify(students.map((k) => ({ id: P[k], name: db.prepare('SELECT first_name || \' \' || last_name n FROM people WHERE id = ?').get(P[k]).n }))), P[teacher], U.coord);
  // Last week is 7 to 13 June: the 6th (a Saturday) and the 14th (a Sunday) fall just outside it.
  sess('north', '2026-06-06', 'sarah', ['john'], 'Foundations', 'Before');
  sess('north', '2026-06-07', 'sarah', ['john'], 'Foundations', 'Lesson 1', 'PRIVATE NOTE');
  sess('north', '2026-06-13', 'sarah', ['john', 'evil'], 'Foundations', '=SUM(1+1)');
  sess('south', '2026-06-10', 'tara', ['sue'], 'Foundations', '@Lesson');
  sess('north', '2026-06-14', 'sarah', ['john'], 'Foundations', 'After');
  sess('north', '2026-05-31', 'sarah', ['tab'], 'Foundations', 'May end');
  sess('north', '2026-05-01', 'sarah', ['john'], 'Foundations', 'May start');
  sess('north', '2026-06-08', 'sarah', ['john'], 'Foundations', 'x;=1+1');
  sess('north', '2026-04-30', 'sarah', ['john'], 'Foundations', 'April');
  teamLeads = Number(db.prepare("INSERT INTO chats (kind, name) VALUES ('group', 'Team leads')").run().lastInsertRowid);
  teamChat = Number(db.prepare("INSERT INTO teams (name) VALUES ('Welcome team')").run().lastInsertRowid);
  db.prepare('INSERT INTO chats (kind, team_id) VALUES (\'team\', ?)').run(teamChat);
  privateChat = Number(db.prepare("INSERT INTO chats (kind, name) VALUES ('group', 'Pastors only')").run().lastInsertRowid);
  for (const k of ['coord', 'admin', 'northcoord', 'nadmin', 'lead', 'southcoord']) db.prepare('INSERT INTO chat_members (chat_id, person_id) VALUES (?, ?)').run(teamLeads, P[k]);
  for (const k of ['staff']) db.prepare('INSERT INTO chat_members (chat_id, person_id) VALUES (?, ?)').run(privateChat, P[k]);
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });

async function api(who, method, url, body, headers = {}) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(who ? { cookie: cookies[who] } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const audits = (action) => db.prepare('SELECT user_id, detail FROM audit_log WHERE action = ? ORDER BY id').all(action);

test('only the coordinator or an all-campus admin may open the summary', async () => {
  for (const who of ['coord', 'admin']) {
    assert.equal((await api(who, 'GET', '/studies/sessions/sheet')).status, 200, who);
    assert.equal((await api(who, 'GET', '/studies/sessions/sheet.csv')).status, 200, who);
  }
  for (const who of ['staff', 'leader', 'sarah', 'vol', 'nadmin', null]) {
    assert.ok([401, 403].includes((await api(who, 'GET', '/studies/sessions/sheet')).status), `sheet ${who}`);
    assert.ok([401, 403].includes((await api(who, 'GET', '/studies/sessions/sheet.csv')).status), `csv ${who}`);
    assert.ok([401, 403].includes((await api(who, 'POST', '/studies/sessions/share', { chat_id: teamLeads })).status), `share ${who}`);
  }
  assert.equal((await api('staff', 'GET', '/studies/sessions/sheet')).status, 403);
  assert.equal(audits('study.summary.download').length, 2, 'only the two allowed downloads were audited');
});

test('last week is the Sunday to Saturday week, and the totals count it', async () => {
  const { data } = await api('coord', 'GET', '/studies/sessions/sheet');
  assert.equal(data.period, 'last_week');
  assert.equal(data.from, '2026-06-07');
  assert.equal(data.to, '2026-06-13');
  assert.deepEqual(data.sessions.map((x) => x.held_on), ['2026-06-07', '2026-06-08', '2026-06-10', '2026-06-13']);
  assert.deepEqual(data.totals, { sessions: 4, people: 3, studies: 2, active_studies: 2 });
  assert.equal(data.message, 'Bible studies, Jun 7–13: 4 sessions, 3 people, 2 studies.');
  assert.equal(data.sessions[0].teacher, 'Sarah Teacher');
  assert.deepEqual(data.sessions[0].students, ['John Student']);
  assert.ok(!JSON.stringify(data).includes('PRIVATE NOTE'), 'notes never leave');
});

test('last month is the whole previous calendar month, and custom dates are checked', async () => {
  const m = (await api('coord', 'GET', '/studies/sessions/sheet?period=last_month')).data;
  assert.equal([m.from, m.to].join(' '), '2026-05-01 2026-05-31');
  assert.deepEqual(m.sessions.map((x) => x.held_on), ['2026-05-01', '2026-05-31']);
  assert.equal(m.message, 'Bible studies, May 1–31: 2 sessions, 2 people, 1 study.');
  const c = (await api('coord', 'GET', '/studies/sessions/sheet?period=custom&from=2026-06-13&to=2026-06-14')).data;
  assert.deepEqual(c.sessions.map((x) => x.held_on), ['2026-06-13', '2026-06-14'], 'both ends are included');
  const get = (q) => api('coord', 'GET', `/studies/sessions/sheet?${q}`);
  assert.equal((await get('period=custom&from=2026-06-10&to=2026-06-09')).status, 400);
  assert.equal((await get('period=custom&from=2026-06-10')).status, 400);
  assert.equal((await get('period=custom&from=nope&to=2026-06-09')).status, 400);
  assert.equal((await get('period=custom&from=2026-06-01&to=2026-06-16')).status, 400, 'not into the future');
  assert.equal((await get('period=forever')).status, 400);
  assert.equal((await get('period=custom&from=2025-06-15&to=2026-06-15')).status, 400, '366 days (a day over a year) is over the cap');
  assert.equal((await get('period=custom&from=2025-06-16&to=2026-06-15')).status, 200, '365 days is allowed');
  assert.equal((await get('period=custom&from=2026-06-07&to=2026-06-07')).data.message, 'Bible studies, Jun 7, 2026: 1 session, 1 person, 1 study.');
});

test('a campus-limited coordinator only sees their own campuses’ sessions', async () => {
  const north = (await api('northcoord', 'GET', '/studies/sessions/sheet')).data;
  assert.deepEqual(north.sessions.map((x) => x.held_on), ['2026-06-07', '2026-06-08', '2026-06-13']);
  assert.equal(north.totals.studies, 1);
  const south = (await api('southcoord', 'GET', '/studies/sessions/sheet')).data;
  assert.deepEqual(south.sessions.map((x) => x.teacher), ['Tara South']);
  assert.ok(!(await api('northcoord', 'GET', '/studies/sessions/sheet.csv')).data.toString().includes('Sue South'));
  // Asking for another campus can't widen it.
  assert.equal((await api('northcoord', 'GET', '/studies/sessions/sheet?campus=2')).data.sessions.length, 0);
});

test('the CSV has a BOM, escapes cells and defuses spreadsheet formulas', async () => {
  const res = await api('coord', 'GET', '/studies/sessions/sheet.csv');
  assert.match(res.headers.get('content-type'), /text\/csv/);
  assert.match(res.headers.get('content-disposition'), /attachment; filename="bible-study-summary-2026-06-07_to_2026-06-13\.csv"/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual([...res.data.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 byte order mark');
  const rows = parseCsv(res.data.toString('utf8'));
  assert.deepEqual(rows[0], ['Date', 'Teacher', 'Students', 'Material', 'Lesson']);
  assert.equal(rows.length, 5);
  assert.equal(rows.find((r) => r[0] === '2026-06-08')[4], 'x;=1+1', 'a lesson with a semicolon round-trips');
  assert.match(res.data.toString('utf8'), /"x;=1\+1"/, 'and is quoted in the raw file');
  const evil = rows.find((r) => r[0] === '2026-06-13');
  assert.equal(evil[3 + 1], "'=SUM(1+1)", 'a lesson that starts with = gets a quote');
  assert.equal(evil[2], 'John Student; =HYPERLINK("x") O’Neil, Jr.', 'a list that merely contains = is left alone; quotes and commas round-trip');
  assert.equal(rows.find((r) => r[0] === '2026-06-10')[4], "'@Lesson");
  const may = parseCsv((await api('coord', 'GET', '/studies/sessions/sheet.csv?period=last_month')).data.toString('utf8'));
  assert.equal(may[2][2], "'+Plus @At", 'a name that starts with + is quoted');
  assert.ok(!res.data.toString('utf8').includes('PRIVATE NOTE'));
  // The raw bytes carry the escaping (a comma inside a name needs quotes).
  assert.match(res.data.toString('utf8'), /"John Student; =HYPERLINK\(""x""\) O’Neil, Jr\."/);
});

test('posting needs x-mb, a chat the person can open, and sessions to share', async () => {
  const noHeader = await fetch(`${base}/api/studies/sessions/share`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookies.coord }, body: JSON.stringify({ chat_id: teamLeads }) });
  assert.equal(noHeader.status, 403);
  assert.equal((await api('coord', 'POST', '/studies/sessions/share', { chat_id: privateChat })).status, 400, 'a chat they are not in');
  assert.equal((await api('coord', 'POST', '/studies/sessions/share', { chat_id: 9999 })).status, 400);
  assert.equal((await api('coord', 'POST', '/studies/sessions/share', {})).status, 400);
  assert.equal((await api('coord', 'POST', '/studies/sessions/share', { chat_id: teamLeads, period: 'custom', from: '2026-03-01', to: '2026-03-07' })).data.error, 'There are no sessions in that period to share.');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM messages WHERE chat_id IN (?, ?)').get(teamLeads, privateChat).n, 0);
  assert.equal(audits('study.summary.post').length, 0);
});

test('staff who can only see a team chat can’t share into it, and ; is quoted', async () => {
  const chat = db.prepare('SELECT id FROM chats WHERE team_id = ?').get(teamChat).id;
  db.prepare("UPDATE users SET studies = 1 WHERE id = ?").run(U.staff);
  assert.equal((await api('staff', 'GET', '/studies/settings')).data.chats.find((c) => c.id === chat)?.member, false, 'listed for the setting, but not as a member');
  const res = await api('staff', 'POST', '/studies/sessions/share', { chat_id: chat });
  assert.equal(res.status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM messages WHERE chat_id = ?').get(chat).n, 0);
  db.prepare("UPDATE users SET studies = 0 WHERE id = ?").run(U.staff);
  assert.equal(toCsv([['Intro;=1+1']]), '"Intro;=1+1"');
});

test('the post carries the sheet as a chat file only that chat can open', async () => {
  const res = await api('coord', 'POST', '/studies/sessions/share', { chat_id: teamLeads });
  assert.equal(res.status, 200);
  assert.equal(res.data.file, true);
  const msg = db.prepare('SELECT * FROM messages WHERE chat_id = ?').get(teamLeads);
  assert.equal(msg.body, 'Bible studies, Jun 7–13: 4 sessions, 3 people, 2 studies.');
  assert.equal(msg.user_id, U.coord);
  const f = db.prepare('SELECT * FROM message_files WHERE message_id = ?').get(msg.id);
  assert.equal(f.name, 'bible-study-summary-2026-06-07_to_2026-06-13.csv');
  assert.equal(f.chat_id, teamLeads);
  const url = `/chat-files/${f.id}/${encodeURIComponent(f.name)}`;
  // A member who has no Bible studies access can open it (by design); someone outside the chat cannot.
  const member = await api('lead', 'GET', url);
  assert.equal(member.status, 200);
  assert.match(member.headers.get('content-disposition'), /^attachment/);
  assert.deepEqual([...member.data.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.match(member.data.toString('utf8'), /John Student/);
  for (const who of ['vol', 'staff', 'sarah', 'leader']) assert.equal((await api(who, 'GET', url)).status, 404, who);
  assert.equal((await api(null, 'GET', url)).status, 401);
  // The chat shows the message with its file.
  const shown = await api('lead', 'GET', `/chats/${teamLeads}/messages`);
  assert.equal(shown.status, 200);
  assert.equal(shown.data.messages?.at(-1)?.files?.[0]?.name ?? shown.data.at?.(-1)?.files?.[0]?.name, f.name);
});

test('both actions are audited with the period and chat, and no names', async () => {
  const post = audits('study.summary.post');
  assert.equal(post.length, 1);
  assert.deepEqual(JSON.parse(post[0].detail), { period: 'last_week', from: '2026-06-07', to: '2026-06-13', chat_id: teamLeads, sessions: 4, file: true });
  assert.equal(post[0].user_id, U.coord);
  const dl = audits('study.summary.download');
  assert.ok(dl.length >= 2);
  assert.deepEqual(JSON.parse(dl.at(-1).detail), { period: 'last_month', from: '2026-05-01', to: '2026-05-31', sessions: 2 });
  for (const a of [...post, ...dl]) assert.ok(!/Student|Sarah|Tara|John|Sue/.test(a.detail), 'no names in the log');
});

test('an all-campus admin can post too, and posting is limited per hour', async () => {
  assert.equal((await api('admin', 'POST', '/studies/sessions/share', { chat_id: teamLeads, period: 'last_month' })).status, 200);
  assert.equal((await api('nadmin', 'POST', '/studies/sessions/share', { chat_id: teamLeads })).status, 403);
  let last;
  for (let i = 0; i < 12; i++) { last = await api('coord', 'POST', '/studies/sessions/share', { chat_id: teamLeads }); if (last.status === 429) break; }
  assert.equal(last.status, 429);
  assert.equal(audits('study.summary.post').filter((a) => a.user_id === U.coord).length, 10, 'ten posts an hour, then it stops');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM messages WHERE chat_id = ?').get(teamLeads).n, 11);
});

test('in the public demo the message is posted without the file', async () => {
  process.env.MB_PUBLIC_DEMO = '1';
  try {
    const res = await api('admin', 'POST', '/studies/sessions/share', { chat_id: teamLeads });
    assert.equal(res.status, 200);
    assert.equal(res.data.file, false);
    const m = db.prepare('SELECT id FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1').get(teamLeads);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM message_files WHERE message_id = ?').get(m.id).n, 0);
  } finally { delete process.env.MB_PUBLIC_DEMO; }
});
