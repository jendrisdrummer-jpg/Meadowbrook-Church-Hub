// Browser smoke and regression check: seeds a throwaway demo database, starts the hub on a free
// port, and visits every main page of the hub and the member app as an admin, a campus staffer
// and a volunteer, at desktop and phone sizes. For each page it records script errors, server
// errors (5xx), "Something went wrong" screens and sideways scrolling on phones, and saves a
// screenshot. It also fails a phone page where text is squeezed under 40px wide and runs past 3 lines
// (the letter-by-letter symptom), and seeds long names and repeating services (ui-smoke-seed.mjs).
// Exit code 1 if anything failed.
//
//   npm run test:ui                  # screenshots and report in data/ui-smoke/
//   npm run test:ui -- --only=app    # just the member app (or --only=hub)
//   npm run test:ui -- --only=twostep  # just the two-step sign-in walk-through
//
// Needs Playwright and a Chromium. It's not a project dependency (nothing extra ships to Render):
// it uses a copy installed globally (npm i -g playwright && npx playwright install chromium),
// or the one in Claude Code's cloud sessions. Nothing here talks to a paid service.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { seedLongContent } from './ui-smoke-seed.mjs';
import { base32Decode, hotp, totpStep } from '../server/mfa.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const step = (m) => { if (process.env.UI_SMOKE_STEPS) console.error(`[step ${new Date().toISOString().slice(11, 19)}] ${m}`); };
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7);
// UI_SMOKE_OUT lets a run save its screenshots somewhere else (for review); --only=website runs just the Website checks (admin only).
const out = process.env.UI_SMOKE_OUT || path.join(root, 'data', 'ui-smoke');

