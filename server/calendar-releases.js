// Release batches (calendar plan, section 4a): events entered early, hidden from everyone but a planning group, then
// released together at a set time in the church's time zone. The hiding itself is done by calendarAccess (step 0) on every
// path; this file is what decides when a batch goes out, and what goes out with it.
import { getSetting, tx } from './db.js';
import { validZone, wallToMs } from './tz.js';
import { zoneFor, syncFlags } from './calendar-events.js';
import { notify } from './notify.js';
import { deliver } from './routes/announcements.js';

// The church's own time zone for release times: the setting, else the first campus's.
export function churchZone(db) {
  const z = getSetting(db, 'calendar_timezone', '');
  return validZone(z) ? z : zoneFor(db, null);
}

// "2027-12-15T10:00" in the church's zone as an instant.
export function releaseInstant(db, releaseAt) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(releaseAt));
  if (!m) return NaN;
  return wallToMs(+m[1], +m[2], +m[3], +m[4], +m[5], 0, churchZone(db));
}

export const utcStamp = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
const system = (db, userId, action, detail) => db.prepare('INSERT INTO audit_log (user_id, action, detail) VALUES (?, ?, ?)').run(userId ?? null, action, JSON.stringify(detail));

// Release one batch now: one transaction sets released_at, brings each event's legacy flags up to date and bumps its
// sequence; the optional announcement then goes out (it is the only notice: no per-event notices for a bulk release).
export function releaseBatch(db, rel, { now, by = null, early = false } = {}) {
  const at = new Date(now).toISOString();
  const count = tx(db, () => {
    const got = db.prepare('UPDATE calendar_releases SET released_at = ?, updated_at = ? WHERE id = ? AND released_at IS NULL').run(at, at, rel.id);
    if (!got.changes) return null;
    const events = db.prepare('SELECT id FROM events WHERE release_id = ?').all(rel.id);
    for (const e of events) {
      db.prepare("UPDATE events SET seq = seq + 1, updated_at = datetime('now') WHERE id = ?").run(e.id);
      syncFlags(db, e.id);
    }
    system(db, by, early ? 'calendar.release.release_now' : 'calendar.release.released', { id: rel.id, name: rel.name, events: events.length });
    return events.length;
  });
  if (count === null) return null;
  if (rel.announcement_id) {
    const a = db.prepare("SELECT * FROM announcements WHERE id = ? AND status = 'scheduled'").get(rel.announcement_id);
    if (a) {
      db.prepare('UPDATE announcements SET send_at = ? WHERE id = ?').run(utcStamp(now), a.id);
      try { deliver(db, { ...a, send_at: utcStamp(now) }); } catch (e) { console.error('Release announcement failed:', e.message); }
    }
  }
  return count;
}

// Every minute: release every batch whose time has come. `now` is the clock (tests pass a fixed one).
export function releaseDue(db, { now = () => new Date() } = {}) {
  const t = now().getTime();
  let n = 0;
  for (const rel of db.prepare('SELECT * FROM calendar_releases WHERE released_at IS NULL').all()) {
    const at = releaseInstant(db, rel.release_at);
    if (Number.isFinite(at) && at <= t && releaseBatch(db, rel, { now: t }) !== null) n++;
  }
  return n;
}

// The planning group's people: members of its teams, and whoever made the batch.
export function plannerUserIds(db, relId) {
  const rel = db.prepare('SELECT created_by FROM calendar_releases WHERE id = ?').get(relId);
  const ids = db.prepare(`SELECT DISTINCT u.id FROM users u JOIN team_members tm ON tm.person_id = u.person_id
    WHERE u.active = 1 AND tm.team_id IN (SELECT team_id FROM calendar_release_teams WHERE release_id = ?)`).all(relId).map((r) => r.id);
  if (rel?.created_by) ids.push(rel.created_by);
  return [...new Set(ids)];
}

// What would become visible: counts per calendar and per audience.
export function preview(db, relId) {
  const events = db.prepare('SELECT id, calendar_id, status, private FROM events WHERE release_id = ? AND archived = 0').all(relId);
  const cals = new Map(db.prepare('SELECT id, name, audience FROM calendars').all().map((c) => [c.id, c]));
  const byCal = new Map();
  const aud = { public: 0, members: 0, rules: 0, nobody: 0 };
  for (const e of events) {
    const ids = new Set([e.calendar_id, ...db.prepare('SELECT calendar_id FROM event_calendars WHERE event_id = ?').all(e.id).map((r) => r.calendar_id)].filter((x) => x != null));
    for (const id of ids) byCal.set(id, (byCal.get(id) || 0) + 1);
    const kinds = [...ids].map((id) => cals.get(id)?.audience).filter(Boolean);
    if (e.status !== 'live' && e.status !== 'cancelled') aud.nobody++;
    else if (kinds.includes('public')) aud.public++;
    else if (kinds.includes('members')) aud.members++;
    else if (kinds.length) aud.rules++;
    else aud.nobody++;
  }
  return { events: events.length, by_calendar: [...byCal].map(([id, count]) => ({ id, name: cals.get(id)?.name || '', audience: cals.get(id)?.audience || '', count })).sort((a, b) => b.count - a.count),
    by_audience: aud, drafts: events.filter((e) => e.status === 'draft').length, private: events.filter((e) => e.private).length };
}

// The day-before reminder, once per batch: to the planning group and whoever made it, with what will become visible.
export function remindDue(db, { now = () => new Date() } = {}) {
  const t = now().getTime();
  let n = 0;
  for (const rel of db.prepare('SELECT * FROM calendar_releases WHERE released_at IS NULL AND reminded_at IS NULL').all()) {
    const at = releaseInstant(db, rel.release_at);
    if (!Number.isFinite(at) || at <= t || at - t > 24 * 3600e3) continue;
    const p = preview(db, rel.id);
    notify(db, plannerUserIds(db, rel.id), {
      kind: 'calendar', title: `“${rel.name}” goes live within a day`,
      body: `${p.events} ${p.events === 1 ? 'event' : 'events'} become visible: ${p.by_audience.public} to everyone, ${p.by_audience.members} to signed-in people, ${p.by_audience.rules} to chosen teams. Open Calendar → Releases to check.`,
      url: '/#/calendar/releases', push_title: 'A calendar release is coming', push_body: 'Open the Hub to check what becomes visible.',
    });
    db.prepare('UPDATE calendar_releases SET reminded_at = ? WHERE id = ?').run(new Date(t).toISOString(), rel.id);
    n++;
  }
  return n;
}
