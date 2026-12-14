// Release batches: events planned in private and released together (calendar plan, section 4a). Calendar editors who cover
// every campus make and change batches (name, time, planning group, the optional announcement); the planning group's teams
// see and edit the events inside until the release time; nobody else sees them. Seeing and editing the events themselves is
// decided by calendarAccess, not here.
import { Router } from 'express';
import { HttpError, audit, bad, notFound, int, str, oneOf } from '../http.js';
import { getSetting, setSetting, tx } from '../db.js';
import { validZone } from '../tz.js';
import { calendarAccess, isCalendarEditor } from '../calendar-access.js';
import { deleteEvent } from '../calendar-events.js';
import { releaseBatch, releaseInstant, utcStamp, preview, churchZone } from '../calendar-releases.js';

const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export default function calendarReleaseRoutes(db, { now = () => new Date() } = {}) {
  const r = Router();
  const signedIn = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Please sign in.' }));
  const noManage = () => new HttpError(403, 'Release batches are managed by calendar editors who cover every campus.');
  const manager = (req) => { if (!isCalendarEditor(req.user) || req.user.campusIds) throw noManage(); };
  const row = (id) => db.prepare('SELECT * FROM calendar_releases WHERE id = ?').get(id);

  const teamIds = (id) => db.prepare('SELECT team_id FROM calendar_release_teams WHERE release_id = ?').all(id).map((t) => t.team_id);
  // A batch as this person may see it: counts only for its planners (an editor outside the group can't see its events).
  function shape(rel, access) {
    const planner = access.planner(rel.id);
    const a = rel.announcement_id ? db.prepare('SELECT status FROM announcements WHERE id = ?').get(rel.announcement_id) : null;
    return {
      id: rel.id, name: rel.name, release_at: rel.release_at, released_at: rel.released_at, announce: Boolean(rel.announce), announce_title: rel.announce_title, announce_body: rel.announce_body,
      announcement_status: a?.status || '', team_ids: teamIds(rel.id), planner, can_manage: !access.user?.campusIds && access.editor,
      event_count: planner ? db.prepare('SELECT COUNT(*) n FROM events WHERE release_id = ? AND archived = 0').get(rel.id).n : null,
    };
  }

  r.get('/calendar/releases', signedIn, (req, res) => {
    const access = calendarAccess(db, req.user);
    const rows = db.prepare('SELECT * FROM calendar_releases ORDER BY released_at IS NOT NULL, release_at, id LIMIT 200').all();
    const mine = rows.filter((rel) => access.editor || access.planner(rel.id));
    res.json({
      releases: mine.map((rel) => shape(rel, access)), zone: churchZone(db),
      teams: access.editor ? db.prepare('SELECT id, name FROM teams WHERE archived = 0 ORDER BY name LIMIT 500').all() : [],
      defaults: { planning_team_ids: getSetting(db, 'calendar_planning_teams', []), can_announce: Boolean(req.user.announce) },
      can: { manage: access.editor && !req.user.campusIds },
    });
  });

  // What will become visible, and the events inside. Planners only; for anyone else the batch might as well not exist.
  r.get('/calendar/releases/:id', signedIn, (req, res) => {
    const access = calendarAccess(db, req.user);
    const rel = row(int(req.params.id));
    if (!rel || !access.planner(rel.id)) throw notFound('Release');
    // Only the events this person may see; a private one that isn't theirs shows as Busy, with no id and no details.
    const events = access.filterEvents(db.prepare('SELECT * FROM events WHERE release_id = ? AND archived = 0 ORDER BY starts_at LIMIT 500').all(rel.id))
      .map((e) => (access.presentation(e) === 'full' ? { id: e.id, title: e.title, starts_at: e.starts_at, status: e.status } : { id: null, title: 'Busy', starts_at: e.starts_at }));
    res.json({ ...shape(rel, access), preview: preview(db, rel.id), events });
  });

  function clean(b, old) {
    const c = {};
    c.name = str(b.name ?? old?.name, 60).replace(/[\r\n\t]+/g, ' ').trim();
    if (!c.name) throw bad('Give the release a name, like “2027 calendar”.');
    c.release_at = b.release_at ?? old?.release_at;
    if (!AT.test(String(c.release_at))) throw bad('Pick the date and time it goes out.');
    const at = releaseInstant(db, c.release_at);
    if (!Number.isFinite(at)) throw bad('Pick the date and time it goes out.');
    if ((b.release_at !== undefined && b.release_at !== old?.release_at) || !old) {
      if (at <= now().getTime()) throw bad('That time has already passed. Pick a later time, or use Release now.');
      if (at > now().getTime() + 5 * 366 * 864e5) throw bad('Pick a time within the next five years.');
    }
    c.announce = (b.announce ?? old?.announce) ? 1 : 0;
    c.announce_title = str(b.announce_title ?? old?.announce_title, 80) || `${c.name} is now available`;
    c.announce_body = str(b.announce_body ?? old?.announce_body, 400);
    return { ...c, at };
  }
  const teamsFrom = (b, old) => {
    const raw = b.team_ids !== undefined ? b.team_ids : old ? teamIds(old.id) : getSetting(db, 'calendar_planning_teams', []);
    const ids = [...new Set((Array.isArray(raw) ? raw : []).map(Number).filter(Number.isInteger))].slice(0, 50);
    for (const t of ids) if (!db.prepare('SELECT 1 FROM teams WHERE id = ?').get(t)) throw bad('One of those teams wasn’t found.');
    return ids;
  };

  // The one optional announcement: an ordinary scheduled announcement at the release time (needs the Announcements switch or an admin).
  function syncAnnouncement(req, rel, c) {
    const old = rel?.announcement_id ? db.prepare('SELECT * FROM announcements WHERE id = ?').get(rel.announcement_id) : null;
    if (!c.announce) {
      if (old?.status === 'scheduled') { db.prepare("UPDATE announcements SET status = 'canceled' WHERE id = ?").run(old.id); audit(db, req, 'calendar.release.announcement_cancelled', { id: old.id }); }
      return null;
    }
    if (!req.user.announce) throw new HttpError(403, 'Sending an announcement needs the Announcements permission.');
    if (old?.status === 'scheduled') {
      db.prepare('UPDATE announcements SET title = ?, body = ?, send_at = ? WHERE id = ?').run(c.announce_title, c.announce_body, utcStamp(c.at), old.id);
      return old.id;
    }
    const id = Number(db.prepare("INSERT INTO announcements (title, body, link, audience, send_at, created_by) VALUES (?, ?, '#/events', '{\"type\":\"everyone\",\"ids\":[]}', ?, ?)")
      .run(c.announce_title, c.announce_body, utcStamp(c.at), req.user.id).lastInsertRowid);
    audit(db, req, 'calendar.release.announcement_scheduled', { id });
    return id;
  }

  r.post('/calendar/releases', signedIn, (req, res) => {
    manager(req);
    const b = req.body || {};
    const c = clean(b, null);
    const teams = teamsFrom(b, null);
    const id = tx(db, () => {
      const made = Number(db.prepare('INSERT INTO calendar_releases (name, release_at, announce, announce_title, announce_body, created_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(c.name, c.release_at, c.announce, c.announce_title, c.announce_body, req.user.id, new Date(now()).toISOString()).lastInsertRowid);
      for (const t of teams) db.prepare('INSERT INTO calendar_release_teams (release_id, team_id) VALUES (?, ?)').run(made, t);
      const ann = syncAnnouncement(req, null, c);
      if (ann) db.prepare('UPDATE calendar_releases SET announcement_id = ? WHERE id = ?').run(ann, made);
      return made;
    });
    audit(db, req, 'calendar.release.create', { id, name: c.name, release_at: c.release_at, teams });
    res.status(201).json(shape(row(id), calendarAccess(db, req.user)));
  });

  // Change the name, the time, the planning group or the announcement while it hasn't gone out. Planners who aren't editors can't (R3).
  r.patch('/calendar/releases/:id', signedIn, (req, res) => {
    manager(req);
    const rel = row(int(req.params.id));
    if (!rel) throw notFound('Release');
    if (rel.released_at) throw bad('This one has already gone out.');
    const b = req.body || {};
    const c = clean(b, rel);
    const teams = b.team_ids !== undefined ? teamsFrom(b, rel) : null;
    // Choosing who plans a batch is for its planners (or an admin); an editor outside the group can't add their own team (M1).
    if (teams && !(req.user.role === 'admin' || calendarAccess(db, req.user).planner(rel.id))) {
      const now_ = teamIds(rel.id);
      if (teams.length !== now_.length || teams.some((t) => !now_.includes(t))) throw new HttpError(403, 'Only the planning group (or a church-wide admin) can change who plans this release.');
    }
    tx(db, () => {
      const ann = syncAnnouncement(req, rel, c);
      db.prepare('UPDATE calendar_releases SET name = ?, release_at = ?, announce = ?, announce_title = ?, announce_body = ?, announcement_id = ?, reminded_at = ?, updated_at = ? WHERE id = ?')
        .run(c.name, c.release_at, c.announce, c.announce_title, c.announce_body, ann ?? rel.announcement_id, c.release_at !== rel.release_at ? null : rel.reminded_at, new Date(now()).toISOString(), rel.id);
      if (teams) {
        db.prepare('DELETE FROM calendar_release_teams WHERE release_id = ?').run(rel.id);
        for (const t of teams) db.prepare('INSERT INTO calendar_release_teams (release_id, team_id) VALUES (?, ?)').run(rel.id, t);
      }
    });
    if (c.release_at !== rel.release_at) audit(db, req, 'calendar.release.date', { id: rel.id, from: rel.release_at, to: c.release_at });
    if (teams) audit(db, req, 'calendar.release.teams', { id: rel.id, teams });
    if (c.name !== rel.name || Boolean(c.announce) !== Boolean(rel.announce)) audit(db, req, 'calendar.release.update', { id: rel.id });
    res.json(shape(row(rel.id), calendarAccess(db, req.user)));
  });

  // Release now: everything in the batch becomes visible by the normal rules; the announcement (if ticked) goes out with it.
  r.post('/calendar/releases/:id/release', signedIn, (req, res) => {
    manager(req);
    const rel = row(int(req.params.id));
    if (!rel) throw notFound('Release');
    if (rel.released_at) throw bad('This one has already gone out.');
    const n = releaseBatch(db, rel, { now: now().getTime(), by: req.user.id, early: true });
    res.json({ ok: true, events: n, release: shape(row(rel.id), calendarAccess(db, req.user)) });
  });

  // Delete a batch. With events inside it must be said what happens to them (delete them, or move them to another batch
  // that hasn't gone out); they never become visible by accident. Only a planner may decide for events they can see.
  r.delete('/calendar/releases/:id', signedIn, (req, res) => {
    manager(req);
    const access = calendarAccess(db, req.user);
    const rel = row(int(req.params.id));
    if (!rel) throw notFound('Release');
    const b = req.body || {};
    const n = db.prepare('SELECT COUNT(*) n FROM events WHERE release_id = ?').get(rel.id).n;
    // A batch that has gone out holds live events. Deleting it only removes the batch; the events stay as they are (M2).
    if (rel.released_at) {
      tx(db, () => {
        db.prepare('UPDATE events SET release_id = NULL WHERE release_id = ?').run(rel.id);
        db.prepare('DELETE FROM calendar_releases WHERE id = ?').run(rel.id);
      });
      audit(db, req, 'calendar.release.delete', { id: rel.id, name: rel.name, events: n, what: 'kept' });
      return res.json({ ok: true });
    }
    if (n) {
      if (!access.planner(rel.id)) throw new HttpError(403, 'Only the planning group (or a church-wide admin) can decide what happens to the events inside.');
      const what = oneOf(b.events, ['delete', 'move'], '');
      if (!what) throw bad(`This release holds ${n} ${n === 1 ? 'event' : 'events'}. Say whether to delete them or move them to another release.`);
      if (what === 'move') {
        const to = row(int(b.move_to));
        if (!to || to.id === rel.id || to.released_at || !access.planner(to.id)) throw bad('Pick another release that hasn’t gone out yet.');
        db.prepare('UPDATE events SET release_id = ? WHERE release_id = ?').run(to.id, rel.id);
      }
    }
    tx(db, () => {
      if (n && b.events === 'delete') {
        // The normal delete path: an event with paid sign-ups is archived, not removed, and leaves the batch either way.
        for (const e of db.prepare('SELECT * FROM events WHERE release_id = ?').all(rel.id)) deleteEvent(db, e);
        db.prepare('UPDATE events SET release_id = NULL WHERE release_id = ?').run(rel.id);
      }
      if (rel.announcement_id) db.prepare("UPDATE announcements SET status = 'canceled' WHERE id = ? AND status = 'scheduled'").run(rel.announcement_id);
      db.prepare('DELETE FROM calendar_releases WHERE id = ?').run(rel.id);
    });
    audit(db, req, 'calendar.release.delete', { id: rel.id, name: rel.name, events: n, what: n ? b.events : 'none' });
    res.json({ ok: true });
  });

  // Defaults for new batches (the planning-group teams, the church's time zone). Editors who cover every campus.
  r.get('/calendar/admin/settings', signedIn, (req, res) => {
    manager(req);
    res.json({ planning_team_ids: getSetting(db, 'calendar_planning_teams', []), timezone: churchZone(db), suggest_roles: getSetting(db, 'calendar_suggest_roles', ['leader', 'staff']) });
  });
  r.put('/calendar/admin/settings', signedIn, (req, res) => {
    manager(req);
    const b = req.body || {};
    const changed = [];
    if (b.planning_team_ids !== undefined) {
      const ids = [...new Set((Array.isArray(b.planning_team_ids) ? b.planning_team_ids : []).map(Number).filter(Number.isInteger))].slice(0, 50);
      for (const t of ids) if (!db.prepare('SELECT 1 FROM teams WHERE id = ?').get(t)) throw bad('One of those teams wasn’t found.');
      setSetting(db, 'calendar_planning_teams', ids); changed.push('planning_team_ids');
    }
    if (b.timezone !== undefined) {
      if (!validZone(b.timezone)) throw bad('That isn’t a time zone name the Hub knows (like America/Chicago).');
      // A scheduled "now available" announcement keeps its old send time, so the zone can't move under a waiting batch (L2).
      if (b.timezone !== churchZone(db) && db.prepare('SELECT 1 FROM calendar_releases WHERE released_at IS NULL LIMIT 1').get()) throw bad('A release is still waiting to go out. Release or delete it first, then change the time zone.');
      setSetting(db, 'calendar_timezone', b.timezone); changed.push('timezone');
    }
    if (b.suggest_roles !== undefined) {
      const roles = (Array.isArray(b.suggest_roles) ? b.suggest_roles : []).filter((x) => ['volunteer', 'leader', 'staff'].includes(x));
      setSetting(db, 'calendar_suggest_roles', [...new Set(roles)]); changed.push('suggest_roles');
    }
    if (changed.length) audit(db, req, 'calendar.settings', changed.join(','));
    res.json({ ok: true });
  });

  return r;
}