function loadPlaywright() {
  const places = [root, process.env.PLAYWRIGHT_PATH, '/opt/node22/lib/node_modules'];
  try { places.push(execSync('npm root -g', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()); } catch { /* no npm */ }
  for (const p of places.filter(Boolean)) {
    try { return createRequire(path.join(p, 'noop.js'))('playwright'); } catch { /* try the next */ }
  }
  console.error('Playwright isn’t installed. Run: npm i -g playwright && npx playwright install chromium');
  process.exit(2);
}

const toastHas = async (page, text) => { try { await page.waitForFunction((t) => [...document.querySelectorAll('.toast')].some((x) => x.textContent.includes(t)), text, { timeout: 3000 }); return true; } catch { return false; } };

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

const HUB = ['/', '/my', '/chat', '/tasks', '/help', '/people', '/teams', '/groups', '/groups/1', '/studies', '/attendance', '/services', '/schedule', '/songs',
  '/events', '/calendar', '/templates', '/giving', '/media', '/media/stats', '/media/setup', '/connect', '/connect?tab=signups', '/forms', '/forms/new', '/forms/1', '/forms/1/responses', '/announcements', '/app-builder', '/website', '/website/pages', '/website/theme', '/website/images', '/website/settings/general', '/website/settings/seo', '/stations', '/settings', '/settings/accounts', '/settings/checks',
  '/classes', '/classes/1', '/classes/1/steps', '/classes/1/people', '/classes/1/managers', '/classes/1/details', '/classes/1/attendance/1', '/classes/2', '/classes/2/people'];
const APP = ['/', '/serve', '/events', '/watch', '/give', '/more', '/delete-account', '/help', '/tasks', '/chat', '/form/volunteer-interest', '/classes', '/classes/1', '/classes/1/1', '/classes/1/5', '/classes/1/6'];
// leader and finance are added to the throwaway database below; the others come from the demo seed.
const ACCOUNTS = [['admin', 'pastor@meadowbrook.church'], ['staff', 'south@meadowbrook.church'], ['volunteer', 'volunteer@meadowbrook.church'],
  ['leader', 'leader@meadowbrook.church'], ['finance', 'finance@meadowbrook.church'], ['coordinator', 'coordinator@meadowbrook.church'], ['coursemgr', 'coursemgr@meadowbrook.church'], ['groupsteam', 'groupsteam@meadowbrook.church'], ['siteeditor', 'siteeditor@meadowbrook.church']];
// The sidebar each role should see. The sidebar has four direct links, then areas that open their own sub-menu
// (one visible item makes an area a plain link; none hides it). Rules: min role per item, Giving needs the Finance
// flag, Announcements the announce flag. Each role lists the pages it can open; AREAS puts them in menu order.
const EVERYDAY = ['Home', 'My schedule', 'Calendar', 'Chat', 'Tasks']; // Calendar only for roles that see it (navWant drops it for the rest)
// The run sets the church's own word for small groups (Settings → Church), so every screen shows it.
const GROUPS = 'Life groups';
const AREAS = [
  ['people', 'People', ['People', 'Teams', GROUPS, 'Connect cards']],
  ['sundays', 'Sundays', ['Services', 'Volunteer schedule', 'Songs', 'Templates', 'Attendance', 'Take attendance', 'Kids check-in', 'Check-in iPads']],
  ['grow', 'Grow', ['Courses', 'Bible studies']],
  ['outreach', 'Outreach', ['Events', 'Announcements', 'Forms']],
  ['online', 'Online', ['Media', 'App', 'Website']],
  ['giving', 'Giving', ['Giving']],
];
const NAV_PAGES = {
  volunteer: [GROUPS, 'Services'],
  finance: [GROUPS, 'Services', 'Giving'],
  // A volunteer-level account with the Bible studies coordinator switch: the page, and nothing else extra.
  coordinator: [GROUPS, 'Bible studies', 'Services'],
  // A volunteer-level account with the Course managers switch (North only; created by the demo seed): the Courses page, and nothing else extra.
  coursemgr: [GROUPS, 'Courses', 'Services'],
  // A volunteer-level account with the small groups team switch: the groups page, and nothing else extra.
  groupsteam: [GROUPS, 'Services'],
  // A volunteer-level account with the Edit the website switch: the Website page, and nothing else extra.
  siteeditor: [GROUPS, 'Services', 'Website'],
  leader: ['People', 'Teams', GROUPS, 'Courses', 'Services', 'Attendance', 'Volunteer schedule', 'Songs', 'Calendar', 'Connect cards'], // leaders see the leaders' calendar; no Kids check-in: a leader needs an admin's tick for it
  staff: ['People', 'Teams', GROUPS, 'Bible studies', 'Courses', 'Services', 'Attendance', 'Volunteer schedule', 'Songs', 'Templates', 'Calendar', 'Events', 'Forms', 'Connect cards', 'Media', 'Kids check-in', 'Check-in iPads'],
  admin: ['People', 'Teams', GROUPS, 'Bible studies', 'Courses', 'Services', 'Attendance', 'Volunteer schedule', 'Songs', 'Templates', 'Calendar', 'Events', 'Announcements', 'Forms', 'Connect cards', 'Media', 'App', 'Website', 'Kids check-in', 'Check-in iPads'],
};
// What the top level should list for a role, and what each area with two or more pages should open to.
function navWant(who) {
  const pages = NAV_PAGES[who];
  const top = EVERYDAY.filter((n) => n !== 'Calendar' || pages.includes('Calendar'));
  const opens = [];
  for (const [key, name, items] of AREAS) {
    const mine = items.filter((i) => pages.includes(i));
    if (mine.length === 1) top.push(mine[0]);
    else if (mine.length > 1) { top.push(name); opens.push({ key, name, items: mine }); }
  }
  return { top, opens };
}
let smokeLongPerson = 0; // the person with the very long name and email
let smokeLongService = 0; // a service whose roll includes long unbroken names
let smokeStudyPerson = 0; // a teacher with studies, to open their page
const SIZES = [['desktop', { width: 1360, height: 900 }], ['phone', { width: 390, height: 844, isMobile: true, hasTouch: true }]];

// A stand-in for Google's secret iCal address (nothing leaves this machine). It builds a calendar around the real clock's
// month so the Calendar page has something to show: a repeating second-Tuesday meeting, a three-day all-day event, a busy
// day, a private event, markup in a title, long words, a cancelled event. It records every request so the run can check
// the Hub only ever sends GET.
const SMOKE_SECRET = 'smokesecret-7731';
function smokeCalendar() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1;
  const pad = (n) => String(n).padStart(2, '0');
  const ym = `${y}${pad(m)}`;
  const firstTue = 1 + ((2 - new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 7) % 7);
  const tz = 'TZID=America/Chicago';
  const ev = (uid, lines) => ['BEGIN:VEVENT', `UID:${uid}@smoke`, 'DTSTAMP:20260101T000000Z', ...lines, 'END:VEVENT'];
  const busyDay = [1, 2, 3, 4, 5].flatMap((n) => ev(`busy${n}`, [`DTSTART;${tz}:${ym}12T${pad(7 + n)}0000`, `DTEND;${tz}:${ym}12T${pad(8 + n)}0000`, `SUMMARY:Busy day thing ${n}`]));
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Smoke//EN', 'X-WR-CALNAME:Smoke', 'X-WR-TIMEZONE:America/Chicago',
    ...ev('team', [`DTSTART;${tz}:${ym}${pad(firstTue + 7)}T190000`, `DTEND;${tz}:${ym}${pad(firstTue + 7)}T203000`, 'RRULE:FREQ=MONTHLY;BYDAY=2TU', 'SUMMARY:Team meeting', 'LOCATION:Fellowship hall\\, room 2',
      'DESCRIPTION:Monthly team meeting.\\nBring your notes.', 'ATTENDEE;CN=Pat:mailto:pat@example.org']),
    ...ev('retreat', [`DTSTART;VALUE=DATE:${ym}07`, `DTEND;VALUE=DATE:${ym}10`, 'SUMMARY:Men’s retreat']),
    ...ev('worship', [`DTSTART;${tz}:${ym}01T090000`, `DTEND;${tz}:${ym}01T103000`, 'RRULE:FREQ=WEEKLY;BYDAY=SU', 'SUMMARY:Sunday worship']),
    ...ev('counsel', [`DTSTART;${tz}:${ym}15T100000`, `DTEND;${tz}:${ym}15T110000`, 'CLASS:PRIVATE', 'SUMMARY:Counseling: A. Person', 'LOCATION:Study', 'DESCRIPTION:Never shown']),
    ...ev('markup', [`DTSTART;${tz}:${ym}20T180000`, `DTEND;${tz}:${ym}20T200000`, 'SUMMARY:<img src=x onerror=alert(1)> Youth & friends "night"', 'DESCRIPTION:<script>alert(2)</script> Supercalifragilisticexpialidocious' + 'x'.repeat(80)]),
    ...ev('long', [`DTSTART;${tz}:${ym}22T120000`, `DTEND;${tz}:${ym}22T130000`, 'SUMMARY:An exceptionally long event title that goes on and on to see how it wraps on a small phone screen without pushing the page sideways']),
    ...ev('gone', [`DTSTART;${tz}:${ym}25T120000`, 'STATUS:CANCELLED', 'SUMMARY:Cancelled thing']),
    ...busyDay,
    'END:VCALENDAR',
  ];
  return lines.join('\r\n') + '\r\n';
}
async function startFakeCalendar() {
  const seen = [];
  const srv = http.createServer((req, res) => { seen.push({ method: req.method, url: req.url }); res.writeHead(200, { 'content-type': 'text/calendar' }).end(smokeCalendar()); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { seen, base: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() };
}

async function main() {
  const { chromium } = loadPlaywright();
  // Inside data/ (git-ignored): the demo seed refuses to write anywhere else.
  fs.mkdirSync(path.join(root, 'data', 'ui-smoke-work'), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(root, 'data', 'ui-smoke-work', 'run-'));
  const env = { ...process.env, MB_DB: path.join(tmp, 'demo.db'), MB_UPLOADS: path.join(tmp, 'uploads'), MB_DEV_LOGIN: '1',
    // Two-step sign-in is switched on for the whole run, with a throwaway key. Test sign-in is exempt from it (as it must stay),
    // so every other check signs in exactly as before; only the two-step section below uses a real first step.
    MB_MFA_KEY: crypto.randomBytes(32).toString('hex') };
  // Never reach real outside services from a test run.
  for (const k of ['RENDER', 'MB_CALENDAR_SOURCE_URL', 'MB_CALENDAR_TEST_BASE', 'STRIPE_SECRET_KEY', 'MUX_TOKEN_ID', 'MUX_TOKEN_SECRET', 'MB_DAILY_API_KEY', 'YOUTUBE_API_KEY', 'MB_SMTP_HOST', 'GOOGLE_CLIENT_ID']) delete env[k];
  execSync('node --disable-warning=ExperimentalWarning scripts/seed-demo.js', { cwd: root, env, stdio: 'ignore' });
  {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(env.MB_DB);
    db.prepare("INSERT INTO users (email, role) VALUES ('leader@meadowbrook.church', 'leader')").run();
    // Signed up on its own and not linked to a person yet: sees only public things (audit M4).
    db.prepare("INSERT INTO users (email, role, theme) VALUES ('waiting@meadowbrook.church', 'volunteer', 'device')").run();
    // A brand-new self sign-up: linked to a new guest person at once, but waiting until staff confirm them.
    const newbie = Number(db.prepare("INSERT INTO people (first_name, last_name, email, status, signed_up_at) VALUES ('Sam', 'Signedup', 'signup@meadowbrook.church', 'guest', '2026-11-30 10:00:00')").run().lastInsertRowid);
    db.prepare("INSERT INTO users (email, role, person_id, theme) VALUES ('signup@meadowbrook.church', 'volunteer', ?, 'device')").run(newbie);
    // People who will ask to delete their account (one per colour scheme, linked), and one waiting account: they are used up at the end.
    for (const scheme of ['light', 'dark']) {
      const pid = Number(db.prepare(`INSERT INTO people (first_name, last_name, email, status) VALUES ('Lee', 'Leaving${scheme}', 'leaver-${scheme}@meadowbrook.church', 'member')`).run().lastInsertRowid);
      db.prepare("INSERT INTO users (email, role, person_id, theme) VALUES (?, 'volunteer', ?, 'device')").run(`leaver-${scheme}@meadowbrook.church`, pid);
    }
    db.prepare("INSERT INTO users (email, role, theme) VALUES ('waitleaver@meadowbrook.church', 'volunteer', 'device')").run();
    db.prepare("INSERT INTO users (email, role, finance) VALUES ('finance@meadowbrook.church', 'volunteer', 1)").run();
    // Two-step walk-through: one Finance account per screen size, each with a password (the first step) and a person (so it isn't "waiting").
    {
      const { hashPassword } = await import('../server/auth.js');
      for (const [kind, last] of [['twostep', 'Twostep'], ['twomail', 'Twomail']]) { // twostep: the authenticator app; twomail: the emailed code
        for (const size of ['desktop', 'phone']) {
          const pid = Number(db.prepare(`INSERT INTO people (first_name, last_name, email, status) VALUES ('Tess', '${last}${size}', '${kind}-${size}@meadowbrook.church', 'member')`).run().lastInsertRowid);
          db.prepare("INSERT INTO users (email, role, person_id, finance, password_hash, theme) VALUES (?, 'volunteer', ?, 1, ?, 'device')").run(`${kind}-${size}@meadowbrook.church`, pid, hashPassword('smoke-test-password'));
        }
      }
      db.prepare("INSERT INTO settings (key, value) VALUES ('require_two_step', 'true')").run(); // the church has switched the rollout on (it ships off)
    }
    db.prepare("INSERT INTO users (email, role, studies) VALUES ('coordinator@meadowbrook.church', 'volunteer', 1)").run();
    db.prepare("INSERT INTO users (email, role, site_editor) VALUES ('siteeditor@meadowbrook.church', 'volunteer', 1)").run();
    db.prepare("INSERT INTO users (email, role, life_groups, campus_ids) VALUES ('groupsteam@meadowbrook.church', 'volunteer', 1, '[' || (SELECT campus_id FROM groups WHERE id = 1) || ']')").run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('group_label', '\"Life group\"'), ('group_label_plural', '\"Life groups\"')").run();
    // A little Bible studies data, so the page and the person card are checked with real rows.
    const ppl = db.prepare('SELECT id FROM people WHERE archived = 0 ORDER BY id LIMIT 6').all().map((r) => r.id);
    // People with no campus are open to campus staff too, so every account that may see the page can open their cards.
    db.prepare(`UPDATE people SET campus_id = NULL WHERE id IN (${ppl.join(',')})`).run();
    const mat = (t, a, n) => Number(db.prepare('INSERT INTO study_materials (title, author, lessons) VALUES (?, ?, ?)').run(t, a, n).lastInsertRowid);
    const foundations = mat('Foundations', 'A. Writer', 8);
    const john = mat('The Gospel of John', '', null);
    const study = (m, rhythm, lesson) => Number(db.prepare("INSERT INTO studies (material_id, started_on, rhythm, lesson, coordinator_note) VALUES (?, '2026-03-03', ?, ?, 'Prefers mornings')").run(m, rhythm, lesson).lastInsertRowid);
    const s1 = study(foundations, 'Tuesdays, coffee shop', 3);
    const s2 = study(john, '', null);
    const link = (s, p, role, share = 0) => db.prepare('INSERT INTO study_people (study_id, person_id, role, share_contact) VALUES (?, ?, ?, ?)').run(s, p, role, share);
    link(s1, ppl[0], 'teacher'); link(s1, ppl[1], 'student', 1); link(s2, ppl[0], 'teacher'); link(s2, ppl[2], 'student'); link(s2, ppl[3], 'student');
    db.prepare("INSERT INTO study_completions (person_id, material_id, material_title, teacher_names, teacher_ids, completed_on, source) VALUES (?, ?, 'Foundations', 'A past teacher', ?, '2025-11-02', 'profile')").run(ppl[1], foundations, JSON.stringify([ppl[0]]));
    db.prepare("INSERT INTO study_requests (person_id, format, topic, times, share_contact) VALUES (?, 'one_on_one', ?, 'Weekday evenings', 1)").run(ppl[4], `Prayer and the life of a disciple ${'with very long words like supercalifragilisticexpialidocious '.repeat(3)}`.slice(0, 200));
    smokeStudyPerson = ppl[0];
    // That person serves on every team in two positions each (7+ teams), one with a serving rule: the grouped Teams and serving list.
    db.prepare('INSERT OR IGNORE INTO team_members (team_id, person_id, position_id, is_leader) SELECT team_id, ?, id, 0 FROM positions').run(ppl[0]);
    const ruleTeam = db.prepare('SELECT team_id FROM team_members WHERE person_id = ? ORDER BY team_id LIMIT 1').get(ppl[0]);
    if (ruleTeam) db.prepare("INSERT OR IGNORE INTO serving_rules (person_id, team_id, weeks) VALUES (?, ?, '3')").run(ppl[0], ruleTeam.team_id);
    // Logged sessions over recent weeks (relative to the real clock), so the numbers, trend and list have something to show.
    const sess = db.prepare("INSERT INTO study_sessions (study_id, held_on, material_id, material_title, lesson, students, logged_for) VALUES (?, date('now', ?), ?, 'Foundations', ?, ?, ?)");
    for (const [days, lesson] of [[-1, 'Lesson 3, Who is God'], [-4, 'Lesson 2'], [-9, 'Lesson 1'], [-12, ''], [-16, ''], [-23, ''], [-30, ''], [-37, ''], [-44, '']]) {
      sess.run(s1, `${days} days`, foundations, lesson, JSON.stringify([{ id: ppl[1], name: 'A student' }]), ppl[0]);
    }
    // A paired check-in iPad, so the Stations page is checked with a real row (its table once ran off phones).
    db.prepare("INSERT INTO checkin_devices (name, campus_id, token_hash, device) VALUES ('Kids hallway iPad', (SELECT MIN(id) FROM campuses), 'ui-smoke-token-hash', 'iPad (10th generation)')").run();
    // Long names, titles and emails, and repeating services: layouts that only broke on real phones.
    seedLongContent(db);
    smokeLongPerson = db.prepare("SELECT id FROM people WHERE first_name = 'Maximilian-Bartholomew' LIMIT 1").get()?.id || 0;
    smokeLongService = db.prepare('SELECT s.id FROM services s WHERE s.campus_id = (SELECT campus_id FROM people WHERE id = ?) ORDER BY s.starts_at DESC LIMIT 1').get(smokeLongPerson)?.id || 0;
    // A team leader linked to a person, leading two North teams with upcoming services in every state (waiting, declined, open, not asked
    // yet, accepted, a very long name), for the member app's My teams screen. Dates run from the real clock; nothing here is date-specific.
    {
      const north = db.prepare('SELECT id FROM campuses ORDER BY id LIMIT 1').get().id;
      const led = db.prepare("SELECT id FROM teams WHERE campus_id = ? AND (name LIKE 'Worship%' OR name LIKE 'Kids%') ORDER BY name DESC").all(north).map((t) => t.id);
      const lead = Number(db.prepare("INSERT INTO people (first_name, last_name, email, status, campus_id) VALUES ('Terry', 'Teamlead', 'teamlead@meadowbrook.church', 'member', ?)").run(north).lastInsertRowid);
      db.prepare("INSERT INTO users (email, role, person_id, theme) VALUES ('teamlead@meadowbrook.church', 'leader', ?, 'device')").run(lead);
      const posOf = (t) => db.prepare('SELECT id FROM positions WHERE team_id = ? ORDER BY sort, id').all(t).map((r) => r.id);
      const crew = db.prepare("SELECT id FROM people WHERE archived = 0 AND campus_id = ? AND id != ? ORDER BY id LIMIT 12 OFFSET 20").all(north, lead).map((r) => r.id);
      const svc = (days, title) => Number(db.prepare("INSERT INTO services (campus_id, title, starts_at) VALUES (?, ?, strftime('%Y-%m-%dT10:00', date('now', ?)))").run(north, title, `+${days} days`).lastInsertRowid);
      const need = (s, pos, n) => db.prepare('INSERT INTO service_needs (service_id, position_id, count) VALUES (?, ?, ?)').run(s, pos, n);
      const give = (s, pos, person, status, sent, reason = '') => db.prepare('INSERT INTO assignments (service_id, position_id, person_id, status, decline_reason, sent_at) VALUES (?, ?, ?, ?, ?, ?)').run(s, pos, person, status, reason, sent ? "2020-01-01 00:00:00" : null);
      led.forEach((t, i) => {
        db.prepare('INSERT INTO team_members (team_id, person_id, position_id, is_leader) VALUES (?, ?, ?, 1)').run(t, lead, posOf(t)[0]);
        const [a, b] = posOf(t);
        for (const [days, title] of [[5, 'My teams smoke one'], [12, 'My teams smoke two'], [26, 'My teams smoke three']]) {
          const s = svc(days, `${title} ${i}`);
          need(s, a, 2); need(s, b, 1);
          give(s, a, crew[0], 'accepted', true);
          give(s, a, crew[1], 'pending', true);
          give(s, b, crew[2], 'declined', true, days === 5 ? 'Out of town that weekend, so sorry about the short notice' : '');
          if (days === 12) give(s, b, crew[3], 'pending', false);
          if (days === 26) give(s, a, smokeLongPerson, 'pending', true);
        }
      });
    }
    // The leader is named a manager of the demo course: the Courses menu appears for managers (and only for them below staff).
    db.prepare("INSERT INTO class_managers (class_id, user_id) SELECT 1, id FROM users WHERE email = 'leader@meadowbrook.church'").run();
    db.close();
  }
  const port = await freePort();
  // The Calendar page reads a stand-in iCal server; the saved address is a made-up Google one, swapped for the stand-in in tests only.
  const fakeCal = await startFakeCalendar();
  env.MB_CALENDAR_SOURCE_URL = `https://calendar.google.com/calendar/ical/smoke%40example.org/private-${SMOKE_SECRET}/basic.ics`;
  env.MB_CALENDAR_TEST_BASE = fakeCal.base;
  const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], { cwd: root, env: { ...env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'ignore'] });
  // Without email settings the server prints each email it would send, so the smoke reads the emailed two-step code from there.
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d; });
  const emailedCode = async (to, from = 0) => {
    for (let i = 0; i < 40; i++) {
      const m = [...serverLog.slice(from).matchAll(new RegExp(`To ${to.replace(/\./g, '\\.')}: (\\d{6}) is your .* Hub sign-in code`, 'g'))].pop();
      if (m) return m[1];
      await new Promise((r) => setTimeout(r, 150));
    }
    return null;
  };
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {});
  const results = [];
  try {
    for (const [who, email] of ACCOUNTS) {
      if ((only === 'website' && who !== 'admin') || only === 'twostep') continue;
      for (const [size, viewport] of SIZES) {
        const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile, hasTouch: viewport.hasTouch });
        const page = await ctx.newPage();
        let problems = [];
        let denied = false;
        page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
        page.on('response', (r) => {
          if (!r.url().startsWith(base)) return;
          if (r.status() >= 500) problems.push(`server ${r.status()}: ${r.url().slice(base.length)}`);
          if (r.status() === 403) denied = true;
        });
        await page.goto(`${base}/login`);
        await page.fill('#dev input[name=email]', email);
        await page.click('#dev button');
        await page.waitForURL(`${base}/`);
        const visits = [
          ...(only === 'app' || only === 'website' ? [] : HUB.map((p) => ['hub', p, `${base}/#${p}`])),
          ...(only === 'hub' || only === 'website' ? [] : APP.map((p) => ['app', p, `${base}/app/#${p}`])),
        ];
        for (const [area, p, url] of visits) {
          problems = [];
          denied = false;
          await page.goto(url);
          await page.waitForTimeout(900);
          const state = await page.evaluate((vw) => ({
            broken: [...document.querySelectorAll('.alert.bad')].some((a) => /went wrong/i.test(document.title) || /Cannot|undefined|is not/.test(a.textContent)),
            title: document.title,
            // Measure against the real phone width: on a phone, window.innerWidth grows to fit wide content, so it would hide the overflow.
            overflow: document.documentElement.scrollWidth - vw,
            // The letter-stacking symptom: a text element squeezed under 40px wide that runs to more than 3 lines.
            squeezed: [...document.querySelectorAll('body *')].filter((e) => {
              const r = e.getBoundingClientRect();
              if (!r.width || r.width >= 40 || e.textContent.trim().length < 4 || e.closest('svg, [hidden], dialog:not([open]), details:not([open]) > :not(summary)')) return false;
              if ([...e.children].some((c) => c.getBoundingClientRect().width && c.textContent.trim())) return false; // report the innermost element only
              return r.height / (parseFloat(getComputedStyle(e).lineHeight) || 18) > 3;
            }).slice(0, 3).map((e) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? `.${e.className.split(' ')[0]}` : ''} “${e.textContent.trim().slice(0, 24)}”`),
          }), viewport.width);
          // A page this account isn't allowed to open: the server refused (403), which is right.
          if (state.broken && !denied) problems.push(`error screen: ${state.title}`);
          if (size === 'phone' && state.overflow > 2) problems.push(`scrolls sideways by ${state.overflow}px on a phone`);
          if (size === 'phone' && state.squeezed.length) problems.push(`text squeezed to a sliver and stacked letter by letter: ${state.squeezed.join(', ')}`);
          const name = `${area}-${who}-${size}${p.replace(/\//g, '_') || '_'}.png`;
          await page.screenshot({ path: path.join(out, name), fullPage: true });
          results.push({ area, page: p, who, size, ok: !problems.length, denied: state.broken && denied, problems, screenshot: name });
        }
        // Home: sections in the right order for the role, "This week" cards one height, Away opens its page, Customise works.
        if (only !== 'app' && ['admin', 'leader', 'volunteer'].includes(who)) {
          problems = [];
          await page.goto(`${base}/#/`);
          await page.waitForSelector('.home-body');
          await page.waitForTimeout(600);
          const order = await page.$$eval('.home-body > .home-sec', (secs) => secs.map((x) => (x.querySelector('.glance') ? 'glance' : x.querySelector('.home-cards') ? 'cards' : x.querySelector('.attn, .attn-clear') ? 'attention' : 'other')));
          const want = { admin: 'attention,glance,cards', leader: 'attention,cards,glance', volunteer: 'cards,glance' }[who];
          // A role with no glance cards (a volunteer with no switches) just has the serving card.
          if (!order.join(',').startsWith(want.replace(/,glance$/, '')) || (order.includes('glance') && order.join(',') !== want)) problems.push(`Home sections are [${order.join(', ')}], expected [${want}]`);
          const boxes = await page.$$eval('.home-cards', (rows) => rows.map((r) => [...r.children].map((c) => { const b = c.getBoundingClientRect(); return { top: Math.round(b.top), h: Math.round(b.height), w: Math.round(b.width) }; })));
          for (const row of boxes) {
            for (const c of row) if (size === 'phone' && c.w < 390 - 40) problems.push(`a Home card is only ${c.w}px wide on a phone`);
            const tops = [...new Set(row.map((c) => c.top))];
            for (const t of tops) { const hs = row.filter((c) => c.top === t).map((c) => c.h); if (hs.length > 1 && Math.max(...hs) - Math.min(...hs) > 1) problems.push(`cards in one Home row differ in height (${hs.join(', ')})`); }
          }
          if (who !== 'volunteer') {
            if ((await page.locator('.home-card').count()) !== 3) problems.push('This week should show three cards');
            const awayHref = await page.locator('.home-card-link[href="#/away"]').getAttribute('href');
            if (awayHref !== '#/away') problems.push('the Away card does not link to the Away page');
            await page.click('.home-card-link[href="#/away"]');
            await page.waitForSelector('.away-bar');
            if (!(await page.locator('.away-count, .empty').count())) problems.push('the Away page shows neither a list nor a kind empty message');
            // On a phone the Away list is a stack of small cards: nothing scrolls inside the card, and the page doesn't either.
            if (size === 'phone' && (await page.locator('.away-table').count())) {
              const fit = await page.evaluate(() => { const c = document.querySelector('.away-table').closest('.card'); return { inner: c.scrollWidth - c.clientWidth, page: document.documentElement.scrollWidth - 390 }; });
              if (fit.inner > 1) problems.push(`the Away card scrolls sideways inside itself by ${fit.inner}px on a phone`);
              if (fit.page > 2) problems.push(`the Away page scrolls sideways by ${fit.page}px on a phone`);
            }
            await page.click('[data-shift="7"]');
            await page.waitForTimeout(400);
            if (!/Week of/.test(await page.locator('.away-range').textContent())) problems.push('the Away page did not move to the next week');
            results.push({ area: 'hub', page: '/away', who, size, ok: !problems.length, problems: [...problems], screenshot: '' });
            problems = [];
          }
          // A very long unbroken email (profile) and very long names (roll call) wrap inside their cards on a phone.
          if (who === 'admin' && size === 'phone' && smokeLongPerson) {
            for (const [label, hash, sel] of [['profile with a long email', `/people/${smokeLongPerson}`, '.person-info a[href^="mailto:"]'], ['roll call with long names', `/take-attendance/${smokeLongService}`, '.roll-name']]) {
              await page.goto(`${base}/#${hash}`);
              await page.waitForSelector(sel, { timeout: 5000 }).catch(() => problems.push(`${label}: nothing to measure`));
              const o = await page.evaluate(() => ({ page: document.documentElement.scrollWidth - 390, wide: [...document.querySelectorAll('.card, .roll-family')].filter((c) => c.getBoundingClientRect().right > 391).length }));
              if (o.page > 2) problems.push(`${label}: the page scrolls sideways by ${o.page}px on a phone`);
              if (o.wide) problems.push(`${label}: ${o.wide} card(s) run past the phone's edge`);
              results.push({ area: 'hub', page: `/ (${label})`, who, size, ok: !problems.length, problems: [...problems], screenshot: '' });
              problems = [];
            }
          }
          // Customise (admin, desktop): move a card down, save, see it move; Reset puts the standard Home back.
          if (who === 'admin' && size === 'desktop') {
            await page.goto(`${base}/#/`);
            await page.waitForSelector('[data-customise]');
            const titles = () => page.$$eval('.home-card .home-card-link', (as) => as.map((a) => a.textContent.trim()));
            const before = (await titles()).join('|');
            await page.click('[data-customise]');
            await page.waitForSelector('.cust-row');
            await page.click('.cust-row[data-id="serving"] [data-move="1"]');
            if (!(await page.evaluate(() => document.activeElement?.matches('.cust-row[data-id="serving"] [data-move]')))) problems.push('after Move down, focus left the moved card');
            await page.click('dialog button[type=submit], dialog .btn.primary');
            await page.waitForTimeout(800);
            const moved = (await titles()).join('|');
            if (moved === before) problems.push('Customise: moving a card down changed nothing on Home');
            await page.click('[data-customise]');
            await page.waitForSelector('[data-reset]');
            await page.click('[data-reset]');
            await page.click('dialog button[type=submit], dialog .btn.primary');
            await page.waitForTimeout(800);
            if ((await titles()).join('|') !== before) problems.push('Customise: Reset to default did not restore the standard Home');
          }
          results.push({ area: 'hub', page: '/ (Home cards)', who, size, ok: !problems.length, problems, screenshot: '' });
        }
        // The menu is the first thing people see: check the sidebar lists exactly what this role should.
        if (size === 'desktop' && only !== 'app') {
          problems = [];
          await page.goto(`${base}/#/`);
          await page.waitForSelector('[data-nav] a');
          const seen = await page.$$eval('[data-nav] a, [data-nav] button.nav-area', (as) => as.map((a) => a.querySelector('span').textContent.trim()));
          const links = await page.$$eval('[data-side-links] a', (as) => as.map((a) => a.textContent.trim()));
          const { top, opens } = navWant(who);
          if (seen.join('|') !== top.join('|')) problems.push(`top menu shows [${seen.join(', ')}] but should show [${top.join(', ')}]`);
          // Each area with two or more pages: click it, see its sub-menu, go back without the page changing.
          for (const area of opens) {
            await page.goto(`${base}/#/`);
            await page.waitForSelector('[data-nav] [data-area]');
            await page.click(`[data-nav] [data-area="${area.key}"]`);
            await page.waitForSelector('[data-nav-title]');
            const heading = await page.locator('[data-nav-title]').textContent();
            const inside = await page.$$eval('[data-nav] a:not(.nav-home)', (as) => as.map((a) => a.querySelector('span').textContent.trim()));
            // Home sits beside "All" so one click goes home without going back first.
            const homeLink = page.locator('[data-nav] .nav-home');
            if ((await homeLink.count()) !== 1 || (await homeLink.getAttribute('href')) !== '#/') problems.push(`${area.name}: no Home link beside All in the sub-menu`);
            if (heading.trim() !== area.name) problems.push(`${area.name}: sub-menu heading is "${heading.trim()}"`);
            if (inside.join('|') !== area.items.join('|')) problems.push(`${area.name} shows [${inside.join(', ')}] but should show [${area.items.join(', ')}]`);
            const back = page.locator('[data-nav] [data-back]');
            if ((await back.getAttribute('aria-label')) !== 'Back to the main menu') problems.push(`${area.name}: back control has no "Back to the main menu" label`);
            // Opening an area only swaps the sidebar: the page stays where it was (Home), and focus moves inside the sub-menu.
            if ((await page.evaluate(() => location.hash)) !== '#/') problems.push(`${area.name}: clicking the area changed the page`);
            if (!(await page.evaluate(() => { const a = document.activeElement; return !!a && !!a.closest('[data-nav]') && (a.matches('[data-nav] .nav-title ~ a') || a.matches('[data-back]')); }))) problems.push(`${area.name}: focus did not move into the sub-menu`);
            // Picking a page opens it (People: Teams).
            const pick = area.key === 'people' && area.items.includes('Teams') ? 'Teams' : area.items.find((i) => !['Kids check-in'].includes(i));
            const link = page.locator('[data-nav] .nav-title ~ a', { has: page.locator(`span:text-is("${pick}")`) });
            const want = await link.getAttribute('data-path');
            await link.click();
            await page.waitForFunction((w) => location.hash.slice(1).split('?')[0] === w, want, { timeout: 4000 }).catch(() => problems.push(`${area.name}: picking ${pick} did not open ${want}`));
            if (!(await page.locator('[data-nav-title]').count())) problems.push(`${area.name}: the sub-menu closed after picking ${pick}`);
            await page.waitForSelector('[data-nav] a[aria-current="page"]', { timeout: 4000 }).catch(() => problems.push(`${area.name}: ${pick} is not marked as the current page`));
            const hashBefore = await page.evaluate(() => location.hash);
            await back.click();
            if ((await page.evaluate(() => location.hash)) !== hashBefore) problems.push(`${area.name}: Back changed the page`);
            const afterBack = await page.$$eval('[data-nav] a:not(.nav-home), [data-nav] button.nav-area', (as) => as.map((a) => a.querySelector('span').textContent.trim()));
            if (afterBack.join('|') !== top.join('|')) problems.push(`Back from ${area.name} did not return to the top menu`);
            if (!(await page.evaluate((k) => document.activeElement?.dataset.area === k, area.key))) problems.push(`${area.name}: after Back, focus did not return to the area entry`);
          }
          // A reload on a deep link lands inside the area that owns it.
          const deep = opens.find((o) => o.items.includes('Songs')) || opens[0];
          if (deep) {
            const path = deep.items.includes('Songs') ? '/songs' : { People: '/people', Services: '/services', Courses: '/classes', 'Bible studies': '/studies', Events: '/events', Media: '/media' }[deep.items[0]];
            if (path) {
              await page.goto(`${base}/#${path}`);
              await page.reload();
              await page.waitForSelector('[data-nav-title]', { timeout: 4000 }).catch(() => problems.push(`reloading ${path} did not open the ${deep.name} sub-menu`));
              if ((await page.locator('[data-nav-title]').textContent().catch(() => '')).trim() !== deep.name) problems.push(`reloading ${path} landed in the wrong menu`);
              // Home inside the sub-menu: one click goes Home and the sidebar returns to the top level.
              await page.locator('[data-nav] .nav-home').click();
              await page.waitForSelector('[data-nav] [data-area], [data-nav] a[data-path="/tasks"]');
              if ((await page.evaluate(() => location.hash)) !== '#/' || (await page.locator('[data-nav-title]').count())) problems.push('Home in the sub-menu did not go Home and back to the top menu');
              await page.goto(`${base}/#${path}`);
              await page.waitForSelector('[data-nav-title]', { timeout: 4000 }).catch(() => {});
              // Moving to a page outside any area (Home) goes back to the top level by itself.
              await page.locator('[data-nav] [data-back]').click();
              await page.locator('[data-nav] a[data-path="/"]').click();
              await page.waitForSelector('[data-nav] [data-area], [data-nav] a[data-path="/tasks"]');
              if (await page.locator('[data-nav-title]').count()) problems.push('still inside an area after going Home');
            }
          }
          // The name in the corner is a button that opens a menu with My profile, Appearance and Sign out.
          {
            const btn = page.locator('[data-me] [data-me-btn]');
            if ((await btn.getAttribute('aria-expanded')) !== 'false') problems.push('the name button should start closed (aria-expanded=false)');
            await btn.click();
            if ((await btn.getAttribute('aria-expanded')) !== 'true' || !(await page.locator('[data-me] .menu').isVisible())) problems.push('the name button did not open the account menu');
            const mine = page.locator('[data-me] .menu [data-profile]');
            const linkedPerson = await page.evaluate(() => fetch('/api/me').then((r) => r.json()).then((m) => m.personId));
            if (linkedPerson) {
              const want = ['admin', 'staff', 'leader'].includes(who) ? `#/people/${linkedPerson}` : '/app/#/my-info';
              if ((await mine.getAttribute('href').catch(() => null)) !== want) problems.push(`My profile should go to ${want}`);
            } else if (!(await page.locator('[data-me] .menu [data-profile-off]').count())) problems.push('an unlinked account should see My profile disabled with a note');
            if (!(await page.locator('[data-me] .menu [data-logout]').count()) || !(await page.locator('[data-me] .menu [data-theme-pick]').count())) problems.push('Appearance or Sign out went missing from the account menu');
            if (who === 'admin') { await page.screenshot({ path: path.join(out, 'hub-admin-desktop-profile-menu.png') }); }
            await page.keyboard.press('Escape');
            if ((await btn.getAttribute('aria-expanded')) !== 'false' || (await page.locator('[data-me] .menu').count())) problems.push('Escape did not close the account menu');
            if (!(await page.evaluate(() => document.activeElement?.matches('[data-me-btn]')))) problems.push('after Escape, focus did not return to the name button');
            if (linkedPerson && ['admin', 'staff', 'leader'].includes(who)) {
              await btn.click();
              await mine.click();
              await page.waitForSelector('.profile, h1', { timeout: 4000 }).catch(() => {});
              if (!new RegExp(`#/people/${linkedPerson}$`).test(await page.evaluate(() => location.hash))) problems.push('My profile did not open the signed-in person’s page');
              if (await page.locator('[data-me] .menu').count()) problems.push('the account menu stayed open after choosing My profile');
            }
          }
          const wantLinks = who === 'admin' ? 'Settings|Help|Feedback' : 'Help|Feedback';
          if (links.join('|') !== wantLinks) problems.push(`links beside the name: saw [${links.join(', ')}], want [${wantLinks}]`);
          if (!(await page.locator('.side [data-campus]').count()) || (await page.locator('.side [data-nav]').evaluate((n) => n.previousElementSibling?.matches('.side-campus')) !== true)) problems.push('campus picker is not at the top of the sidebar');
          if (who === 'admin') {
            const tag = page.locator('[data-campus-tag]');
            await page.selectOption('.side [data-campus]', { index: 1 });
            await page.goto(`${base}/#/people`);
            await page.waitForTimeout(500);
            if (!/ only$/.test(await tag.textContent()) || !(await tag.isVisible())) problems.push('no "… only" label with a campus picked');
            await page.screenshot({ path: path.join(out, `hub-${who}-desktop-campus-picked.png`) });
            await page.selectOption('.side [data-campus]', '');
            await page.waitForTimeout(300);
            if (await tag.isVisible()) problems.push('"… only" label still showing for all campuses');
          }
          results.push({ area: 'hub', page: '/ (sidebar menu)', who, size, ok: !problems.length, problems, screenshot: '' });
        }
        // The Website space (R1): the menu replaces the sidebar, Overview draws the page twice and offers one edit button.
        // Media stats: Home's Online card shows the 30-day views and opens the stats page, which draws its chart,
        // the live/recorded and place splits and the most-watched table (the demo seed counts some views).
        if (who === 'admin' && only !== 'app') {
          problems = [];
          await page.goto(`${base}/#/`);
          await page.waitForSelector('.g-card');
          const card = page.locator('.g-card', { has: page.locator('h3', { hasText: 'Online' }) });
          const label = ((await card.locator('.g-num').textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
          if (!/^[\d,]+ ?views?$/.test(label)) problems.push(`the Online card says "${label}", not a number of views`);
          if (!(await card.locator('.g-spark svg').count())) problems.push('the Online card has no daily sparkline');
          await page.screenshot({ path: path.join(out, `hub-admin-${size}-home-online-card.png`) });
          await card.locator('a[href="#/media/stats"]').click();
          await page.waitForSelector('.ms-chart');
          const stat = await page.evaluate((vw) => ({
            tiles: document.querySelectorAll('.stats .stat').length, bars: document.querySelectorAll('.ms-col').length, rows: document.querySelectorAll('.ms-rows li').length,
            top: document.querySelectorAll('table.list tbody tr').length, overflow: document.documentElement.scrollWidth - vw, hash: location.hash,
          }), viewport.width);
          if (stat.hash !== '#/media/stats') problems.push(`the card opened ${stat.hash}`);
          if (stat.tiles !== 3 || stat.bars !== 30 || stat.rows !== 4 || stat.top < 1) problems.push(`Media stats looks wrong: ${JSON.stringify(stat)}`);
          if (size === 'phone' && stat.overflow > 2) problems.push(`Media stats scrolls sideways by ${stat.overflow}px`);
          await page.click('[data-days="90"]');
          await page.waitForFunction(() => document.querySelectorAll('.ms-col').length === 90);
          await page.click('[data-days="30"]');
          await page.waitForFunction(() => document.querySelectorAll('.ms-col').length === 30);
          await page.screenshot({ path: path.join(out, `hub-admin-${size}-media-stats.png`), fullPage: true });
          results.push({ area: 'hub', page: '/media/stats (Online card and stats page)', who, size, ok: !problems.length, problems, screenshot: `hub-admin-${size}-media-stats.png` });
        }
        // Calendar (Phase 0): the read-only Google copy. Admins load it (Refresh now) and open Settings; staff only read it;
        // leaders and volunteers are refused; the secret address never reaches a page; private events are just "Busy".
        if (['admin', 'staff', 'leader', 'volunteer'].includes(who) && only !== 'app') {
          problems = [];
          const secret = SMOKE_SECRET;
          await page.goto(`${base}/#/calendar`);
          await page.waitForTimeout(700);
          if (['leader', 'volunteer'].includes(who)) {
            // A volunteer is refused; a leader opens the Hub's own calendar but never the Google copy.
            if (who === 'volunteer' && !(await page.locator('.no-access').count())) problems.push('a volunteer should see the kind "no access" screen on Calendar');
            if (who === 'leader') {
              await page.waitForSelector('.cal-day.pick', { timeout: 8000 }).catch(() => problems.push('a leader’s Calendar month did not draw'));
              if (/Google is still the place to add or change events/.test(await page.locator('[data-content]').innerText())) problems.push('a leader sees the Google copy');
            }
            const code = await page.evaluate(() => fetch('/api/calendar/google').then((r) => r.status));
            if (code !== 403) problems.push(`the calendar route answered ${code} to a ${'leader/volunteer'} (want 403)`);
          } else {
            if (who === 'admin') {
              await page.waitForSelector('[data-refresh]');
              await page.click('[data-refresh]');
            }
            await page.waitForSelector('.cal-day.pick', { timeout: 8000 }).catch(() => problems.push('the Calendar month did not draw'));
            await page.waitForFunction(() => document.querySelectorAll('.cal-ev, .cal-dots').length > 0, null, { timeout: 8000 }).catch(() => problems.push('no events showed in the month'));
            const view = await page.evaluate((sec) => ({
              html: document.documentElement.innerHTML.includes(sec), body: document.body.innerText,
              imgs: document.querySelectorAll('[data-content] img').length, scripts: document.querySelectorAll('[data-content] script').length,
              refresh: document.querySelectorAll('[data-refresh]').length, settings: document.querySelectorAll('[data-settings]').length,
              overflow: document.documentElement.scrollWidth - innerWidth, cells: document.querySelectorAll('.cal-day.pick').length,
            }), secret);
            if (view.html) problems.push('the secret address appears in the page');
            if (view.imgs || view.scripts) problems.push('markup in an event title became a real element (it must be shown as text)');
            if (!/Google is still the place to add or change events/.test(view.body)) problems.push('the page doesn’t say Google is still the place to edit');
            if (!/don’t belong to a campus/.test(view.body)) problems.push('the page doesn’t say campus limits can’t apply');
            if (/Counseling|Never shown/.test(view.body)) problems.push('a private event’s details reached the page');
            if (who === 'admin' ? !(view.refresh && view.settings) : (view.refresh || view.settings)) problems.push(`Refresh now / Settings buttons: refresh ${view.refresh}, settings ${view.settings} (admins only)`);
            if (size === 'phone' && view.overflow > 2) problems.push(`Calendar scrolls sideways by ${view.overflow}px on a phone`);
            if (view.cells < 28) problems.push(`the month grid has ${view.cells} day cells`);
            // Pick a busy day: the list under the grid shows its events as text, and "Busy" stands in for the private one.
            await page.click(`.cal-day.pick[data-day$="-12"]:not(.out)`);
            const dayText = await page.locator('[data-content] .card >> nth=2').innerText();
            if (!/Busy day thing 1/.test(dayText) || !/Busy day thing 5/.test(dayText)) problems.push('picking a day did not list its events');
            await page.click(`.cal-day.pick[data-day$="-15"]:not(.out)`);
            if (!/\bBusy\b/.test(await page.locator('[data-content] .card >> nth=2').innerText())) problems.push('the private event isn’t shown as "Busy"');
            await page.click(`.cal-day.pick[data-day$="-20"]:not(.out)`);
            const markup = await page.locator('[data-content] .card >> nth=2').innerText();
            if (!markup.includes('<img src=x onerror=alert(1)>')) problems.push('the markup title is not shown as plain text');
            await page.screenshot({ path: path.join(out, `hub-${who}-${size}-calendar-month.png`), fullPage: true });
            // List view, with a details row opened.
            await page.click('[data-view="list"]');
            await page.waitForSelector('.gday', { timeout: 5000 }).catch(() => problems.push('the list view did not draw'));
            await page.locator('details.gev > summary').first().click().catch(() => {});
            const listOverflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
            if (size === 'phone' && listOverflow > 2) problems.push(`Calendar list scrolls sideways by ${listOverflow}px on a phone`);
            await page.screenshot({ path: path.join(out, `hub-${who}-${size}-calendar-list.png`), fullPage: true });
            // Dark: the same two views.
            if (who === 'admin') {
              await page.emulateMedia({ colorScheme: 'dark' });
              await page.waitForTimeout(250);
              await page.screenshot({ path: path.join(out, `hub-${who}-${size}-calendar-list-dark.png`), fullPage: true });
              await page.click('[data-view="month"]');
              await page.waitForSelector('.cal-day.pick');
              await page.screenshot({ path: path.join(out, `hub-${who}-${size}-calendar-month-dark.png`), fullPage: true });
              await page.emulateMedia({ colorScheme: 'light' });
              // Settings: who can see it. Narrow to admins and back; the saved value is what the dialog shows next time.
              await page.click('[data-settings]');
              await page.waitForSelector('dialog[open] select[name=visible_to]');
              if ((await page.inputValue('dialog select[name=visible_to]')) !== 'staff') problems.push('Settings should start on staff and admins');
              await page.selectOption('dialog select[name=visible_to]', 'admins');
              await page.click('dialog button[type=submit]');
              await page.waitForTimeout(600);
              await page.click('[data-settings]');
              await page.waitForSelector('dialog[open] select[name=visible_to]');
              if ((await page.inputValue('dialog select[name=visible_to]')) !== 'admins') problems.push('the saved "admins only" choice did not stick');
              await page.selectOption('dialog select[name=visible_to]', 'staff');
              await page.click('dialog button[type=submit]');
              await page.waitForTimeout(600);
              // Settings → Checks shows a Google calendar row, and no address anywhere in it.
              const checks = await page.evaluate(() => fetch('/api/admin/production-checks').then((r) => r.text()));
              if (checks.includes(secret) || checks.includes('smoke%40example.org')) problems.push('the Checks response holds the secret address');
              if (!/"id":"calendar_source"/.test(checks) || !/Last good fetch/.test(checks)) problems.push('Settings → Checks has no Google calendar row with a last good fetch');
              const me = await page.evaluate(() => fetch('/api/settings').then((r) => r.text()));
              if (me.includes(secret)) problems.push('the settings response holds the secret address');
            }
          }
          results.push({ area: 'hub', page: '/calendar (Google copy: month, list, settings, access)', who, size, ok: !problems.length, problems, screenshot: `hub-${who}-${size}-calendar-month.png` });
        }
        // Calendar (V1): the Hub's own events. The editor adds (month and list show them, a sheet opens, the editor page saves);
        // a leader or staff member only suggests, and sees their own suggestion.
        if (['admin', 'staff', 'leader'].includes(who) && only !== 'app') {
          problems = [];
          // Dates a few days ahead of the real clock, so the list view (which starts today) always has them.
          const day = (n) => page.evaluate((k) => new Date(Date.now() + k * 864e5).toLocaleDateString('en-CA'), n);
          const potluckDay = await day(3);
          const send = (method, url, body) => page.evaluate(async ([m, u, b]) => { const r = await fetch(`/api${u}`, { method: m, headers: { 'x-mb': '1', 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; }, [method, url, body]);
          if (who === 'admin') {
            const have = await send('GET', `/calendar?from=${await day(0)}&to=${await day(30)}`);
            const cals = (await send('GET', '/calendar/calendars')).data.calendars;
            const church = cals.find((c) => c.name === 'Church events')?.id;
            const members = cals.find((c) => c.name === 'Members')?.id;
            if (!have.data.events.some((e) => e.title === 'Smoke potluck')) {
              await send('POST', '/calendar/events', { title: 'Smoke potluck', starts_at: `${potluckDay}T18:00`, ends_at: `${potluckDay}T20:00`, location: 'Fellowship hall', status: 'live', calendar_id: church, description: 'Bring a dish to share.' });
              await send('POST', '/calendar/events', { title: 'Smoke team meeting', starts_at: `${await day(1)}T19:00`, ends_at: `${await day(1)}T20:30`, status: 'live', calendar_id: members, repeat: { freq: 'weekly', end: 'never' } });
              const rain = (await send('POST', '/calendar/events', { title: 'Smoke picnic', starts_at: `${await day(5)}T11:00`, status: 'live', calendar_id: church })).data;
              await send('POST', `/calendar/events/${rain.id}/cancel`, {});
              await send('POST', '/calendar/events', { title: 'Smoke retreat', all_day: true, starts_at: `${await day(7)}T00:00`, ends_at: `${await day(9)}T23:59`, status: 'live', calendar_id: church });
              await send('POST', '/calendar/events', { title: 'Smoke <img src=x onerror=alert(1)>', starts_at: `${await day(4)}T09:00`, status: 'live', calendar_id: church });
              await send('POST', '/calendar/events', { title: 'Smoke counselling', starts_at: `${await day(6)}T14:00`, private: 'busy', status: 'live', calendar_id: members });
            }
          }
          await page.goto(`${base}/#/calendar`);
          await page.waitForSelector('.cal-bar', { timeout: 8000 }).catch(() => problems.push('the Calendar toolbar did not draw'));
          const bar = await page.evaluate(() => ({ add: document.querySelectorAll('.cal-bar a[href="#/events/new"]').length, suggest: document.querySelectorAll('.cal-bar a[href="#/events/new?suggest=1"]').length, calendars: document.querySelectorAll('.cal-bar a[href="#/calendar/settings"]').length }));
          if (who === 'admin' ? !(bar.add && !bar.suggest && bar.calendars) : (bar.add || !bar.suggest || bar.calendars)) problems.push(`Add / Suggest / Calendars buttons: ${JSON.stringify(bar)} (editors add, others suggest)`);
          await page.click('[data-view="list"]');
          await page.waitForSelector('.gday', { timeout: 5000 }).catch(() => problems.push('the list view did not draw'));
          const body = await page.locator('[data-content]').innerText();
          if (who !== 'staff') {
            // The editor and leader see the potluck (public calendar); the strike-through and Busy rules hold for the people who may not open it.
            if (!/Smoke potluck/.test(body)) problems.push('the Hub’s event is not on the list');
            if (await page.locator('[data-content] img, [data-content] script').count()) problems.push('markup in an event title became a real element');
          }
          if (who === 'admin') {
            if (!(await page.locator('.gev.cancelled .struck').count())) problems.push('a cancelled event is not struck through');
            if (!/Cancelled/.test(body)) problems.push('a cancelled event does not say Cancelled');
          }
          await page.screenshot({ path: path.join(out, `hub-${who}-${size}-calendar-hub-list.png`), fullPage: true });
          await page.click('[data-view="month"]');
          await page.waitForSelector('.cal-day.pick');
          if (who === 'admin') {
            if (await page.locator(`.cal-day.pick[data-day="${potluckDay}"]`).count()) await page.click(`.cal-day.pick[data-day="${potluckDay}"]`);
            else { await page.click('[data-view="list"]'); await page.waitForSelector('.gday'); }
            await page.waitForSelector('[data-open]', { timeout: 5000 }).catch(() => problems.push('picking a day did not list the Hub event'));
            await page.locator('[data-open]', { hasText: 'Smoke potluck' }).first().click();
            await page.waitForSelector('dialog[open]', { timeout: 5000 }).catch(() => problems.push('the event sheet did not open'));
            const sheet = await page.locator('dialog[open]').innerText().catch(() => '');
            if (!/Smoke potluck/.test(sheet) || !/Fellowship hall/.test(sheet) || !/Edit/.test(sheet)) problems.push('the event sheet is missing its title, place or Edit button');
            const sheetBox = await page.evaluate(() => { const b = document.querySelector('dialog[open]').getBoundingClientRect(); return { right: b.right, left: b.left, vw: innerWidth }; });
            if (sheetBox.right > sheetBox.vw + 1 || sheetBox.left < -1) problems.push('the event sheet runs off the screen');
            await page.screenshot({ path: path.join(out, `hub-admin-${size}-calendar-sheet.png`) });
            await page.keyboard.press('Escape');
            // A filter chip switches a calendar off and its events leave the month.
            const chips = await page.locator('.cal-filter .chip').count();
            if (chips < 2) problems.push('the calendar filter has fewer than two choices');
          }
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
          if (size === 'phone' && overflow > 2) problems.push(`Calendar scrolls sideways by ${overflow}px on a phone`);
          await page.screenshot({ path: path.join(out, `hub-${who}-${size}-calendar-hub-month.png`), fullPage: true });
          // The event form: the editor's full one, or the leader's "Suggest an event".
          await page.goto(`${base}/#/events/new${who === 'admin' ? '' : '?suggest=1'}`);
          await page.waitForSelector('[data-form]', { timeout: 8000 }).catch(() => problems.push('the event form did not open'));
          const form = await page.evaluate(() => ({ priv: document.querySelectorAll('select[name=private]').length, notes: document.querySelectorAll('textarea[name=notes]').length, cal: document.querySelectorAll('select[name=calendar_id]').length, repeat: document.querySelectorAll('select[name=rp_freq]').length,
            save: document.querySelector('[data-actions] [data-save]')?.textContent.trim(), title: document.querySelector('[data-title]').textContent.trim(), overflow: document.documentElement.scrollWidth - innerWidth }));
          if (who === 'admin' ? !(form.priv && form.notes && form.cal && form.repeat) : (form.priv || form.notes || form.cal || !form.repeat)) problems.push(`event form fields: ${JSON.stringify(form)}`);
          if (who !== 'admin' && (form.save !== 'Send to the calendar editors' || form.title !== 'Suggest an event')) problems.push(`the suggestion form says "${form.title}" / "${form.save}"`);
          if (size === 'phone' && form.overflow > 2) problems.push(`the event form scrolls sideways by ${form.overflow}px on a phone`);
          if (who === 'admin') {
            await page.selectOption('select[name=rp_freq]', 'weekly');
            await page.waitForSelector('[data-rpday]');
            await page.selectOption('select[name=private]', 'busy');
            await page.waitForSelector('[data-person]');
          }
          await page.screenshot({ path: path.join(out, `hub-${who}-${size}-calendar-form.png`), fullPage: true });
          if (who === 'admin') {
            await page.emulateMedia({ colorScheme: 'dark' });
            await page.waitForTimeout(250);
            await page.screenshot({ path: path.join(out, `hub-admin-${size}-calendar-form-dark.png`), fullPage: true });
            await page.goto(`${base}/#/calendar`);
            await page.waitForSelector('.cal-day.pick');
            await page.screenshot({ path: path.join(out, `hub-admin-${size}-calendar-hub-month-dark.png`), fullPage: true });
            await page.emulateMedia({ colorScheme: 'light' });
          }
          if (who === 'leader' && size === 'desktop') {
            await page.fill('input[name=title]', 'Smoke women’s tea');
            await page.click('[data-actions] [data-save]');
            await page.waitForFunction(() => location.hash === '#/calendar', null, { timeout: 8000 }).catch(() => problems.push('sending a suggestion did not return to the Calendar'));
          }
          // The suggestions page and, for editors, the calendars page.
          await page.goto(`${base}/#/calendar/suggestions`);
          await page.waitForSelector('[data-content] .card', { timeout: 8000 }).catch(() => problems.push('the suggestions page did not draw'));
          const sug = await page.evaluate(() => ({ text: document.querySelector('[data-content]').innerText, overflow: document.documentElement.scrollWidth - innerWidth }));
          if (who === 'leader' && size === 'desktop' && !/Smoke women/.test(sug.text)) problems.push('a leader does not see their own suggestion');
          if (size === 'phone' && sug.overflow > 2) problems.push(`Suggestions scrolls sideways by ${sug.overflow}px on a phone`);
          await page.screenshot({ path: path.join(out, `hub-${who}-${size}-calendar-suggestions.png`), fullPage: true });
          if (who === 'admin') {
            await page.goto(`${base}/#/calendar/settings`);
            await page.waitForSelector('table.list', { timeout: 8000 }).catch(() => problems.push('the calendars page did not draw'));
            const cs = await page.evaluate(() => ({ rows: document.querySelectorAll('table.list tbody tr').length, overflow: document.documentElement.scrollWidth - innerWidth }));
            if (cs.rows < 2) problems.push(`the calendars page lists ${cs.rows} calendars`);
            if (size === 'phone' && cs.overflow > 2) problems.push(`Calendars scrolls sideways by ${cs.overflow}px on a phone`);
            await page.click('[data-edit]');
            await page.waitForSelector('dialog[open] input[name=name]');
            await page.screenshot({ path: path.join(out, `hub-admin-${size}-calendar-settings-dialog.png`) });
            await page.keyboard.press('Escape');
            await page.screenshot({ path: path.join(out, `hub-admin-${size}-calendar-settings.png`), fullPage: true });
          } else {
            const code = await page.evaluate(() => fetch('/api/calendar/admin/calendars').then((r) => r.status));
            if (code !== 403) problems.push(`the calendars route answered ${code} to a non-editor (want 403)`);
          }
          // Releases: events planned in private. The editor makes a batch and puts an event in it; the Releases page shows it; a leader never sees the event.
          if (who === 'admin') {
            const info = (await send('GET', '/calendar/releases')).data;
            let rel = info.releases.find((r) => r.name === 'Smoke 2099 calendar');
            if (!rel) {
              const cals = (await send('GET', '/calendar/calendars')).data.calendars;
              // Two years ahead: the server refuses release times more than five years away.
              const year = Number((await day(0)).slice(0, 4)) + 2;
              const made = await send('POST', '/calendar/releases', { name: 'Smoke 2099 calendar', release_at: `${year}-12-15T10:00`, team_ids: [] });
              if (!made.data?.id) problems.push(`making a release failed (${made.status}: ${made.data?.error || ''})`);
              rel = made.data;
              if (rel?.id) await send('POST', '/calendar/events', { title: 'Smoke hidden Easter', starts_at: `${await day(10)}T09:00`, status: 'live', calendar_id: cals.find((c) => c.name === 'Church events')?.id, release_id: rel.id });
            }
            await page.goto(`${base}/#/calendar/releases`);
            await page.waitForSelector('[data-rel]', { timeout: 8000 }).catch(() => problems.push('the Releases page did not draw'));
            const rp = await page.evaluate(() => ({ text: document.querySelector('[data-content]').innerText, overflow: document.documentElement.scrollWidth - innerWidth, buttons: ['data-new', 'data-change', 'data-now', 'data-del'].map((a) => document.querySelectorAll(`[${a}]`).length) }));
            if (!/Smoke 2099 calendar/.test(rp.text) || !/Hidden until/.test(rp.text)) problems.push('the Releases page does not show the hidden batch');
            if (rp.buttons.some((n) => !n)) problems.push(`Releases buttons missing: ${rp.buttons}`);
            if (size === 'phone' && rp.overflow > 2) problems.push(`Releases scrolls sideways by ${rp.overflow}px on a phone`);
            await page.screenshot({ path: path.join(out, `hub-admin-${size}-calendar-releases.png`), fullPage: true });
            await page.click('[data-new]');
            await page.waitForSelector('dialog[open] input[name=name]');
            await page.screenshot({ path: path.join(out, `hub-admin-${size}-calendar-release-dialog.png`) });
            await page.keyboard.press('Escape');
            await page.locator('[data-look]').first().click().catch(() => {});
            await page.waitForSelector('dialog[open]', { timeout: 4000 }).catch(() => problems.push('"What becomes visible" did not open'));
            await page.screenshot({ path: path.join(out, `hub-admin-${size}-calendar-release-preview.png`) });
            await page.keyboard.press('Escape');
            await page.emulateMedia({ colorScheme: 'dark' });
            await page.waitForTimeout(200);
            await page.screenshot({ path: path.join(out, `hub-admin-${size}-calendar-releases-dark.png`), fullPage: true });
            await page.emulateMedia({ colorScheme: 'light' });
          } else {
            const win = await send('GET', `/calendar?from=${await day(0)}&to=${await day(30)}`);
            if ((win.data.events || []).some((e) => /Smoke hidden/.test(e.title))) problems.push('an unreleased event reached a person outside its planning group');
            const rl = await send('GET', '/calendar/releases');
            if ((rl.data.releases || []).length) problems.push('a person outside every planning group is shown a release');
          }
          results.push({ area: 'hub', page: '/calendar (Hub events: month, list, sheet, form, suggestions, calendars)', who, size, ok: !problems.length, problems, screenshot: `hub-${who}-${size}-calendar-hub-month.png` });
        }
        if (who === 'admin' && only !== 'app') {
          problems = [];
          await page.goto(`${base}/#/website`);
          await page.waitForSelector('.site-ov, [data-starter]');
          if (await page.locator('[data-starter]').count()) { await page.click('[data-starter]'); await page.waitForSelector('.site-ov-head'); }
          await page.waitForSelector('.site-shot.mobile');
          if (size === 'desktop') {
            const menu = await page.$$eval('[data-nav] a', (as) => as.map((a) => a.textContent.trim().replace(/\s+/g, ' ')));
            // The Theme screen is hidden from the menu until the theme gallery (WD4); it still opens by address (checked below and in the Theme section).
            const want = ['Back to the Hub', 'Overview', 'Pages', 'Images', 'Settings', 'Forms (opens another part of the Hub)', 'Help'];
            if (menu.join('|') !== want.join('|')) problems.push(`the Website menu shows [${menu.join(', ')}], want [${want.join(', ')}]`);
            if ((await page.locator('[data-nav] [data-area]').count()) !== 0) problems.push('the Hub sidebar is still showing beside the Website menu');
            if ((await page.locator('[data-nav] a[aria-current="page"]').textContent()).trim() !== 'Overview') problems.push('Overview is not marked as the current screen');
            await page.waitForFunction(() => document.querySelector('[data-shot]').getBoundingClientRect().height > 100);
            const sizes = await page.$$eval('[data-shot]', (bs) => bs.map((b) => Math.round(b.getBoundingClientRect().width)));
            if (sizes.length !== 2 || sizes.some((w) => w < 120)) problems.push(`the previews are the wrong size: ${sizes.join(', ')}`);
            if (await page.locator('[data-site-pick]').isVisible()) problems.push('the phone dropdown shows beside the Website menu on a laptop');
          } else {
            if (!(await page.locator('[data-site-pick]').isVisible())) problems.push('the phone has no Website dropdown');
            if (await page.locator('.site-shot-fig.laptop').isVisible()) problems.push('the laptop preview is showing on a phone');
          }
          const sandboxes = await page.$$eval('.site-shot-frame', (fs) => fs.map((f) => f.getAttribute('sandbox')));
          if (!sandboxes.length || sandboxes.some((v) => v !== '')) problems.push('an Overview preview frame is not fully sandboxed');
          const frame = page.frameLocator('.site-shot-frame').last();
          await frame.locator('h1').first().waitFor();
          if (await frame.locator('.preview-ribbon').count()) problems.push('the preview picture shows the "Preview, not public" ribbon');
          const o = await page.evaluate((vw) => ({ overflow: document.documentElement.scrollWidth - vw }), viewport.width);
          if (o.overflow > 2) problems.push(`Overview scrolls sideways by ${o.overflow}px`);
          await page.waitForTimeout(400);
          await page.screenshot({ path: path.join(out, `hub-admin-${size}-website-overview.png`) });
          const href = await page.getAttribute('[data-edit]', 'href');
          if (!/^#\/website\/edit\/\d+$/.test(href || '')) problems.push(`Edit this page goes to ${href}`);
          // An old bookmark, #/website/<id>, still reaches the editor.
          await page.goto(`${base}/#/website/${href.split('/').pop()}`);
          await page.waitForFunction(() => location.hash.startsWith('#/website/edit/'));
          await page.waitForSelector('.site-ed');
          // The dropdown (phone) or a menu link (laptop) moves between screens; Back returns to the Hub.
          await page.goto(`${base}/#/website`);
          await page.waitForSelector('.site-ov');
          // The Theme screen is hidden (THEME_SCREEN_ENABLED in website/space.js) until WD4: no link in the menu or dropdown, no link on
          // the Overview, and the address still opens it so the coverage below keeps running. Phone and laptop move to Images instead.
          if (await page.locator('[data-nav] a[href="#/website/theme"], [data-site-pick] option[value="/website/theme"], .site-ov a[href="#/website/theme"]').count()) problems.push('the hidden Theme screen is still linked from the Website area');
          if (size === 'phone') {
            await page.selectOption('[data-site-pick]', '/website/images');
          } else {
            await page.click('[data-nav] a[href="#/website/images"]');
          }
          await page.waitForSelector('.im-head', { timeout: 8000 });
          await page.goto(`${base}/#/website/theme`);
          await page.waitForSelector('.th-card');
          await page.screenshot({ path: path.join(out, `hub-admin-${size}-website-theme-menu.png`) });
          if (size === 'desktop') {
            await page.click('[data-nav] a.nav-back');
            await page.waitForSelector('[data-nav] [data-area]');
          }
          results.push({ area: 'hub', page: '/website (space and overview)', who, size, ok: !problems.length, problems, screenshot: `hub-admin-${size}-website-overview.png` });
        }
        // Settings → Church "More colours" (WD1): the plain note beside the primary, four optional pickers worked out from the primary
        // until chosen, a preview, Clear, Save, and nothing sideways on a phone. Put back at the end.
        if (who === 'admin' && only !== 'app') {
          problems = [];
          await page.goto(`${base}/#/settings/church`);
          await page.waitForSelector('[data-palette]');
          if (!(await page.locator('[data-primary-note]', { hasText: 'Your primary colour also changes how the Hub and the member app look.' }).count())) problems.push('the primary colour note is missing');
          const roles = await page.$$eval('[data-pal]', (is) => is.map((i) => i.dataset.pal));
          if (roles.join() !== 'secondary,accent,dark,light') problems.push(`the colour pickers are [${roles}], want secondary, accent, dark, light`);
          if ((await page.locator('[data-pal-state]', { hasText: 'Worked out from your primary' }).count()) !== 4) problems.push('empty colours do not say they are worked out from the primary');
          const small = await page.$$eval('[data-pal], [data-pal-clear]', (els) => els.filter((e) => !e.hidden).map((e) => e.getBoundingClientRect()).filter((r) => r.height < 43 || r.width < 43).length);
          if (small) problems.push(`${small} palette controls are under 44 px`);
          await page.locator('[data-pal=accent]').evaluate((i) => { i.value = '#e07a1f'; i.dispatchEvent(new Event('input', { bubbles: true })); });
          const shown = await page.locator('[data-pal-state=accent]').textContent();
          if (shown.trim() !== '#e07a1f') problems.push(`a chosen accent shows “${shown}”`);
          if ((await page.locator('[data-pal-preview]').evaluate((e) => e.style.getPropertyValue('--p-accent'))) !== '#e07a1f') problems.push('the preview did not follow the accent');
          await page.locator('[data-pal-clear=accent]').click();
          if (!/Worked out/.test(await page.locator('[data-pal-state=accent]').textContent())) problems.push('Clear did not put the accent back to worked out');
          await page.locator('[data-pal=accent]').evaluate((i) => { i.value = '#e07a1f'; i.dispatchEvent(new Event('input', { bubbles: true })); });
          const o2 = await page.evaluate((vw) => document.documentElement.scrollWidth - vw, viewport.width);
          if (o2 > 2) problems.push(`Settings → Church scrolls sideways by ${o2}px with the palette`);
          await page.locator('[data-palette]').scrollIntoViewIfNeeded();
          await page.screenshot({ path: path.join(out, `wd1-settings-palette-${size}.png`), fullPage: true });
          await page.locator('form:has([data-palette]) button.primary').click();
          await page.waitForTimeout(500);
          const saved = await page.evaluate(async () => (await (await fetch('/api/settings')).json()));
          if (saved.brand_palette?.accent !== '#e07a1f') problems.push(`the accent did not save (${JSON.stringify(saved.brand_palette)})`);
          await page.evaluate(async () => { await fetch('/api/settings', { method: 'PATCH', headers: { 'x-mb': '1', 'content-type': 'application/json' }, body: JSON.stringify({ brand_palette: { v: 1, secondary: '', accent: '', dark: '', light: '' } }) }); });
          results.push({ area: 'hub', page: '/settings/church (More colours)', who, size, ok: !problems.length, problems, screenshot: `wd1-settings-palette-${size}.png` });
        }
        // The website builder's pages (W2): make the starter pages, see the list, open a draft as a real web page.
        if (who === 'admin' && only !== 'app') {
          problems = [];
          await page.goto(`${base}/#/website/pages`);
          // Wait for the Pages screen itself (.pg-item exists only there), not a list left over from the Hub page we came from.
          await page.waitForSelector('[data-starter], .pg-item');
          if (await page.locator('[data-starter]').count()) { await page.click('[data-starter]'); await page.waitForSelector('.pg-item'); }
          const rows = await page.locator('.pg-item[data-kind=page]').count();
          if (rows < 10) problems.push(`the Website page lists ${rows} pages after creating the starter pages (want 10 or more)`);
          await page.screenshot({ path: path.join(out, `hub-admin-${size}-website-pages.png`), fullPage: true });
          // "Page settings" lives in each row's … menu (a pop-up on a laptop, a sheet on a phone).
          await page.click('.pg-item[data-kind=page] [data-more]');
          await page.click('[role=menuitem][data-act=settings]');
          await page.waitForSelector('dialog[open] input[name=title]');
          await page.screenshot({ path: path.join(out, `hub-admin-${size}-website-details.png`) });
          await page.click('dialog[open] [data-close]');
          for (const slug of ['', 'plan-your-visit']) {
            const resp = await page.goto(`${base}/site-preview/${slug}`);
            await page.waitForSelector('main h1');
            const info = await page.evaluate((vw) => ({ overflow: document.documentElement.scrollWidth - vw, h1: document.querySelectorAll('h1').length, small: [...document.querySelectorAll('main p, main li')].some((e) => parseFloat(getComputedStyle(e).fontSize) < 15) }), viewport.width);
            if (resp.status() !== 200) problems.push(`preview /${slug} gave ${resp.status()}`);
            if (info.h1 !== 1) problems.push(`preview /${slug} has ${info.h1} H1s`);
            if (info.overflow > 2) problems.push(`preview /${slug} scrolls sideways by ${info.overflow}px at ${size} size`);
            if (info.small) problems.push(`preview /${slug} has text under 15px`);
            await page.screenshot({ path: path.join(out, `hub-admin-${size}-website-preview-${slug || 'home'}.png`), fullPage: true });
          }
          results.push({ area: 'hub', page: '/website (pages and preview)', who, size, ok: !problems.length, problems, screenshot: `hub-admin-${size}-website-preview-home.png` });
        }
        // The Pages screen (R2): the tree, search, the large preview, moving by keyboard and menu, folders, and the phone sheet.
        if (who === 'admin' && only !== 'app') {
          problems = [];
          await page.goto(`${base}/#/website/pages`);
          await page.waitForSelector('.pg-item[data-kind=page]');
          await page.waitForTimeout(400);
          const vis = (sel) => page.locator(sel).first().isVisible();
          if (size === 'desktop') {
            if (!(await vis('[data-prev] iframe'))) problems.push('the large preview is missing on a laptop');
            const sandbox = await page.getAttribute('[data-prev] iframe', 'sandbox');
            if (sandbox !== '') problems.push(`the preview frame sandbox is "${sandbox}" (want empty)`);
            const first = await page.locator('.pg-item[data-kind=page][data-index]:not([data-index="-1"]) [data-grip]').first();
            const li = first.locator('xpath=ancestor::li[@data-row][1]');
            const ref = await li.getAttribute('data-ref');
            const order = () => page.locator('.pg-ul > .pg-item').evaluateAll((els) => els.map((e) => e.dataset.ref));
            const was = await order();
            await first.focus();
            await page.keyboard.press('ArrowDown');
            await page.waitForTimeout(200);
            const now = await order();
            if (was.indexOf(ref) === now.indexOf(ref)) problems.push('the handle’s down arrow did not move the page');
            if (!/moved to position/.test(await page.locator('[data-live]').textContent())) problems.push('a move is not announced in the live region');
            if (await page.evaluate((r) => document.activeElement?.closest('[data-row]')?.dataset.ref !== r, ref)) problems.push('focus was lost after a move');
            await page.reload();
            await page.waitForSelector('.pg-item[data-kind=page]');
            if ((await order()).indexOf(ref) !== now.indexOf(ref)) problems.push('the new order was not saved');
            // The … menu: Move up puts it back; Escape closes it and returns focus.
            await page.locator(`[data-ref="${ref}"] [data-more]`).first().click();
            await page.keyboard.press('Escape');
            if (await page.locator('.pg-menu').count()) problems.push('Escape did not close the … menu');
            await page.locator(`[data-ref="${ref}"] [data-more]`).first().click();
            await page.click('.pg-menu [data-act=up]');
            await page.waitForTimeout(300);
            if ((await order()).indexOf(ref) !== was.indexOf(ref)) problems.push('Move up in the … menu did not put the page back');
            // The menu starts full (Home and six more), so a folder needs a page hidden first; then the full menu says no kindly.
            if ((await page.getAttribute('[data-add-folder]', 'aria-disabled')) !== 'true' || !/menu is full/.test(await page.locator('.pg-list').textContent())) problems.push('a full menu does not say so before adding a folder');
            await page.click('[data-add-folder]', { force: true });
            if (await page.locator('dialog[open]').count()) problems.push('Add a folder opened a dialog although the menu is full');
            await page.locator(`[data-ref="${ref}"] [data-more]`).first().click();
            await page.click('.pg-menu [data-act=hide]');
            await page.waitForTimeout(300);
            // A folder, then search.
            await page.click('[data-add-folder]');
            await page.fill('dialog[open] input[name=label]', 'Smoke folder');
            await page.click('dialog[open] button[type=submit]');
            await page.waitForSelector('.pg-folder');
            await page.fill('[data-q]', 'zzzz-nothing');
            if (!(await page.locator('.pg-none').count())) problems.push('searching for nothing shows no kind message');
            await page.fill('[data-q]', 'kids');
            if ((await page.locator('.pg-item[data-kind=page]').count()) < 1) problems.push('search for "kids" found nothing');
            await page.fill('[data-q]', '');
            // Clean up so the run can be repeated.
            await page.locator('.pg-folder > .pg-row [data-more]').click();
            await page.click('.pg-menu [data-act=del]');
            await page.click('dialog[open] button[type=submit]');
            await page.waitForTimeout(300);
            await page.mouse.move(0, 0);
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-pages-tree.png') });
          } else {
            if (await vis('[data-prev]')) problems.push('the large preview shows on a phone');
            await page.locator('.pg-item[data-kind=page] [data-select]').nth(1).click();
            await page.waitForSelector('dialog.sheet[open]');
            if (!/Edit text/.test(await page.locator('dialog.sheet [data-act=edit]').textContent().catch(() => ''))) problems.push('the phone sheet does not offer Edit text');
            if (!(await page.locator('dialog.sheet [data-act=preview]').count())) problems.push('Preview is not offered in the phone sheet');
            await page.waitForTimeout(300);
            await page.screenshot({ path: path.join(out, 'hub-admin-phone-website-pages-sheet.png') });
            await page.keyboard.press('Escape');
          }
          results.push({ area: 'hub', page: '/website/pages (tree, move, search)', who, size, ok: !problems.length, problems, screenshot: size === 'phone' ? 'hub-admin-phone-website-pages-sheet.png' : 'hub-admin-desktop-website-pages-tree.png' });
        }
        // The full-screen page editor (R3): the Hub steps aside, the page is drawn at real size, the Screen switch and the
        // Pages drawer work, a text edit saves and survives a reload, and Close goes back. Phones get the Edit text route.
        if (who === 'admin' && only !== 'app') {
          problems = [];
          await page.goto(`${base}/#/website/pages`);
          await page.waitForSelector('.pg-item[data-kind=page]');
          const pageId = await page.getAttribute('.pg-item[data-kind=page]', 'data-id');
          const homeEdit = `#/website/edit/${pageId}`;
          const draftRev = () => page.evaluate(async (id) => (await (await fetch(`/api/site/pages/${id}`)).json()).draft_rev, pageId);
          const shown = (sel) => page.locator(sel).first().isVisible().catch(() => false);
          // The route that opens the editor from the Pages screen (so Close has somewhere to return to).
          await page.goto(`${base}/#/website/pages`);
          await page.waitForSelector('.pg-item[data-kind=page]');
          await page.evaluate((h) => { location.hash = h; }, homeEdit);
          if (size === 'phone') {
            await page.waitForSelector('.se-text .set-row');
            if (await page.locator('[data-frame]').count()) problems.push('the page builder is showing on a phone');
            for (const sel of ['.side', '.topbar', '.bottomnav']) if (await shown(sel)) problems.push(`the Hub’s ${sel} shows on the phone Edit text route`);
            if (!/change the words/.test(await page.locator('.set-note').textContent())) problems.push('the phone route does not say what it is for');
            const rowsOnPhone = await page.locator('.set-row').count();
            if (rowsOnPhone < 5) problems.push(`the Edit text list shows ${rowsOnPhone} items`);
            await page.screenshot({ path: path.join(out, 'hub-admin-phone-website-edit-text.png') });
            const rev0 = await draftRev();
            await page.locator('.set-row').first().click();
            await page.waitForSelector('.set-form input[data-f=text]');
            await page.fill('.set-form input[data-f=text]', 'Hello from my phone');
            await page.waitForFunction(() => document.querySelector('[data-save]').textContent.trim() === 'Saved', null, { timeout: 8000 }).catch(() => problems.push('the phone edit did not say Saved'));
            if ((await draftRev()) <= rev0) problems.push('a phone text edit did not bump the draft version');
            const small = await page.$$eval('.set-form input, .set-form textarea', (els) => els.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).length);
            if (small) problems.push('form fields on the phone are under 16px, so iOS would zoom in');
            await page.screenshot({ path: path.join(out, 'hub-admin-phone-website-edit-text-form.png') });
            await page.click('.set-form [data-act=list]');
            await page.reload();
            await page.waitForSelector('.se-text .set-row');
            if (!/Hello from my phone/.test(await page.locator('.set-row').first().textContent())) problems.push('the phone text edit did not survive a reload');
            await page.click('[data-act=close]');
            await page.waitForFunction(() => location.hash === '#/website/pages', null, { timeout: 4000 }).catch(() => problems.push(`Close on the phone went to ${page.url()}`));
            await page.waitForSelector('.site-ed', { state: 'detached', timeout: 3000 }).catch(() => problems.push('the Edit text screen is still showing after Close'));
          } else {
            await page.waitForSelector('.site-ed .se-bar');
            const fr = page.frameLocator('[data-frame]');
            await fr.locator('[data-sid]').first().waitFor();
            // The Hub's chrome is hidden while editing, and the frame keeps its sandbox.
            for (const sel of ['.side', '.topbar', '.bottomnav']) if (await shown(sel)) problems.push(`the Hub’s ${sel} shows in the full-screen editor`);
            if ((await page.getAttribute('[data-frame]', 'sandbox')) !== 'allow-scripts') problems.push('the canvas frame lost its sandbox');
            const wrapW = () => page.evaluate(() => Math.round(document.querySelector('[data-wrap]').getBoundingClientRect().width));
            const railW = await page.evaluate(() => Math.round(document.querySelector('.se-rail').getBoundingClientRect().width));
            const deskW = await wrapW();
            if (deskW !== viewport.width - railW) problems.push(`Desktop draws the page ${deskW}px wide, want the window minus the rail (${viewport.width - railW})`);
            const h1 = fr.locator('h1').first();
            const first = (await h1.textContent()).trim();
            await page.waitForTimeout(3300); // let the starter-pages toast clear before looking
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-open.png') });
            // The Screen switch changes the canvas width; Desktop returns.
            await page.click('[data-rail=screen]');
            await page.waitForSelector('.se-pop [data-screen=tablet]');
            if (!(await page.locator('[data-screen=desktop]').isEnabled())) problems.push('Desktop is disabled at a laptop width');
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-screen-menu.png') });
            await page.click('[data-screen=tablet]');
            if ((await wrapW()) !== 820) problems.push(`Tablet draws the page ${await wrapW()}px wide, want 820`);
            await page.click('[data-rail=screen]');
            await page.click('[data-screen=phone]');
            await page.waitForTimeout(300);
            if ((await wrapW()) !== 390) problems.push(`Phone draws the page ${await wrapW()}px wide, want 390`);
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-phone.png') });
            await page.click('[data-rail=screen]');
            await page.click('[data-screen=desktop]');
            if ((await wrapW()) !== deskW) problems.push('going back to Desktop did not restore the width');
            if ((await page.locator('.se-pop').count()) !== 0) problems.push('the Screen pop-up stayed open after choosing');
            // The Pages drawer: opens over the page (never resizing it), lists the pages and the outline, Escape closes it.
            await page.click('[data-rail=pages]');
            await page.waitForSelector('.se-drawer.left.open .se-prow');
            if ((await wrapW()) !== deskW) problems.push('opening the Pages drawer changed the width of the page');
            const listed = await page.locator('.se-drawer.left .se-prow').count();
            if (listed < 10) problems.push(`the Pages drawer lists ${listed} pages (want 10 or more)`);
            if ((await page.locator('.se-drawer.left [aria-current=page]').count()) !== 1) problems.push('the Pages drawer does not mark one current page');
            if (!(await page.evaluate(() => document.activeElement?.matches('.se-drawer.left [data-heading]')))) problems.push('opening the drawer did not move focus to its heading');
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-pages-drawer.png') });
            await page.click('[data-ptab=outline]');
            const outlineRows = await page.locator('.se-orow').count();
            if (outlineRows < 8) problems.push(`the outline lists ${outlineRows} rows`);
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-outline.png') });
            await page.keyboard.press('Escape');
            await page.waitForTimeout(250);
            if (await page.locator('.se-drawer.left.open').count()) problems.push('Escape did not close the Pages drawer');
            if (!(await page.evaluate(() => document.activeElement?.matches('[data-rail=pages]')))) problems.push('closing the drawer did not return focus to the Pages button');
            // Select, read the panel, change words on the page, undo and redo.
            await fr.locator('[data-sid]').nth(1).click({ position: { x: 4, y: 4 } });
            // R4: selecting shows ONE toolbar (and the gutter), both inside the window; the panel waits until Edit is pressed.
            const shownBars = () => page.$$eval('[data-fbar]', (bs) => bs.filter((b) => getComputedStyle(b).visibility === 'visible' && getComputedStyle(b).display !== 'none').map((b) => { const r = b.getBoundingClientRect(); return { kind: b.dataset.fbar, l: r.left, t: r.top, r: r.right, b: r.bottom, w: innerWidth, h: innerHeight }; }));
            await page.waitForFunction(() => [...document.querySelectorAll('[data-fbar]')].some((b) => getComputedStyle(b).visibility === 'visible'), null, { timeout: 4000 }).catch(() => problems.push('selecting a section showed no toolbar'));
            const bars1 = await shownBars();
            if (bars1.filter((b) => b.kind === 'section').length !== 1 || bars1.filter((b) => b.kind === 'block').length !== 0) problems.push(`selecting a section shows toolbars [${bars1.map((b) => b.kind).join(', ')}], want one section toolbar`);
            if (bars1.some((b) => b.l < 0 || b.t < 0 || b.r > b.w || b.b > b.h)) problems.push('a toolbar runs outside the window');
            if (await page.locator('.se-drawer.right.open').count()) problems.push('selecting a section opened the panel by itself over the toolbars');
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-section-toolbar.png') });
            await page.click('.se-fbar [data-act=tb-style]');
            await page.waitForSelector('.se-pop[data-pop=style] select');
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-section-style.png') });
            await page.keyboard.press('Escape');
            await page.click('.se-gutter [data-act=tb-width]');
            await page.waitForSelector('.se-pop [data-act=set-width]');
            await page.click('.se-pop [data-value=wide]');
            await page.waitForTimeout(300);
            if (!/Width of the section’s content: wide/.test((await page.getAttribute('.se-gutter [data-act=tb-width]', 'aria-label')) || '')) problems.push('the gutter’s Width did not change the section’s width');
            await page.keyboard.press('Control+z');
            // F6 from the page reaches the toolbar, and every button in it can be used from the keyboard.
            await page.evaluate(() => document.querySelector('[data-frame]').focus());
            await page.keyboard.press('F6');
            if (!(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-fbar]'))))) problems.push('F6 from the page did not reach the toolbar');
            await page.keyboard.press('Escape');
            if (!(await page.evaluate(() => document.activeElement?.matches('[data-frame]')))) problems.push('Escape in the toolbar did not return to the page');
            await page.click('.se-fbar [data-act=tb-edit]');
            await page.waitForSelector('.se-drawer.right.open [data-panel] p:has-text("Section 2 of")');
            if ((await wrapW()) !== deskW) problems.push('opening the panel changed the width of the page');
            if ((await shownBars()).some((b) => b.kind === 'gutter')) problems.push('the gutter still shows beside the open Edit panel');
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-section.png') });
            await fr.locator('.b-heading').first().click();
            await page.waitForSelector('[data-panel] input[data-f="prop:text"]');
            const rev0 = await draftRev();
            await page.fill('[data-panel] input[data-f="prop:text"]', 'A warm welcome');
            await page.waitForTimeout(300);
            if ((await h1.textContent()).trim() !== 'A warm welcome') problems.push('typing in the panel did not change the page');
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-heading.png') });
            // A block is selected: its own small toolbar, and no gutter.
            const bars2 = await shownBars();
            if (bars2.filter((b) => b.kind === 'block').length !== 1 || bars2.length !== 1) problems.push(`selecting a block shows toolbars [${bars2.map((b) => b.kind).join(', ')}], want just the block toolbar`);
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-block-toolbar.png') });
            await page.click('[data-act="undo"]');
            await page.waitForTimeout(200);
            if ((await h1.textContent()).trim() !== first) problems.push('undo did not bring the heading back');
            await page.click('[data-act="redo"]');
            // R4: the Blocks drawer adds a Spacer and an Icon (one drawer open at a time); both are saved.
            await page.click('[data-rail=blocks]');
            await page.waitForSelector('.se-drawer.left.open .se-tile');
            if ((await page.locator('.se-drawer.left .se-tile').count()) < 8) problems.push('the Blocks drawer shows fewer than 8 tiles');
            if (await page.locator('.se-drawer.right.open').count()) problems.push('the panel and the Blocks drawer are open together');
            if ((await wrapW()) !== deskW) problems.push('opening the Blocks drawer changed the width of the page');
            const sp0 = await fr.locator('.b-spacer').count();
            const ic0 = await fr.locator('.b-icon').count();
            await page.click('[data-act=add-block-tile][data-type=spacer]');
            await page.click('[data-act=add-block-tile][data-type=icon]');
            await page.waitForTimeout(500);
            if ((await fr.locator('.b-spacer').count()) !== sp0 + 1) problems.push('the Spacer tile did not add a spacer');
            if ((await fr.locator('.b-icon svg').count()) !== ic0 + 1) problems.push('the Icon tile did not add an icon');
            const bars3 = await shownBars();
            if (bars3.length !== 1 || bars3[0].kind !== 'block') problems.push('the new block is not the one selected, with its toolbar');
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-blocks-drawer.png') });
            await page.click('[data-act=close-drawer]');
            await page.waitForTimeout(250);
            // Add a section from the rail, then remove it with the keyboard and bring it back with undo.
            const before = await fr.locator('[data-sid]').count();
            await page.click('[data-rail=sections]');
            await page.waitForSelector('dialog.se-gallery[open] [data-tpl="invitation"]');
            await page.waitForTimeout(1200); // the small pictures load
            if ((await page.locator('dialog.se-gallery .se-card').count()) < 7) problems.push('the Sections gallery shows fewer than 7 sections');
            if ((await page.locator('dialog.se-gallery iframe[sandbox=""]').count()) < 7) problems.push('the gallery’s pictures are not sandboxed frames');
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-add-section.png') });
            await page.click('dialog[open] [data-tpl="invitation"]');
            await page.waitForTimeout(400);
            if ((await fr.locator('[data-sid]').count()) !== before + 1) problems.push('adding a section did not add it to the page');
            await page.keyboard.press('Alt+ArrowDown');
            await page.waitForTimeout(300);
            const live = (await page.textContent('[data-live]')) || '';
            if (!/^Moved .* (above|below) /.test(live)) problems.push(`moving with the keyboard said “${live}”`);
            await page.keyboard.press('Delete');
            await page.keyboard.press('Delete'); // a second, quick Delete must not take the next thing with it
            await page.waitForTimeout(300);
            if ((await fr.locator('[data-sid]').count()) !== before) problems.push('Delete did not remove just the selected section (a quick second Delete changed the count)');
            // Focus in a toolbar, then Ctrl+Z brings the section back (the toolbar is redrawn for it): focus must not fall onto the
            // page, or the next Delete would remove what was just restored.
            await fr.locator('.b-heading').first().click();
            await page.waitForFunction(() => [...document.querySelectorAll('[data-fbar=block]')].some((b) => getComputedStyle(b).visibility === 'visible'), null, { timeout: 4000 }).catch(() => problems.push('no block toolbar to focus'));
            await page.evaluate(() => document.querySelector('[data-frame]').focus());
            await page.keyboard.press('F6');
            if (!(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-fbar]'))))) problems.push('F6 did not focus the block toolbar');
            await page.keyboard.press('Control+z');
            await page.waitForTimeout(400);
            if ((await fr.locator('[data-sid]').count()) !== before + 1) problems.push('Ctrl+Z did not bring the section back');
            await page.keyboard.press('Delete');
            await page.waitForTimeout(400);
            if ((await fr.locator('[data-sid]').count()) !== before + 1) problems.push('a Delete after Ctrl+Z (focus was in a toolbar) removed the restored section');
            // The rail's words fit their buttons even with the text doubled.
            await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
            await page.waitForTimeout(200);
            const clipped = await page.$$eval('.se-rb', (bs) => bs.filter((b) => b.querySelector('span').scrollWidth > b.clientWidth + 1).map((b) => b.textContent.trim()));
            if (clipped.length) problems.push(`rail labels overflow their buttons at 200% text: ${clipped.join(', ')}`);
            await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
            // Keyboard: the shortcuts list opens (and the Hub's own search does not), the rail takes arrow keys, F6 moves between parts.
            await page.keyboard.press('Control+/');
            await page.waitForSelector('dialog[open] .se-keys');
            if ((await page.locator('[data-search] input, .search-box').count()) !== 0) problems.push('Ctrl+/ opened the Hub’s search in the editor');
            await page.keyboard.press('Escape');
            await page.waitForTimeout(200);
            await page.focus('[data-rail=sections]');
            await page.keyboard.press('ArrowDown');
            if (!(await page.evaluate(() => document.activeElement?.matches('[data-rail=pages]')))) problems.push('ArrowDown on the rail did not move to the next button');
            await page.keyboard.press('F6');
            if (!(await page.evaluate(() => document.activeElement?.closest('[data-region]')?.dataset.region !== 'rail'))) problems.push('F6 did not leave the rail');
            // The saved draft: a version bump, and the words and the new section survive a reload.
            await page.waitForFunction(() => document.querySelector('[data-save]').textContent.trim() === 'Saved', null, { timeout: 8000 }).catch(() => problems.push('the page did not say Saved'));
            if ((await draftRev()) <= rev0) problems.push('the draft version did not go up after editing');
            await page.reload();
            await page.waitForSelector('.site-ed .se-bar');
            await fr.locator('h1').first().waitFor();
            if ((await fr.locator('h1').first().textContent()).trim() !== 'A warm welcome') problems.push('the change was not saved to the draft');
            if ((await fr.locator('.b-spacer').count()) < 1 || (await fr.locator('.b-icon svg').count()) < 1) problems.push('the Spacer and Icon were not saved with the page');
            // R4: Page settings, General tab: change the title, save, and it shows on the bar and survives a reload.
            await page.click('[data-rail=settings]');
            await page.waitForSelector('dialog.se-settings[open] input[name=title]');
            await page.fill('dialog.se-settings input[name=title]', 'Home, edited');
            await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-page-settings.png') });
            await page.click('dialog.se-settings button[type=submit]');
            await page.waitForSelector('dialog.se-settings', { state: 'detached', timeout: 5000 }).catch(() => problems.push('Page settings did not close after Save'));
            if (((await page.textContent('[data-pagename]')) || '').trim() !== 'Home, edited') problems.push('the new title is not on the top bar');
            const titleNow = () => page.evaluate(async (id) => (await (await fetch(`/api/site/pages/${id}`)).json()).title, pageId);
            if ((await titleNow()) !== 'Home, edited') problems.push('Page settings did not save the title');
            await page.evaluate(async (id) => { await fetch(`/api/site/pages/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-mb': '1' }, body: JSON.stringify({ title: 'Home' }) }); }, pageId);
            if ((await fr.locator('[data-sid]').count()) !== before + 1) problems.push('the added section was not saved');
            // R5: drag and drop, "+" points, typing in place. Each check puts the page back, so what follows still sees the same page.
            {
              const draftJson = () => page.evaluate(async (id) => JSON.stringify((await (await fetch(`/api/site/pages/${id}`)).json()).draft), pageId);
              const labels = () => fr.locator('[data-sid]').evaluateAll((els) => els.map((e) => e.dataset.label));
              const saved = () => page.waitForFunction(() => document.querySelector('[data-save]').textContent.trim() === 'Saved', null, { timeout: 8000 }).catch(() => problems.push('R5: the page did not say Saved'));
              const live = async () => ((await page.textContent('[data-live]')) || '').trim();
              const frameTop = async () => (await page.locator('[data-frame]').boundingBox()).y;
              const barVisible = (kind) => page.waitForFunction((k) => [...document.querySelectorAll(`[data-fbar=${k}]`)].some((b) => getComputedStyle(b).visibility === 'visible'), kind, { timeout: 4000 }).catch(() => problems.push(`R5: no ${kind} toolbar appeared`));
              await fr.locator('body').evaluate(() => window.scrollTo(0, 0));
              await page.waitForTimeout(300);
              // 1. A mouse drag moves a section, as one undo step, and survives a reload.
              const before = await labels();
              await fr.locator('[data-sid]').nth(1).click({ position: { x: 4, y: 4 } });
              await barVisible('gutter');
              const grip = await page.locator('.se-gutter [data-act=drag-handle]').boundingBox();
              if (!grip || grip.width < 30) problems.push('R5: the section has no drag handle');
              const top = await frameTop();
              await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
              await page.mouse.down();
              await page.mouse.move(grip.x - 40, grip.y - 30, { steps: 4 });
              await page.mouse.move(viewport.width / 2, top + 100, { steps: 8 });
              await page.waitForTimeout(300);
              if (!(await page.locator('[data-dropline]').isVisible())) problems.push('R5: no drop line shows while dragging a section');
              if (!/Sundays|Section|Big|Who|Visiting|Kids|Latest|This/.test((await page.textContent('[data-ghost]')) || '')) problems.push('R5: the dragged section has no name beside the pointer');
              await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-drag.png') });
              await page.mouse.up();
              await page.waitForTimeout(500);
              const moved = await labels();
              if (moved[0] !== before[1] || moved.length !== before.length) problems.push(`R5: dragging section 2 to the top left the order as [${moved.join(' | ')}]`);
              if (!/^Moved .* above /.test(await live())) problems.push(`R5: a drop said “${await live()}”`);
              // One Ctrl+Z puts the whole move back; redo does it again; and it is saved, so it is still there after a reload.
              await page.evaluate(() => document.querySelector('[data-frame]').focus());
              await page.keyboard.press('Control+z');
              await page.waitForTimeout(400);
              if ((await labels()).join('|') !== before.join('|')) problems.push('R5: one Ctrl+Z did not undo the whole move');
              await page.keyboard.press('Control+Shift+z');
              await page.waitForTimeout(400);
              if ((await labels())[0] !== before[1]) problems.push('R5: redo did not do the move again');
              await saved();
              await page.reload();
              await page.waitForSelector('.site-ed .se-bar');
              await fr.locator('[data-sid]').first().waitFor();
              await page.waitForTimeout(500);
              if ((await labels())[0] !== before[1]) problems.push('R5: a dragged section was not where it was dropped after a reload');
              // The keyboard way to put it back announces the result, in words.
              await fr.locator('[data-sid]').first().click({ position: { x: 4, y: 4 } });
              await barVisible('gutter');
              await page.keyboard.press('Alt+ArrowDown');
              await page.waitForTimeout(400);
              if (!/^Moved .* above /.test(await live()) && !/^Moved .* below /.test(await live())) problems.push(`R5: Alt+Down said “${await live()}”`);
              if ((await labels()).join('|') !== before.join('|')) problems.push('R5: Alt+Down did not put the section back');
              // 2. Esc cancels a drag, and nothing changes.
              const still = await draftJson();
              await fr.locator('[data-sid]').nth(1).click({ position: { x: 4, y: 4 } });
              await barVisible('gutter');
              const g2 = await page.locator('.se-gutter [data-act=drag-handle]').boundingBox();
              await page.mouse.move(g2.x + g2.width / 2, g2.y + g2.height / 2);
              await page.mouse.down();
              await page.mouse.move(g2.x - 40, g2.y - 30, { steps: 4 });
              await page.mouse.move(viewport.width / 2, top + 100, { steps: 6 });
              await page.keyboard.press('Escape');
              await page.mouse.up();
              await page.waitForTimeout(400);
              if (!/Move cancelled/.test(await live())) problems.push(`R5: Esc in a drag said “${await live()}”`);
              if ((await page.locator('[data-dropline]').isVisible()) || (await page.locator('[data-ghost]').isVisible())) problems.push('R5: the drop line or the name tag stayed after Esc');
              if ((await draftJson()) !== still || (await labels()).join('|') !== before.join('|')) problems.push('R5: Esc did not leave the page exactly as it was');
              // 3. A refused drop: Columns can’t go inside columns. It says why and changes nothing. (A columns block over its own columns is
              // not refused, so the block is copied with Ctrl+D and the copy, which is selected, is carried over the original's column.)
              const cols = fr.locator('.b-columns').first();
              await cols.scrollIntoViewIfNeeded();
              await page.waitForTimeout(300);
              const cb = await cols.boundingBox();
              await page.mouse.click(cb.x + 6, cb.y + cb.height - 6); // the columns block's own corner, outside both columns
              await barVisible('block');
              await page.keyboard.press('Control+d');
              await page.waitForTimeout(500);
              await barVisible('block');
              await cols.scrollIntoViewIfNeeded();
              await page.waitForTimeout(400);
              const g3 = await page.locator('.se-fbar[data-fbar=block] [data-act=drag-handle]').boundingBox();
              const col1 = await cols.locator('.col').first().boundingBox();
              await saved();
              const colBeforeDrop = await draftJson();
              await page.mouse.move(g3.x + g3.width / 2, g3.y + g3.height / 2);
              await page.mouse.down();
              await page.mouse.move(g3.x + 20, g3.y + 30, { steps: 4 });
              await page.mouse.move(col1.x + col1.width / 2, col1.y + col1.height / 2, { steps: 8 });
              await page.waitForTimeout(300);
              if (!/Columns can’t go inside columns/.test((await page.textContent('[data-ghost]')) || '')) problems.push(`R5: a refused drop does not say why (“${(await page.textContent('[data-ghost]')) || ''}”)`);
              // The refused line keeps its white halo and a strong dashed red (it must show on any section colour, in either theme).
              const refusedLine = await page.locator('[data-dropline]').evaluate((el) => { const c = getComputedStyle(el); return { halo: c.boxShadow, bg: c.backgroundImage }; });
              if (refusedLine.halo === 'none' || !/179, 52, 42/.test(refusedLine.bg)) problems.push(`R5: the refused drop line lost its halo or its red (${refusedLine.halo} / ${refusedLine.bg.slice(0, 60)})`);
              await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-refused-drop.png') });
              await page.mouse.up();
              await page.waitForTimeout(500);
              if (await page.locator('.toast', { hasText: 'Columns can’t go' }).count()) problems.push('R5: a refused drop also put up a pop-up message (it is said once, aloud)');
              if (!/Columns can’t go inside columns/.test(await live())) problems.push(`R5: the refused drop was announced as “${await live()}”`);
              if ((await draftJson()) !== colBeforeDrop) problems.push('R5: a refused drop changed the page');
              await page.keyboard.press('Control+z'); // take the copy away again
              await page.waitForTimeout(400);
              await saved();
              // 4. "+" between blocks opens the Blocks drawer aimed at that gap; "+" between sections opens the gallery there.
              await fr.locator('body').evaluate(() => window.scrollTo(0, 0));
              await page.waitForTimeout(300);
              const hdrH = Math.ceil((await fr.locator('.site-hd').boundingBox())?.height || 0); // the site's header is drawn inert above the page (R8)
              await page.mouse.click(viewport.width - 4, top + hdrH + 6); // the first section's empty edge: deselects, nothing in the way
              const tx = await fr.locator('.b-text').first().boundingBox();
              const bt = await fr.locator('.b-button').first().boundingBox();
              await page.mouse.move(tx.x + 40, tx.y + 10);
              await page.mouse.move(tx.x + 40, Math.round((tx.y + tx.height + bt.y) / 2), { steps: 6 });
              await page.waitForSelector('.se-plus', { state: 'visible', timeout: 3000 }).catch(() => problems.push('R5: no “+” appeared between two blocks'));
              await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-plus.png') });
              await page.click('.se-plus', { timeout: 3000 }).catch(() => {});
              await page.waitForSelector('.se-drawer.left.open .se-tile', { timeout: 3000 }).catch(() => problems.push('R5: “+” between blocks did not open the Blocks drawer'));
              const where = (await page.textContent('[data-block-where]').catch(() => '')) || '';
              if (!/between Text and Button/.test(where)) problems.push(`R5: the Blocks drawer says “${where}” for a gap between a text and a button`);
              const sp = await fr.locator('.b-spacer').count();
              await page.click('[data-act=add-block-tile][data-type=spacer]', { timeout: 5000 }).catch(() => problems.push('R5: the Spacer tile was not there to click (the “+” did not open the drawer in time)'));
              await page.waitForTimeout(400);
              const heroKinds = await fr.locator('[data-sid]').first().locator('.b').evaluateAll((els) => els.map((e) => e.className.split(' ')[1]));
              if ((await fr.locator('.b-spacer').count()) !== sp + 1 || heroKinds[heroKinds.indexOf('b-text') + 1] !== 'b-spacer') problems.push(`R5: a block added from “+” did not land in its gap (${heroKinds.join(', ')})`);
              if (!/^Added Spacer between Text and Button/.test(await live())) problems.push(`R5: adding from “+” said “${await live()}”`);
              await page.keyboard.press('Control+z');
              // Close the Blocks drawer only if the “+” really opened it (a miss is already recorded above), so one slow drawer can't stop the whole run.
              if (await page.locator('.se-drawer.open [data-act=close-drawer]').count()) await page.click('.se-drawer.open [data-act=close-drawer]');
              await page.waitForTimeout(300);
              const sb = await fr.locator('[data-sid]').nth(1).boundingBox();
              await page.mouse.move(viewport.width / 2, sb.y - 30);
              await page.mouse.move(viewport.width / 2, sb.y + 3, { steps: 6 });
              await page.waitForSelector('.se-plusw[data-kind=section] .se-plus', { state: 'visible', timeout: 3000 }).catch(() => problems.push('R5: no “+” appeared between two sections'));
              await page.click('.se-plus', { timeout: 3000 }).catch(() => {});
              const galleryOpen = await page.waitForSelector('dialog.se-gallery[open] [data-tpl="invitation"]', { timeout: 3000 }).then(() => true, () => { problems.push('R5: “+” between sections did not open the Sections gallery'); return false; });
              // Only try the gallery if it opened (the miss is recorded above), so one slow dialog can't stop the whole run.
              if (galleryOpen) {
                const n0 = (await labels()).length;
                await page.click('dialog[open] [data-tpl="invitation"]');
                await page.waitForTimeout(500);
                const after = await labels();
                if (after.length !== n0 + 1 || after[1] === before[1] && after[2] !== before[1]) problems.push(`R5: a section added from “+” did not go between sections 1 and 2 (${after.join(' | ')})`);
                await page.keyboard.press('Escape'); // the gallery (still open: it closes on Done, or Escape)
                await page.waitForTimeout(200);
                if (await page.locator('dialog.se-gallery[open]').count()) await page.click('dialog.se-gallery [data-close]:not(.icon-btn)').catch(() => {});
                await page.evaluate(() => document.querySelector('[data-frame]').focus());
                await page.keyboard.press('Control+z');
                await page.waitForTimeout(400);
                if ((await labels()).length !== n0) problems.push('R5: Ctrl+Z did not take back the section added from “+”');
              }
              // 5. Typing in place: words, a bold word, a paste of HTML; one Esc finishes; it saves and survives a reload.
              const body = fr.locator('.b-text').first();
              await body.scrollIntoViewIfNeeded();
              await body.click();
              await page.waitForTimeout(300);
              await body.click(); // the second click types in place
              await page.waitForSelector('[data-fbar=format]', { state: 'visible', timeout: 3000 }).catch(() => problems.push('R5: a second click on a text block did not bring up the formatting bar'));
              if (!(await fr.locator('[data-typing]').count())) problems.push('R5: a second click did not start typing in place');
              await page.keyboard.press('Control+a');
              await page.keyboard.type('Plain words and brave words');
              await page.keyboard.press('Home');
              for (let i = 0; i < 16; i++) await page.keyboard.press('ArrowRight');
              await page.keyboard.press('Shift+ArrowRight');
              for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight');
              await page.click('[data-act=fmt-bold]');
              await page.waitForTimeout(300);
              if ((await page.getAttribute('[data-act=fmt-bold]', 'aria-pressed')) !== 'true') problems.push('R5: Bold does not show as on over a bold word');
              if (!/Bold on/.test(await live())) problems.push(`R5: making a word bold said “${await live()}”`);
              await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-typing.png') });
              // While typing, the words are a text box with a name; a screen reader is told how to finish.
              const tAttr = await fr.locator('[data-typing]').evaluate((el) => [el.getAttribute('role'), el.getAttribute('aria-label'), el.getAttribute('aria-multiline')]);
              if (tAttr.join('|') !== 'textbox|Text, press Escape to finish|true') problems.push(`R5: the words being typed are not a named text box (${tAttr.join('|')})`);
              // The keyboard can use the formatting bar and keep it: F6 reaches it, Bold then Italic leave the keyboard there, Esc goes back to the words.
              const onBar = () => page.evaluate(() => Boolean(document.activeElement?.closest?.('[data-fbar=format]')));
              await page.keyboard.press('Home');
              for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
              await page.keyboard.press('F6');
              await page.waitForTimeout(250);
              if (!(await onBar())) problems.push('R5: F6 while typing did not reach the formatting bar');
              const boldWas = await page.getAttribute('[data-act=fmt-bold]', 'aria-pressed');
              await page.keyboard.press('Enter');
              await page.waitForTimeout(350);
              if (!(await onBar())) problems.push('R5: pressing Bold with the keyboard took the keyboard off the formatting bar');
              if ((await page.getAttribute('[data-act=fmt-bold]', 'aria-pressed')) === boldWas) problems.push('R5: Bold from the keyboard did not change the words');
              await page.keyboard.press('Tab');
              await page.keyboard.press('Enter');
              await page.waitForTimeout(350);
              if (!(await onBar())) problems.push('R5: pressing Italic with the keyboard took the keyboard off the formatting bar');
              if ((await page.getAttribute('[data-act=fmt-italic]', 'aria-pressed')) !== 'true') problems.push('R5: Italic from the keyboard did not apply');
              await page.keyboard.press('Escape');
              await page.waitForTimeout(250);
              if (!(await page.evaluate(() => document.activeElement === document.querySelector('[data-frame]')))) problems.push('R5: Esc on the formatting bar did not go back to the words');
              if (!(await fr.locator('[data-typing]').count())) problems.push('R5: Esc on the formatting bar finished typing');
              // Pasting HTML gives plain words.
              await page.keyboard.press('End');
              await fr.locator('[data-typing]').evaluate((el) => {
                const dt = new DataTransfer();
                dt.setData('text/html', '<b>HEAVY</b><img src=x onerror=alert(1)><script>alert(2)<\/script>');
                dt.setData('text/plain', ' pasted <b>words</b>');
                el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
              });
              await page.waitForTimeout(400);
              const typed = await fr.locator('[data-typing]').innerHTML();
              if (/HEAVY|<img|<script/.test(typed) || !/pasted &lt;b&gt;words&lt;\/b&gt;/.test(typed)) problems.push(`R5: pasting HTML did not give plain words (${typed.slice(0, 160)})`);
              // A link on the word: the link box checks the address like every other link field.
              await page.keyboard.press('Home');
              await page.keyboard.press('Shift+ArrowRight');
              await page.keyboard.press('Shift+ArrowRight');
              await page.keyboard.press('Shift+ArrowRight');
              await page.click('[data-act=fmt-link]');
              await page.waitForSelector('[data-link-input]', { state: 'visible', timeout: 3000 }).catch(() => problems.push('R5: Link did not open the link box'));
              await page.fill('[data-link-input]', 'javascript:alert(1)');
              await page.keyboard.press('Enter');
              if (!(await page.locator('[data-link-err]').isVisible())) problems.push('R5: a javascript: link was not refused in the link box');
              await page.screenshot({ path: path.join(out, 'hub-admin-desktop-website-editor-link.png') });
              await page.fill('[data-link-input]', 'example.org/visit');
              await page.keyboard.press('Enter');
              await page.waitForTimeout(400);
              if (!(await fr.locator('[data-typing] a[href="https://example.org/visit"]').count())) problems.push('R5: a good address did not become a link');
              await page.keyboard.press('Escape');
              await page.waitForTimeout(500);
              if (await fr.locator('[data-typing]').count()) problems.push('R5: Esc did not finish typing');
              if (!/Finished typing\. .+ is selected\./.test(await live())) problems.push(`R5: finishing typing said “${await live()}”`);
              // After Esc the keyboard is on the block that was typed in, not on the page body; the text-box role is gone.
              const afterEsc = await fr.locator('body').evaluate(() => { const a = document.activeElement; return { tag: a ? a.tagName : '', sel: Boolean(a && a.classList.contains('is-selected')), role: Boolean(document.querySelector('[role=textbox]')) }; });
              if (afterEsc.tag === 'BODY' || !afterEsc.sel) problems.push(`R5: after Esc the keyboard is on ${afterEsc.tag}, not the selected block`);
              if (afterEsc.role) problems.push('R5: the text-box role stayed after typing finished');
              await saved();
              const st = await page.evaluate(async (id) => (await (await fetch(`/api/site/pages/${id}`)).json()).draft.sections[0].blocks.find((b) => b.type === 'text').props.body, pageId);
              const runs = st[0].runs;
              if (!runs.some((r) => r.b && r.t === 'brave') && !runs.some((r) => r.b)) problems.push(`R5: the bold word was not saved (${JSON.stringify(runs).slice(0, 200)})`);
              if (!runs.some((r) => r.href === 'https://example.org/visit')) problems.push('R5: the link was not saved');
              if (JSON.stringify(runs).includes('HEAVY') || JSON.stringify(runs).includes('<img')) problems.push('R5: pasted markup was saved');
              await page.reload();
              await page.waitForSelector('.site-ed .se-bar');
              await fr.locator('.b-text strong').first().waitFor({ timeout: 4000 }).catch(() => problems.push('R5: the bold word did not survive a reload'));
              if (!(await fr.locator('.b-text a[href="https://example.org/visit"]').count())) problems.push('R5: the link did not survive a reload');
              // F2 types in place from the keyboard; Esc finishes; Delete while typing never removes the block.
              await fr.locator('.b-heading').first().click();
              await page.waitForTimeout(300);
              await page.keyboard.press('F2');
              await page.waitForTimeout(300);
              if (!(await fr.locator('[data-typing]').count())) problems.push('R5: F2 did not start typing in place');
              const hAttr = await fr.locator('[data-typing]').evaluate((el) => [el.getAttribute('role'), el.getAttribute('aria-label'), el.getAttribute('aria-multiline')]);
              if (hAttr[0] !== 'textbox' || hAttr[1] !== 'Heading text' || hAttr[2] !== null) problems.push(`R5: a heading being typed in is not a named text box (${hAttr.join('|')})`);
              const blocksBefore = await fr.locator('.b').count();
              await page.keyboard.press('End');
              await page.keyboard.press('Backspace');
              await page.keyboard.press('Delete');
              await page.waitForTimeout(400);
              if ((await fr.locator('.b').count()) !== blocksBefore) problems.push('R5: Delete or Backspace while typing removed a block');
              await page.keyboard.press('Escape');
              await page.waitForTimeout(300);
              await page.keyboard.press('Control+z');
              await page.waitForTimeout(300);
            }
            // A window the width of a tablet: the rail narrows, Desktop is offered no more, the page shows as Tablet.
            await page.setViewportSize({ width: 900, height: 800 });
            await page.waitForTimeout(400);
            await page.click('[data-rail=screen]');
            if (!(await page.locator('[data-screen=desktop]').isDisabled())) problems.push('Desktop is offered in a window narrower than a laptop');
            if (!/narrower than a laptop screen/.test(await page.locator('.se-pop').textContent())) problems.push('no plain reason is given for the disabled Desktop');
            const pop = await page.evaluate(() => { const r = document.querySelector('.se-pop').getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: innerWidth, h: innerHeight }; });
            if (pop.l < 0 || pop.t < 0 || pop.r > pop.w || pop.b > pop.h) problems.push('the Screen pop-up runs off the window');
            await page.screenshot({ path: path.join(out, 'hub-admin-tablet-website-editor-screen-menu.png') });
            await page.keyboard.press('Escape');
            if ((await wrapW()) > 820) problems.push('a tablet-width window draws the page wider than the tablet layout');
            await page.setViewportSize({ width: viewport.width, height: viewport.height });
            await page.waitForTimeout(300);
            // Close returns to the screen the person came from, and the Hub is back.
            await page.click('[data-act=close]');
            await page.waitForFunction(() => location.hash.startsWith('#/website') && !location.hash.startsWith('#/website/edit/'), null, { timeout: 5000 }).catch(() => problems.push(`Close went to ${page.url()}`));
            await page.waitForTimeout(400);
            if (await page.locator('.site-ed').count()) problems.push('the editor is still showing after Close');
            if (!(await shown('.side'))) problems.push('the Hub’s sidebar did not come back after Close');
          }
          results.push({ area: 'hub', page: '/website/edit/<id> (full-screen editor)', who, size, ok: !problems.length, problems, screenshot: size === 'phone' ? 'hub-admin-phone-website-edit-text.png' : 'hub-admin-desktop-website-editor-heading.png' });
        }
        // Website → Images (R6): upload many photos (made here as plain abstract pictures, in the page), what is refused, the grid and its
        // filters, the photo drawer (description required, focus point, crop), then the same photos on a page: a Picture block, a Gallery and a
        // section background, in the editor and in the preview. Photos are saved by the server without their original or any metadata.
        if (who === 'admin' && only !== 'app') {
          problems = [];
          const uploads = path.join(env.MB_UPLOADS, 'site');
          const shown = (sel) => page.locator(sel).first().isVisible().catch(() => false);
          const dark = async (on) => { await page.evaluate((v) => { if (v) document.documentElement.setAttribute('data-theme', 'dark'); else document.documentElement.removeAttribute('data-theme'); }, on); await page.waitForTimeout(150); };
          const shot = async (name, theme = true) => {
            await page.screenshot({ path: path.join(out, `${name}-light.png`) });
            if (theme) { await dark(true); await page.screenshot({ path: path.join(out, `${name}-dark.png`) }); await dark(false); }
          };
          // Abstract pictures only (shapes and colour, nothing of people), drawn in the page and sent as JPEG files.
          const makePhotos = (specs) => page.evaluate(async (list) => Promise.all(list.map(async ([name, w, h, hue]) => {
            const c = document.createElement('canvas'); c.width = w; c.height = h;
            const g = c.getContext('2d');
            const grad = g.createLinearGradient(0, 0, w, h); grad.addColorStop(0, `hsl(${hue} 70% 55%)`); grad.addColorStop(1, `hsl(${(hue + 70) % 360} 65% 30%)`);
            g.fillStyle = grad; g.fillRect(0, 0, w, h);
            g.fillStyle = `hsla(${(hue + 150) % 360} 80% 75% / .85)`; g.beginPath(); g.arc(w * 0.7, h * 0.35, Math.min(w, h) * 0.22, 0, 7); g.fill();
            g.fillStyle = `hsla(${(hue + 210) % 360} 60% 20% / .7)`; g.fillRect(w * 0.1, h * 0.62, w * 0.5, h * 0.12);
            g.fillStyle = `hsla(${(hue + 30) % 360} 90% 85% / .9)`; g.fillRect(w * 0.1, h * 0.8, w * 0.3, h * 0.05);
            const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
            const buf = new Uint8Array(await blob.arrayBuffer()); let bin = ''; for (const b of buf) bin += String.fromCharCode(b);
            return { name, mimeType: 'image/jpeg', b64: btoa(bin) };
          })), specs).then((l) => l.map((f) => ({ name: f.name, mimeType: f.mimeType, buffer: Buffer.from(f.b64, 'base64') })));
          const files = await makePhotos([['stage-lights-IMG_4021.jpg', 3200, 2000, 210], ['sunrise-IMG_4022.jpg', 2400, 1600, 20], ['portrait-IMG_4023.jpg', 1500, 2000, 130], ['banner-IMG_4024.jpg', 2400, 900, 280]]);
          const mine = '#/website/images';
          await page.goto(`${base}/${mine}`);
          await page.waitForSelector('.im');
          const countCards = () => page.locator('.im-card').count();
          if (size === 'desktop') {
            // Empty library: a kind note, an Add photos button, and the meter at 0.
            if (!/No photos yet/.test(await page.locator('.im-empty').textContent().catch(() => ''))) problems.push('the empty Images screen has no kind note');
            if (!/0 of 500 photos/.test(await page.locator('[data-meter]').textContent())) problems.push('the meter does not start at 0 of 500');
            await shot('r6-images-empty-desktop');
            // What is refused is said kindly, and nothing is added.
            await page.setInputFiles('[data-file]', [{ name: 'notes.jpg', mimeType: 'text/plain', buffer: Buffer.from('hello') }]);
            await page.waitForFunction(() => /isn’t a photo we can use/.test(document.body.textContent), null, { timeout: 4000 }).catch(() => problems.push('a text file was not refused with a kind message'));
            await page.setInputFiles('[data-file]', [{ name: 'huge.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 1) }]);
            await page.waitForFunction(() => /bigger than 10 MB/.test(document.body.textContent), null, { timeout: 4000 }).catch(() => problems.push('an 11 MB file was not refused with a kind message'));
            await page.waitForTimeout(300);
            if (await countCards()) problems.push('a refused file was added');
            // Four photos at once.
            await page.setInputFiles('[data-file]', files);
            await page.waitForFunction(() => document.querySelectorAll('.im-card').length === 4, null, { timeout: 20000 }).catch(() => problems.push('four uploaded photos did not appear'));
            if (!/4 of 500 photos/.test(await page.locator('[data-meter]').textContent())) problems.push('the meter did not say 4 of 500');
            if ((await page.locator('.im-card .im-pill.needs').count()) !== 4) problems.push('new photos should each say “Needs a description”');
            if ((await page.locator('[data-filter=needs] .im-n').textContent()).trim() !== '4') problems.push('the Needs a description chip does not count 4');
            // The disk holds the two resized copies of each photo under random names: never the original, never the file name.
            const onDisk = fs.existsSync(uploads) ? fs.readdirSync(uploads).sort() : [];
            if (onDisk.length !== 8) problems.push(`expected 8 files on disk (two sizes of four photos), found ${onDisk.length}`);
            if (onDisk.some((f) => !/^[0-9a-f]{18}-(800|1920)\.(webp|jpg)$/.test(f))) problems.push(`stored file names are not random: ${onDisk.join(', ')}`);
            const biggest = Math.max(...onDisk.map((f) => fs.statSync(path.join(uploads, f)).size));
            if (biggest > 1.5 * 1024 * 1024) problems.push(`a stored copy is ${Math.round(biggest / 1024)} KB, which is larger than expected for a 1920 px photo`);
            for (const f of onDisk) { const b = fs.readFileSync(path.join(uploads, f)); if (b.includes('Exif') || b.includes('IMG_402')) problems.push(`${f} holds metadata or the original name`); }
            // The grid shows real pictures (the guarded route sends them with the signed-in cookie).
            const loaded = await page.$$eval('.im-card img', (imgs) => imgs.filter((i) => i.complete && i.naturalWidth > 0).length);
            if (loaded !== 4) problems.push(`${loaded} of 4 thumbnails loaded`);
            await shot('r6-images-grid-desktop');
            // The photo drawer: needs words, a focus point and a crop; saved, the card says Described.
            await page.locator('.im-card').first().click();
            await page.waitForSelector('dialog.im-drawer[open]');
            await page.screenshot({ path: path.join(out, 'r6-photo-drawer-desktop-light.png') });
            await page.click('dialog.im-drawer button[type=submit]');
            if (!/describe the photo/i.test(await page.locator('.im-ferr').textContent())) problems.push('saving with no description did not ask for one');
            await page.fill('textarea[name=description]', 'Colourful light shapes over a dark stage');
            if (!/40 of 200 characters/.test(await page.locator('[data-counter]').textContent())) problems.push('the description counter is wrong');
            const box = await page.locator('[data-crop]').boundingBox();
            await page.mouse.click(box.x + box.width * 0.26, box.y + box.height * 0.74);
            const fx = Number(await page.inputValue('input[name=fx]')); const fy = Number(await page.inputValue('input[name=fy]'));
            if (fx !== 25 || fy !== 75) problems.push(`clicking the picture set the focus point to ${fx},${fy} (wanted 25,75)`);
            await page.selectOption('select[name=crop]', '16-9');
            await page.screenshot({ path: path.join(out, 'r6-photo-drawer-filled-desktop-light.png') });
            await dark(true); await page.screenshot({ path: path.join(out, 'r6-photo-drawer-filled-desktop-dark.png') }); await dark(false);
            await page.click('dialog.im-drawer button[type=submit]');
            await page.waitForSelector('dialog.im-drawer', { state: 'detached', timeout: 4000 }).catch(() => problems.push('the photo drawer did not close after Save'));
            await page.waitForFunction(() => document.querySelectorAll('.im-pill.needs').length === 3, null, { timeout: 4000 }).catch(() => problems.push('after describing one photo, three should still need it'));
            // Filters, and a photo in use can't be deleted.
            await page.click('[data-filter=needs]');
            if ((await countCards()) !== 3) problems.push('the Needs a description filter did not show 3');
            await page.click('[data-filter=unused]');
            if ((await countCards()) !== 4) problems.push('the Not used filter did not show all 4');
            await page.click('[data-filter=all]');
            // Describe the others quickly through the API (the form is tested above), then use them on a page.
            const ids = await page.evaluate(async () => (await (await fetch('/api/site/images')).json()).items.map((i) => i.id));
            for (const [n, id] of ids.entries()) await page.evaluate(async ([i, d]) => { await fetch(`/api/site/images/${i}`, { method: 'PATCH', headers: { 'x-mb': '1', 'content-type': 'application/json' }, body: JSON.stringify({ description: d }) }); }, [id, `Abstract picture ${n + 1}`]);
            // The editor: choose a photo for a Picture block, build a Gallery, add a background photo.
            await page.goto(`${base}/#/website/pages`);
            await page.waitForSelector('.pg-item[data-kind=page]');
            const homeId = await page.getAttribute('.pg-item[data-kind=page]', 'data-id');
            await page.evaluate((h) => { location.hash = h; }, `#/website/edit/${homeId}`);
            await page.waitForSelector('.site-ed .se-bar');
            const fr = page.frameLocator('[data-frame]');
            await fr.locator('[data-sid]').first().waitFor();
            await page.waitForTimeout(3300);
            const spot = fr.locator('.img-spot').first();
            if (!(await spot.count())) problems.push('the empty Picture block shows no labelled photo spot in the editor');
            else if (!/Add your photo/.test(await spot.textContent())) problems.push('the photo spot is not labelled');
            await spot.scrollIntoViewIfNeeded();
            await spot.click();
            await page.click('[data-rail=edit]');
            await page.waitForSelector('[data-act=pick-photo]');
            await page.screenshot({ path: path.join(out, 'r6-editor-picture-panel-desktop-light.png') });
            await page.click('[data-act=pick-photo]');
            await page.waitForSelector('dialog .im-pick-card');
            await page.screenshot({ path: path.join(out, 'r6-picker-desktop-light.png') });
            await dark(true); await page.screenshot({ path: path.join(out, 'r6-picker-desktop-dark.png') }); await dark(false);
            await page.locator('dialog .im-pick-card').nth(1).click();
            await page.click('dialog button[type=submit]');
            await page.waitForFunction(() => { const d = document.querySelector('[data-frame]'); return Boolean(d); });
            await fr.locator('.b-image img').first().waitFor({ timeout: 6000 }).catch(() => problems.push('the chosen photo did not appear on the page'));
            const okImg = await fr.locator('.b-image img').first().evaluate((i) => i.complete && i.naturalWidth > 0).catch(() => false);
            if (!okImg) problems.push('the photo on the page did not load in the editor’s frame');
            if (await fr.locator('.img-spot').count()) { /* other empty spots may remain on the page: fine */ }
            await page.waitForFunction(() => document.querySelector('[data-save]').textContent.trim() === 'Saved', null, { timeout: 8000 }).catch(() => problems.push('choosing a photo did not save'));
            await page.screenshot({ path: path.join(out, 'r6-editor-picture-desktop-light.png') });
            // A Gallery block with three photos.
            await page.click('[data-rail=blocks]');
            await page.click('[data-act=add-block-tile][data-type=gallery]');
            if (!(await page.locator('[data-act=gal-add]').isVisible())) await page.click('[data-rail=edit]');
            await page.click('[data-act=gal-add]');
            await page.waitForSelector('dialog .im-pick-card');
            for (const n of [0, 2, 3]) await page.locator('dialog .im-pick-card').nth(n).click();
            await page.screenshot({ path: path.join(out, 'r6-picker-multiple-desktop-light.png') });
            await page.click('dialog button[type=submit]');
            await fr.locator('.b-gallery li').nth(2).waitFor({ timeout: 6000 }).catch(() => problems.push('the gallery did not show three photos'));
            await fr.locator('.b-gallery').evaluate((el) => el.scrollIntoView({ block: 'center' })); // (not Playwright's own scroll: the editor is scrolling the frame smoothly too)
            await page.waitForTimeout(1200); // photos below the fold load when they come near the screen
            const galLoaded = await fr.locator('.b-gallery img').evaluateAll((imgs) => imgs.filter((i) => i.complete && i.naturalWidth > 0).length);
            if (galLoaded !== 3) problems.push(`${galLoaded} of 3 gallery photos loaded`);
            await page.click('[data-act=gal-down][data-i="0"]');
            if (!(await page.evaluate(() => document.activeElement?.dataset?.act === 'gal-down' || document.activeElement?.dataset?.act === 'gal-up'))) problems.push('after moving a gallery photo, the keyboard left the buttons');
            await fr.locator('.b-gallery').evaluate((el) => el.scrollIntoView({ block: 'center' }));
            await page.waitForTimeout(700);
            await page.screenshot({ path: path.join(out, 'r6-editor-gallery-desktop-light.png') });
            // A section background on the first (hero) section: the cover colour turns the words light.
            await fr.locator('[data-sid]').first().click({ position: { x: 4, y: 4 } });
            if (!(await page.locator('[data-act=bg-pick]').isVisible())) await page.click('[data-rail=edit]'); // the panel may already be open
            await page.click('[data-act=bg-pick]');
            await page.waitForSelector('dialog .im-pick-card');
            await page.locator('dialog .im-pick-card').first().click();
            await page.click('dialog button[type=submit]');
            await fr.locator('.sec-bg img').first().waitFor({ timeout: 6000 }).catch(() => problems.push('the background photo did not appear'));
            await page.selectOption('[data-f="bg:tone"]', 'black');
            await page.selectOption('[data-f="bg:opacity"]', '60');
            await page.waitForTimeout(400);
            if (!(await fr.locator('[data-sid].bg-black .sec-ov.ov-60').count())) problems.push('the dark cover did not apply to the section');
            await fr.locator('[data-sid]').first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
            await page.waitForTimeout(700);
            await page.screenshot({ path: path.join(out, 'r6-editor-background-desktop-light.png') });
            await dark(true); await page.screenshot({ path: path.join(out, 'r6-editor-background-desktop-dark.png') }); await dark(false);
            step('bg saved wait');
            await page.waitForFunction(() => document.querySelector('[data-save]').textContent.trim() === 'Saved', null, { timeout: 8000 }).catch(() => problems.push('the background did not save'));
            // The editor frame is told nothing new: its sandbox is unchanged, and nothing in the page uses an inline style.
            if ((await page.getAttribute('[data-frame]', 'sandbox')) !== 'allow-scripts') problems.push('the canvas frame lost its sandbox');
            step('styled count');
            const styled = await fr.locator('[style]').count();
            if (styled) problems.push(`${styled} elements in the editor's frame carry an inline style attribute`);
            // The preview, as a visitor-style page: the same photos, no inline style, nothing broken.
            step('preview page');
            const pv = await ctx.newPage();
            await pv.bringToFront(); // a page in a background tab has its timers held back, which would stall the scroll below
            await pv.goto(`${base}/site-preview/`);
            await pv.waitForSelector('.sec-bg img');
            // Scroll down in steps from here (timers inside a second tab can be held back, so the pauses are ours), then back up.
            for (let y = 0; y < 3200; y += 400) { await pv.evaluate((v) => window.scrollTo(0, v), y); await pv.waitForTimeout(80); }
            await pv.evaluate(() => window.scrollTo(0, 0));
            await pv.$$eval('img', (imgs) => imgs.forEach((i) => { i.loading = 'eager'; })); // make sure photos far down the page are asked for too
            await pv.waitForTimeout(1500);
            await pv.waitForTimeout(800);
            step('preview bad imgs');
            const bad = await pv.$$eval('img', (imgs) => imgs.filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => `${i.currentSrc.replace(/\?.*/, '').slice(-24)} (${i.complete ? 'broken' : 'still loading'}, ${i.loading})`));
            if (bad.length) {
              const srcs = await pv.$$eval('img', (imgs) => imgs.filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => i.currentSrc));
              const why = [];
              for (const u of srcs) { const r = await ctx.request.get(u); why.push(`${r.status()} ${r.headers()['content-type']} ${(await r.body()).length}B`); } // (the page's own policy forbids fetch, so ask from outside)
              problems.push(`${bad.length} pictures in the preview did not load: ${bad.join(', ')} [${why.join('; ')}]`);
            }
            if (await pv.locator('[style]').count()) problems.push('the preview holds an inline style attribute');
            if (await pv.locator('.img-spot').count()) problems.push('the preview draws an empty photo spot (editor-only)');
            step('preview shot');
            await pv.screenshot({ path: path.join(out, 'r6-preview-desktop-light.png'), fullPage: true });
            await pv.close();
            // A used photo can't be deleted, and the message says where.
            await page.goto(`${base}/${mine}`);
            await page.waitForSelector('.im-card');
            await page.locator('.im-card').nth(0).click();
            await page.waitForSelector('dialog.im-drawer[open]');
            if ((await page.locator('[data-delete]').getAttribute('aria-disabled')) !== 'true' || !/Used on/.test(await page.locator('[data-delnote]').textContent())) problems.push('Delete is available for a photo that is in use, or does not say where it is used');
            if (!(await page.locator('.im-uses a').count())) problems.push('the drawer does not say where the photo is used');
            await page.screenshot({ path: path.join(out, 'r6-photo-drawer-used-desktop-light.png') });
            await page.keyboard.press('Escape');
          } else {
            // Phone: the same screen, the meter, a two-column grid, the drawer as a full-width sheet, an upload from the chooser.
            await page.waitForSelector('.im-card');
            if (!/of 500 photos/.test(await page.locator('[data-meter]').textContent())) problems.push('no meter on the phone');
            const w = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
            if (w > 2) problems.push(`the Images screen scrolls sideways by ${w}px on a phone`);
            const cols = await page.$$eval('.im-grid > li', (lis) => new Set(lis.map((l) => Math.round(l.getBoundingClientRect().left))).size);
            if (cols !== 2) problems.push(`the phone grid has ${cols} columns, wanted 2`);
            const addBtn = await page.locator('.im-actions label.btn, .im-actions button').first().boundingBox();
            if (!addBtn || addBtn.height < 44) problems.push('the Add photos button is under 44px tall');
            await shot('r6-images-grid-phone');
            await page.setInputFiles('[data-file]', [files[1]]);
            await page.waitForSelector('dialog.im-drawer[open]', { timeout: 15000 }).catch(() => problems.push('adding one photo on a phone did not open its settings'));
            await page.screenshot({ path: path.join(out, 'r6-photo-drawer-phone-light.png') });
            await dark(true); await page.screenshot({ path: path.join(out, 'r6-photo-drawer-phone-dark.png') }); await dark(false);
            const dw = await page.evaluate(() => { const r = document.querySelector('dialog.im-drawer').getBoundingClientRect(); return [Math.round(r.width), window.innerWidth]; });
            if (dw[0] !== dw[1]) problems.push(`the phone photo drawer is ${dw[0]}px wide in a ${dw[1]}px window`);
            const fs16 = await page.$$eval('dialog.im-drawer input, dialog.im-drawer textarea, dialog.im-drawer select', (els) => els.filter((e) => e.type !== 'range' && e.type !== 'checkbox' && e.type !== 'file' && parseFloat(getComputedStyle(e).fontSize) < 16).length);
            if (fs16) problems.push('fields in the phone photo drawer are under 16px, so iOS would zoom in');
            await page.keyboard.press('Escape');
            await page.waitForTimeout(200);
            if (await page.locator('dialog:has(.md-panel-head) [data-cancel]').count()) await page.locator('dialog.im-drawer [data-cancel]').first().click().catch(() => {});
            await page.waitForTimeout(300);
            const meter = await page.locator('[data-meter]').textContent();
            if (!/^\s*5 of 500 photos/.test(meter)) problems.push(`expected “5 of 500 photos” after the phone upload, the meter says “${meter.trim().slice(0, 40)}”`);
          }
          results.push({ area: 'hub', page: '/website/images (upload, drawer, editor use)', who, size, ok: !problems.length, problems, screenshot: size === 'phone' ? 'r6-images-grid-phone-light.png' : 'r6-images-grid-desktop-light.png' });
        }
        // Website → Settings (R7): General (name, logo, announcement bar with its live strip, contact, social, app links) and SEO (title
        // pattern, description, share picture and preview, hide from search). Saved, checked kindly, shown on the preview page, and the
        // announcement bar is escaped and closes with no script.
        if (who === 'admin' && only !== 'app') {
          problems = [];
          const dark = async (on) => { await page.evaluate((v) => { if (v) document.documentElement.setAttribute('data-theme', 'dark'); else document.documentElement.removeAttribute('data-theme'); }, on); await page.waitForTimeout(150); };
          const shot = async (name) => { await page.screenshot({ path: path.join(out, `${name}-light.png`), fullPage: true }); await dark(true); await page.screenshot({ path: path.join(out, `${name}-dark.png`), fullPage: true }); await dark(false); };
          const toastText = () => page.locator('.toast').allTextContents().then((t) => t.join(' '));
          await page.goto(`${base}/#/website/settings/general`);
          await page.waitForSelector('.st [name=name]');
          if (!(await page.locator('.st-tabs a[aria-current=page]').textContent()).includes('General')) problems.push('the General tab is not marked as the current one');
          if (!(await page.locator('.st-ann-fields').isHidden())) problems.push('the announcement fields show while the bar is off');
          await shot(`r7-general-empty-${size}`);
          await page.fill('[name=name]', 'Grace & Peace Church');
          await page.check('[name=ann_on]');
          await page.fill('[name=ann_text]', '<b>Services</b> move to 10 am this week');
          await page.fill('[name=ann_link]', '/plan-your-visit');
          const strip = await page.locator('[data-strip]').textContent();
          if (!strip.includes('<b>Services</b> move to 10 am this week') || !strip.includes('Learn more')) problems.push(`the live strip says “${strip.trim()}”`);
          if (await page.locator('[data-strip] b').count()) problems.push('the live strip turned announcement text into markup');
          if (!/39 of 120/.test(await page.locator('[data-ann-count]').textContent())) problems.push(`the announcement counter says “${await page.locator('[data-ann-count]').textContent()}”`);
          const revBefore = await page.evaluate(async () => (await (await fetch('/api/site/settings')).json()).rev);
          await page.fill('[name=phone]', '(555) 010-2030');
          await page.fill('[name=email]', 'office@example.org');
          await page.fill('[name=social_facebook]', 'https://facebook.com/example');
          await page.fill('[name=apps_ios]', 'https://apps.apple.com/app/example');
          // A bad link and a bad address are refused kindly, and nothing is saved.
          await page.fill('[name=ann_link]', 'javascript:alert(1)');
          await page.click('.st-foot button[type=submit]');
          await page.waitForSelector('.st-err');
          if (!/won’t work/.test(await page.locator('.st-err').first().textContent())) problems.push('a javascript: link was not refused kindly');
          if (!(await page.locator('[name=ann_link][aria-invalid=true]').count())) problems.push('the bad link field is not marked invalid');
          const revBad = await page.evaluate(async () => (await (await fetch('/api/site/settings')).json()).rev);
          if (revBad !== revBefore) problems.push('a refused save still changed the settings');
          await page.fill('[name=ann_link]', '/plan-your-visit');
          await page.fill('[name=email]', 'not an email');
          await page.click('.st-foot button[type=submit]');
          await page.waitForFunction(() => /email address/.test(document.body.textContent), null, { timeout: 3000 }).catch(() => problems.push('a bad email was not refused kindly'));
          await page.fill('[name=email]', 'office@example.org');
          await shot(`r7-general-filled-${size}`);
          await page.click('.st-foot button[type=submit]');
          await page.waitForFunction(() => /Saved\./.test(document.body.textContent), null, { timeout: 4000 }).catch(() => problems.push('General did not say Saved'));
          await page.reload();
          await page.waitForSelector('.st [name=name]');
          if ((await page.inputValue('[name=name]')) !== 'Grace & Peace Church' || !(await page.isChecked('[name=ann_on]')) || (await page.inputValue('[name=social_facebook]')) !== 'https://facebook.com/example') problems.push('General did not survive a reload');
          const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          if (size === 'phone' && wide > 2) problems.push(`Settings scrolls sideways by ${wide}px on a phone`);
          if (size === 'phone') {
            const small = await page.$$eval('.st input:not([type=checkbox]), .st textarea', (els) => els.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).length);
            if (small) problems.push('Settings fields on the phone are under 16px, so iOS would zoom in');
            const sw = await page.$$eval('.st .switch, .st-foot .btn', (els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.height < 44 && e.classList.contains('btn'); }).length);
            if (sw) problems.push('a Settings button is under 44px tall on a phone');
          }
          // The logo comes from the photo chooser, then the preview page shows the bar (escaped), closes it with no script and brings it back.
          if (size === 'desktop') {
            await page.click('[data-pick=logo]');
            await page.waitForSelector('dialog .im-pick-card');
            await page.locator('dialog .im-pick-card').first().click();
            await page.click('dialog button[type=submit]');
            await page.waitForSelector('[data-clear=logo]');
            await page.click('.st-foot button[type=submit]');
            await page.waitForFunction(() => /Saved\./.test(document.body.textContent), null, { timeout: 4000 }).catch(() => problems.push('choosing a logo did not save'));
            const pv = await ctx.newPage();
            await pv.bringToFront();
            await pv.goto(`${base}/site-preview/`);
            await pv.waitForSelector('.ann-bar');
            if (!(await pv.locator('.ann-bar').textContent()).includes('<b>Services</b> move to 10 am this week')) problems.push('the preview’s announcement bar did not show the words as typed');
            if (await pv.locator('.ann-bar b').count()) problems.push('the preview’s announcement bar made markup from the text');
            if (!(await pv.title()).startsWith('Grace & Peace Church')) problems.push(`the preview title is “${await pv.title()}”`);
            await pv.screenshot({ path: path.join(out, 'r7-preview-announcement-desktop-light.png') });
            const closeLabel = pv.locator('.ann-close');
            const box = await closeLabel.boundingBox();
            if (!box || box.width < 44 || box.height < 44) problems.push('the announcement close control is smaller than 44px');
            await pv.keyboard.press('Tab'); await pv.keyboard.press('Tab'); // the skip link, then the bar's close box (it comes before the page)
            const focusOnClose = await pv.evaluate(() => document.activeElement?.id === 'ann-x');
            if (!focusOnClose) problems.push('the keyboard did not reach the announcement’s close box');
            await pv.keyboard.press('Space');
            if (await pv.locator('.ann-bar').isVisible()) problems.push('Space on the close box did not hide the announcement bar');
            await pv.reload();
            if (!(await pv.locator('.ann-bar').isVisible())) problems.push('the announcement bar did not come back on the next visit');
            await pv.close();
          }
          // SEO.
          await page.goto(`${base}/#/website/settings/seo`);
          await page.waitForSelector('.st [name=title_pattern]');
          await page.fill('[name=title_pattern]', 'Welcome');
          await page.click('.st-foot button[type=submit]');
          await page.waitForFunction(() => /include \{page\}/.test(document.body.textContent), null, { timeout: 3000 }).catch(() => problems.push('a title pattern without {page} was not refused'));
          await page.fill('[name=title_pattern]', '{church} | {page}');
          const ex = await page.locator('[data-example]').textContent();
          if (!/Grace & Peace Church \| Plan your visit/.test(ex)) problems.push(`the title example says “${ex.trim()}”`);
          await page.fill('[name=description]', 'A friendly church on the north side. Everyone is welcome, and there is a seat for you this Sunday.');
          if (!/A good length|characters/.test(await page.locator('[data-desc-n]').textContent())) problems.push('the description counter is missing');
          if (size === 'desktop') {
            await page.click('[data-pick=share_image]');
            await page.waitForSelector('dialog .im-pick-card');
            await page.locator('dialog .im-pick-card').nth(1).click();
            await page.click('dialog button[type=submit]');
            await page.waitForSelector('.st-share img');
          }
          await page.check('[name=noindex]');
          await shot(`r7-seo-${size}`);
          await page.click('.st-foot button[type=submit]');
          await page.waitForFunction(() => /Saved\./.test(document.body.textContent), null, { timeout: 4000 }).catch(() => problems.push('SEO did not say Saved'));
          const saved = await page.evaluate(async () => (await (await fetch('/api/site/settings')).json()));
          if (saved.seo.title_pattern !== '{church} | {page}' || !saved.seo.noindex) problems.push('SEO values were not saved');
          if (saved.general.name !== 'Grace & Peace Church') problems.push('saving SEO changed General');
          if (size === 'phone' && (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) > 2) problems.push('SEO scrolls sideways on a phone');
          // A photo used for the logo can't be deleted, and the Images screen says where.
          if (size === 'desktop') {
            await page.goto(`${base}/#/website/images`);
            await page.waitForSelector('.im-card');
            const usedLogo = await page.evaluate(async () => (await (await fetch('/api/site/images')).json()).items.some((i) => i.used_on.some((u) => u.title === 'the site logo')));
            if (!usedLogo) problems.push('the library does not say the logo photo is used by the site logo');
          }
          // Put the site back the way it was for the checks after this one.
          await page.evaluate(async () => { const s = await (await fetch('/api/site/settings')).json(); await fetch('/api/site/settings', { method: 'PUT', headers: { 'x-mb': '1', 'content-type': 'application/json' }, body: JSON.stringify({ rev: s.rev, general: { announce: { on: false } }, seo: { noindex: false } }) }); });
          results.push({ area: 'hub', page: '/website/settings (General and SEO)', who, size, ok: !problems.length, problems, screenshot: `r7-general-filled-${size}-light.png` });
        }
        // Website → Theme (R8): the seven starter themes as cards (each a picture of the church's own Home in that theme), Try it, Use this
        // theme, Make my own, and the editor's Theme tab (five drawers; the page on the canvas follows each choice and Undo goes back).
        // Also each theme's real preview page at this width: no sideways scroll, the header and footer drawn, the fonts loaded.
        if (who === 'admin' && only !== 'app') {
          problems = [];
          const dark = async (on) => { await page.evaluate((v) => { if (v) document.documentElement.setAttribute('data-theme', 'dark'); else document.documentElement.removeAttribute('data-theme'); }, on); await page.waitForTimeout(150); };
          const shot = async (name) => { await page.screenshot({ path: path.join(out, `${name}-light.png`), fullPage: true }); await dark(true); await page.screenshot({ path: path.join(out, `${name}-dark.png`), fullPage: true }); await dark(false); };
          const state = () => page.evaluate(async () => (await (await fetch('/api/site/theme')).json()));
          const call = (method, url, body) => page.evaluate(async ([m, u, b]) => (await fetch(`/api${u}`, { method: m, headers: { 'x-mb': '1', 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined })).status, [method, url, body]);
          // The church needs pages to be drawn in a theme: the starter pages are made by earlier checks; make them if they are not there.
          await call('POST', '/site/starter');
          // The earlier checks leave test content on the Home page and in Settings (odd words, test pictures). The pictures of the themes
          // must be judged on a Home page that reads like a church's, so it is written here and put back at the end.
          const homeId = await page.evaluate(async () => (await (await fetch('/api/site/pages')).json()).find((p) => p.slug === '').id);
          const origHome = await page.evaluate(async (id) => { const p = await (await fetch(`/api/site/pages/${id}`)).json(); return { doc: p.draft, rev: p.draft_rev }; }, homeId);
          const origGeneral = await page.evaluate(async () => (await (await fetch('/api/site/settings')).json()).general);
          const H = (id, text, size = 'l') => ({ id, type: 'heading', props: { text, eyebrow: '' }, style: { size } });
          const T = (id, text, size) => ({ id, type: 'text', props: { body: [{ k: 'p', runs: [{ t: text }] }] }, style: size ? { size } : {} });
          const Bt = (id, label, link, kind = 'main') => ({ id, type: 'button', props: { label, link }, style: { kind } });
          const Sec = (id, variant, scheme, blocks) => ({ id, variant, scheme, space: 'm', width: 'normal', anchor: '', blocks });
          const realHome = { v: 1, sections: [
            Sec('sechero1', 'hero', 'brand', [H('bhero001', 'Welcome to Grace Fellowship', 'xl'), T('bhero002', 'Sunday gatherings, kids’ classes, and a coffee table that stays open after the service.', 'lead'), Bt('bhero003', 'Plan your visit', '/plan-your-visit'), Bt('bhero004', 'Times and places', '/times-and-locations', 'secondary')]),
            Sec('sectime1', 'stack', 'light', [H('btime001', 'Sundays'), T('btime002', 'Sundays at 9:00 and 10:45 am at 120 Main Street. Kids’ classes run at both services, and there is parking behind the building.')]),
            Sec('secabou1', 'stack', 'alt', [H('babou001', 'Who we are'), T('babou002', 'Grace Fellowship has met in this town for thirty years. We are a few hundred people, from toddlers to great-grandparents, who eat together, serve together and argue kindly about the sermon.')]),
            Sec('secvisi1', 'centered', 'brand', [H('bvisi001', 'Visiting for the first time?'), T('bvisi002', 'Tell us you are coming and someone will meet you at the door, show you where to park, and help with kids.', 'lead'), Bt('bvisi003', 'Plan your visit', '/plan-your-visit')]),
            Sec('seckids1', 'stack', 'light', [H('bkids001', 'Kids on Sunday'), T('bkids002', 'Classes for ages 0 to 12 run during both services. Check in at the hallway desk and we will text you if you are needed.'), Bt('bkids003', 'About kids', '/kids', 'secondary')]),
            Sec('secnext1', 'centered', 'dark', [H('bnext001', 'This Sunday'), T('bnext002', 'Sunday at 10:45 am. We are reading Luke 15 together.', 'lead'), Bt('bnext003', 'Plan your visit', '/plan-your-visit')]),
          ] };
          await page.evaluate(async ([id, doc, rev]) => { await fetch(`/api/site/pages/${id}/draft`, { method: 'PUT', headers: { 'x-mb': '1', 'content-type': 'application/json' }, body: JSON.stringify({ doc, rev }) }); }, [homeId, realHome, origHome.rev]);
          await page.evaluate(async () => { const cur = await (await fetch('/api/site/settings')).json(); await fetch('/api/site/settings', { method: 'PUT', headers: { 'x-mb': '1', 'content-type': 'application/json' }, body: JSON.stringify({ rev: cur.rev, general: { name: 'Grace Fellowship', logo: '', announce: { on: false, text: '', link: '', dismissible: true }, contact: { phone: '(555) 010-2030', email: 'office@gracefellowship.example', hours: 'Office: Tuesday to Friday, 9 to 4' }, social: { facebook: 'https://facebook.com/gracefellowship', instagram: 'https://instagram.com/gracefellowship' }, apps: { ios: '', android: '' } } }) }); });
          await page.goto(`${base}/#/website/theme`);
          await page.waitForSelector('.th-card');
          const cards = await page.locator('section[aria-labelledby=th-start] .th-card').count();
          if (cards !== 7) problems.push(`the Theme screen shows ${cards} starter themes, want 7`);
          if (!(await page.locator('.th-card.on .pill', { hasText: 'In use' }).count())) problems.push('no theme is marked “In use”');
          const frames = await page.evaluate(() => [...document.querySelectorAll('.th-card iframe')].map((f) => [f.getAttribute('sandbox'), f.hasAttribute('inert')]));
          if (!frames.length || frames.some(([sb, inert]) => sb !== '' || !inert)) problems.push('the theme pictures are not inert, fully sandboxed frames');
          // The pictures load as they scroll in: bring each card into view, one at a time, so every one is drawn before the screenshots.
          for (let i = 0; i < await page.locator('.th-card').count(); i++) { await page.locator('.th-card').nth(i).scrollIntoViewIfNeeded(); await page.waitForTimeout(1000); }
          await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(300);
          const over = await page.evaluate((vw) => document.documentElement.scrollWidth - vw, viewport.width);
          if (over > 1) problems.push(`the Theme screen scrolls sideways by ${over}px`);
          await shot(`r8-theme-screen-${size}`);
          // Try it: a bigger look, nothing changes until "Use this theme"; Back leaves it as it was.
          const before = await state();
          await page.click('[data-try=hearth]');
          await page.waitForSelector('dialog[open] .site-shot.mobile .site-shot-frame');
          if (!(await page.locator('dialog[open] button', { hasText: 'Use this theme' }).count())) problems.push('Try it has no “Use this theme” button');
          await page.waitForTimeout(1200);
          await page.screenshot({ path: path.join(out, `r8-theme-try-${size}.png`) });
          await page.click('dialog[open] button[data-close]:not(.icon-btn)');
          await page.waitForSelector('dialog[open]', { state: 'detached' });
          if ((await state()).rev !== before.rev) problems.push('Try it changed the theme');
          // Use a theme: the card says so, the preview page follows it, and the words are untouched.
          await page.click('[data-use=signal]');
          await page.waitForSelector('.th-card[data-theme=signal].on');
          if (!(await toastHas(page, 'Now using Signal'))) problems.push('using a theme did not say so');
          const signalPage = await page.request.get(`${base}/site-preview/`);
          const signalHtml = await signalPage.text();
          if (!/hd-classic/.test(signalHtml) || !/ft-minimal/.test(signalHtml)) problems.push('the preview did not follow the theme in use');
          if (/&lt;b&gt;|Hello from my phone|\[One or two/.test(signalHtml)) problems.push('the preview still shows test words or bracketed placeholders');
          // Every starter theme, drawn as a real page at this width.
          for (const id of ['daybreak', 'hearth', 'chapel', 'signal', 'meadow', 'studio', 'signature']) {
            const pv = await ctx.newPage();
            await pv.goto(`${base}/site-preview/?theme=${id}`);
            await pv.waitForSelector('.site-hd');
            await pv.evaluate(() => document.fonts.ready);
            await pv.waitForTimeout(250);
            const m = await pv.evaluate(() => ({
              over: document.documentElement.scrollWidth - innerWidth, hd: Boolean(document.querySelector('.site-hd .hd-brand')), ft: Boolean(document.querySelector('.site-ft')),
              head: getComputedStyle(document.querySelector('h1')).fontFamily, bg: getComputedStyle(document.body).backgroundColor,
              loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')),
            }));
            if (m.over > 1) problems.push(`${id}: the page scrolls sideways by ${m.over}px at ${size}`);
            if (!m.hd || !m.ft) problems.push(`${id}: no header or footer`);
            if (!m.loaded.length) problems.push(`${id}: no font loaded (${m.head})`);
            await pv.screenshot({ path: path.join(out, `r8-site-${id}-${size}.png`), fullPage: true });
            await pv.close();
          }
          if (size === 'desktop') {
            // Make my own, then the Theme tab in the editor.
            await page.click('[data-make]');
            await page.waitForSelector('dialog[open] [name=name]');
            await page.fill('dialog[open] [name=name]', 'Smoke look');
            await page.click('dialog[open] button[type=submit]');
            await page.waitForFunction(() => location.hash.startsWith('#/website/edit/'), null, { timeout: 5000 });
            await page.waitForSelector('.se-tabs [data-tab=theme][aria-pressed=true]', { timeout: 5000 });
            await page.waitForSelector('[data-thd="theme-colours"] [data-th-hex=brand]', { timeout: 5000 });
            const fr = page.frameLocator('[data-frame]');
            await fr.locator('[data-sid]').first().waitFor();
            const rail = await page.locator('.se-rail .se-rb span').allTextContents();
            for (const w of ['Colours', 'Fonts', 'Shape and buttons', 'Header and footer', 'Motion', 'Screen']) if (!rail.includes(w)) problems.push(`the Theme tab’s rail has no “${w}”`);
            if ((await page.getAttribute('[data-frame]', 'sandbox')) !== 'allow-scripts') problems.push('the canvas frame lost its sandbox on the Theme tab');
            const radius = () => fr.locator('body').evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--radius').trim());
            const fontOk = await fr.locator('body').evaluate(async () => { await document.fonts.ready; return [...document.fonts].some((f) => f.status === 'loaded'); });
            if (!fontOk) problems.push('the canvas (a page with no origin) did not load the theme’s font');
            if (!(await fr.locator('.site-hd[inert]').count())) problems.push('the canvas header is not inert');
            await page.waitForTimeout(500);
            await shot('r8-editor-theme-colours');
            // A shape choice (Signal starts Square, so Round is a real change): the canvas is drawn again with it; Undo puts it back.
            const was = await radius();
            await page.click('[data-rail=theme-shape]');
            await page.waitForSelector('[data-thd="theme-shape"] [data-th=shape]');
            await page.locator('[data-thd="theme-shape"] input[name=th-shape][value=round]').check();
            await page.waitForFunction(async () => (await (await fetch('/api/site/theme')).json()).active.shape === 'round', null, { timeout: 5000 });
            await fr.locator('[data-sid]').first().waitFor();
            await page.waitForFunction(() => document.querySelector('[data-frame]').contentWindow !== null);
            await page.waitForTimeout(700);
            await page.waitForTimeout(500);
            if (!(await page.evaluate(() => document.activeElement?.matches('input[name="th-shape"][value="round"]')))) problems.push(`focus was lost after a Theme choice (it is on ${await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 80))})`);
            if (!(await page.locator('[data-live]').textContent()).includes('Corners: Round. Saved.')) problems.push(`the saved choice was not said aloud (“${await page.locator('[data-live]').textContent()}”)`);
            const now = await radius();
            if (now !== '28px') problems.push(`Round corners did not reach the canvas (radius ${now}, was ${was})`);
            if ((await state()).mine.find((m) => m.name === 'Smoke look')?.look.shape !== 'round') problems.push('a change did not reach the saved theme being edited');
            await page.screenshot({ path: path.join(out, 'r8-editor-theme-shape-desktop-light.png') });
            if (await page.locator('[data-act=undo]').isDisabled()) problems.push('Undo is off after a theme change');
            await page.click('[data-act=undo]');
            await page.waitForFunction(async (w) => (await (await fetch('/api/site/theme')).json()).active.shape !== 'round', was, { timeout: 5000 });
            // A colour that is too light for buttons and links is moved, and the drawer says so in plain words.
            await page.click('[data-rail=theme-colours]');
            await page.waitForSelector('[data-thd="theme-colours"] [data-th-hex=brand]');
            await page.waitForTimeout(800); // the drawer is drawn again once the undo is saved; type after that
            await page.fill('[data-th-hex=brand]', '#0a3d91');
            await page.press('[data-th-hex=brand]', 'Tab');
            await page.waitForFunction(() => document.querySelector('[data-thd="theme-colours"] .th-note')?.textContent.includes('#3d81f2'), null, { timeout: 8000 }).catch(() => problems.push('a colour that is too dark for links on this theme was changed without the drawer saying so'));
            await page.waitForTimeout(600);
            await page.screenshot({ path: path.join(out, 'r8-editor-theme-colours-note-desktop-light.png') });
            await page.click('[data-rail=theme-fonts]');
            await page.waitForSelector('[data-thd="theme-fonts"] [data-th-pair]');
            await page.waitForTimeout(300);
            await page.screenshot({ path: path.join(out, 'r8-editor-theme-fonts-desktop-light.png') });
            await page.click('[data-rail=theme-chrome]');
            await page.waitForSelector('[data-thd="theme-chrome"] [data-th=header]');
            await page.click('[data-rail=theme-motion]');
            await page.waitForSelector('[data-thd="theme-motion"] [data-th=motion]');
            await page.screenshot({ path: path.join(out, 'r8-editor-theme-motion-desktop-light.png') });
            // The Page tab again, then close back to the Theme screen.
            await page.click('.se-tabs [data-tab=page]');
            await page.waitForSelector('[data-rail=blocks]');
            await page.click('[data-act=close]');
            await page.waitForFunction(() => location.hash === '#/website/theme', null, { timeout: 5000 }).catch(() => problems.push(`Close went to ${page.url()}`));
            await page.waitForSelector('.th-card');
          }
          // Tabbing backwards on a page at 195 px wide (a phone zoomed to 200%): focus stays on screen, nothing covers it, no sideways scroll.
          {
            const zc = await browser.newContext({ viewport: { width: 195, height: 700 }, extraHTTPHeaders: { cookie: (await ctx.cookies()).map((c) => `${c.name}=${c.value}`).join('; ') } });
            const zp = await zc.newPage();
            await zp.goto(`${base}/site-preview/?theme=daybreak`);
            await zp.waitForSelector('.site-ft');
            const sideways = await zp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
            if (sideways > 1) problems.push(`at 195 px wide the page scrolls sideways by ${sideways}px`);
            await zp.evaluate(() => { const l = [...document.querySelectorAll('.site-ft a')].pop(); l.focus(); });
            for (let i = 0; i < 8; i++) {
              await zp.keyboard.press('Shift+Tab');
              const seen = await zp.evaluate(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); const hit = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.x + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.y + r.height / 2))); return { on: r.bottom > 0 && r.top < innerHeight, covered: !(hit === e || e.contains(hit) || hit?.contains(e)), tag: e.tagName + ':' + (e.textContent || '').trim().slice(0, 20) }; });
              if (!seen.on || seen.covered) problems.push(`tabbing backwards at 195 px: ${seen.tag} is ${seen.on ? 'covered' : 'off screen'}`);
            }
            // The Menu button opens its panel in the page and the same button closes it again.
            await zp.evaluate(() => window.scrollTo(0, 0));
            await zp.click('.hd-more > summary');
            if (!(await zp.locator('.hd-more[open] .hd-nav').isVisible())) problems.push('the Menu button did not open the menu on a narrow screen');
            await zp.screenshot({ path: path.join(out, `r8-site-menu-open-195.png`) });
            await zp.click('.hd-more > summary');
            if (await zp.locator('.hd-more[open]').count()) problems.push('the Menu button did not close the menu again');
            await zc.close();
          }
          // Put the site back the way it was for the checks after this one.
          await page.evaluate(async ([id, doc]) => { const cur = await (await fetch(`/api/site/pages/${id}`)).json(); await fetch(`/api/site/pages/${id}/draft`, { method: 'PUT', headers: { 'x-mb': '1', 'content-type': 'application/json' }, body: JSON.stringify({ doc, rev: cur.draft_rev }) }); }, [homeId, origHome.doc]);
          await page.evaluate(async (g) => { const cur = await (await fetch('/api/site/settings')).json(); await fetch('/api/site/settings', { method: 'PUT', headers: { 'x-mb': '1', 'content-type': 'application/json' }, body: JSON.stringify({ rev: cur.rev, general: g }) }); }, origGeneral);
          const st = await state();
          await call('POST', '/site/theme/use', { rev: st.rev, preset: 'daybreak' });
          const st2 = await state();
          for (const m of st2.mine) await call('DELETE', `/site/theme/mine/${m.id}`, { rev: (await state()).rev });
          await call('PUT', '/site/theme', { rev: (await state()).rev, look: { brand: '' } });
          results.push({ area: 'hub', page: '/website/theme (screen, editor tab, every theme)', who, size, ok: !problems.length, problems, screenshot: `r8-theme-screen-${size}-light.png` });
        }
        // The small groups team: the page offers New group and a roster with phone and email, in the church's own word.
        if (who === 'groupsteam' && only !== 'app') {
          problems = [];
          await page.goto(`${base}/#/groups`);
          await page.waitForSelector('a.card[href^="#/groups/"]', { timeout: 4000 }).catch(() => problems.push('no groups listed for the team'));
          if (!(await page.locator('[data-add]').count())) problems.push('no "New life group" button for the team');
          if (!/Life groups/.test(await page.locator('[data-title]').textContent())) problems.push('page title does not use the church’s word for small groups');
          await page.screenshot({ path: path.join(out, `hub-groupsteam-${size}-groups-page.png`), fullPage: true });
          await page.goto(`${base}/#/groups/1`);
          await page.waitForSelector('.m-people .row', { timeout: 4000 }).catch(() => problems.push('no roster'));
          if (!/@/.test(await page.locator('.m-people').textContent())) problems.push('the team does not see email on the roster');
          if (!(await page.locator('[data-add-member]').count())) problems.push('no add box for the team');
          await page.screenshot({ path: path.join(out, `hub-groupsteam-${size}-group-roster.png`), fullPage: true });
          results.push({ area: 'hub', page: '/groups (small groups team)', who, size, ok: !problems.length, problems, screenshot: '' });
        }
        // The Bible studies page: tiles and tabs for coordinators and staff, and the card on a teacher's page.
        if (['admin', 'staff', 'coordinator'].includes(who) && only !== 'app') {
          problems = [];
          // Leaving a page while its data is still loading must not let it rewrite the next page's title and buttons
          // (this once removed "Log a session" from the header when the machine was busy). Hold the class request back, leave, wait.
          await page.route('**/api/classes/2', async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.continue().catch(() => {}); });
          await page.goto(`${base}/#/classes/2/people`);
          await page.goto(`${base}/#/studies`);
          await page.waitForSelector('[data-log]', { timeout: 4000 }).catch(() => problems.push('Log a session did not appear in the header'));
          await page.waitForTimeout(2000);
          if (!(await page.locator('[data-log]').count()) || (await page.locator('[data-title]').textContent()) !== 'Bible studies') problems.push('A page that was left while loading changed the Bible studies header');
          await page.unroute('**/api/classes/2');
          await page.goto(`${base}/#/studies`);
          await page.waitForSelector('.stats .stat', { timeout: 4000 }).catch(() => problems.push('Bible studies tiles did not appear'));
          const tiles = await page.$$eval('.stats .stat span', (s) => s.map((x) => x.textContent.trim()));
          if (tiles.join('|') !== 'Active studies|Paused|Finished this year|Waiting for a match') problems.push(`tiles show [${tiles.join(', ')}]`);
          const tabs = await page.$$eval('[role=tab]', (s) => s.map((x) => x.textContent.trim().replace(/\s+\d+$/, '')));
          if (tabs.join('|') !== 'Waiting|Studies|Sessions|Teachers|Materials|People') problems.push(`tabs show [${tabs.join(', ')}]`);
          await page.click('[data-tab=waiting]');
          await page.waitForSelector('[data-start]', { timeout: 3000 }).catch(() => problems.push('The waiting request did not show'));
          // A 200-character topic must wrap, not push the page sideways.
          const over = await page.evaluate((vw) => document.documentElement.scrollWidth - vw, viewport.width);
          if (size === 'phone' && over > 2) problems.push(`The Waiting tab scrolls sideways by ${over}px on a phone`);
          await page.screenshot({ path: path.join(out, `hub-${who}-${size}-studies-waiting.png`), fullPage: true });
          // Sessions: the headline number, the recent list, the chat setting, and the log form.
          if (!(await page.locator('.sess-week .att-spark').count())) problems.push('The last-week number and trend did not show');
          await page.click('[data-tab=sessions]');
          await page.waitForSelector('[data-recent] table', { timeout: 3000 }).catch(() => problems.push('The recent sessions did not show'));
          const overS = await page.evaluate((vw) => document.documentElement.scrollWidth - vw, viewport.width);
          if (size === 'phone' && overS > 2) problems.push(`The Sessions tab scrolls sideways by ${overS}px on a phone`);
          await page.screenshot({ path: path.join(out, `hub-${who}-${size}-studies-sessions.png`), fullPage: true });
          await page.click('[data-log]');
          await page.waitForSelector('dialog[open] [name=held_on]', { timeout: 3000 }).catch(() => problems.push('The Log a session form did not open'));
          await page.selectOption('dialog[open] [name=study_id]', { index: 1 }).catch(() => {});
          await page.screenshot({ path: path.join(out, `hub-${who}-${size}-studies-log-form.png`) });
          await page.keyboard.press('Escape');
          // Share a summary: for the coordinator and an all-campus admin only (staff without the switch don't see it).
          const shareCount = await page.locator('[data-share]').count();
          if (who === 'staff' && shareCount) problems.push('Staff without the coordinator switch see Share a summary');
          if (who !== 'staff') {
            if (!shareCount) problems.push('Share a summary button is missing');
            else {
              await page.click('[data-share]');
              await page.waitForSelector('dialog[open] [data-sheet] .stat', { timeout: 4000 }).catch(() => problems.push('The Share a summary numbers did not appear'));
              if (!(await page.locator('dialog[open] [data-download][href*="sheet.csv"]').count())) problems.push('The Download CSV link is missing');
              const overD = await page.evaluate((vw) => document.documentElement.scrollWidth - vw, viewport.width);
              if (size === 'phone' && overD > 2) problems.push(`Share a summary scrolls sideways by ${overD}px on a phone`);
              await page.selectOption('dialog[open] [name=period]', 'custom');
              if (!(await page.locator('dialog[open] [name=from]').isVisible())) problems.push('Choosing dates did not show the date boxes');
              await page.screenshot({ path: path.join(out, `hub-${who}-${size}-studies-share.png`) });
              await page.keyboard.press('Escape');
              if (await page.locator('dialog[open]').count()) problems.push('Escape did not close Share a summary');
            }
          }
          await page.click('[data-tab=materials]');
          await page.waitForSelector('[data-add-material]', { timeout: 3000 }).catch(() => problems.push('The materials tab did not open'));
          await page.click('[data-tab=studies]');
          await page.waitForSelector('[data-study]', { timeout: 3000 }).catch(() => problems.push('No studies listed'));
          await page.screenshot({ path: path.join(out, `hub-${who}-${size}-studies-list.png`), fullPage: true });
          await page.click('[data-study]');
          await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => problems.push('A study did not open'));
          await page.screenshot({ path: path.join(out, `hub-${who}-${size}-studies-detail.png`) });
          await page.keyboard.press('Escape');
          // People view: find someone by name and get their card, with the Add button, without opening People.
          await page.click('[data-tab=people]');
          await page.fill('[data-q]', 'And');
          await page.waitForSelector('[data-list] button[data-i]', { timeout: 3000 }).catch(() => problems.push('People search found no one'));
          await page.click('[data-list] button[data-i]').catch(() => {});
          await page.waitForSelector('[data-card] [data-add-done]', { timeout: 3000 }).catch(() => problems.push('The People view did not show a card with Add a completed study'));
          const overP = await page.evaluate((vw) => document.documentElement.scrollWidth - vw, viewport.width);
          if (size === 'phone' && overP > 2) problems.push(`The People view scrolls sideways by ${overP}px on a phone`);
          await page.screenshot({ path: path.join(out, `hub-${who}-${size}-studies-people.png`), fullPage: true });
          if (who !== 'coordinator') {
            await page.goto(`${base}/#/people/${smokeStudyPerson}`);
            await page.waitForSelector('[data-studies] .card', { timeout: 4000 }).catch(() => problems.push('The Bible studies card did not appear on the person page'));
            await page.screenshot({ path: path.join(out, `hub-${who}-${size}-person-studies-card.png`), fullPage: true });
          }
          results.push({ area: 'hub', page: '/studies (tiles, tabs, a study, the person card)', who, size, ok: !problems.length, problems, screenshot: `hub-${who}-${size}-studies-list.png` });
        }
        // Teams and serving: one row per team, a rule line only where one is set, and the long list folds after five.
        if (who === 'admin' && only !== 'app') {
          problems = [];
          await page.goto(`${base}/#/people/${smokeStudyPerson}`);
          await page.waitForSelector('[data-team-list]', { timeout: 4000 }).catch(() => problems.push('The Teams and serving list did not appear'));
          const info = await page.evaluate(() => {
            const rows = [...document.querySelectorAll('.person-team')];
            const ids = rows.map((r) => r.querySelector('a[href^="#/teams/"]')?.getAttribute('href'));
            return { rows: rows.length, unique: new Set(ids).size, shown: rows.filter((r) => r.offsetParent).length, rules: document.querySelectorAll('.rule-line').length, any: /Any week/.test(document.querySelector('[data-team-list]')?.textContent || ''), over: document.documentElement.scrollWidth - innerWidth };
          });
          if (info.rows !== info.unique) problems.push('A team appears on more than one row');
          if (info.any) problems.push('“Any week” is shown on the Teams and serving list');
          if (info.rules !== 1) problems.push(`Expected one serving rule line, saw ${info.rules}`);
          if (info.rows > 5) {
            if (info.shown !== 5) problems.push(`Expected 5 teams before “Show all”, saw ${info.shown}`);
            await page.click('[data-teams-all]');
            if (await page.getAttribute('[data-teams-all]', 'aria-expanded') !== 'true') problems.push('Show all did not set aria-expanded');
            if ((await page.evaluate(() => [...document.querySelectorAll('.person-team')].filter((r) => r.offsetParent).length)) !== info.rows) problems.push('Show all did not reveal every team');
          }
          // No per-team Set buttons: only the rule line's Change (one rule is set) plus one Serving rules button in the header.
          const perRow = await page.locator('[data-team-list] [data-rule]').count();
          if (perRow !== 1) problems.push(`Expected one Change button in the team list (the team with a rule), saw ${perRow}`);
          if (await page.locator('[data-team-list]').getByText('Set a serving rule').count()) problems.push('Teams with no rule still show a Set a serving rule button');
          if (await page.locator('[data-rules]').count() !== 1) problems.push('The Serving rules header button is missing');
          else {
            await page.click('[data-rules]');
            await page.waitForSelector('dialog[open] .rule-pick li', { timeout: 3000 }).catch(() => problems.push('Serving rules did not open a list of teams'));
            const listed = await page.locator('dialog[open] .rule-pick li').count();
            if (listed !== info.rows) problems.push(`Serving rules listed ${listed} teams, expected ${info.rows}`);
            await page.screenshot({ path: path.join(out, `hub-${who}-${size}-person-rules-sheet.png`) });
            await page.keyboard.press('Escape');
            await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 2000 }).catch(() => problems.push('The Serving rules list did not close'));
            if (!(await page.evaluate(() => document.activeElement?.matches('[data-rules]')))) problems.push('Focus did not return to the Serving rules button');
          }
          if (size === 'phone' && info.over > 2) problems.push(`The person page scrolls sideways by ${info.over}px on a phone`);
          await page.screenshot({ path: path.join(out, `hub-${who}-${size}-person-teams.png`), fullPage: true });
          results.push({ area: 'hub', page: '/people/:id (Teams and serving, grouped by team)', who, size, ok: !problems.length, problems, screenshot: `hub-${who}-${size}-person-teams.png` });
        }
        // A course with nine steps: the finish column sits after Name, so "Mark finished" is in view without scrolling sideways.
        if (who === 'admin' && only !== 'app') {
          problems = [];
          await page.goto(`${base}/#/classes/2/roster`);
          await page.waitForSelector('[data-finish]', { timeout: 4000 }).catch(() => problems.push('The roster with nine steps showed no Mark finished button'));
          const right = await page.evaluate(() => { const b = document.querySelector('[data-finish]'); return b ? Math.round(b.getBoundingClientRect().right) : -1; });
          if (right < 0 || right > viewport.width) problems.push(`Mark finished is off screen on the nine-step roster (right edge ${right}px of ${viewport.width}px)`);
          await page.screenshot({ path: path.join(out, `hub-${who}-${size}-roster-wide.png`), fullPage: true });
          results.push({ area: 'hub', page: '/classes/2/roster (nine steps, finish column in view)', who, size, ok: !problems.length, problems, screenshot: `hub-${who}-${size}-roster-wide.png` });
        }
        // The forms editor's Save lives in the page header; once it silently did nothing. Click it for real.
        if (who === 'admin' && only !== 'app') {
          problems = [];
          await page.goto(`${base}/#/forms/new`);
          await page.waitForSelector('[data-actions] [data-save]');
          await page.click('[data-actions] [data-save]');
          const kind = await page.waitForSelector('.toast.bad', { timeout: 3000 }).then((t) => t.textContent()).catch(() => '');
          if (!/title/i.test(kind)) problems.push(`Create form with no title showed no kind message (saw "${kind}")`);
          await page.fill('input[name=title]', 'Smoke test form');
          const sent = page.waitForResponse((r) => r.url().endsWith('/api/admin/forms') && r.request().method() === 'POST', { timeout: 3000 }).catch(() => null);
          await page.click('[data-actions] [data-save]');
          const res = await sent;
          if (!res || res.status() !== 201) problems.push(`Create form did not POST /api/admin/forms (got ${res ? res.status() : 'no request'})`);
          // Let the page finish moving to the new form before the next step navigates, or its late header lands on the next page.
          await page.waitForURL(/#\/forms\/\d+/, { timeout: 3000 }).catch(() => {});
          await page.waitForTimeout(500);
          results.push({ area: 'hub', page: '/forms/new (click Save)', who, size, ok: !problems.length, problems, screenshot: '' });
        }
        // Add a person, then "Save and add another" into the same family: the second person must land in the family the first one started.
        if (who === 'admin' && size === 'desktop' && only !== 'app') {
          problems = [];
          await page.goto(`${base}/#/people`);
          await page.waitForSelector('[data-add]');
          await page.click('[data-add]');
          await page.waitForSelector('dialog[open] input[name=first_name]');
          await page.fill('dialog[open] input[name=first_name]', 'Smokey');
          await page.fill('dialog[open] input[name=last_name]', 'Zzfamily');
          if (await page.locator('dialog[open] input[name=nickname]').isVisible()) problems.push('More details was open on the add screen');
          await page.click('dialog[open] button:has-text("Save and add another")');
          await page.waitForSelector('.toast:has-text("Added Smokey")', { timeout: 3000 }).catch(() => problems.push('Save and add another showed no confirmation'));
          if (!(await page.locator('dialog[open] [data-family] .pill:has-text("Zzfamily")').count())) problems.push('The second person was not set to join the family just started');
          await page.fill('dialog[open] input[name=first_name]', 'Kiddo');
          const sent = page.waitForResponse((r) => r.url().endsWith('/api/people') && r.request().method() === 'POST', { timeout: 3000 }).catch(() => null);
          await page.click('dialog[open] button[type=submit]');
          const res = await sent;
          if (!res || res.status() !== 201) problems.push(`Second person did not POST (got ${res ? res.status() : 'no request'})`);
          else {
            const kid = await res.json();
            await page.waitForURL(`${base}/#/people/${kid.id}`, { timeout: 3000 }).catch(() => problems.push('Did not open the new person'));
            const members = await page.evaluate(async (id) => (await (await fetch(`/api/people/${id}`)).json()).household?.members.map((m) => m.first_name).sort(), kid.id);
            if (JSON.stringify(members) !== JSON.stringify(['Kiddo', 'Smokey'])) problems.push(`Family has ${JSON.stringify(members)}, expected Kiddo and Smokey`);
          }
          results.push({ area: 'hub', page: '/people (add person, save and add another)', who, size, ok: !problems.length, problems, screenshot: '' });
        }
        // Member app: the header avatar and the name on More both open My info (the person's own details).
        if (size === 'phone' && only !== 'hub') {
          problems = [];
          await page.goto(`${base}/app/#/more`);
          await page.waitForSelector('.m-me-btn', { timeout: 5000 }).catch(() => problems.push('no profile avatar in the app header'));
          if (!(await page.locator('.m-me-row[href="#/my-info"]').count())) problems.push('the name on More does not open My info');
          await page.screenshot({ path: path.join(out, `app-${who}-phone-more-profile.png`) });
          await page.click('.m-me-btn');
          await page.waitForFunction(() => location.hash === '#/my-info', null, { timeout: 3000 }).catch(() => problems.push('the header avatar did not open My info'));
          results.push({ area: 'app', page: '/more (profile avatar and name)', who, size, ok: !problems.length, problems, screenshot: `app-${who}-phone-more-profile.png` });
        }
        // The phone's More sheet and the account menu: both must open and stay fully on screen.
        if (size === 'phone' && only !== 'app') {
          problems = [];
          const inView = (r) => r && r.left >= 0 && r.top >= 0 && r.right <= viewport.width + 0.5 && r.bottom <= viewport.height + 0.5;
          const rect = (sel) => page.evaluate((q) => { const e = document.querySelector(q); if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; }, sel);
          await page.goto(`${base}/#/`);
          await page.waitForSelector('[data-more]');
          await page.click('[data-more]');
          await page.waitForSelector('dialog.sheet[open]', { timeout: 3000 }).catch(() => problems.push('More did not open a sheet'));
          const out1 = await page.locator('dialog.sheet [data-logout]').isVisible().catch(() => false);
          if (!out1) problems.push('Sign out is not visible in the More sheet');
          else {
            await page.locator('dialog.sheet [data-logout]').scrollIntoViewIfNeeded();
            if (!inView(await rect('dialog.sheet [data-logout]'))) problems.push('Sign out is outside the screen in the More sheet');
          }
          if (!(await page.locator('dialog.sheet [data-theme-pick]').count())) problems.push('Appearance choices missing from the More sheet');
          // The person's own row is the first thing in the sheet after its heading.
          if (!(await page.evaluate(() => document.querySelector('dialog.sheet .sheet-body > .sheet-me') === document.querySelector('dialog.sheet .sheet-body > .sheet-head').nextElementSibling))) problems.push('the More sheet does not start with the person’s own row');
          await page.screenshot({ path: path.join(out, `hub-${who}-phone-more-sheet.png`) });
          await page.keyboard.press('Escape');
          await page.waitForTimeout(300);
          if (await page.locator('dialog.sheet').count()) problems.push('Escape did not close the More sheet');
          await page.click('[data-me-top]');
          await page.waitForSelector('[data-me-top] .menu', { timeout: 3000 }).catch(() => problems.push('Account menu did not open'));
          if (!inView(await rect('[data-me-top] .menu'))) problems.push('Account menu runs off the screen');
          if (!inView(await rect('[data-me-top] .menu [data-logout]'))) problems.push('Sign out in the account menu is off the screen');
          if (!(await page.locator('[data-me-top] .menu [data-profile], [data-me-top] .menu [data-profile-off]').count())) problems.push('My profile is missing from the phone account menu');
          await page.screenshot({ path: path.join(out, `hub-${who}-phone-account-menu.png`) });
          results.push({ area: 'hub', page: '/ (More sheet and account menu)', who, size, ok: !problems.length, problems, screenshot: `hub-${who}-phone-more-sheet.png` });
        }
        // Phone People list: filters hide behind a button, rows carry a call link, and Merge is in the "…" menu (admin only).
        if (size === 'phone' && only !== 'app' && ['admin', 'staff', 'leader'].includes(who)) {
          problems = [];
          await page.goto(`${base}/#/people`);
          await page.reload(); // closes the account menu left open by the step before
          await page.waitForSelector('.prow');
          if (await page.locator('[data-fpanel]').isVisible()) problems.push('Filters were open before the button was tapped');
          await page.click('[data-filters]');
          if (!(await page.locator('[data-fpanel]').isVisible())) problems.push('The Filters button did not open the filters');
          if (!(await page.locator('.prow a[href^="tel:"]').count())) problems.push('No call link on the People list');
          if (who === 'admin') await page.screenshot({ path: path.join(out, 'hub-admin-phone-people-filters.png') });
          await page.goto(`${base}/#/people`);
          await page.waitForSelector('.prow');
          await page.locator('.prow').first().click();
          await page.waitForSelector('[data-actions]', { state: 'attached' });
          await page.waitForTimeout(500);
          const menuBtn = page.locator('[data-actions] [data-kebab]');
          if (who === 'admin') {
            if (!(await menuBtn.count())) problems.push('No "…" menu on the person page for an admin');
            else {
              await menuBtn.click();
              if (!(await page.locator('[data-actions] [data-merge]').isVisible())) problems.push('Merge is not in the "…" menu');
            }
          } else if (await page.locator('[data-merge]').count()) problems.push('Merge duplicate is shown to someone who is not an admin');
          results.push({ area: 'hub', page: '/people (phone filters, call link, Merge menu)', who, size, ok: !problems.length, problems, screenshot: '' });
        }
        // Phone touch targets: the controls the audit named are each at least 44px both ways (a hidden ::after counts as the target).
        if (size === 'phone' && only !== 'app' && who === 'admin') {
          problems = [];
          const sid = await page.evaluate(async () => (await (await fetch('/api/services?from=2000-01-01&to=2100-01-01')).json())[0]?.id);
          const targets = '.search-btn, .icon-btn, .me-btn, .chip.link, .seg button, .seg a, .tabs button, .tabs a, .btn.small, .home-card-link, .notify-options > summary';
          for (const p of ['/', '/my', '/people', '/connect', '/announcements', '/tasks', '/services', `/services/${sid}`]) {
            await page.goto(`${base}/#${p}`);
            await page.waitForTimeout(700);
            if (p.startsWith('/services/')) { await page.click('[data-tab=people]'); await page.waitForTimeout(400); }
            if (p === '/my') await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
            const small = await page.evaluate((sel) => [...document.querySelectorAll(sel)].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && getComputedStyle(e).visibility !== 'hidden'; }).map((e) => {
              const r = e.getBoundingClientRect(); const a = getComputedStyle(e, '::after');
              const px = (v) => (a.position === 'absolute' && a.content !== 'none' ? parseFloat(v) || 0 : 0);
              return { n: `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]} “${(e.getAttribute('aria-label') || e.textContent).trim().slice(0, 22)}”`, w: Math.max(r.width, px(a.width)), h: Math.max(r.height, px(a.height)) };
            }).filter((x) => x.w < 43.5 || x.h < 43.5), targets);
            for (const x of small.slice(0, 3)) problems.push(`${p}: ${x.n} is ${Math.round(x.w)}x${Math.round(x.h)}px (needs 44)`);
          }
          // Tick boxes in the My schedule notice list are 22px.
          await page.goto(`${base}/#/my`);
          await page.waitForTimeout(700);
          await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
          const boxes = await page.$$eval('.toggle-row input[type=checkbox]', (as) => as.map((a) => Math.round(a.getBoundingClientRect().width)));
          if (boxes.some((w) => w < 22)) problems.push(`notice tick boxes are ${Math.min(...boxes)}px wide (needs 22)`);
          results.push({ area: 'hub', page: '/ (phone touch targets)', who, size, ok: !problems.length, problems, screenshot: '' });
          // A dialog never outlives its page: open "Positions needed", move by the bottom bar, then by the address.
          problems = [];
          for (const how of ['bar', 'hash']) {
            await page.goto(`${base}/#/services/${sid}`);
            await page.waitForSelector('[data-tab=people]');
            await page.click('[data-tab=people]');
            await page.click('[data-needs]');
            await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => problems.push('Positions needed did not open'));
            if (how === 'bar') await page.evaluate(() => document.querySelector('[data-bottomnav] a[href="#/chat"]').click()); // a modal covers the bar for a finger; a link, the back button or a keyboard still moves the page
            else await page.evaluate(() => { location.hash = '#/tasks'; });
            await page.waitForTimeout(500);
            if (await page.locator('dialog[open]').count()) problems.push(`a dialog stayed open after moving by the ${how === 'bar' ? 'bottom bar' : 'address'}`);
          }
          // The same refusal shown twice is one toast.
          await page.evaluate(async () => { const { toast } = await import('/js/lib.js'); toast('Same words', 'bad'); toast('Same words', 'bad'); });
          if ((await page.locator('.toast:has-text("Same words")').count()) !== 1) problems.push('an identical toast was shown twice');
          results.push({ area: 'hub', page: '/services (dialog closes on page change, toast dedupe)', who, size, ok: !problems.length, problems, screenshot: '' });
        }
        // Pages someone may not open show the same "No access" screen, with no toast and no empty frame.
        if (size === 'phone' && only !== 'app' && who === 'volunteer') {
          problems = [];
          for (const p of ['/people', '/people/1', '/connect', '/schedule', '/attendance', '/templates', '/events', '/forms', '/stations', '/teams/1', '/giving', '/settings']) {
            await page.goto(`${base}/#${p}`);
            await page.waitForTimeout(600);
            if (!(await page.locator('[data-content] .no-access').count())) problems.push(`${p}: no "No access" screen`);
            if ((await page.locator('.toast').count()) > 0) problems.push(`${p}: a toast appeared over the No access screen`);
            await page.evaluate(() => document.querySelector('.toasts')?.replaceChildren());
          }
          await page.goto(`${base}/#/people`);
          await page.waitForTimeout(500);
          await page.screenshot({ path: path.join(out, 'hub-volunteer-phone-no-access.png') });
          results.push({ area: 'hub', page: '(No access screen on denied pages)', who, size, ok: !problems.length, problems, screenshot: 'hub-volunteer-phone-no-access.png' });
        }
        await ctx.close();
      }
    }
    // Signing out takes this device off push first (a pretend push subscription stands in for a real one), then ends
    // the session, in the hub and in the member app.
    for (const [area, who, email] of [['hub', 'volunteer', 'volunteer@meadowbrook.church'], ['app', 'volunteer', 'volunteer@meadowbrook.church']]) {
      if (only && only !== area) continue;
      const problems = [];
      const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
      const page = await ctx.newPage();
      const seen = [];
      page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
      page.on('request', (r) => { if (r.method() !== 'GET' && r.url().startsWith(base)) seen.push(`${r.method()} ${r.url().slice(base.length)}`); });
      await page.addInitScript(() => {
        const sub = { endpoint: 'https://push.example/smoke', unsubscribe: async () => true };
        try { Object.defineProperty(navigator.serviceWorker, 'ready', { value: Promise.resolve({ pushManager: { getSubscription: async () => sub } }) }); } catch { /* the check below says so */ }
      });
      await page.goto(`${base}/login`);
      await page.fill('#dev input[name=email]', email);
      await page.click('#dev button');
      await page.waitForURL(`${base}/`);
      seen.length = 0;
      if (area === 'hub') {
        await page.goto(`${base}/#/`);
        await page.click('[data-me] [data-me-btn]');
        await page.click('[data-me] .menu [data-logout]');
      } else {
        await page.goto(`${base}/app/#/more`);
        await page.click('[data-logout]');
      }
      await page.waitForURL(area === 'hub' ? `${base}/login` : `${base}/app/`, { timeout: 8000 }).catch(() => problems.push('sign out did not finish'));
      const del = seen.findIndex((x) => x === 'DELETE /api/push/subscriptions');
      const out = seen.findIndex((x) => x === 'POST /auth/logout');
      if (del < 0) problems.push(`sign out did not remove this device's push subscription (${seen.join(', ') || 'no requests'})`);
      else if (out < 0 || del > out) problems.push('the push subscription must be removed before /auth/logout');
      results.push({ area, page: '(sign out removes this device from push)', who, size: 'desktop', ok: !problems.length, problems, screenshot: '' });
      await ctx.close();
    }
    // An account waiting to be linked: the member app shows the kind note, hides the locked sections without
    // errors, in light and dark on a phone; and the Hub sends it to the member app.
    // Redesigned member app Home (phase 1) at 390px, light and dark: a member's, a leader's and a visitor's Home, the Customise sheet (saved on
    // the account, not the device), and the App Builder's Add a card, Publish count and tab swap.
    if (!only || only === 'app') {
      const login = async (page, email) => {
        await page.goto(`${base}/login`);
        await page.fill('#dev input[name=email]', email);
        await page.click('#dev button');
        await page.waitForURL(`${base}/`);
      };
      for (const scheme of ['light', 'dark']) {
        // The staff cards (Last Sunday, Bible studies, Life groups) are for staff and admins only: a leader, and volunteers holding the
        // Bible studies or Small groups team switch, must not get them.
        for (const [who, email] of [['volunteer', 'volunteer@meadowbrook.church'], ['staff', 'south@meadowbrook.church'], ['leader', 'leader@meadowbrook.church'], ['coordinator', 'coordinator@meadowbrook.church'], ['groupsteam', 'groupsteam@meadowbrook.church'], ['visitor', null]]) {
          const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme });
          const page = await ctx.newPage();
          let problems = [];
          page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
          page.on('response', (r) => { if (r.url().startsWith(base) && r.status() >= 500) problems.push(`server ${r.status()}: ${r.url().slice(base.length)}`); });
          if (email) await login(page, email);
          await page.goto(`${base}/app/#/`);
          await page.waitForSelector('.w-grid', { timeout: 6000 }).catch(() => problems.push('Home drew no cards'));
          await page.waitForTimeout(600);
          const st = await page.evaluate(async () => {
            const q = (s) => document.querySelectorAll(s).length;
            const sched = await fetch('/api/my/schedule').then((r) => (r.ok ? r.json() : null)).catch(() => null);
            return {
              header: Math.round(document.querySelector('.m-top').getBoundingClientRect().height),
              eyebrow: document.querySelector('[data-eyebrow]')?.hidden === false ? document.querySelector('[data-eyebrow]').textContent : '',
              h1: document.querySelector('[data-title]').textContent.trim(),
              tabs: [...document.querySelectorAll('[data-tabs] a span:first-of-type')].map((a) => a.textContent.trim()).join('|'),
              welcome: q('.w-welcome'), asNew: [...document.querySelectorAll('.w-welcome .btn, .w a')].filter((a) => /new here/i.test(a.textContent)).length,
              reply: q('.m-reply-card'), accept: q('.m-reply-card [data-accept]'), decline: q('.m-reply-card [data-decline]'),
              pending: (sched?.assignments || []).filter((a) => a.status === 'pending').length,
              dupes: [...document.querySelectorAll('.w-thisweek, .w-serving')].filter((e) => /Needs a reply|Tap to reply/.test(e.textContent)).length,
              quick: q('.w-quicklinks .w-quick a'), attention: q('.w-attention'), staffCards: ['lastsunday', 'biblestudies', 'lifegroups'].map((t) => q(`.w-${t}`)).join(','), staffText: [...document.querySelectorAll('.w-lastsunday, .w-biblestudies, .w-lifegroups')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()), services: q('.w-weekservices'), actions: q('.w-quickactions .w-quick a'),
              chatBtn: q('.m-chat-btn'), signIn: q('.m-signin'), customise: q('[data-customise]'), overflow: document.documentElement.scrollWidth - 390,
            };
          });
          if (st.overflow > 1) problems.push(`Home scrolls sideways by ${st.overflow}px`);
          if (st.quick < 3) problems.push(`Quick links shows ${st.quick} tiles, expected at least 3`);
          if (who === 'visitor') {
            if (st.tabs !== 'Home|Events|Give|More') problems.push(`visitor tabs are ${st.tabs}`);
            if (!st.welcome) problems.push('the visitor Home has no Welcome card');
            if (!st.asNew) problems.push('the visitor Home has no “I’m new here”');
            if (!st.signIn) problems.push('the visitor header has no Sign in');
            if (st.reply || st.attention || st.actions) problems.push('a visitor sees member or leader cards');
            if (st.staffCards !== '0,0,0') problems.push(`a visitor sees staff cards (${st.staffCards})`);
          } else {
            if (st.tabs !== 'Home|Serve|Give|Chat|More') problems.push(`signed-in tabs are ${st.tabs}`);
            if (st.welcome || st.asNew) problems.push('a signed-in Home shows the Welcome card or “I’m new here”');
            if (!/^Good (morning|afternoon|evening)/.test(st.h1) || !st.eyebrow) problems.push(`the greeting header reads “${st.eyebrow} / ${st.h1}”`);
            if (st.header > 100) problems.push(`the Home header is ${st.header}px tall`);
            if (st.chatBtn) problems.push('the header chat icon shows while the Chat tab is on');
            if (st.accept !== st.pending || st.decline !== st.pending) problems.push(`the Please reply card has ${st.accept} Accept buttons for ${st.pending} waiting requests`);
            if (st.reply > 1) problems.push('more than one Please reply card');
            if (st.dupes) problems.push('a waiting request is repeated outside the Please reply card');
            if (['staff', 'leader'].includes(who) && (!st.services || st.actions < 2)) problems.push(`the leader Home is missing cards (services ${st.services}, actions ${st.actions})`);
            if (st.attention) problems.push('Needs your attention is on the standard Home again');
            if (['volunteer', 'coordinator', 'groupsteam'].includes(who) && (st.services || st.actions)) problems.push(`a ${who} sees leader cards`);
            // Staff cards: staff and admins get all three (a kind note when there is nothing to count); nobody below does, whatever their switches.
            if (who === 'staff' && st.staffCards !== '1,1,1') problems.push(`the staff Home should have Last Sunday, Bible studies and Life groups (got ${st.staffCards})`);
            if (who !== 'staff' && st.staffCards !== '0,0,0') problems.push(`a ${who} sees staff cards (${st.staffCards})`);
            if (who === 'staff' && st.staffText.some((t) => /undefined|NaN|\[object/.test(t))) problems.push(`a staff card shows broken text: ${st.staffText.join(' | ')}`);
            if (!st.customise) problems.push('no Customise Home button');
          }
          // Customise Home lists the staff cards for staff, and for nobody else.
          if (['staff', 'leader'].includes(who)) {
            await page.click('[data-customise]');
            await page.waitForSelector('dialog[open] .cust-row', { timeout: 3000 }).catch(() => problems.push('Customise Home did not open'));
            const rows = (await page.locator('dialog[open] .cust-row b').allTextContents()).join('|');
            const listed = ['Last Sunday', 'Bible studies', 'Life groups'].filter((n) => rows.includes(n)).length;
            if (who === 'staff' && listed !== 3) problems.push(`Customise Home lists ${listed} of the 3 staff cards (${rows})`);
            if (who === 'leader' && listed) problems.push('Customise Home lists staff cards for a leader');
            if (who === 'staff') await page.screenshot({ path: path.join(out, `app-staff-cards-customise-${scheme}.png`) });
            await page.keyboard.press('Escape');
            await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 3000 }).catch(() => {});
          }
          const shot = `app-redesign-${who}-${scheme}-home.png`;
          await page.screenshot({ path: path.join(out, shot), fullPage: true });
          results.push({ area: 'app', page: `/ (redesigned Home, ${who}, ${scheme})`, who, size: 'phone', ok: !problems.length, problems: [...problems], screenshot: shot });

          // Customise Home, on the member: hide Quick links, it stays hidden on this account after the device forgets, then use the church's layout.
          if (who === 'volunteer') {
            problems = [];
            await page.click('[data-customise]');
            await page.waitForSelector('dialog[open] .cust-row', { timeout: 3000 }).catch(() => problems.push('Customise Home did not open'));
            if (!(await page.locator('dialog[open] .cust-fixed:has-text("Please reply")').count())) problems.push('Customise Home does not list the locked Please reply card');
            await page.screenshot({ path: path.join(out, `app-redesign-customise-${scheme}.png`) });
            if (await page.locator('dialog[open] .cust-row:has-text("Last Sunday"), dialog[open] .cust-row:has-text("Bible studies"), dialog[open] .cust-row:has-text("Life groups")').count()) problems.push('Customise Home lists staff cards for a volunteer');
            await page.locator('dialog[open] .cust-row:has-text("Quick links") input.switch').uncheck();
            await page.click('dialog[open] button[type=submit]');
            await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 4000 }).catch(() => problems.push('Customise Home did not close after Save'));
            await page.waitForTimeout(400);
            if (await page.locator('.w-quicklinks').count()) problems.push('Quick links is still on Home after hiding it');
            await page.evaluate(() => { try { localStorage.clear(); } catch { /* none */ } });
            await page.reload();
            await page.waitForSelector('.w-grid', { timeout: 4000 });
            if (await page.locator('.w-quicklinks').count()) problems.push('the hidden card came back after this device forgot (it should follow the account)');
            await page.click('[data-customise]');
            await page.waitForSelector('dialog[open] .cust-row');
            await page.click('dialog[open] [data-reset]');
            await page.click('dialog[open] button[type=submit]');
            await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 4000 }).catch(() => problems.push('Use the church’s layout did not close'));
            await page.waitForTimeout(400);
            if (!(await page.locator('.w-quicklinks').count())) problems.push('Use the church’s layout did not bring Quick links back');
            results.push({ area: 'app', page: `/ (Customise Home, ${scheme})`, who, size: 'phone', ok: !problems.length, problems: [...problems], screenshot: `app-redesign-customise-${scheme}.png` });
          }
          await ctx.close();
        }
        // App to Hub and back (390px): a leader taps More → Staff dashboard (Take attendance, Schedule and People now open inside the app), the Hub shows "Back to the app", its Home goes
        // back to /app/; a Hub opened directly (a fresh page) keeps its own Home and shows no bar.
        {
          const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme });
          const page = await ctx.newPage();
          const problems = [];
          page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
          await login(page, 'leader@meadowbrook.church');
          await page.goto(`${base}/app/#/`);
          await page.goto(`${base}/app/#/more`);
          await page.click('a:has-text("Staff dashboard")').catch(() => problems.push('Staff dashboard link missing'));
          await page.waitForURL((u) => !u.pathname.startsWith('/app'), { timeout: 6000 }).catch(() => problems.push(`did not reach the Hub (${page.url()})`));
          await page.waitForSelector('[data-appback]', { timeout: 6000 }).catch(() => problems.push('no Back to the app bar'));
          const bar = await page.evaluate(() => { const b = document.querySelector('[data-appback]'); const r = b?.getBoundingClientRect(); return { h: r ? Math.round(r.height) : 0, text: b?.textContent.trim(), hash: location.hash, top: r ? Math.round(r.top) : -1 }; });
          if (bar.h < 44) problems.push(`the back bar is ${bar.h}px tall`);
          if (bar.text !== 'Back to the app') problems.push(`the back bar says “${bar.text}”`);
          if (/from=app/.test(bar.hash)) problems.push('the marker stayed in the address');
          await page.screenshot({ path: path.join(out, `app-hub-backbar-${scheme}.png`) });
          await page.click('[data-bottomnav] a[data-path="/"]');
          await page.waitForURL(`${base}/app/`, { timeout: 6000 }).catch(() => problems.push(`Hub Home did not return to the app (${page.url()})`));
          // Back in the app: the flag is gone, so the same tab's Hub is normal again.
          await page.goto(`${base}/#/`);
          await page.waitForSelector('[data-bottomnav] a[data-path="/"]', { timeout: 6000 });
          if (await page.locator('[data-appback]').count()) problems.push('the back bar stayed after returning to the app');
          // The back bar itself also returns.
          await page.goto(`${base}/app/#/more`);
          await page.click('a:has-text("Staff dashboard")');
          await page.waitForSelector('[data-appback]', { timeout: 6000 }).catch(() => problems.push('no back bar from Staff dashboard'));
          await page.click('[data-appback]');
          await page.waitForURL(`${base}/app/`, { timeout: 6000 }).catch(() => problems.push('the back bar did not return to the app'));
          // A fresh page (a bookmark): the Hub's Home stays the dashboard, no bar.
          const fresh = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme, storageState: await ctx.storageState() })).newPage();
          await fresh.goto(`${base}/`);
          await fresh.waitForSelector('[data-bottomnav] a[data-path="/"]', { timeout: 6000 });
          if (await fresh.locator('[data-appback]').count()) problems.push('a Hub opened directly shows the back bar');
          await fresh.click('[data-bottomnav] a[data-path="/"]');
          await fresh.waitForTimeout(500);
          if (new URL(fresh.url()).pathname !== '/') problems.push(`a directly opened Hub Home left the Hub (${fresh.url()})`);
          results.push({ area: 'app', page: `/ (app to Hub and back, ${scheme})`, who: 'leader', size: 'phone', ok: !problems.length, problems: [...problems], screenshot: `app-hub-backbar-${scheme}.png` });
          await fresh.context().close();
          await ctx.close();
        }
        // Take attendance inside the app and pull to refresh, at 320, 360 and 390px: a leader takes attendance and it saves (and shows on the
        // server), a volunteer has no Take attendance, and a pull down on Home reloads it in place (not a page reload).
        for (const width of [320, 360, 390]) {
          const tag = `${width}-${scheme}`;
          const ctx = await browser.newContext({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true, colorScheme: scheme });
          const page = await ctx.newPage();
          let problems = [];
          page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
          page.on('response', (r) => { if (r.url().startsWith(base) && r.status() >= 500) problems.push(`${r.status()}: ${r.url().slice(base.length)}`); });
          const sideways = async (what) => { const o = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (o > 1) problems.push(`${what} scrolls sideways by ${o}px`); };
          const tall = async (sel, what) => { const small = await page.locator(sel).evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 44 && getComputedStyle(e).visibility !== 'hidden').length); if (small) problems.push(`${small} ${what} under 44px tall`); };
          await login(page, 'leader@meadowbrook.church');
          await page.goto(`${base}/app/#/`);
          await page.waitForSelector('.w-quickactions .w-quick a', { timeout: 6000 }).catch(() => problems.push('no Quick actions on app Home'));
          await page.click('.w-quickactions a:has-text("Take attendance")').catch(() => problems.push('Take attendance link missing'));
          await page.waitForURL(/\/app\/#\/attendance/, { timeout: 6000 }).catch(() => problems.push(`Take attendance did not stay in the app (${page.url()})`));
          await page.waitForSelector('.m-att-hero', { timeout: 6000 }).catch(() => problems.push('no service to count was offered'));
          if (await page.locator('[data-appback]').count()) problems.push('the Hub’s back bar showed inside the app');
          await sideways('the service list');
          await tall('.m-att-hero .btn, .m-att .m-list a, .m-att-date .btn', 'list buttons');
          await page.screenshot({ path: path.join(out, `app-attendance-list-${tag}.png`), fullPage: true });
          await page.click('.m-att-hero');
          await page.waitForSelector('.m-att .roll-person, .m-att [data-counts]', { timeout: 6000 }).catch(() => problems.push('the roll call did not open'));
          const person = page.locator('.m-att .roll-person:not([disabled])').first();
          let wasOn = null;
          if (await person.count()) {
            wasOn = (await person.getAttribute('aria-pressed')) === 'true';
            const saved = page.waitForResponse((r) => /\/api\/services\/\d+\/roll$/.test(r.url()) && r.request().method() === 'POST');
            await person.click();
            if ((await (await saved).status()) !== 200) problems.push('marking someone did not save');
            if ((await person.getAttribute('aria-pressed')) === String(wasOn)) problems.push('the tap did not change the person');
          } else problems.push('the roll had no one to mark');
          const field = page.locator('.m-att [data-counts] input').first();
          if (await field.isVisible().catch(() => false)) {
            await field.fill(String(40 + (width % 7)));
          } else if (await page.locator('.m-att [data-to-headcount]').count()) {
            await page.click('.m-att [data-to-headcount]');
            await page.locator('.m-att [data-counts] input').first().fill(String(40 + (width % 7)));
          }
          await sideways('the roll call');
          await tall('.m-att .roll-person, .m-att-foot .btn', 'roll buttons');
          await page.screenshot({ path: path.join(out, `app-attendance-roll-${tag}.png`), fullPage: true });
          const id = Number(page.url().match(/#\/attendance\/(\d+)/)?.[1]);
          // Done saves a headcount still waiting, then says so.
          const put = page.waitForResponse((r) => /\/headcounts$/.test(r.url()) && r.request().method() === 'PUT', { timeout: 3000 }).catch(() => null);
          await page.click('[data-done]');
          await page.waitForSelector('.m-att-done', { timeout: 6000 }).catch(() => problems.push('no “Attendance saved” confirmation'));
          if (!/Attendance saved/.test(await page.locator('.m-att-done').textContent().catch(() => ''))) problems.push('the confirmation does not say Attendance saved');
          if (put && (await put)?.status() !== 200) problems.push('the headcount did not save');
          const server = await page.evaluate(async (sid) => {
            const roll = await (await fetch(`/api/services/${sid}/roll`)).json();
            const list = await (await fetch('/api/attendance/services')).json();
            return { present: new Set([...roll.present, ...roll.checked_in]).size, headcount: list.services.find((x) => x.id === sid)?.headcount_total };
          }, id);
          const shown = await page.locator('.m-att-done p').nth(1).textContent().catch(() => '');
          const m = shown.match(/(\d+) marked here/);
          if (server.present && (!m || Number(m[1]) !== server.present)) problems.push(`the confirmation says “${shown}” but the server has ${server.present} marked`);
          if (!server.headcount && !server.present) problems.push('nothing was saved on the server');
          await sideways('the confirmation');
          await tall('.m-att-done .btn', 'confirmation buttons');
          await page.screenshot({ path: path.join(out, `app-attendance-saved-${tag}.png`), fullPage: true });
          // Editing again opens the same roll, with what was saved.
          await page.click('[data-again]');
          await page.waitForSelector('.m-att .roll-person', { timeout: 6000 }).catch(() => problems.push('Edit this service did not reopen the roll'));
          if (wasOn !== null && (await page.locator('.m-att .roll-person[aria-pressed="true"]').count()) !== server.present) problems.push('editing did not show what was saved');
          results.push({ area: 'app', page: `/attendance (leader takes attendance in the app, ${width}px, ${scheme})`, who: 'leader', size: 'phone', ok: !problems.length, problems: [...problems], screenshot: `app-attendance-saved-${tag}.png` });

          // Pull to refresh on Home, with real touch events (Chromium's DevTools): a long pull reloads Home in place; a short one,
          // a pull from further down the page and a pull with a sheet open do nothing.
          problems = [];
          await page.goto(`${base}/app/#/`);
          await page.waitForSelector('.w-grid', { timeout: 6000 });
          const cdp = await ctx.newCDPSession(page);
          const touch = async (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(width / 2), y }] });
          const pull = async (to, { hold = false } = {}) => {
            await touch('touchStart', 140);
            for (let y = 140; y <= to; y += 20) { await touch('touchMove', y); await page.waitForTimeout(16); }
            if (hold) return;
            await touch('touchEnd');
          };
          await page.evaluate(() => { window.__noReload = true; document.querySelector('.w-grid').dataset.old = '1'; });
          const fresh = () => page.evaluate(() => Boolean(window.__noReload) && !document.querySelector('.w-grid[data-old]') && Boolean(document.querySelector('.w-grid')));
          await pull(170); // 30px of finger: not enough
          await page.waitForTimeout(500);
          if (await fresh()) problems.push('a short pull refreshed Home');
          await pull(420, { hold: true });
          const hint = await page.locator('.m-ptr .m-ptr-text').textContent();
          if (hint !== 'Release to refresh') problems.push(`the hint says “${hint}” at the end of a long pull`);
          if (!(await page.locator('.m-ptr').evaluate((e) => Number(getComputedStyle(e).opacity) > 0.5))) problems.push('the pull showed no spinner');
          await page.screenshot({ path: path.join(out, `app-pull-refresh-${tag}.png`) });
          await touch('touchEnd');
          await page.waitForFunction(() => window.__noReload && !document.querySelector('.w-grid[data-old]') && document.querySelector('.w-grid'), null, { timeout: 6000 }).catch(() => problems.push('a long pull did not reload Home in place'));
          await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.m-ptr')).opacity) === 0, null, { timeout: 4000 }).catch(() => problems.push('the spinner stayed after refreshing'));
          // From further down the page.
          const scrollable = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight > 120);
          if (scrollable) {
            await page.evaluate(() => { window.scrollTo(0, 100); document.querySelector('.w-grid').dataset.old = '1'; });
            await pull(420);
            await page.waitForTimeout(500);
            if (await fresh()) problems.push('a pull while scrolled down refreshed Home');
            await page.evaluate(() => window.scrollTo(0, 0));
          }
          // A sheet open: Customise Home.
          if (await page.locator('[data-customise]').count()) {
            await page.evaluate(() => { document.querySelector('.w-grid').dataset.old = '1'; });
            await page.click('[data-customise]');
            await page.waitForSelector('dialog[open]', { timeout: 3000 });
            await pull(420);
            await page.waitForTimeout(500);
            if (!(await page.evaluate(() => document.querySelector('.w-grid[data-old]') !== null))) problems.push('a pull with a sheet open refreshed Home');
            await page.keyboard.press('Escape');
          }
          // The accessible alternative: More → Refresh, and the hidden button at the top.
          await page.goto(`${base}/app/#/more`);
          await page.waitForSelector('[data-refresh]', { timeout: 6000 }).catch(() => problems.push('More has no Refresh'));
          await page.evaluate(() => { window.__noReload = true; document.querySelector('.m-list').dataset.old = '1'; });
          await page.click('[data-refresh]');
          await page.waitForFunction(() => window.__noReload && !document.querySelector('.m-list[data-old]') && document.querySelector('.m-list'), null, { timeout: 6000 }).catch(() => problems.push('More → Refresh did not redraw the screen'));
          if ((await page.locator('.m-sr-refresh').count()) !== 1) problems.push('the hidden Refresh button is missing');
          await sideways('More');
          results.push({ area: 'app', page: `/ (pull to refresh, ${width}px, ${scheme})`, who: 'leader', size: 'phone', ok: !problems.length, problems: [...problems], screenshot: `app-pull-refresh-${tag}.png` });
          await ctx.close();

          // A volunteer has no Take attendance: no Quick action, a kind note at the address, and the server says no.
          {
            const vctx = await browser.newContext({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true, colorScheme: scheme });
            const v = await vctx.newPage();
            const vp = [];
            v.on('pageerror', (e) => vp.push(`script error: ${e.message}`));
            await login(v, 'volunteer@meadowbrook.church');
            await v.goto(`${base}/app/#/`);
            await v.waitForSelector('.w-grid', { timeout: 6000 });
            if (await v.locator('a:has-text("Take attendance")').count()) vp.push('a volunteer is offered Take attendance');
            await v.goto(`${base}/app/#/attendance`);
            await v.waitForSelector('.m-empty', { timeout: 6000 }).catch(() => vp.push('no note at /attendance'));
            if (await v.locator('.m-att-hero, .roll-person').count()) vp.push('a volunteer was shown services to count');
            const status = await v.evaluate(async () => (await fetch('/api/attendance/services')).status);
            if (status !== 403) vp.push(`the server answered ${status}, not 403`);
            await v.screenshot({ path: path.join(out, `app-attendance-volunteer-${tag}.png`) });
            results.push({ area: 'app', page: `/attendance (volunteer has no Take attendance, ${width}px, ${scheme})`, who: 'volunteer', size: 'phone', ok: !vp.length, problems: vp, screenshot: `app-attendance-volunteer-${tag}.png` });
            await vctx.close();
          }
        }
        // The App Builder as an admin, on a phone: Add a card, the count of changes, Publish, and swapping a tab onto the bar.
        {
          const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme });
          const page = await ctx.newPage();
          let problems = [];
          page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
          await login(page, 'pastor@meadowbrook.church');
          const original = await page.evaluate(async () => (await (await fetch('/api/app/config')).json()).config);
          const put = (cfg) => page.evaluate(async (c) => (await fetch('/api/app/config', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-mb': '1' }, body: JSON.stringify(c) })).status, cfg);
          await page.goto(`${base}/#/app-builder`);
          await page.waitForSelector('[data-add-card]', { timeout: 6000 }).catch(() => problems.push('the App Builder showed no Add a card button'));
          if ((await page.locator('[data-state]').textContent()).trim() !== 'Everything is published') problems.push('a fresh builder does not say Everything is published');
          if (!(await page.locator('[data-publish]').isDisabled())) problems.push('Publish is enabled with nothing changed');
          await page.screenshot({ path: path.join(out, `app-redesign-builder-${scheme}.png`), fullPage: true });
          await page.click('[data-add-card]');
          await page.waitForSelector('dialog[open] .b-addsheet [data-pick-card]', { timeout: 3000 }).catch(() => problems.push('Add a card did not open its sheet'));
          const tags = await page.locator('dialog[open] .b-addcard .b-tag').allTextContents();
          if (!tags.includes('Leaders') || !tags.includes('Visitors') || !tags.includes('Staff')) problems.push(`the Add a card sheet is missing audience tags (${tags.join(', ')})`);
          const staffNames = await page.locator('dialog[open] .b-addcard:has(.b-tag-staff) b').allTextContents();
          if (staffNames.join('|') !== 'Last Sunday|Bible studies|Life groups') problems.push(`Add a card offers these as Staff cards: ${staffNames.join(', ')}`);
          await page.screenshot({ path: path.join(out, `app-redesign-builder-add-${scheme}.png`) });
          await page.click('dialog[open] [data-pick-card="text"]');
          await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 3000 }).catch(() => {});
          await page.waitForTimeout(300);
          if (!/^1 change, not published yet$/.test((await page.locator('[data-state]').textContent()).trim())) problems.push(`after adding a card the page says “${await page.locator('[data-state]').textContent()}”`);
          if (!/Publish 1 change/.test(await page.locator('[data-publish]').textContent())) problems.push('Publish does not show the count');
          if (!(await page.locator('.w-row.on [data-width]').count())) problems.push('a new card has no Full and Half choice');
          await page.click('.w-row.on [data-width$=":half"]');
          if (!/^2 changes/.test((await page.locator('[data-state]').textContent()).trim()) && !/^1 change/.test((await page.locator('[data-state]').textContent()).trim())) problems.push('changing the width did not keep a count');
          await page.click('[data-publish]');
          await page.waitForFunction(() => document.querySelector('[data-state]').textContent.trim() === 'Everything is published', null, { timeout: 6000 }).catch(() => problems.push('Publish did not finish'));
          const published = await page.evaluate(async () => (await (await fetch('/api/app/config')).json()).config.home.map((w) => `${w.type}:${w.size}`));
          if (published[1] !== 'text:T') problems.push(`the new card was not published at index 1 as half width (${published.slice(0, 3).join(', ')})`);
          // Quick links: choose and order the tiles. The standard four open as a list; one becomes a website, one is added, one removed.
          {
            await page.click('[data-pick="quicklinks"]');
            const row = page.locator('.w-row.on');
            await row.locator('[data-tile]').first().waitFor({ timeout: 3000 }).catch(() => problems.push('Quick links shows no tile editor'));
            if ((await row.locator('[data-tile]').count()) !== 4) problems.push(`Quick links starts with ${await row.locator('[data-tile]').count()} tiles in the builder, expected the standard four`);
            await row.locator('[data-tile] select').nth(3).selectOption('__url');
            await row.locator('[data-tile] input[type=text]').fill('Our blog');
            await row.locator('[data-tile] input[type=url]').fill('example.org/blog'); // no https:// yet
            await page.click('.w-row.on [data-tile] details.b-icon summary');
            await page.click('.w-row.on [data-tile-icon$=":book"]');
            await page.click('.w-row.on [data-tile-add]');
            await page.click('.w-row.on [data-tile-del]'); // the first tile (Give) comes off: 4 left, in the order Events, Watch live, Our blog, Connect (the place the new tile starts on is the first one not already used)
            await page.waitForTimeout(200);
            await page.locator('.w-row.on').screenshot({ path: path.join(out, `app-redesign-builder-quicklinks-${scheme}.png`) });
            await page.click('[data-publish]');
            if (!(await toastHas(page, 'https://'))) problems.push('a website tile without https:// was not stopped with a plain message');
            if ((await page.evaluate(async () => (await (await fetch('/api/app/config')).json()).config.home.find((w) => w.type === 'quicklinks').tiles)) !== undefined) problems.push('a website tile without https:// was saved');
            await page.locator('.w-row.on [data-tile] input[type=url]').fill('https://example.org/blog');
            await page.click('[data-publish]');
            await page.waitForFunction(() => document.querySelector('[data-state]').textContent.trim() === 'Everything is published', null, { timeout: 6000 }).catch(() => problems.push('Publish did not finish for Quick links'));
            const tiles = await page.evaluate(async () => JSON.stringify((await (await fetch('/api/app/config')).json()).config.home.find((w) => w.type === 'quicklinks').tiles));
            if (tiles !== JSON.stringify([{ dest: 'events' }, { dest: 'watch' }, { label: 'Our blog', url: 'https://example.org/blog', icon: 'book' }, { dest: 'connect' }])) problems.push(`the saved Quick links are ${tiles}`);
            // The member app draws them in that order; the website tile opens in a new tab.
            await page.goto(`${base}/app/#/`);
            await page.waitForSelector('.w-quicklinks .w-quick a', { timeout: 6000 }).catch(() => problems.push('Home drew no Quick links after publishing'));
            const drawn = await page.evaluate(() => [...document.querySelectorAll('.w-quicklinks .w-quick a')].map((a) => `${a.textContent.trim()}>${a.getAttribute('href')}${a.target === '_blank' ? ' (new tab)' : ''}`).join(' | '));
            if (drawn !== 'Events>#/events | Watch live>#/watch | Our blog>https://example.org/blog (new tab) | Connect>#/connect') problems.push(`Quick links on Home read: ${drawn}`);
            if ((await page.evaluate(() => document.documentElement.scrollWidth - 390)) > 1) problems.push('Quick links makes Home scroll sideways');
            await page.screenshot({ path: path.join(out, `app-redesign-quicklinks-home-${scheme}.png`), fullPage: true });
            await page.goto(`${base}/#/app-builder`);
            await page.waitForSelector('[data-add-card]', { timeout: 6000 }).catch(() => problems.push('the App Builder did not come back'));
          }
          // The bar is full (Home, Serve, Give, Chat, More): Swap onto bar asks which tab moves to More.
          const swap = page.locator('[data-onto-bar]').first();
          if (!(await swap.count()) || !/Swap onto bar/.test(await swap.textContent())) problems.push('a full bar shows no Swap onto bar');
          else {
            await swap.click();
            await page.waitForSelector('dialog[open] input[name=swap]', { timeout: 3000 }).catch(() => problems.push('Swap onto bar did not ask which tab to move'));
            await page.click('dialog[open] button[type=submit]');
            await page.waitForTimeout(300);
            const on = await page.evaluate(() => [...document.querySelectorAll('.b-row:not(.off) .b-main input[type=text]')].map((i) => i.value).join('|'));
            if (on.split('|').length !== 5) problems.push(`after a swap the bar has ${on.split('|').length} tabs (${on})`);
            if (!/^1 change/.test((await page.locator('[data-state]').textContent()).trim()) && !/changes?, not published/.test(await page.locator('[data-state]').textContent())) problems.push('a swap did not count as changes');
            await page.screenshot({ path: path.join(out, `app-redesign-builder-tabs-${scheme}.png`), fullPage: true });
          }
          if ((await put(original)) !== 200) problems.push('could not put the church’s layout back after the builder checks');
          results.push({ area: 'app', page: `/app-builder (Add a card, Publish, swap, ${scheme})`, who: 'admin', size: 'phone', ok: !problems.length, problems: [...problems], screenshot: `app-redesign-builder-${scheme}.png` });
          await ctx.close();
        }
        // Who sees it, by level: a card for Leaders and Staff only, and one Quick links tile hidden from visitors. Set in the builder on a
        // phone, published, then looked at as a volunteer, a leader and a visitor.
        {
          const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme });
          const page = await ctx.newPage();
          let problems = [];
          page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
          await login(page, 'pastor@meadowbrook.church');
          const original = await page.evaluate(async () => (await (await fetch('/api/app/config')).json()).config);
          const put = (cfg) => page.evaluate(async (c) => (await fetch('/api/app/config', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-mb': '1' }, body: JSON.stringify(c) })).status, cfg);
          const start = { ...original, home: [
            { id: 'lv-note', type: 'text', size: 'F', style: 'card', title: 'Leaders note', text: 'Only for leaders and staff.' },
            { id: 'lv-quick', type: 'quicklinks', size: 'F', style: 'card', tiles: [{ dest: 'events' }, { dest: 'watch' }, { label: 'Our site', url: 'https://example.org/site', icon: 'link' }] },
          ] };
          if ((await put(start)) !== 200) problems.push('could not set up the levels check');
          await page.goto(`${base}/#/app-builder`);
          await page.waitForSelector('[data-pick="lv-note"]', { timeout: 6000 }).catch(() => problems.push('the App Builder did not list the card'));
          await page.click('[data-pick="lv-note"]');
          const who = page.locator('.w-row.on .field:has(.lv-boxes)');
          if ((await who.locator('input[type=checkbox]').count()) !== 6) problems.push(`Who sees it has ${await who.locator('input[type=checkbox]').count()} boxes, expected six levels`);
          for (const level of ['visitor', 'waiting', 'volunteer', 'admin']) await who.locator(`input[value="${level}"]`).uncheck();
          await page.waitForTimeout(200);
          if (!/Leaders, Staff/.test(await page.locator('.w-row.on .b-tag').textContent())) problems.push(`the card’s tag reads “${await page.locator('.w-row.on .b-tag').textContent()}”`);
          await page.locator('.w-row.on .field:has(.lv-boxes)').screenshot({ path: path.join(out, `app-card-levels-whosees-${scheme}.png`) });
          // A leaders’ card shows the reason its higher-only levels are greyed out.
          await page.click('[data-pick="lv-quick"]');
          await page.click('.w-row.on [data-tile="1:2"] .lv-item summary');
          await page.locator('.w-row.on [data-tile="1:2"] input[value="visitor"]').uncheck();
          await page.waitForTimeout(150);
          if (!/Waiting, Members, Leaders, Staff|5 levels/.test(await page.locator('.w-row.on [data-tile="1:2"] .lv-item summary').textContent())) problems.push('the tile’s summary did not change');
          await page.locator('.w-row.on [data-tile="1:2"]').screenshot({ path: path.join(out, `app-card-levels-tile-${scheme}.png`) });
          // “See it as” a level: the preview shows or leaves out the card.
          const frame = page.frameLocator('[data-preview]');
          await page.click('[data-preview-open]'); // on a phone the preview opens full screen
          const sees = async (level) => {
            await page.selectOption('[data-as]', level);
            await page.waitForTimeout(900);
            return (await frame.locator('[data-wid="lv-note"]').count()) > 0;
          };
          if (await sees('volunteer')) problems.push('See it as a volunteer still shows the leaders’ card');
          if (!(await sees('leader'))) problems.push('See it as a team leader does not show the leaders’ card');
          if (await sees('visitor')) problems.push('See it as a visitor shows the leaders’ card');
          await page.screenshot({ path: path.join(out, `app-card-levels-seeitas-${scheme}.png`) });
          await page.click('[data-preview-close]');
          await page.click('[data-publish]');
          await page.waitForFunction(() => document.querySelector('[data-state]').textContent.trim() === 'Everything is published', null, { timeout: 6000 }).catch(() => problems.push('Publish did not finish for Who sees it'));
          const saved = await page.evaluate(async () => (await (await fetch('/api/app/config')).json()).config.home.map((w) => JSON.stringify([w.id, w.levels, (w.tiles || []).map((t) => t.levels)])));
          if (saved[0] !== JSON.stringify(['lv-note', ['leader', 'staff'], []]) || !saved[1].endsWith('[null,null,["waiting","volunteer","leader","staff","admin"]]]')) problems.push(`the saved levels are ${saved.join(' | ')}`);
          // Each person's Home.
          const homeOf = async (browserCtx, url) => {
            const pg = await browserCtx.newPage();
            pg.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
            await pg.goto(url);
            await pg.waitForSelector('.w-quicklinks .w-quick a', { timeout: 6000 }).catch(() => problems.push(`Home drew no Quick links (${url})`));
            const r = { note: await pg.locator('[data-wid="lv-note"]').count(), tiles: await pg.locator('.w-quicklinks .w-quick a').allTextContents(), pg };
            return r;
          };
          const vol = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme });
          const volPage = await vol.newPage();
          await login(volPage, 'volunteer@meadowbrook.church');
          await volPage.close();
          const v = await homeOf(vol, `${base}/app/#/`);
          if (v.note) problems.push('a volunteer sees the leaders’ card');
          if (v.tiles.map((x) => x.trim()).join('|') !== 'Events|Watch live|Our site') problems.push(`a volunteer’s Quick links read ${v.tiles.join('|')}`);
          await vol.close();
          const lead = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme });
          const leadPage = await lead.newPage();
          await login(leadPage, 'leader@meadowbrook.church');
          await leadPage.close();
          const l = await homeOf(lead, `${base}/app/#/`);
          if (!l.note) problems.push('a leader does not see the leaders’ card');
          await l.pg.screenshot({ path: path.join(out, `app-card-levels-leader-${scheme}.png`), fullPage: true });
          await lead.close();
          const guest = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme });
          const g = await homeOf(guest, `${base}/app/#/`);
          if (g.note) problems.push('a visitor sees the leaders’ card');
          if (g.tiles.map((x) => x.trim()).join('|') !== 'Events|Watch live') problems.push(`a visitor’s Quick links read ${g.tiles.join('|')} (the Our site tile is for signed-in people)`);
          await guest.close();
          if ((await put(original)) !== 200) problems.push('could not put the church’s layout back after the levels checks');
          results.push({ area: 'app', page: `/app-builder (Who sees it by level, ${scheme})`, who: 'admin', size: 'phone', ok: !problems.length, problems: [...problems], screenshot: `app-card-levels-whosees-${scheme}.png` });
          await ctx.close();
        }
      }
    }
    if (!only || only === 'app') {
      for (const [wemail, wnote, wtag] of [
        ['waiting@meadowbrook.church', /isn’t connected to your church profile yet/, 'unlinked'],
        ['signup@meadowbrook.church', /Someone from the church office will confirm it soon/, 'signedup'],
      ])
      for (const scheme of ['light', 'dark']) {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme });
        const page = await ctx.newPage();
        let problems = [];
        page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
        page.on('response', (r) => {
          if (r.url().startsWith(base) && (r.status() >= 500 || (r.status() === 403 && r.url().includes('/api/')))) problems.push(`${r.status()}: ${r.url().slice(base.length)}`);
        });
        await page.goto(`${base}/login`);
        await page.fill('#dev input[name=email]', wemail);
        await page.click('#dev button');
        await page.waitForURL(`${base}/**`);
        await page.goto(`${base}/`).catch(() => {}); // the Hub redirects a waiting account to the app, which can abort this navigation
        await page.waitForURL(`${base}/app/**`, { timeout: 8000 }).catch(() => problems.push('the Hub did not send a waiting account to the app'));
        const locked = await page.evaluate(async () => (await (await fetch('/api/app/config')).json()).config.tabs.filter((t) => ['serve', 'chat', 'tasks'].includes(t.type)).map((t) => t.id));
        for (const [name, hash] of [['home', '/'], ['more', '/more'], ['serve', '/serve'], ['chat', '/chat'], ['tasks', '/tasks'], ['events', '/events'], ['watch', '/watch']]) {
          problems = [];
          await page.goto(`${base}/app/#${hash}`);
          await page.waitForTimeout(900);
          const st = await page.evaluate(([lockedIds, noteSrc]) => ({
            note: new RegExp(noteSrc).test(document.body.textContent),
            bad: [...document.querySelectorAll('.alert.bad')].map((a) => a.textContent.trim()).slice(0, 2),
            tabs: [...document.querySelectorAll('[data-tabs] a')].map((a) => a.getAttribute('href')).filter((h) => lockedIds.some((id) => h === `#/${id}`)),
            overflow: document.documentElement.scrollWidth - 390,
          }), [locked, wnote.source]);
          const wantsNote = !['events', 'watch'].includes(name);
          if (wantsNote && !st.note) problems.push(`${name}: the waiting note is missing`);
          if (st.bad.length) problems.push(`${name}: an error showed instead of being hidden: ${st.bad.join(' | ')}`);
          if (st.tabs.length) problems.push(`${name}: a locked tab is still shown (${st.tabs.join(', ')})`);
          if (st.overflow > 1) problems.push(`${name}: sideways scroll (${st.overflow}px)`);
          const shot = `app-${wtag}-phone-${scheme}-${name}.png`;
          await page.screenshot({ path: path.join(out, shot), fullPage: true });
          results.push({ area: 'app', page: `/${name} (waiting, ${wtag}, ${scheme})`, who: wtag, size: 'phone', ok: !problems.length, problems: [...problems], screenshot: shot });
        }
        await ctx.close();
      }
    }
    // Small phones and larger text: Home at 320px and 360px wide, at normal and 130% text, for a leader, a staffer, a member and a visitor.
    // Nothing may scroll sideways, and nothing inside the header, Quick actions, the service rows or the welcome card may stick out of its box.
    if (!only || only === 'app') {
      for (const [who, email] of [['leader', 'leader@meadowbrook.church'], ['staff', 'south@meadowbrook.church'], ['member', 'volunteer@meadowbrook.church'], ['visitor', null]]) {
        for (const width of [320, 360]) {
          for (const zoom of [100, 130]) {
            const scheme = zoom === 100 ? 'light' : 'dark';
            const ctx = await browser.newContext({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true, colorScheme: scheme });
            const page = await ctx.newPage();
            const problems = [];
            page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
            if (email) {
              await page.goto(`${base}/login`);
              await page.fill('#dev input[name=email]', email);
              await page.click('#dev button');
              await page.waitForURL(`${base}/`);
            }
            await page.goto(`${base}/app/#/`);
            await page.waitForSelector('.w-grid', { timeout: 6000 }).catch(() => problems.push('Home drew no cards'));
            await page.addStyleTag({ content: `html { font-size: ${zoom}% !important; }` }); // stands in for iOS Larger Text
            await page.waitForTimeout(700);
            const r = await page.evaluate((vw) => {
              const out = [];
              if (document.documentElement.scrollWidth - vw > 1) out.push(`the page scrolls sideways by ${document.documentElement.scrollWidth - vw}px`);
              for (const el of document.querySelectorAll('.m-top *, .w-quick *, .w-svc *, .w-welcome *')) {
                const box = el.closest('.w-quick a, .w-svc, .w-welcome, .m-top-text');
                if (!box) continue;
                const a = el.getBoundingClientRect();
                const b = box.getBoundingClientRect();
                if (a.width && (a.right > b.right + 1 || a.left < b.left - 1)) out.push(`${el.tagName}.${el.className} sticks out of its box`);
                if (el.closest('.w-quick, .w-svc') && getComputedStyle(el).textOverflow !== 'ellipsis' && getComputedStyle(el).display !== 'inline' && el.scrollWidth > el.clientWidth + 1) out.push(`${el.tagName}.${el.className} overflows its box`);
              }
              for (const t of document.querySelectorAll('.w-quick a')) if (t.getBoundingClientRect().height < 44) out.push('a Quick tile is under 44px tall');
              const h = document.querySelector('[data-eyebrow]');
              if (h && !h.hidden && h.getBoundingClientRect().height > 2 * parseFloat(getComputedStyle(h).lineHeight)) out.push('the date line wraps');
              return [...new Set(out)];
            }, width);
            problems.push(...r);
            const shot = `app-small-${who}-${width}-${zoom}.png`;
            await page.screenshot({ path: path.join(out, shot), fullPage: true });
            results.push({ area: 'app', page: `/ (small phone Home, ${who}, ${width}px, ${zoom}% text)`, who, size: 'phone', ok: !problems.length, problems: [...problems], screenshot: shot });
            await ctx.close();
          }
        }
      }
    }
    // My teams (leaders, in the member app): a team leader at 390px in light and dark, and at 320 and 360px with 130% text. It checks the
    // sections, that Remind and Find a replacement open their dialogs and work, that every tap target is 44px, nothing scrolls sideways, and the
    // Hub link carries the back bar. Then a campus-limited staffer, a volunteer (kind note, no request) and a waiting account (the waiting note).
    if (!only || only === 'app') {
      const login = async (page, email) => {
        await page.goto(`${base}/login`);
        await page.fill('#dev input[name=email]', email);
        await page.click('#dev button');
        await page.waitForURL((u) => !u.pathname.startsWith('/login'));
        await page.goto(`${base}/app/`).catch(() => {});
        await page.waitForURL(`${base}/app/**`, { timeout: 8000 });
      };
      const measure = (width) => page => page.evaluate((vw) => {
        const out = [];
        if (document.documentElement.scrollWidth - vw > 1) out.push(`the page scrolls sideways by ${document.documentElement.scrollWidth - vw}px`);
        for (const el of document.querySelectorAll('.mt-svc *, .mt-needs *, .mt-chips *')) {
          const box = el.closest('.mt-svc, .mt-needs, .mt-chips');
          const a = el.getBoundingClientRect();
          const b = box.getBoundingClientRect();
          if (a.width && (a.right > b.right + 1 || a.left < b.left - 1)) out.push(`${el.tagName}.${el.className} sticks out of its box`);
        }
        for (const t of document.querySelectorAll('.mt-needs .btn, .mt-needs summary, .mt-chips .chip, .mt-msg, .mt-plan, .mt-later, .mt-full .btn')) if (t.getBoundingClientRect().height < 43.5) out.push(`${t.className || t.tagName} is ${Math.round(t.getBoundingClientRect().height)}px tall (needs 44)`);
        return [...new Set(out)];
      }, width);
      for (const scheme of ['light', 'dark']) {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme });
        const page = await ctx.newPage();
        const problems = [];
        const sent = [];
        page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
        page.on('response', (r) => { if (r.url().startsWith(base) && (r.status() >= 500 || (r.status() === 403 && r.url().includes('/api/')))) problems.push(`${r.status()}: ${r.url().slice(base.length)}`); });
        page.on('request', (r) => { if (r.method() !== 'GET' && r.url().includes('/api/')) sent.push(`${r.method()} ${r.url().slice(base.length)} ${r.headers()['x-mb'] ? '' : 'NO x-mb'}`); });
        await login(page, 'teamlead@meadowbrook.church');
        // Quick actions → Schedule opens the app's own screen.
        await page.evaluate(() => { location.hash = '#/'; });
        await page.waitForSelector('.w-quick a[href="#/my-teams"]', { timeout: 6000 }).catch(() => problems.push('Quick actions has no in-app Schedule tile'));
        await page.click('.w-quick a[href="#/my-teams"]').catch(() => {});
        await page.waitForSelector('[data-mt-needs]', { timeout: 8000 }).catch(() => problems.push('My teams drew no “Needs you” card'));
        const text = await page.evaluate(() => document.body.textContent);
        for (const ph of ['Needs you', 'Who hasn’t replied', 'Open spots and declines', 'Declined', 'Open spot', 'Not asked yet', 'Waiting for a reply', 'Accepted', 'Coming up', 'Open full schedule']) if (!text.includes(ph)) problems.push(`the screen does not say “${ph}”`);
        if (await page.locator('[data-service]').count() < 4) problems.push('fewer than four services listed');
        if (await page.locator('.mt-chips .chip').count() < 3) problems.push('no team picker (All teams and two teams)');
        if (!(await page.locator('[data-message-team]').count())) problems.push('no way to message a team');
        const hub = await page.getAttribute('[data-open-hub]', 'href').catch(() => '');
        if (!/#\/schedule\?from=app/.test(hub || '')) problems.push(`Open full schedule does not carry the back bar (${hub})`);
        problems.push(...(await measure(390)(page)));
        await page.screenshot({ path: path.join(out, `app-myteams-leader-phone-${scheme}.png`), fullPage: true });
        if (scheme === 'light') {
          // Weeks five to eight are one tap away.
          if (await page.locator('[data-later]').count()) {
            const n0 = await page.locator('[data-service]').count();
            await page.click('[data-later]');
            if ((await page.locator('[data-service]').count()) <= n0) problems.push('“Show more services” did not add any');
          }
          // Pick one team: the list narrows and a Message button shows; then back to all.
          await page.click('.mt-chips .chip:nth-child(2)');
          if (!(await page.locator('.mt-msg').count())) problems.push('picking a team shows no Message button');
          await page.screenshot({ path: path.join(out, `app-myteams-leader-phone-${scheme}-one-team.png`), fullPage: true });
          await page.click('.mt-chips .chip:first-child');
          // Remind: asks first, then reminds (or says everyone was reminded recently).
          await page.click('[data-remind]');
          await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => problems.push('Remind did not ask first'));
          await page.screenshot({ path: path.join(out, `app-myteams-leader-phone-${scheme}-remind.png`) });
          await page.click('dialog[open] button[type=submit]');
          if (!(await toastHas(page, 'eminded'))) problems.push('Remind did not say what it did');
          // Find a replacement: the Hub's own picker opens; choosing someone adds a draft, shown under Not asked yet.
          await page.click('[data-find]');
          await page.waitForSelector('dialog[open] .picker-list button', { timeout: 5000 }).catch(() => problems.push('Find a replacement did not list anyone'));
          await page.screenshot({ path: path.join(out, `app-myteams-leader-phone-${scheme}-replacement.png`) });
          const draftText = () => page.locator('[data-mt-drafts]').textContent().catch(() => '');
          const before = await draftText();
          await page.click('dialog[open] .picker-list button').catch(() => {});
          // Anything the Hub would ask first (away, double-booked, other campus) is agreed to, as a leader would.
          for (let i = 0; i < 3; i++) {
            await page.waitForTimeout(500);
            const more = page.locator('dialog[open] button[type=submit], dialog[open] [data-anyway]').first();
            if (!(await more.count())) break;
            await more.click().catch(() => {});
          }
          await page.waitForTimeout(600);
          if ((await draftText()) === before) problems.push('a replacement did not add to Not asked yet');
          // Send requests asks first.
          if (await page.locator('[data-send]').count()) {
            await page.click('[data-send]');
            await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => problems.push('Send did not ask first'));
            await page.screenshot({ path: path.join(out, `app-myteams-leader-phone-${scheme}-send.png`) });
            await page.click('dialog[open] button[type=submit]');
            await page.waitForTimeout(600);
          }
          if (sent.some((x) => x.includes('NO x-mb'))) problems.push(`a request went without x-mb: ${sent.filter((x) => x.includes('NO x-mb')).join(', ')}`);
          if (!sent.some((x) => x.includes('/remind'))) problems.push('no reminder was sent');
          // Open full schedule leaves the app for the Hub, which offers a way back.
          await page.click('[data-open-hub]');
          await page.waitForURL(`${base}/#/schedule`, { timeout: 6000 }).catch(() => problems.push(`Open full schedule did not reach the Hub's Schedule (${page.url()})`));
          if (!(await page.locator('.app-back').count())) problems.push('the Hub schedule opened from the app shows no “Back to the app” bar');
        }
        results.push({ area: 'app', page: `/my-teams (team leader, ${scheme})`, who: 'leader', size: 'phone', ok: !problems.length, problems, screenshot: `app-myteams-leader-phone-${scheme}.png` });
        await ctx.close();
      }
      for (const width of [320, 360]) {
        const zoom = 130;
        const ctx = await browser.newContext({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true, colorScheme: width === 320 ? 'dark' : 'light' });
        const page = await ctx.newPage();
        const problems = [];
        page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
        await login(page, 'teamlead@meadowbrook.church');
        await page.evaluate(() => { location.hash = '#/my-teams'; });
        await page.waitForSelector('[data-mt-needs]', { timeout: 8000 }).catch(() => problems.push('My teams drew no “Needs you” card'));
        await page.addStyleTag({ content: `html { font-size: ${zoom}% !important; }` });
        await page.waitForTimeout(600);
        problems.push(...(await measure(width)(page)));
        await page.screenshot({ path: path.join(out, `app-myteams-leader-${width}-${zoom}.png`), fullPage: true });
        results.push({ area: 'app', page: `/my-teams (team leader, ${width}px, ${zoom}% text)`, who: 'leader', size: 'phone', ok: !problems.length, problems, screenshot: `app-myteams-leader-${width}-${zoom}.png` });
        await ctx.close();
      }
      // Others: a campus-limited staffer sees their own campus's teams (or a kind note), a volunteer a kind note without any request, a waiting account the waiting note.
      for (const [who, email, want, tag] of [['staff', 'south@meadowbrook.church', null, 'staff'], ['volunteer', 'volunteer@meadowbrook.church', /This page is for team leaders/, 'volunteer'], ['waiting', 'waiting@meadowbrook.church', /Almost there/, 'waiting']]) {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        const page = await ctx.newPage();
        const problems = [];
        const api = [];
        page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
        page.on('response', (r) => { if (r.url().startsWith(base) && r.status() >= 500) problems.push(`${r.status()}: ${r.url().slice(base.length)}`); });
        page.on('request', (r) => { if (r.url().includes('/api/schedule') || r.url().includes('/remind')) api.push(r.url().slice(base.length)); });
        await login(page, email);
        await page.evaluate(() => { location.hash = '#/my-teams'; });
        await page.waitForTimeout(1200);
        const body = await page.evaluate(() => ({ text: document.body.textContent, bad: [...document.querySelectorAll('.alert.bad')].map((a) => a.textContent.trim()), over: document.documentElement.scrollWidth - 390 }));
        if (want && !want.test(body.text)) problems.push(`${tag}: expected ${want}`);
        if (body.bad.length) problems.push(`${tag}: an error showed: ${body.bad.join(' | ')}`);
        if (body.over > 1) problems.push(`${tag}: sideways scroll`);
        if (tag !== 'staff' && api.length) problems.push(`${tag}: asked the server for the schedule (${api.join(', ')})`);
        if (tag === 'staff') {
          const names = await page.evaluate(() => [...document.querySelectorAll('.mt-team-name')].map((e) => e.textContent.trim()));
          if (names.some((n) => /· North/.test(n))) problems.push(`staff limited to South sees North teams: ${names.join(', ')}`);
        }
        await page.screenshot({ path: path.join(out, `app-myteams-${tag}-phone.png`), fullPage: true });
        results.push({ area: 'app', page: `/my-teams (${tag})`, who, size: 'phone', ok: !problems.length, problems, screenshot: `app-myteams-${tag}-phone.png` });
        await ctx.close();
      }
    }
    // People lookup (leaders, in the member app): search then a person card at 390px in light and dark, and the long-named person at 320 and 360px
    // with 130% text; Call, Text and Email links, 44px targets, no sideways scroll, Back keeping the search, and Open in Hub carrying the back bar.
    // Then a campus-limited staffer, a volunteer (a kind note and no request to People) and a waiting account (the waiting note).
    if (!only || only === 'app') {
      const login = async (page, email) => {
        await page.goto(`${base}/login`);
        await page.fill('#dev input[name=email]', email);
        await page.click('#dev button');
        await page.waitForURL((u) => !u.pathname.startsWith('/login'));
        await page.goto(`${base}/app/`).catch(() => {});
        await page.waitForURL(`${base}/app/**`, { timeout: 8000 });
      };
      const measure = (width) => (page) => page.evaluate((vw) => {
        const out = [];
        if (document.documentElement.scrollWidth - vw > 1) out.push(`the page scrolls sideways by ${document.documentElement.scrollWidth - vw}px`);
        for (const el of document.querySelectorAll('.pp-card *, .pp-list *, [data-pp-teams] *, [data-pp-groups] *, [data-pp-household] *')) {
          const box = el.closest('.card');
          const a = el.getBoundingClientRect();
          const b = box.getBoundingClientRect();
          if (a.width && (a.right > b.right + 1 || a.left < b.left - 1)) out.push(`${el.tagName}.${el.className} sticks out of its box`);
        }
        for (const t of document.querySelectorAll('.pp-actions .btn, .pp-list a, .pp-rows a, .pp-full .btn, .pp-search input')) if (t.getBoundingClientRect().height < 43.5) out.push(`${t.className || t.tagName} is ${Math.round(t.getBoundingClientRect().height)}px tall (needs 44)`);
        return [...new Set(out)];
      }, width);
      for (const scheme of ['light', 'dark']) {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme });
        const page = await ctx.newPage();
        const problems = [];
        page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
        page.on('response', (r) => { if (r.url().startsWith(base) && (r.status() >= 500 || (r.status() === 403 && r.url().includes('/api/')))) problems.push(`${r.status()}: ${r.url().slice(base.length)}`); });
        await login(page, 'leader@meadowbrook.church');
        await page.evaluate(() => { location.hash = '#/'; });
        await page.waitForSelector('.w-quick a[href="#/find-people"]', { timeout: 6000 }).catch(() => problems.push('Quick actions has no in-app People tile'));
        await page.click('.w-quick a[href="#/find-people"]').catch(() => {});
        await page.waitForSelector('[data-pp-hint]', { timeout: 6000 }).catch(() => problems.push('the empty search shows no hint'));
        problems.push(...(await measure(390)(page)));
        await page.screenshot({ path: path.join(out, `app-people-leader-phone-${scheme}-empty.png`), fullPage: true });
        await page.fill('.pp-search input', 'zzqqxx');
        await page.waitForSelector('[data-pp-none]', { timeout: 6000 }).catch(() => problems.push('a search with no match shows no kind note'));
        await page.fill('.pp-search input', 'Maximilian');
        await page.waitForSelector('[data-pp-list] a', { timeout: 6000 }).catch(() => problems.push('searching for Maximilian found no one'));
        problems.push(...(await measure(390)(page)));
        await page.screenshot({ path: path.join(out, `app-people-leader-phone-${scheme}-results.png`), fullPage: true });
        await page.click('[data-pp-list] a');
        await page.waitForSelector('[data-pp-card]', { timeout: 6000 }).catch(() => problems.push('tapping a person did not open the card'));
        const t = await page.evaluate(() => document.body.textContent);
        for (const ph of ['Teams', 'Open in Hub']) if (!t.includes(ph)) problems.push(`the card does not say “${ph}”`);
        const hrefs = await page.evaluate(() => ({ call: document.querySelector('[data-call]')?.getAttribute('href'), text: document.querySelector('[data-text]')?.getAttribute('href'), mail: document.querySelector('[data-email]')?.getAttribute('href'), hub: document.querySelector('[data-open-hub]')?.getAttribute('href') }));
        if (hrefs.call && !/^tel:\+?\d+$/.test(hrefs.call)) problems.push(`odd call link ${hrefs.call}`);
        if (hrefs.text && !/^sms:\+?\d+$/.test(hrefs.text)) problems.push(`odd text link ${hrefs.text}`);
        if (hrefs.mail && !/^mailto:[^\s?&]+$/.test(hrefs.mail)) problems.push(`odd email link ${hrefs.mail}`);
        if (!/#\/people\/\d+\?from=app/.test(hrefs.hub || '')) problems.push(`Open in Hub does not carry the back bar (${hrefs.hub})`);
        if (!hrefs.call && !hrefs.mail && !(await page.locator('[data-pp-nocontact]').count())) problems.push('no contact buttons and no “No phone or email” note');
        problems.push(...(await measure(390)(page)));
        await page.screenshot({ path: path.join(out, `app-people-leader-phone-${scheme}-card.png`), fullPage: true });
        if (scheme === 'light') {
          // Back returns to the search with what was typed.
          await page.click('.m-back');
          await page.waitForSelector('.pp-search input', { timeout: 6000 });
          await page.waitForSelector('[data-pp-list] a', { timeout: 6000 }).catch(() => problems.push('Back lost the search results'));
          if ((await page.inputValue('.pp-search input')) !== 'Maximilian') problems.push('Back lost what was typed');
          // Open in Hub leaves for the Hub's own page, which offers a way back.
          await page.click('[data-pp-list] a');
          await page.waitForSelector('[data-open-hub]', { timeout: 6000 });
          await page.click('[data-open-hub]');
          await page.waitForURL(new RegExp(`${base}/#/people/\\d+$`), { timeout: 6000 }).catch(() => problems.push(`Open in Hub did not reach the Hub's person page (${page.url()})`));
          if (!(await page.locator('.app-back').count())) problems.push('the Hub opened from the app shows no “Back to the app” bar');
        }
        results.push({ area: 'app', page: `/find-people (team leader, ${scheme})`, who: 'leader', size: 'phone', ok: !problems.length, problems, screenshot: `app-people-leader-phone-${scheme}-card.png` });
        await ctx.close();
      }
      for (const width of [320, 360]) {
        const zoom = 130;
        const ctx = await browser.newContext({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true, colorScheme: width === 320 ? 'dark' : 'light' });
        const page = await ctx.newPage();
        const problems = [];
        page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
        await login(page, 'leader@meadowbrook.church');
        await page.evaluate(() => { location.hash = '#/find-people'; });
        await page.addStyleTag({ content: `html { font-size: ${zoom}% !important; }` });
        await page.fill('.pp-search input', 'Maximilian');
        await page.waitForSelector('[data-pp-list] a', { timeout: 6000 }).catch(() => problems.push('searching found no one'));
        problems.push(...(await measure(width)(page)));
        await page.screenshot({ path: path.join(out, `app-people-leader-${width}-${zoom}-results.png`), fullPage: true });
        await page.click('[data-pp-list] a');
        await page.waitForSelector('[data-pp-card]', { timeout: 6000 }).catch(() => problems.push('the card did not open'));
        await page.waitForTimeout(400);
        problems.push(...(await measure(width)(page)));
        await page.screenshot({ path: path.join(out, `app-people-leader-${width}-${zoom}-card.png`), fullPage: true });
        results.push({ area: 'app', page: `/find-people (team leader, ${width}px, ${zoom}% text)`, who: 'leader', size: 'phone', ok: !problems.length, problems, screenshot: `app-people-leader-${width}-${zoom}-card.png` });
        await ctx.close();
      }
      for (const [who, email, want, tag] of [['staff', 'south@meadowbrook.church', null, 'staff'], ['volunteer', 'volunteer@meadowbrook.church', /Looking people up is for team leaders/, 'volunteer'], ['waiting', 'waiting@meadowbrook.church', /Almost there/, 'waiting']]) {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        const page = await ctx.newPage();
        const problems = [];
        const calls = [];
        page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
        page.on('response', (r) => { if (r.url().startsWith(base) && r.status() >= 500) problems.push(`${r.status()}: ${r.url().slice(base.length)}`); });
        page.on('request', (r) => { if (/\/api\/people/.test(r.url())) calls.push(r.url().slice(base.length)); });
        await login(page, email);
        await page.evaluate(() => { location.hash = '#/find-people'; });
        await page.waitForTimeout(1000);
        if (tag === 'staff') { await page.fill('.pp-search input', 'a'); await page.fill('.pp-search input', 'an'); await page.waitForTimeout(900); }
        const body = await page.evaluate(() => ({ text: document.body.textContent, bad: [...document.querySelectorAll('.alert.bad')].map((a) => a.textContent.trim()), over: document.documentElement.scrollWidth - 390 }));
        if (want && !want.test(body.text)) problems.push(`${tag}: expected ${want}`);
        if (body.bad.length) problems.push(`${tag}: an error showed: ${body.bad.join(' | ')}`);
        if (body.over > 1) problems.push(`${tag}: sideways scroll`);
        if (tag !== 'staff' && calls.length) problems.push(`${tag}: asked the server for people (${calls.join(', ')})`);
        await page.screenshot({ path: path.join(out, `app-people-${tag}-phone.png`), fullPage: true });
        results.push({ area: 'app', page: `/find-people (${tag})`, who, size: 'phone', ok: !problems.length, problems, screenshot: `app-people-${tag}-phone.png` });
        await ctx.close();
      }
    }
    // "Delete my account": the member app screen as a linked person (light and dark) and as a waiting account, sending the
    // request and taking it back; then the admin's list in Settings (Delete account, Cancel request), the Checks row, and the
    // Hub's own menu entry. Run last: asking signs the account's other devices out.
    if (!only || only === 'app') {
      const phrases = ['Your sign-in account will be deleted', 'usually within a few days', 'giving statements', 'serving history', 'Questions?'];
      for (const [email, tag, scheme] of [['leaver-light@meadowbrook.church', 'linked', 'light'], ['leaver-dark@meadowbrook.church', 'linked', 'dark'], ['waitleaver@meadowbrook.church', 'waiting', 'light']]) {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme });
        const page = await ctx.newPage();
        const problems = [];
        const posts = [];
        page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
        page.on('response', (r) => {
          if (!r.url().startsWith(base)) return;
          if (r.status() >= 500) problems.push(`${r.status()}: ${r.url().slice(base.length)}`);
          if (r.status() === 403 && r.url().includes('/api/me/deletion-request')) problems.push(`403: ${r.url().slice(base.length)} (a waiting account must be allowed)`);
        });
        page.on('request', (r) => { if (r.method() !== 'GET' && r.url().includes('/api/me/deletion-request')) posts.push(`${r.method()} ${r.headers()['x-mb'] || 'no x-mb'}`); });
        await page.goto(`${base}/login`);
        await page.fill('#dev input[name=email]', email);
        await page.click('#dev button');
        await page.waitForURL((u) => !u.pathname.startsWith('/login')); // `/**` would match the login page itself and race the redirect
        // Signing in lands on the Hub; open the app's own page first, then More (a bare hash change on the Hub would not leave it).
        await page.goto(`${base}/app/`).catch(() => {}); // a waiting account is sent here by the Hub, which can abort this navigation
        await page.waitForURL(`${base}/app/**`, { timeout: 8000 }).catch(() => problems.push('did not reach the member app'));
        await page.waitForLoadState('load');
        await page.evaluate(() => { location.hash = '#/more'; });
        await page.waitForSelector('[data-delete-account]', { timeout: 6000 }).catch(() => problems.push('More has no “Delete my account” link under Account'));
        const accountCard = await page.locator('[data-account-card]').textContent().catch(() => '');
        if (!/Account/.test(accountCard)) problems.push('the Account heading is missing on More');
        await page.screenshot({ path: path.join(out, `app-delete-${tag}-phone-${scheme}-more.png`), fullPage: true });
        await page.click('[data-delete-account]');
        await page.waitForSelector('[data-delete-notes]', { timeout: 6000 }).catch(() => problems.push('the confirm screen did not open'));
        const text = await page.evaluate(() => document.body.textContent);
        for (const ph of phrases) if (!text.includes(ph)) problems.push(`the confirm screen does not say “${ph}”`);
        if (!/Meadowbrook Church/.test(text)) problems.push('the screen does not use the church’s own name');
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - 390);
        if (wide > 1) problems.push(`sideways scroll (${wide}px)`);
        const small = await page.evaluate(() => [...document.querySelectorAll('[data-send], [data-withdraw]')].filter((b) => b.getBoundingClientRect().height < 44).length);
        if (small) problems.push('a button is shorter than 44px');
        await page.screenshot({ path: path.join(out, `app-delete-${tag}-phone-${scheme}-confirm.png`), fullPage: true });
        await page.click('[data-send]');
        await page.waitForSelector('[data-delete-sent]', { timeout: 6000 }).catch(() => problems.push('no “Your request is in” after sending'));
        await page.screenshot({ path: path.join(out, `app-delete-${tag}-phone-${scheme}-sent.png`), fullPage: true });
        if (tag === 'linked' && scheme === 'light') {
          // Changing their mind, then asking again so the admin has something to review.
          await page.click('[data-withdraw]');
          await page.waitForSelector('[data-send]', { timeout: 6000 }).catch(() => problems.push('cancelling did not bring the question back'));
          await page.click('[data-send]');
          await page.waitForSelector('[data-delete-sent]', { timeout: 6000 }).catch(() => problems.push('asking again did not work'));
        }
        if (!posts.every((x) => !x.includes('no x-mb'))) problems.push(`a request went without x-mb: ${posts.join(', ')}`);
        results.push({ area: 'app', page: `/delete-account (${tag}, ${scheme})`, who: tag, size: 'phone', ok: !problems.length, problems, screenshot: `app-delete-${tag}-phone-${scheme}-confirm.png` });
        await ctx.close();
      }
    }
    if (!only || only === 'hub') {
      for (const [size, viewport] of SIZES) {
        const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile, hasTouch: viewport.hasTouch });
        const page = await ctx.newPage();
        const problems = [];
        page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
        page.on('response', (r) => { if (r.url().startsWith(base) && r.status() >= 500) problems.push(`${r.status()}: ${r.url().slice(base.length)}`); });
        await page.goto(`${base}/login`);
        await page.fill('#dev input[name=email]', 'pastor@meadowbrook.church');
        await page.click('#dev button');
        await page.waitForURL(`${base}/`);
        const dark = async (on) => { await page.evaluate((v) => { if (v) document.documentElement.setAttribute('data-theme', 'dark'); else document.documentElement.removeAttribute('data-theme'); }, on); await page.waitForTimeout(150); };
        await page.goto(`${base}/#/settings/accounts`);
        await page.waitForSelector('[data-deletion-requests]', { timeout: 6000 }).catch(() => problems.push('Settings → Sign-in & accounts does not list the requests'));
        const rows = () => page.locator('[data-deletion-requests] [data-deletion-approve]').count();
        const n = await rows();
        // The desktop pass decides two of the three (below), so the phone pass, which runs next, finds the one left.
        const want = size === 'desktop' ? 3 : 1;
        if (n !== want) problems.push(`the list shows ${n} requests (want ${want})`);
        const card = await page.locator('[data-deletion-requests]').textContent().catch(() => '');
        if (!/record in People stays/i.test(card)) problems.push('the list does not say the People record stays');
        if (size === 'phone' && (await page.evaluate(() => document.documentElement.scrollWidth - 390)) > 1) problems.push('sideways scroll on the requests card');
        await page.locator('[data-deletion-requests]').scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(out, `hub-admin-${size}-deletion-requests-light.png`), fullPage: true });
        await dark(true); await page.screenshot({ path: path.join(out, `hub-admin-${size}-deletion-requests-dark.png`), fullPage: true }); await dark(false);
        // Cancel one (keeps the account), then delete one (the account only): once, on desktop.
        if (size === 'desktop') {
        await page.click('[data-deletion-cancel]');
        await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => problems.push('Cancel request did not ask first'));
        await page.screenshot({ path: path.join(out, `hub-admin-${size}-deletion-cancel-dialog.png`) });
        await page.click('dialog[open] button[type=submit]');
        await page.waitForFunction((want) => document.querySelectorAll('[data-deletion-requests] [data-deletion-approve]').length === want, 2, { timeout: 5000 }).catch(() => problems.push('Cancel request did not remove the row'));
        await page.click('[data-deletion-approve]');
        await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => problems.push('Delete account did not ask first'));
        await page.click('dialog[open] button[type=submit]');
        await page.waitForFunction((want) => document.querySelectorAll('[data-deletion-requests] [data-deletion-approve]').length === want, 1, { timeout: 5000 }).catch(() => problems.push('Delete account did not remove the row'));
        } else {
          // On a phone, the dialog opens and fits; leave the request alone.
          await page.click('[data-deletion-cancel]');
          await page.waitForSelector('dialog[open]', { timeout: 3000 }).catch(() => problems.push('Cancel request did not ask first'));
          await page.screenshot({ path: path.join(out, `hub-admin-${size}-deletion-cancel-dialog.png`) });
          await page.click('dialog[open] button[data-close]:not(.icon-btn)');
          await page.waitForTimeout(300);
        }
        // Checks shows a row while one is waiting.
        await page.goto(`${base}/#/settings/checks`);
        await page.waitForTimeout(900);
        if (!/Account deletion requests/.test(await page.evaluate(() => document.body.textContent))) problems.push('Settings → Checks has no “Account deletion requests” row');
        // The person's own menu in the Hub opens the same question in a dialog.
        await page.goto(`${base}/#/`);
        if (size === 'phone') {
          await page.waitForSelector('[data-more]');
          await page.click('[data-more]');
          await page.waitForSelector('dialog.sheet [data-delete-account]', { timeout: 3000 }).catch(() => problems.push('the More sheet has no Delete my account'));
          await page.locator('dialog.sheet [data-delete-account]').scrollIntoViewIfNeeded().catch(() => {});
          await page.click('dialog.sheet [data-delete-account]');
        } else {
          await page.click('[data-me] [data-me-btn]');
          await page.waitForSelector('[data-me] .menu [data-delete-account]', { timeout: 3000 }).catch(() => problems.push('the account menu has no Delete my account'));
          await page.click('[data-me] .menu [data-delete-account]');
        }
        await page.waitForSelector('dialog[open] [data-delete-notes]', { timeout: 4000 }).catch(() => problems.push('the Hub dialog did not open'));
        await page.screenshot({ path: path.join(out, `hub-admin-${size}-delete-my-account-dialog-light.png`) });
        await dark(true); await page.screenshot({ path: path.join(out, `hub-admin-${size}-delete-my-account-dialog-dark.png`) }); await dark(false);
        await page.click('dialog[open] button[data-close]:not(.icon-btn)');
        await page.waitForTimeout(300);
        if (await page.locator('dialog[open]').count()) problems.push('Not now did not close the dialog');
        results.push({ area: 'hub', page: '/settings/accounts (account deletion requests, Checks row, My account menu)', who: 'admin', size, ok: !problems.length, problems, screenshot: `hub-admin-${size}-deletion-requests-light.png` });
        await ctx.close();
      }
    }

    // Two-step sign-in (docs/security.md): a Finance account signs in with its password, is sent to setup, adds the key
    // (the code is made here from the key on the page), saves its backup codes, lands in the Hub (or the member app on the
    // phone), then signs in again and enters a code. Light and dark on the phone. Test sign-in everywhere else stays exempt.
    if (!only || only === 'twostep') {
      let walker = 0;
      for (const [size, viewport] of SIZES) {
        const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile, hasTouch: viewport.hasTouch, extraHTTPHeaders: { 'x-forwarded-for': `198.51.100.${++walker}` } }); // each walk is its own "connection", so one walk's wrong codes don't lock the next
        const page = await ctx.newPage();
        const problems = [];
        const email = `twostep-${size}@meadowbrook.church`;
        const dest = size === 'phone' ? '/app/' : '/';
        page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
        page.on('response', (r) => { if (r.url().startsWith(base) && r.status() >= 500) problems.push(`${r.status()}: ${r.url().slice(base.length)}`); });
        const dark = async (on) => { await page.evaluate((v) => { if (v) document.documentElement.setAttribute('data-theme', 'dark'); else document.documentElement.removeAttribute('data-theme'); }, on); await page.waitForTimeout(150); };
        const shot = (name) => page.screenshot({ path: path.join(out, `login-two-step-${size}-${name}.png`), fullPage: true });
        const wide = async (what) => { const w = await page.evaluate((vw) => document.documentElement.scrollWidth - vw, viewport.width); if (w > 1) problems.push(`sideways scroll on ${what} (${w}px)`); };
        const firstStep = async () => {
          await page.goto(`${base}/login?next=${encodeURIComponent(dest)}`);
          await page.fill('#password input[name=email]', email);
          await page.fill('#password input[name=password]', 'smoke-test-password');
          await page.click('#password button.primary');
        };
        await firstStep();
        await page.waitForSelector('[data-view="mfa-choose"]:not(.hidden)', { timeout: 6000 }).catch(() => problems.push('no “How would you like to get your code?” screen after the password'));
        const sentFrom = serverLog.length;
        await page.click('#choose-totp');
        await page.waitForSelector('[data-view="mfa-setup"]:not(.hidden)', { timeout: 6000 }).catch(() => problems.push('no setup screen after choosing the authenticator app'));
        // Until the second step, nothing else opens: the Hub sends them back to finish.
        // (On the phone this is the member app's own page, so the way back after setup is the app.)
        await page.goto(`${base}${size === 'phone' ? '/app/#/serve' : '/#/people'}`);
        await page.waitForURL(/\/login\?mfa=1/, { timeout: 6000 }).catch(() => problems.push('the Hub did not send a half-signed-in person to the second step'));
        await page.waitForSelector('[data-view="mfa-choose"]:not(.hidden)', { timeout: 6000 }).catch(() => problems.push('no choice screen on return'));
        await page.click('#choose-totp');
        await page.waitForSelector('[data-view="mfa-setup"]:not(.hidden)', { timeout: 6000 }).catch(() => problems.push('no setup screen on return'));
        const key = (await page.textContent('#mfa-key').catch(() => '')).trim();
        if (!/^([A-Z2-7]{4} ){7}[A-Z2-7]{4}$/.test(key)) problems.push(`the key isn’t shown in groups of four (“${key}”)`);
        if (!(await page.locator('#mfa-qr svg path').count())) problems.push('no QR code');
        if (!(await page.getAttribute('#mfa-link', 'href').catch(() => '') || '').startsWith('otpauth://')) problems.push('no “Open in my authenticator app” link');
        const text = await page.textContent('#mfa-setup');
        for (const w of ['Google Authenticator', 'Microsoft Authenticator', 'Passwords app']) if (!text.includes(w)) problems.push(`the setup screen doesn’t name ${w}`);
        await wide('the setup screen');
        const small = await page.evaluate(() => [...document.querySelectorAll('#mfa-setup .btn.primary, #mfa-setup .btn.wide')].filter((b) => b.getBoundingClientRect().height < 44).length);
        if (small) problems.push('a setup button is shorter than 44px');
        await shot('setup-light'); await dark(true); await shot('setup-dark'); await dark(false);
        const secret = base32Decode(key);
        // A wrong code is refused with a plain message, and nothing opens.
        await page.fill('#mfa-setup input[name=email_code]', '000000');
        await page.fill('#mfa-setup input[name=code]', '000000');
        await page.click('#mfa-setup button.primary');
        await page.waitForSelector('#error:not(.hidden)', { timeout: 4000 }).catch(() => problems.push('a wrong setup code got no message'));
        // A password-only session also types the code emailed to the account (the screen says so).
        if (!(await page.locator('#mfa-email-extra:not(.hidden)').count())) problems.push('the app setup screen doesn’t ask for the emailed code');
        const mailed = await emailedCode(email, sentFrom);
        if (!mailed) problems.push('no setup code was emailed');
        await page.fill('#mfa-setup input[name=email_code]', mailed || '');
        await page.fill('#mfa-setup input[name=code]', hotp(secret, totpStep(Date.now())));
        await page.click('#mfa-setup button.primary');
        await page.waitForSelector('[data-view="mfa-backup"]:not(.hidden)', { timeout: 6000 }).catch(() => problems.push('no backup codes after the right code'));
        if ((await page.locator('#backup-list li').count()) !== 10) problems.push('there aren’t ten backup codes');
        await wide('the backup codes'); await shot('backup-light'); await dark(true); await shot('backup-dark'); await dark(false);
        await page.click('#backup-done');
        // Back where they were headed (the page they tried), whatever its #-route.
        await page.waitForURL((u) => u.pathname === dest, { timeout: 6000 }).catch(() => problems.push(`didn’t land on ${dest} after setup`));
        await page.waitForTimeout(900);
        if ((await page.evaluate(() => fetch('/api/me').then((r) => r.status))) !== 200) problems.push('the Hub is still closed after setup');
        // Sign out, sign in again: now it asks for a code. The next 30 seconds' code is accepted (the setup code is spent).
        await page.evaluate(() => fetch('/auth/logout', { method: 'POST', headers: { 'x-mb': '1' } }));
        await firstStep();
        await page.waitForSelector('[data-view="mfa"]:not(.hidden)', { timeout: 6000 }).catch(() => problems.push('no code screen on the next sign-in'));
        await wide('the code screen'); await shot('code-light'); await dark(true); await shot('code-dark'); await dark(false);
        await page.fill('#mfa input[name=code]', '000000');
        await page.click('#mfa button.primary');
        await page.waitForSelector('#error:not(.hidden)', { timeout: 4000 }).catch(() => problems.push('a wrong code got no message'));
        await page.fill('#mfa input[name=code]', hotp(secret, totpStep(Date.now()) + 1));
        await page.click('#mfa button.primary');
        await page.waitForURL((u) => u.pathname === dest, { timeout: 6000 }).catch(() => problems.push(`didn’t land on ${dest} after the code`));
        await page.waitForTimeout(900);
        if ((await page.evaluate(() => fetch('/api/me').then((r) => r.status))) !== 200) problems.push('the Hub is closed after a right code');
        results.push({ area: 'login', page: `two-step sign-in (set up, then a code; next=${dest})`, who: 'finance', size, ok: !problems.length, problems, screenshot: `login-two-step-${size}-setup-light.png` });
        await ctx.close();
      }

      // The emailed-code method (the default choice): choose it, type the code from the email, land in the Hub; then sign in again and do it once more.
      for (const [size, viewport] of SIZES) {
        const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile, hasTouch: viewport.hasTouch, extraHTTPHeaders: { 'x-forwarded-for': `198.51.100.${++walker}` } }); // each walk is its own "connection", so one walk's wrong codes don't lock the next
        const page = await ctx.newPage();
        const problems = [];
        const email = `twomail-${size}@meadowbrook.church`;
        const dest = size === 'phone' ? '/app/' : '/';
        page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
        page.on('response', (r) => { if (r.url().startsWith(base) && r.status() >= 500) problems.push(`${r.status()}: ${r.url().slice(base.length)}`); });
        const dark = async (on) => { await page.evaluate((v) => { if (v) document.documentElement.setAttribute('data-theme', 'dark'); else document.documentElement.removeAttribute('data-theme'); }, on); await page.waitForTimeout(150); };
        const shot = (name) => page.screenshot({ path: path.join(out, `login-two-step-email-${size}-${name}.png`), fullPage: true });
        const wide = async (what) => { const w = await page.evaluate((vw) => document.documentElement.scrollWidth - vw, viewport.width); if (w > 1) problems.push(`sideways scroll on ${what} (${w}px)`); };
        const firstStep = async () => {
          await page.goto(`${base}/login?next=${encodeURIComponent(dest)}`);
          await page.fill('#password input[name=email]', email);
          await page.fill('#password input[name=password]', 'smoke-test-password');
          await page.click('#password button.primary');
        };
        await firstStep();
        await page.waitForSelector('[data-view="mfa-choose"]:not(.hidden)', { timeout: 6000 }).catch(() => problems.push('no choice screen after the password'));
        const choose = await page.textContent('#mfa-choose').catch(() => '');
        for (const w of ['How would you like to get your code?', 'Email me a code (easiest)', 'Use an authenticator app (strongest)']) if (!choose.includes(w)) problems.push(`the choice screen doesn’t say “${w}”`);
        if (await page.locator('#choose-google:not(.hidden)').count()) problems.push('the Google note shows for someone who signed in with a password');
        const first = await page.evaluate(() => [...document.querySelectorAll('#mfa-choose .btn')].map((b) => b.id));
        if (first[0] !== 'choose-email') problems.push('the email choice isn’t the first one');
        const small = await page.evaluate(() => [...document.querySelectorAll('#mfa-choose .btn')].filter((b) => b.getBoundingClientRect().height < 44).length);
        if (small) problems.push('a choice button is shorter than 44px');
        await wide('the choice screen'); await shot('choose-light'); await dark(true); await shot('choose-dark'); await dark(false);
        let from = serverLog.length;
        await page.click('#choose-email');
        await page.waitForSelector('[data-view="mfa-email-setup"]:not(.hidden)', { timeout: 6000 }).catch(() => problems.push('no email setup screen'));
        let code = await emailedCode(email, from);
        if (!code) problems.push('no code was emailed');
        await wide('the email setup screen'); await shot('setup-light'); await dark(true); await shot('setup-dark'); await dark(false);
        await page.fill('#mfa-email-setup input[name=code]', code === '000000' ? '111111' : '000000');
        await page.click('#mfa-email-setup button.primary');
        await page.waitForSelector('#error:not(.hidden)', { timeout: 4000 }).catch(() => problems.push('a wrong emailed code got no message'));
        from = serverLog.length;
        await page.click('#mfa-email-setup [data-mfa-resend]');
        code = await emailedCode(email, from);
        if (!code) problems.push('“Send a new code” sent nothing');
        await page.fill('#mfa-email-setup input[name=code]', code || '');
        await page.click('#mfa-email-setup button.primary');
        await page.waitForURL((u) => u.pathname === dest, { timeout: 6000 }).catch(() => problems.push(`didn’t land on ${dest} after the emailed code`));
        await page.waitForTimeout(900);
        if ((await page.evaluate(() => fetch('/api/me').then((r) => r.status))) !== 200) problems.push('the Hub is still closed after email setup');
        // The next sign-in: a code is emailed by itself; the person types it.
        await page.evaluate(() => fetch('/auth/logout', { method: 'POST', headers: { 'x-mb': '1' } }));
        from = serverLog.length;
        await firstStep();
        await page.waitForSelector('[data-view="mfa"]:not(.hidden)', { timeout: 6000 }).catch(() => problems.push('no code screen on the next sign-in'));
        code = await emailedCode(email, from);
        if (!code) problems.push('no code was emailed at sign-in');
        if (!(await page.textContent('#mfa-help').catch(() => '')).includes('@')) problems.push('the code screen doesn’t say where the code went');
        if (await page.locator('#mfa-toggle:not(.hidden)').count()) problems.push('the email method offers backup codes');
        if (!(await page.locator('#mfa-resend:not(.hidden)').count())) problems.push('no “Send a new code” button');
        await wide('the emailed code screen'); await shot('code-light'); await dark(true); await shot('code-dark'); await dark(false);
        await page.fill('#mfa input[name=code]', code === '000000' ? '111111' : '000000');
        await page.click('#mfa button.primary');
        await page.waitForSelector('#error:not(.hidden)', { timeout: 4000 }).catch(() => problems.push('a wrong emailed code got no message at sign-in'));
        await page.fill('#mfa input[name=code]', code || '');
        await page.click('#mfa button.primary');
        await page.waitForURL((u) => u.pathname === dest, { timeout: 6000 }).catch(() => problems.push(`didn’t land on ${dest} after the emailed code`));
        await page.waitForTimeout(900);
        if ((await page.evaluate(() => fetch('/api/me').then((r) => r.status))) !== 200) problems.push('the Hub is closed after a right emailed code');
        results.push({ area: 'login', page: `two-step sign-in by email (choose, set up, then a code; next=${dest})`, who: 'finance', size, ok: !problems.length, problems, screenshot: `login-two-step-email-${size}-choose-light.png` });
        await ctx.close();
      }

      // The rollout switch in Settings → Sign-in & accounts: shown on, can be turned off and on again by an admin.
      for (const [size, viewport] of SIZES) {
        const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile, hasTouch: viewport.hasTouch, extraHTTPHeaders: { 'x-forwarded-for': `198.51.100.${++walker}` } }); // each walk is its own "connection", so one walk's wrong codes don't lock the next
        const page = await ctx.newPage();
        const problems = [];
        page.on('pageerror', (e) => problems.push(`script error: ${e.message}`));
        await page.goto(`${base}/login`);
        await page.fill('#dev input[name=email]', 'pastor@meadowbrook.church');
        await page.click('#dev button');
        await page.waitForURL((u) => !u.pathname.startsWith('/login'));
        await page.goto(`${base}/#/settings/accounts`);
        await page.waitForSelector('[name=require_two_step]', { timeout: 8000 }).catch(() => problems.push('no two-step switch on the accounts tab'));
        const text = await page.textContent('[data-two-step-rule]').catch(() => '');
        if (!text.includes('Require two-step sign-in for admins and people with the Finance switch')) problems.push('the switch isn’t worded as agreed');
        if (!(await page.isChecked('[name=require_two_step]').catch(() => false))) problems.push('the switch isn’t on (the run turned it on)');
        const apiOn = () => page.evaluate(() => fetch('/api/settings').then((r) => r.json()).then((j) => j.require_two_step));
        await page.screenshot({ path: path.join(out, `hub-admin-${size}-two-step-switch-light.png`) });
        await page.uncheck('[name=require_two_step]');
        await page.waitForTimeout(600);
        if (await apiOn()) problems.push('turning the switch off didn’t save');
        await page.check('[name=require_two_step]');
        await page.waitForTimeout(600);
        if (!(await apiOn())) problems.push('turning the switch back on didn’t save');
        results.push({ area: 'hub', page: '/settings/accounts (two-step rollout switch)', who: 'admin', size, ok: !problems.length, problems, screenshot: `hub-admin-${size}-two-step-switch-light.png` });
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
    fakeCal.close();
    server.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (!only || only === 'hub') {
    // The Hub only ever read from the stand-in: GET requests, for the saved address's own path, and at least one of them.
    const bad = fakeCal.seen.filter((r) => r.method !== 'GET' || !r.url.includes(SMOKE_SECRET));
    results.push({ area: 'hub', page: '(Google calendar stand-in saw only GET requests)', who: 'server', size: 'desktop', ok: fakeCal.seen.length > 0 && !bad.length,
      problems: fakeCal.seen.length ? bad.map((r) => `${r.method} ${r.url.slice(0, 30)}`) : ['the Hub never fetched the calendar'], screenshot: '' });
  }
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.ok);
  for (const r of failed) console.log(`✗ ${r.area} ${r.page} (${r.who}, ${r.size}): ${r.problems.join('; ')}`);
  const denied = results.filter((r) => r.denied);
  if (denied.length) console.log(`${denied.length} pages refused for accounts without access (expected): ${[...new Set(denied.map((r) => `${r.page} (${r.who})`))].join(', ')}`);
  console.log(`${results.length - failed.length}/${results.length} page checks passed. Screenshots and report.json in ${path.relative(root, out)}/`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
