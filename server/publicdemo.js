// Public demo mode (MB_PUBLIC_DEMO=1): starts the Hub as a throwaway sample site on its own free
// web service, completely apart from any real church. It makes a fresh made-up church in a database
// under the temp folder (never /data), keeps every outgoing call to real services off, and starts
// the same made-up church again every night at 3 a.m. server time and on every restart.
// Loaded only when the flag is on (see the bottom of index.js). Walkthrough: docs/public-demo.md.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { openDb, setSetting } from './db.js';
import { seedDemo, PUBLIC_PROFILE } from '../scripts/seed-demo.js';
import { sampleFileState, realish, dataDir } from './sample.js';
import { enableOffline } from './offline.js';
import { demoEnvProblems, publicDemoOn } from './demo-profile.js';

export const RESET_HOUR = 3;

// Why the demo must not use this folder, or null. It may only live under the temp folder or this
// project's own data/ folder: never /data (where a real church's disk is mounted) or anywhere else.
export function demoDirProblem(dir) {
  const target = realish(dir);
  if (target === '/data' || target.startsWith('/data/')) {
    return `The demo database folder (${dir}) is under /data, where a real church's database lives. The demo uses a temporary folder instead and refuses to start here.`;
  }
  const inside = (root) => { const rel = path.relative(realish(root), target); return rel && !rel.startsWith('..') && !path.isAbsolute(rel); };
  if (!inside(os.tmpdir()) && !inside(dataDir)) {
    return `The demo database folder (${dir}) is not in the temporary folder or this project's data/ folder, so it might be somewhere real. The demo refuses to start here.`;
  }
  return null;
}

// Everything that must be true before the demo starts: nothing real in the environment, and a
// safe folder. Returns plain-English problems (empty list: go ahead).
export function demoStartupProblems(env = process.env, dir = demoDir(env)) {
  const out = demoEnvProblems(env);
  const d = demoDirProblem(dir);
  if (d) out.push(d);
  return out;
}

// MB_DB, MB_UPLOADS and MB_BACKUPS are deliberately ignored: the Dockerfile points them at /data.
export const demoDir = (env = process.env) => path.resolve(String(env.MB_DEMO_DIR || '').trim() || path.join(os.tmpdir(), 'church-hub-demo'));

const removeDb = (file) => { for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true }); };

// Bytes in a file or a folder (no links followed), for the growth ceiling.
function sizeOf(p) {
  let st;
  try { st = fs.lstatSync(p); } catch { return 0; }
  if (!st.isDirectory()) return st.size;
  let n = 0;
  for (const f of fs.readdirSync(p)) n += sizeOf(path.join(p, f));
  return n;
}
export const MAX_DEMO_BYTES = 200 * 1024 * 1024; // the database (with its -wal) plus uploads: past this, start again

// The running demo: the current database and app, a reset that swaps in a fresh church, and the
// 3 a.m. and size checks. createApp is passed in (index.js imports this file lazily, so it can't be
// imported back). Each generation has its own database file and its own uploads folder, and both go together.
export function createDemo({ createApp, dir = demoDir(), now = () => new Date(), log = console.log, maxBytes = MAX_DEMO_BYTES } = {}) {
  const problems = demoStartupProblems(process.env, dir);
  if (problems.length) throw new Error(`The public demo will not start:\n- ${problems.join('\n- ')}`);
  fs.mkdirSync(dir, { recursive: true });
  // Leftovers from an earlier run are ours to clear, but only if they are marked as sample data.
  for (const f of fs.readdirSync(dir)) {
    if (!/^demo-\d+\.db$/.test(f)) continue;
    const file = path.join(dir, f);
    if (sampleFileState(file) === 'unmarked') throw new Error(`The public demo will not start: ${file} exists and is not marked as sample data, so it won't be deleted.`);
    removeDb(file);
  }
  for (const f of fs.readdirSync(dir)) if (/^uploads(-\d+)?$/.test(f)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });

  let gen = 0;
  let lastResetDay = '';
  const build = () => {
    const n = ++gen;
    const file = path.join(dir, `demo-${n}.db`);
    const uploadDir = path.join(dir, `uploads-${n}`);
    const clean = () => { removeDb(file); fs.rmSync(uploadDir, { recursive: true, force: true }); };
    clean();
    let db;
    try {
      fs.mkdirSync(uploadDir, { recursive: true });
      db = openDb(file);
      seedDemo(db, PUBLIC_PROFILE);
      // Nobody can join: the only way in is the four buttons.
      setSetting(db, 'sign_in_policy', 'domain');
      return { db, file, uploadDir, app: createApp({ db, uploadDir, now }), clean };
    } catch (e) {
      try { db?.close(); } catch { /* already closed */ }
      clean(); // no half-made database or folder is left behind
      throw e;
    }
  };
  let current = build();
  log(`Public demo: made-up church "${PUBLIC_PROFILE.churchName}" ready in ${current.file}.`);

  // Start again from a fresh church. If making it fails, the running one stays and nothing partial
  // is left. The old database and uploads stay for a minute so requests already on their way
  // finish, then go. Everyone is signed out, and every change visitors made is gone.
  function reset() {
    const next = build();
    const old = current;
    current = next;
    fs.rmSync(old.uploadDir, { recursive: true, force: true }); // visitors' files go at once
    setTimeout(() => { try { old.db.close(); } catch { /* already closed */ } old.clean(); }, 60e3).unref();
    log('Public demo: reset to a fresh church.');
  }
  // Called every minute: resets once a day, in the 3 a.m. hour of the server's clock. A day counts as
  // done only once the reset worked, so a failed one is tried again a minute later.
  function nightly(at = now()) {
    const day = `${at.getFullYear()}-${at.getMonth()}-${at.getDate()}`;
    if (at.getHours() !== RESET_HOUR || day === lastResetDay) return false;
    reset();
    lastResetDay = day;
    return true;
  }
  const bytes = () => sizeOf(current.file) + sizeOf(`${current.file}-wal`) + sizeOf(`${current.file}-shm`) + sizeOf(current.uploadDir);
  // Visitors can add as much as they like to a free server: past the ceiling, start again early.
  function growth() {
    if (bytes() <= maxBytes) return false;
    reset();
    return true;
  }
  const tick = (at = now()) => nightly(at) || growth();
  return { handler: (req, res) => current.app(req, res), reset, nightly, growth, tick, bytes, get db() { return current.db; }, get uploadDir() { return current.uploadDir; }, get dir() { return dir; } };
}

// The real start-up: checks, no outgoing calls, the server, the nightly timer. Any problem stops
// the process with a message (Render shows it in the service's logs).
export function runPublicDemo({ createApp, port }) {
  if (!publicDemoOn()) throw new Error('runPublicDemo needs MB_PUBLIC_DEMO=1.');
  let demo;
  try { demo = createDemo({ createApp }); } catch (e) { console.error(e.message); process.exit(1); }
  // The same guard as offline mode: every call to a site other than this one is refused (push,
  // Drive, Stripe, YouTube, Mux, email). No background jobs are started.
  enableOffline();
  const server = http.createServer(demo.handler).listen(port, () => console.log(`Public demo on http://localhost:${server.address().port} (outgoing calls off, resets nightly at ${RESET_HOUR} a.m.)`));
  setInterval(() => { try { demo.tick(); } catch (e) { console.error('Demo reset failed:', e.message); } }, 60e3).unref();
  return { demo, server };
}
