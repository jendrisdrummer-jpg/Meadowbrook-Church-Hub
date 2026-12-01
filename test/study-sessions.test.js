// Bible study session logging: who may log, the date rules, the chat post and the weekly numbers.
// Own database and a fixed clock (Monday 15 June 2026 at the church), so nothing depends on today's date.
// Weeks run Sunday to Saturday: "this week" is 14 June onward, "last week" is 7 to 13 June.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDb, SCHEMA_VERSION, getSetting } from '../server/db.js';
import { createApp } from '../server/index.js';
import { startSession } from '../server/auth.js';

const TODAY = '2026-06-15';
let server, base, db, upDir;
const cookies = {};
const U = {};
const P = {};
const S = {};
let chatId;

before(async () => {
  db = openDb(':memory:');
  upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-sessions-'));
  server = createApp({ db, uploadDir: upDir, now: () => new Date(`${TODAY}T17:00:00Z`) }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  db.exec(`INSERT INTO campuses (id, name, short_name, timezone) VALUES (1, 'North', 'North', 'America/Chicago'), (2, 'South', 'South', 'America/Chicago');`);
  const person = (key, first, campus) => { P[key] = Number(db.prepare('INSERT INTO people (first_name, last_name, email, phone, campus_id) VALUES (?, ?, ?, ?, ?)').run(first, 'Test', `${key}@example.com`, '555-0199', campus).lastInsertRowid); };
  person('sarah', 'Sarah', 1); person('tom', 'Tom', 1); person('tara', 'Tara', 2); person('john', 'John', 1); person('jane', 'Jane', 1); person('sue', 'Sue', 2); person('vol', 'Vee', 1);
  for (const [key, role, campuses, flag, personKey] of [
    ['admin', 'admin', null, 0], ['coord', 'volunteer', null, 1], ['northcoord', 'volunteer', '[1]', 1], ['southcoord', 'volunteer', '[2]', 1], ['vol', 'volunteer', null, 0, 'vol'],
    ['sarah', 'volunteer', null, 0, 'sarah'], ['tara', 'volunteer', null, 0, 'tara']]) {
    const id = Number(db.prepare('INSERT INTO users (email, role, campus_ids, studies, person_id) VALUES (?, ?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, flag, personKey ? P[personKey] : null).lastInsertRowid);
    U[key] = id;
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, id);
  }
  const mat = Number(db.prepare("INSERT INTO study_materials (title) VALUES ('Foundations')").run().lastInsertRowid);
  const study = (key, teacher, students, campus, started = '2026-01-05') => {
    const id = Number(db.prepare('INSERT INTO studies (material_id, campus_id, started_on) VALUES (?, ?, ?)').run(mat, campus, started).lastInsertRowid);
    db.prepare("INSERT INTO study_people (study_id, person_id, role) VALUES (?, ?, 'teacher')").run(id, P[teacher]);
    for (const s of students) db.prepare("INSERT INTO study_people (study_id, person_id, role) VALUES (?, ?, 'student')").run(id, P[s]);
    S[key] = id;
  };
  study('sarah', 'sarah', ['john'], 1);            // Sarah has an account
  study('tom', 'tom', ['jane'], 1);                // Tom has no account
  study('tara', 'tara', ['sue'], 2);               // at the other campus
  chatId = Number(db.prepare("INSERT INTO chats (kind, name) VALUES ('group', 'Bible study team')").run().lastInsertRowid);
  db.prepare('INSERT INTO chat_members (chat_id, person_id, is_admin) VALUES (?, ?, 0)').run(chatId, P.sarah);
  db.prepare('INSERT INTO chat_members (chat_id, person_id, is_admin) VALUES (?, ?, 1)').run(chatId, P.tara);
});
after(() => { server.close(); fs.rmSync(upDir, { recursive: true, force: true }); });

async function api(who, method, url, body) {
  const res = await fetch(base + '/api' + url, { method, headers: { 'content-type': 'application/json', 'x-mb': '1', ...(who ? { cookie: cookies[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text() };
}
const audits = (action) => db.prepare('SELECT user_id, detail FROM audit_log WHERE action = ? ORDER BY id').all(action);
const chatMessages = () => db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY id').all(chatId);
// Inserts a session straight into the table (for the numbers), without posting anything.
const seed = (study, on, by = U.coord) => db.prepare("INSERT INTO study_sessions (study_id, held_on, students, logged_for, logged_by) VALUES (?, ?, '[]', ?, ?)").run(S[study], on, P[study === 'tara' ? 'tara' : study], by);

test('migration 50 adds the sessions table', () => {
  assert.ok(SCHEMA_VERSION >= 50);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  const cols = db.prepare('PRAGMA table_info(study_sessions)').all().map((c) => c.name);
  for (const c of ['study_id', 'held_on', 'material_title', 'lesson', 'note', 'students', 'logged_for', 'logged_by', 'created_at']) assert.ok(cols.includes(c), c);
});

test('a plain volunteer gets 403 and a teacher cannot log for someone else’s study', async () => {
  assert.equal((await api('vol', 'POST', `/studies/${S.sarah}/sessions`, {})).status, 403);
  assert.equal((await api('vol', 'GET', '/studies/sessions/summary')).status, 403);
  assert.equal((await api('vol', 'GET', '/studies/settings')).status, 403);
  assert.equal((await api('sarah', 'POST', `/studies/${S.tom}/sessions`, { lesson: 'x' })).status, 403);
  assert.equal((await api('sarah', 'POST', `/studies/${S.tara}/sessions`, { lesson: 'x' })).status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM study_sessions').get().n, 0);
  // Writes need the x-mb header like everything else.
  const res = await fetch(`${base}/api/studies/${S.sarah}/sessions`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookies.sarah }, body: '{}' });
  assert.equal(res.status, 403);
});

test('posting is on by default but needs a chat: nothing is posted until a coordinator picks one', async () => {
  const st = (await api('coord', 'GET', '/studies/settings')).data;
  assert.equal(st.post_to_chat, true);
  assert.equal(st.chat_id, null);
  const r = await api('sarah', 'POST', `/studies/${S.sarah}/sessions`, { held_on: '2026-06-01', lesson: 'Lesson 1' });
  assert.equal(r.status, 201);
  assert.equal(r.data.posted, false);
  assert.equal(chatMessages().length, 0);
  assert.equal((await api('sarah', 'DELETE', `/studies/sessions/${r.data.id}`)).status, 200);
});

test('settings: coordinators choose a chat from their team and group chats; turning it off stops posts', async () => {
  // A coordinator who cannot open that chat cannot pick it, and an unknown chat is refused.
  assert.equal((await api('coord', 'PUT', '/studies/settings', { chat_id: chatId })).status, 400);
  assert.equal((await api('coord', 'PUT', '/studies/settings', { chat_id: 9999 })).status, 400);
  assert.equal((await api('coord', 'PUT', '/studies/settings', { post_to_chat: 'yes' })).status, 400);
  // Staff by role can open team chats; a group chat needs membership. Make an admin a member via a person.
  const adminPerson = Number(db.prepare("INSERT INTO people (first_name, last_name, campus_id) VALUES ('Ada', 'Admin', 1)").run().lastInsertRowid);
  db.prepare('UPDATE users SET person_id = ? WHERE id = ?').run(adminPerson, U.admin);
  db.prepare('INSERT INTO chat_members (chat_id, person_id) VALUES (?, ?)').run(chatId, adminPerson);
  const list = (await api('admin', 'GET', '/studies/settings')).data;
  assert.deepEqual(list.chats.map((c) => c.name), ['Bible study team']);
  const set = await api('admin', 'PUT', '/studies/settings', { post_to_chat: true, chat_id: chatId });
  assert.equal(set.status, 200);
  assert.equal(set.data.chat_name, 'Bible study team');
  assert.equal(getSetting(db, 'study_chat_id'), chatId);
  assert.equal(audits('study.settings').length, 1);
  // Coordinators (not just admins) can read and change it once it is set up.
  assert.equal((await api('coord', 'GET', '/studies/settings')).data.chat_id, chatId);
  assert.equal((await api('coord', 'PUT', '/studies/settings', { post_to_chat: false })).status, 200);
  assert.equal((await api('admin', 'PUT', '/studies/settings', { post_to_chat: true })).status, 200);
  // Posting needs a chat: it cannot be left on with none.
  assert.equal((await api('admin', 'PUT', '/studies/settings', { chat_id: null })).status, 400);
});

test('a teacher logs their own study: posts as them in the chat as plain text, leaving the note and contacts out', async () => {
  const r = await api('sarah', 'POST', `/studies/${S.sarah}/sessions`, { lesson: 'Lesson 3, Who is <b>God</b>', note: 'John struggles with mornings', held_on: '2026-06-12' });
  assert.equal(r.status, 201);
  assert.equal(r.data.posted, true);
  const [m] = chatMessages();
  assert.equal(m.body, 'Sarah Test met with John Test: Foundations, Lesson 3, Who is <b>God</b>');
  assert.equal(m.user_id, U.sarah, 'Sarah is in the chat, so it is hers');
  assert.ok(!m.body.includes('mornings') && !m.body.includes('555') && !m.body.includes('example.com'));
  const row = db.prepare('SELECT * FROM study_sessions WHERE id = ?').get(r.data.id);
  assert.equal(row.logged_for, P.sarah);
  assert.equal(row.logged_by, U.sarah);
  assert.equal(row.held_on, '2026-06-12');
  assert.equal(row.material_title, 'Foundations');
  assert.deepEqual(JSON.parse(row.students).map((s) => s.name), ['John Test']);
  const a = audits('study.session_log').at(-1);
  assert.equal(a.user_id, U.sarah);
  assert.ok(!a.detail.includes('mornings'));
  assert.equal(JSON.parse(a.detail).on_behalf, false);
  // Today's own sessions come back for the teacher, with the note.
  const mine = (await api('sarah', 'GET', '/studies/sessions')).data;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].can_edit, true);
  assert.equal(mine[0].note, 'John struggles with mornings');
});

test('a coordinator logs for a teacher with no account: posted as Bible studies, audited as on behalf', async () => {
  const r = await api('coord', 'POST', `/studies/${S.tom}/sessions`, { held_on: '2026-06-10', lesson: 'Lesson 2' });
  assert.equal(r.status, 201);
  const m = chatMessages().at(-1);
  assert.equal(m.user_id, null);
  assert.equal(m.kind, 'study');
  assert.equal(m.body, 'Tom Test met with Jane Test: Foundations, Lesson 2');
  const row = db.prepare('SELECT * FROM study_sessions WHERE id = ?').get(r.data.id);
  assert.equal(row.logged_for, P.tom);
  assert.equal(row.logged_by, U.coord);
  assert.equal(JSON.parse(audits('study.session_log').at(-1).detail).on_behalf, true);
  // The chat shows the sender as "Bible studies".
  const msgs = (await api('sarah', 'GET', `/chats/${chatId}/messages`)).data;
  const list = Array.isArray(msgs) ? msgs : msgs.messages;
  assert.equal(list.find((x) => x.id === m.id).name, 'Bible studies');
});

test('a teacher who is not in the chat is posted as Bible studies; a teacher on a campus a coordinator cannot reach is refused', async () => {
  db.prepare('DELETE FROM chat_members WHERE chat_id = ? AND person_id = ?').run(chatId, P.sarah);
  const r = await api('sarah', 'POST', `/studies/${S.sarah}/sessions`, { held_on: '2026-06-09' });
  assert.equal(r.data.posted, true);
  const m = chatMessages().at(-1);
  assert.equal(m.user_id, null);
  assert.equal(m.body, 'Sarah Test met with John Test: Foundations');
  db.prepare('INSERT INTO chat_members (chat_id, person_id) VALUES (?, ?)').run(chatId, P.sarah);
  // Campus scoping follows studies: the North coordinator cannot log for a South study.
  assert.equal((await api('northcoord', 'POST', `/studies/${S.tara}/sessions`, {})).status, 403);
  assert.equal((await api('southcoord', 'POST', `/studies/${S.tara}/sessions`, { held_on: '2026-06-08' })).status, 201);
});

test('the date rules: today by default, not in the future, no more than 60 days back, no repeats', async () => {
  const ok = await api('coord', 'POST', `/studies/${S.tom}/sessions`, {});
  assert.equal(ok.status, 201);
  assert.equal(db.prepare('SELECT held_on FROM study_sessions WHERE id = ?').get(ok.data.id).held_on, TODAY);
  assert.equal((await api('coord', 'POST', `/studies/${S.tom}/sessions`, {})).status, 409, 'same study, same day');
  assert.equal((await api('coord', 'POST', `/studies/${S.tom}/sessions`, { held_on: '2026-06-16' })).status, 400);
  assert.equal((await api('coord', 'POST', `/studies/${S.tom}/sessions`, { held_on: '2026-02-30' })).status, 400);
  assert.equal((await api('coord', 'POST', `/studies/${S.tom}/sessions`, { held_on: '2026-04-15' })).status, 400, '61 days back');
  assert.equal((await api('coord', 'POST', `/studies/${S.tom}/sessions`, { held_on: '2026-04-16' })).status, 201, '60 days back');
});

test('text limits and who took part', async () => {
  const long = await api('coord', 'POST', `/studies/${S.tom}/sessions`, { held_on: '2026-05-20', note: 'x'.repeat(281) });
  assert.equal(long.status, 400);
  assert.match(long.data.error, /280/);
  assert.equal((await api('coord', 'POST', `/studies/${S.tom}/sessions`, { held_on: '2026-05-20', lesson: 'x'.repeat(121) })).status, 400);
  assert.equal((await api('coord', 'POST', `/studies/${S.tom}/sessions`, { held_on: '2026-05-20', student_ids: [P.john] })).status, 400, 'not a student here');
  assert.equal((await api('coord', 'POST', `/studies/${S.tom}/sessions`, { held_on: '2026-05-20', student_ids: [] })).status, 400);
  assert.equal((await api('coord', 'POST', `/studies/${S.tom}/sessions`, { held_on: '2026-05-20', teacher_id: P.sarah })).status, 400, 'not this study’s teacher');
  assert.equal((await api('sarah', 'POST', `/studies/${S.sarah}/sessions`, { held_on: '2026-05-20', teacher_id: P.tom })).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM study_sessions WHERE held_on = ?').get('2026-05-20').n, 0);
});

test('edit and delete: whoever logged it (still teaching) or a coordinator; audited without the note', async () => {
  const id = (await api('sarah', 'POST', `/studies/${S.sarah}/sessions`, { held_on: '2026-05-25', lesson: 'Lesson 9' })).data.id;
  const posts = chatMessages().length;
  assert.equal((await api('sarah', 'PATCH', `/studies/sessions/${id}`, { lesson: 'Lesson 10', note: 'secret words' })).status, 200);
  assert.equal(db.prepare('SELECT lesson FROM study_sessions WHERE id = ?').get(id).lesson, 'Lesson 10');
  assert.equal(chatMessages().length, posts, 'editing never touches the chat');
  const upd = audits('study.session_update').at(-1);
  assert.deepEqual(JSON.parse(upd.detail).fields.sort(), ['lesson', 'note']);
  assert.ok(!upd.detail.includes('secret'));
  // Not another teacher, not a volunteer, not a coordinator at another campus.
  assert.equal((await api('tara', 'PATCH', `/studies/sessions/${id}`, { lesson: 'x' })).status, 403);
  assert.equal((await api('vol', 'DELETE', `/studies/sessions/${id}`)).status, 403);
  assert.equal((await api('southcoord', 'DELETE', `/studies/sessions/${id}`)).status, 403);
  assert.equal((await api('sarah', 'PATCH', `/studies/sessions/${id}`, { held_on: '2026-06-16' })).status, 400);
  assert.equal((await api('coord', 'PATCH', `/studies/sessions/${id}`, { note: 'y'.repeat(300) })).status, 400);
  // A coordinator can edit anyone's, and delete.
  assert.equal((await api('coord', 'PATCH', `/studies/sessions/${id}`, { lesson: 'Lesson 11' })).status, 200);
  // A teacher taken off the study can no longer touch what they logged.
  db.prepare("UPDATE study_people SET removed_at = datetime('now') WHERE study_id = ? AND person_id = ?").run(S.sarah, P.sarah);
  assert.equal((await api('sarah', 'DELETE', `/studies/sessions/${id}`)).status, 403);
  db.prepare('UPDATE study_people SET removed_at = NULL WHERE study_id = ? AND person_id = ?').run(S.sarah, P.sarah);
  assert.equal((await api('sarah', 'DELETE', `/studies/sessions/${id}`)).status, 200);
  assert.equal(audits('study.session_delete').at(-1).detail.includes(`"id":${id}`), true);
  assert.equal((await api('sarah', 'DELETE', `/studies/sessions/${id}`)).status, 404);
});

test('a study with sessions logged cannot be deleted by mistake', async () => {
  const r = await api('admin', 'DELETE', `/studies/${S.tom}`);
  assert.equal(r.status, 409);
  assert.ok(db.prepare('SELECT 1 FROM studies WHERE id = ?').get(S.tom));
});

test('the numbers: last week, this week so far, twelve weeks, active studies and quiet teachers, all from fixed dates', async () => {
  db.exec('DELETE FROM study_sessions');
  // This week (Sun 14 and Mon 15 June): 2. Last week (7 to 13 June): 3, with edges on Sunday and Saturday.
  seed('sarah', '2026-06-15'); seed('tom', '2026-06-14');
  seed('sarah', '2026-06-13'); seed('tom', '2026-06-07'); seed('tara', '2026-06-10');
  // Older weeks: one on 31 May to 6 June, none the week before, two on 17 to 23 May.
  seed('sarah', '2026-06-06'); seed('sarah', '2026-05-19'); seed('tom', '2026-05-17');
  // The week before the 12 shown (starting 22 March), and the first shown (22 March to 28 March).
  seed('sarah', '2026-03-21'); seed('sarah', '2026-03-22');
  const d = (await api('admin', 'GET', '/studies/sessions/summary')).data;
  assert.equal(d.today, TODAY);
  assert.deepEqual(d.last_week, { start: '2026-06-07', end: '2026-06-13', count: 3 });
  assert.deepEqual(d.this_week, { start: '2026-06-14', count: 2 });
  assert.equal(d.weeks.length, 12);
  assert.equal(d.weeks[0].week, '2026-03-22');
  assert.equal(d.weeks.at(-1).week, '2026-06-07');
  assert.deepEqual(d.weeks.map((w) => w.count), [1, 0, 0, 0, 0, 0, 0, 0, 2, 0, 1, 3]);
  assert.equal(d.active_studies, 3);
  // Campus filter: just North, then just South.
  assert.equal((await api('admin', 'GET', '/studies/sessions/summary?campus=1')).data.last_week.count, 2);
  assert.equal((await api('admin', 'GET', '/studies/sessions/summary?campus=2')).data.last_week.count, 1);
  // A coordinator limited to South sees only South's numbers.
  assert.equal((await api('southcoord', 'GET', '/studies/sessions/summary')).data.last_week.count, 1);
});

test('teachers who have not logged in three weeks, with new studies given time to start', async () => {
  db.exec('DELETE FROM study_sessions');
  seed('sarah', '2026-05-26'); // 20 days before the 15th: counts as within three weeks
  seed('tara', '2026-05-24'); // 22 days: too long ago
  db.prepare("UPDATE studies SET started_on = '2026-06-10' WHERE id = ?").run(S.tom); // started this week: not quiet yet
  let d = (await api('coord', 'GET', '/studies/sessions/summary')).data;
  assert.deepEqual(d.quiet_teachers.map((t) => t.name), ['Tara Test']);
  assert.equal(d.quiet_teachers[0].last_session_on, '2026-05-24');
  db.prepare("UPDATE studies SET started_on = '2026-01-05' WHERE id = ?").run(S.tom);
  d = (await api('coord', 'GET', '/studies/sessions/summary')).data;
  assert.deepEqual(d.quiet_teachers.map((t) => t.name), ['Tom Test', 'Tara Test'], 'never logged comes first');
  assert.equal(d.quiet_teachers[0].last_session_on, null);
  assert.equal(d.quiet_teachers[0].has_account, false);
  // A finished study is not waiting on anyone.
  db.prepare("UPDATE studies SET status = 'finished', finished_on = '2026-06-01' WHERE id = ?").run(S.tom);
  d = (await api('coord', 'GET', '/studies/sessions/summary')).data;
  assert.deepEqual(d.quiet_teachers.map((t) => t.name), ['Tara Test']);
  db.prepare("UPDATE studies SET status = 'active', finished_on = NULL WHERE id = ?").run(S.tom);
});

test('the recent list: coordinators see every study they reach, a teacher only their own, newest first', async () => {
  db.exec('DELETE FROM study_sessions');
  seed('sarah', '2026-06-12'); seed('tom', '2026-06-13'); seed('tara', '2026-06-11');
  assert.deepEqual((await api('coord', 'GET', '/studies/sessions')).data.map((x) => x.held_on), ['2026-06-13', '2026-06-12', '2026-06-11']);
  assert.equal((await api('northcoord', 'GET', '/studies/sessions')).data.length, 2);
  assert.equal((await api('sarah', 'GET', '/studies/sessions')).data.length, 1);
  assert.equal((await api('tara', 'GET', '/studies/sessions')).data.length, 1);
  assert.equal((await api('vol', 'GET', '/studies/sessions')).data.length, 0);
  assert.equal((await api('coord', 'GET', `/studies/sessions?study=${S.tom}&limit=1`)).data.length, 1);
});

test('people merge moves the sessions to the kept person', async () => {
  const dup = Number(db.prepare("INSERT INTO people (first_name, last_name, campus_id) VALUES ('Tommy', 'Test', 1)").run().lastInsertRowid);
  db.prepare('UPDATE study_sessions SET logged_for = ? WHERE study_id = ?').run(dup, S.tom);
  db.prepare('UPDATE study_sessions SET students = ? WHERE study_id = ?').run(JSON.stringify([{ id: P.jane, name: 'Jane Test' }, { id: dup, name: 'Tommy Test' }]), S.tom);
  const r = await api('admin', 'POST', `/people/${P.tom}/merge`, { duplicate_id: dup });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(db.prepare('SELECT logged_for FROM study_sessions WHERE study_id = ?').get(S.tom).logged_for, P.tom);
  assert.deepEqual(JSON.parse(db.prepare('SELECT students FROM study_sessions WHERE study_id = ?').get(S.tom).students), [{ id: P.jane, name: 'Jane Test' }, { id: P.tom, name: 'Tommy Test' }], 'student ids follow the kept person, in order');
});

test('who may change the chat setting: the coordinator switch or an admin; staff without the switch cannot', async () => {
  // The Bible study team leader is the coordinator: the person with the Bible studies switch, led by a team here.
  const team = (name) => Number(db.prepare('INSERT INTO teams (name) VALUES (?)').run(name).lastInsertRowid);
  const lead = (key, teamId, role, campuses, flag) => {
    P[key] = Number(db.prepare('INSERT INTO people (first_name, last_name, campus_id) VALUES (?, ?, 1)').run(key, 'Lead').lastInsertRowid);
    db.prepare('INSERT INTO team_members (team_id, person_id, is_leader) VALUES (?, ?, 1)').run(teamId, P[key]);
    U[key] = Number(db.prepare('INSERT INTO users (email, role, campus_ids, studies, person_id) VALUES (?, ?, ?, ?, ?)').run(`${key}@mb.org`, role, campuses, flag, P[key]).lastInsertRowid);
    startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies[key] = v.split(';')[0]; } }, U[key]);
  };
  lead('studylead', team('Bible study'), 'leader', null, 1);          // leads the Bible study team, has the switch
  lead('musiclead', team('Worship band'), 'leader', null, 0);         // leads another team
  lead('northadmin', team('Ushers'), 'admin', '[1]', 0);              // campus-limited admin: not allowed
  lead('staffplain', team('Office'), 'staff', null, 0);               // staff without the coordinator switch
  lead('staffcoord', team('Welcome'), 'staff', null, 1);              // staff who is also the coordinator
  const before = getSetting(db, 'study_chat_post', true);
  const set = (who, v, hdr = true) => fetch(`${base}/api/studies/settings`, { method: 'PUT', headers: { 'content-type': 'application/json', ...(hdr ? { 'x-mb': '1' } : {}), cookie: cookies[who] }, body: JSON.stringify({ post_to_chat: v }) });
  // Cannot: another team's leader, a teacher, a plain member (and nothing changes).
  for (const who of ['musiclead', 'sarah', 'vol', 'staffplain', 'northadmin']) {
    assert.equal((await set(who, !before)).status, 403, who);
    if (!['staffplain', 'northadmin'].includes(who)) assert.equal((await api(who, 'GET', '/studies/settings')).status, 403, who);
  }
  // Staff can open the page and read the setting, but are told they can't change it.
  const sg = await api('staffplain', 'GET', '/studies/settings');
  assert.equal(sg.status, 200);
  assert.equal(sg.data.can_change, false);
  assert.equal(getSetting(db, 'study_chat_post', true), before);
  // x-mb is still required.
  assert.equal((await set('studylead', !before, false)).status, 403);
  assert.equal(getSetting(db, 'study_chat_post', true), before);
  // Can: the Bible study team leader, a campus-limited coordinator, staff who hold the switch, an all-campus admin.
  const audited = audits('study.settings').length;
  assert.equal((await api('studylead', 'GET', '/studies/settings')).data.can_change, true);
  for (const who of ['studylead', 'northcoord', 'admin', 'staffcoord']) {
    assert.equal((await set(who, false)).status, 200, who);
  }
  assert.equal(audits('study.settings').length, audited + 4, 'every change is audited');
  assert.equal(getSetting(db, 'study_chat_post', true), false, 'each change took effect');
  assert.equal((await api('admin', 'PUT', '/studies/settings', { post_to_chat: true })).status, 200);
});

test('links in a lesson are left out of the chat post', async () => {
  db.exec('DELETE FROM study_sessions'); db.exec('DELETE FROM messages');
  const r = await api('sarah', 'POST', `/studies/${S.sarah}/sessions`, { lesson: 'Lesson 2 https://example.com/x', held_on: '2026-06-10' });
  assert.equal(r.status, 201);
  assert.equal(r.data.posted, true);
  const [m] = chatMessages();
  assert.ok(!m.body.includes('http'), m.body);
  assert.match(m.body, /Lesson 2$/);
});

test('chat posts are limited to ten an hour per account; the session still saves', async () => {
  db.exec('DELETE FROM study_sessions'); db.exec('DELETE FROM messages');
  db.exec('DELETE FROM audit_log');
  const days = Array.from({ length: 11 }, (_, i) => `2026-06-${String(i + 1).padStart(2, '0')}`);
  for (const d of days.slice(0, 10)) assert.equal((await api('sarah', 'POST', `/studies/${S.sarah}/sessions`, { held_on: d })).data.posted, true);
  assert.equal(chatMessages().length, 10);
  const r = await api('sarah', 'POST', `/studies/${S.sarah}/sessions`, { held_on: days[10] });
  assert.equal(r.status, 201);
  assert.equal(r.data.posted, false);
  assert.equal(chatMessages().length, 10);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM study_sessions').get().n, 11);
});

test('quiet list: last session counts only studies the coordinator reaches, and archived teachers are left out', async () => {
  db.exec('DELETE FROM study_sessions');
  P.walt = Number(db.prepare("INSERT INTO people (first_name, last_name, campus_id) VALUES ('Walt', 'Test', 1)").run().lastInsertRowid);
  const mk = (campus) => { const id = Number(db.prepare('INSERT INTO studies (campus_id, started_on) VALUES (?, ?)').run(campus, '2026-01-05').lastInsertRowid); db.prepare("INSERT INTO study_people (study_id, person_id, role) VALUES (?, ?, 'teacher')").run(id, P.walt); return id; };
  mk(1); const south = mk(2);
  db.prepare("INSERT INTO study_sessions (study_id, held_on, students, logged_for, logged_by) VALUES (?, '2026-04-01', '[]', ?, ?)").run(south, P.walt, U.coord);
  const walt = async (who) => (await api(who, 'GET', '/studies/sessions/summary')).data.quiet_teachers.find((t) => t.name === 'Walt Test');
  assert.equal((await walt('northcoord')).last_session_on, null, 'South session is not visible to a North coordinator');
  assert.equal((await walt('coord')).last_session_on, '2026-04-01');
  db.prepare('UPDATE people SET archived = 1 WHERE id = ?').run(P.walt);
  assert.equal(await walt('coord'), undefined);
  db.prepare('UPDATE people SET archived = 0 WHERE id = ?').run(P.walt);
});

test('logged_by says "A coordinator" for an account with no person, never an email', async () => {
  db.exec('DELETE FROM study_sessions');
  const r = await api('coord', 'POST', `/studies/${S.tom}/sessions`, { held_on: '2026-06-09' });
  assert.equal(r.status, 201);
  const list = (await api('sarah', 'GET', `/studies/sessions?study=${S.sarah}`)).data;
  assert.equal(list.length, 0);
  const mine = (await api('coord', 'GET', `/studies/sessions?study=${S.tom}`)).data;
  assert.equal(mine[0].logged_by, 'A coordinator');
  assert.ok(!JSON.stringify(mine).includes('coord@'));
});

// ---- the chat setting: campus reach, reused chat ids, and what a person who can't open the chat is told
test('a campus-limited coordinator\'s chat only gets sessions from their campuses; a chat they can\'t open can\'t be picked', async () => {
  db.exec('DELETE FROM study_sessions; DELETE FROM messages');
  // A North-only coordinator who is in the chat. A North-only coordinator who isn't can't pick it.
  P.nlead = Number(db.prepare("INSERT INTO people (first_name, last_name, campus_id) VALUES ('Nora', 'Lead', 1)").run().lastInsertRowid);
  U.nlead = Number(db.prepare("INSERT INTO users (email, role, campus_ids, studies, person_id) VALUES ('nlead@mb.org', 'volunteer', '[1]', 1, ?)").run(P.nlead).lastInsertRowid);
  startSession(db, { secure: false }, { setHeader: (_k, v) => { cookies.nlead = v.split(';')[0]; } }, U.nlead);
  const other = Number(db.prepare("INSERT INTO chats (kind, name) VALUES ('group', 'Not for Nora')").run().lastInsertRowid);
  assert.equal((await api('nlead', 'PUT', '/studies/settings', { chat_id: other })).status, 400, 'a chat she can\'t open');
  db.prepare('INSERT INTO chat_members (chat_id, person_id) VALUES (?, ?)').run(chatId, P.nlead);
  const put = await api('nlead', 'PUT', '/studies/settings', { post_to_chat: true, chat_id: chatId });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  assert.deepEqual(getSetting(db, 'study_chat_campuses'), [1]);
  const north = await api('coord', 'POST', `/studies/${S.tom}/sessions`, { held_on: '2026-06-08' });
  const south = await api('coord', 'POST', `/studies/${S.tara}/sessions`, { held_on: '2026-06-08' });
  assert.equal(north.data.posted, true);
  assert.equal(south.status, 201, 'the session itself still saves');
  assert.equal(south.data.posted, false);
  assert.equal(chatMessages().length, 1);
  // An all-campus coordinator saving it lifts the limit.
  assert.equal((await api('coord', 'PUT', '/studies/settings', { chat_id: chatId })).status, 200);
  assert.equal(getSetting(db, 'study_chat_campuses'), null);
  const south2 = await api('coord', 'POST', `/studies/${S.tara}/sessions`, { held_on: '2026-06-09' });
  assert.equal(south2.data.posted, true);
});

test('a person who can\'t open the chat isn\'t shown its name and can\'t turn posting on for it', async () => {
  // northcoord is not in the chat.
  const g = (await api('northcoord', 'GET', '/studies/settings')).data;
  assert.equal(g.chat_id, chatId);
  assert.equal(g.chat_name, '', 'no name for a chat they can\'t open');
  assert.equal((await api('coord', 'PUT', '/studies/settings', { post_to_chat: false })).status, 200);
  const on = await api('northcoord', 'PUT', '/studies/settings', { post_to_chat: true });
  assert.equal(on.status, 400);
  assert.match(on.data.error, /can’t open/);
  assert.equal(getSetting(db, 'study_chat_post', true), false);
  // Turning posting off or picking a chat they can open is fine for them; a member sees the name.
  assert.equal((await api('nlead', 'GET', '/studies/settings')).data.chat_name, 'Bible study team');
  assert.equal((await api('admin', 'PUT', '/studies/settings', { post_to_chat: true })).status, 200);
});

test('deleting the chat clears the setting, so a new chat that reuses its id is never posted to', async () => {
  db.exec('DELETE FROM study_sessions; DELETE FROM messages');
  const adminPerson = db.prepare('SELECT person_id FROM users WHERE id = ?').get(U.admin).person_id;
  const made = Number(db.prepare("INSERT INTO chats (kind, name) VALUES ('group', 'Temporary')").run().lastInsertRowid);
  db.prepare('INSERT INTO chat_members (chat_id, person_id, is_admin) VALUES (?, ?, 1)').run(made, adminPerson);
  assert.equal((await api('admin', 'PUT', '/studies/settings', { post_to_chat: true, chat_id: made })).status, 200);
  assert.equal((await api('admin', 'DELETE', `/chats/${made}`)).status, 200);
  assert.equal(getSetting(db, 'study_chat_id', null), null);
  assert.equal(getSetting(db, 'study_chat_post', true), false);
  const reuse = Number(db.prepare("INSERT INTO chats (kind, name) VALUES ('group', 'Something else')").run().lastInsertRowid);
  const r = await api('coord', 'POST', `/studies/${S.tom}/sessions`, { held_on: '2026-06-10' });
  assert.equal(r.data.posted, false);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM messages WHERE chat_id = ?').get(reuse).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM messages WHERE chat_id = ?').get(chatId).n, 0);
  // Put it back for anyone running after.
  assert.equal((await api('admin', 'PUT', '/studies/settings', { post_to_chat: true, chat_id: chatId })).status, 200);
});
