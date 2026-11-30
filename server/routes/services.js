// Services, their order of service (plan items), the song library and volunteer scheduling.
import { Router } from 'express';
import { requireRole, canCampus, campusFilter, rank } from '../auth.js';
import { updateFields, tx, getSetting } from '../db.js';
import { bad, notFound, forbidden, int, str, oneOf, isDate, isDateTime, lengthMin, audit, localNow, campusNow, HttpError } from '../http.js';
import { ensureServices } from './series.js';
import { applyTemplate } from './templates.js';
import { filesForSongs } from './songfiles.js';
import { campusEligibility } from '../eligibility.js';
import { outsideRule, outsideNote, teamDay } from '../serving-rules.js';
import { ruleView, typeOptions } from './serving-rules.js';
import { ledTeamIds, seesTeamDetail, ledPositionsClause } from '../team-scope.js';
import { notifyScheduled, notifyResponse, remindPending, notifyUnscheduled, assignmentRow, unreachableReasons } from '../notify.js';

export default function serviceRoutes(db, { now = () => new Date() } = {}) {
  const r = Router();
  const getService = (id) => db.prepare('SELECT * FROM services WHERE id = ?').get(id);

  function service(req, id) {
    const s = getService(id);
    if (!s) throw notFound('Service');
    if (!canCampus(req.user, s.campus_id)) throw forbidden();
    return s;
  }

  const isStaff = (req) => rank(req.user.role) >= rank('staff');
  const leadsTeam = (req, teamId) => Boolean(req.user.personId
    && db.prepare('SELECT 1 FROM team_members WHERE team_id = ? AND person_id = ? AND is_leader = 1').get(teamId, req.user.personId));

  // Who may edit plans and schedules is set in Settings; a locked service is admins-only.
  const isAdmin = (req) => rank(req.user.role) >= rank('admin');
  function canEditPlan(req, s) {
    if (!canCampus(req.user, s.campus_id)) return false;
    if (s.locked) return isAdmin(req);
    return rank(req.user.role) >= rank(getSetting(db, 'plan_edit_role', 'leader'));
  }
  function canSchedule(req, s, teamId) {
    if (!canCampus(req.user, s.campus_id)) return false;
    if (s.locked) return isAdmin(req);
    const who = getSetting(db, 'schedule_role', 'team_leaders');
    if (who === 'admin') return isAdmin(req);
    if (isStaff(req)) return true;
    return who === 'team_leaders' && leadsTeam(req, teamId);
  }

  function requireEditPlan(req, s) {
    if (!canEditPlan(req, s)) throw s.locked ? bad('This service is locked. An admin can unlock it.') : forbidden();
  }

  function requireSchedule(req, s, positionId) {
    const pos = db.prepare('SELECT team_id FROM positions WHERE id = ?').get(positionId);
    if (!canSchedule(req, s, pos?.team_id)) throw s.locked ? bad('This service is locked. An admin can unlock it.') : forbidden();
  }

  // ---------------------------------------------------------------- services
  r.get('/services', requireRole('volunteer'), (req, res) => {
    const from = isDate(req.query.from) ? req.query.from : new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    const to = isDate(req.query.to) ? req.query.to : new Date(Date.now() + 56 * 864e5).toISOString().slice(0, 10);
    ensureServices(db, to);
    const cf = campusFilter(req.user, 's.campus_id');
    const args = [from, `${to}T23:59`, ...cf.args];
    let extra = '';
    if (req.query.campus_id) { extra = ' AND s.campus_id = ?'; args.push(int(req.query.campus_id)); }
    // Volunteers see the services they serve at, or (?all=1, the app's All services) every one.
    if (rank(req.user.role) < rank('leader') && req.query.all !== '1') {
      extra += ' AND s.id IN (SELECT service_id FROM assignments WHERE person_id = ? AND sent_at IS NOT NULL)';
      args.push(req.user.personId ?? -1);
    }
    // A leader who isn't staff counts only the positions of teams they lead.
    const lim = rank(req.user.role) >= rank('leader') && !isStaff(req);
    const lpn = lim ? ledPositionsClause(req.user, 'n.position_id') : { sql: '1 = 1', args: [] };
    const lpa = lim ? ledPositionsClause(req.user, 'a.position_id') : { sql: '1 = 1', args: [] };
    const rows = db.prepare(`SELECT s.*, st.name type_name, c.name campus_name, c.short_name campus_short, c.color campus_color,
        (SELECT a.status FROM assignments a WHERE a.service_id = s.id AND a.person_id = ? AND a.sent_at IS NOT NULL ORDER BY a.status = 'declined' LIMIT 1) my_status,
        (SELECT COALESCE(SUM(count), 0) FROM service_needs n WHERE n.service_id = s.id AND ${lpn.sql}) needed, st.every_weeks,
        (SELECT COUNT(*) FROM plan_items i WHERE i.service_id = s.id AND i.placeholder = 1) to_fill,
        (SELECT COUNT(*) FROM assignments a WHERE a.service_id = s.id AND a.status != 'declined' AND ${lpa.sql}) filled,
        (SELECT COUNT(*) FROM assignments a WHERE a.service_id = s.id AND a.status = 'accepted' AND ${lpa.sql}) accepted,
        (SELECT COUNT(*) FROM assignments a WHERE a.service_id = s.id AND a.status = 'declined' AND ${lpa.sql}) declined
      FROM services s JOIN campuses c ON c.id = s.campus_id LEFT JOIN service_types st ON st.id = s.service_type_id
      WHERE s.starts_at >= ? AND s.starts_at <= ? AND ${cf.sql}${extra} ORDER BY s.starts_at, c.sort`).all(req.user.personId ?? -1, ...lpn.args, ...lpa.args, ...lpa.args, ...lpa.args, ...args);
    res.json(rows);
  });

  // A one-off service or event. Repeating services are created through /series.
  r.post('/services', requireRole('staff'), (req, res) => {
    const b = req.body || {};
    const campusId = int(b.campus_id);
    if (!campusId || !db.prepare('SELECT 1 FROM campuses WHERE id = ?').get(campusId)) throw bad('Pick a campus.');
    if (!canCampus(req.user, campusId)) throw forbidden();
    if (!isDateTime(b.starts_at)) throw bad('Pick a date and time.');
    const id = tx(db, () => {
      const info = db.prepare('INSERT INTO services (campus_id, title, series, starts_at, duration_min, notes) VALUES (?, ?, ?, ?, ?, ?)')
        .run(campusId, str(b.title, 200), str(b.series, 200), b.starts_at, lengthMin(b.duration_min, 75), str(b.notes));
      saveNeeds(info.lastInsertRowid, b.needs);
      const tpl = int(b.template_id);
      if (tpl && db.prepare('SELECT 1 FROM service_templates WHERE id = ?').get(tpl)) {
        applyTemplate(db, tpl, info.lastInsertRowid, { needs: !(Array.isArray(b.needs) && b.needs.length) });
      }
      return info.lastInsertRowid;
    });
    res.status(201).json(getService(id));
  });

  function saveNeeds(serviceId, needs) {
    if (!Array.isArray(needs)) return;
    db.prepare('DELETE FROM service_needs WHERE service_id = ?').run(serviceId);
    const ins = db.prepare('INSERT INTO service_needs (service_id, position_id, count) VALUES (?, ?, ?)');
    for (const n of needs) {
      const count = Math.min(int(n.count) ?? 1, 50);
      if (count > 0) ins.run(serviceId, int(n.position_id, 'Position'), count);
    }
  }

  // Positions needed for just this service.
  r.put('/services/:id/needs', requireRole('staff'), (req, res) => {
    const s = service(req, req.params.id);
    tx(db, () => saveNeeds(s.id, req.body?.needs || []));
    res.json({ ok: true });
  });

  r.get('/services/:id', requireRole('volunteer'), (req, res) => {
    const s = service(req, req.params.id);
    const campus = db.prepare('SELECT * FROM campuses WHERE id = ?').get(s.campus_id);
    const type = s.service_type_id ? db.prepare('SELECT * FROM service_types WHERE id = ?').get(s.service_type_id) : null;
    let assignments = db.prepare(`SELECT a.*, p.first_name, p.last_name, p.nickname, p.photo, p.phone, p.email
      FROM assignments a JOIN people p ON p.id = a.person_id WHERE a.service_id = ? ORDER BY a.created_at`).all(s.id);
    // Anyone signed in can look at any service's plan and who's serving, but volunteers only
    // see requests that were sent, without contact details or reasons for declining.
    const volunteer = rank(req.user.role) < rank('leader');
    const asVolunteer = (a) => ({ id: a.id, position_id: a.position_id, person_id: a.person_id, status: a.status, sent_at: a.sent_at, first_name: a.first_name, last_name: a.last_name, nickname: a.nickname, photo: a.photo });
    // A leader who isn't staff sees full detail only for teams they lead; other teams get the
    // volunteer view (asked or accepted, names and photo), and the position's needed count is hidden.
    const led = volunteer ? null : ledTeamIds(db, req.user);
    const teamOf = new Map(db.prepare('SELECT id, team_id FROM positions').all().map((p) => [p.id, p.team_id]));
    const detailFor = (positionId) => led === null || led.has(teamOf.get(positionId));
    if (volunteer) {
      assignments = assignments.filter((a) => a.sent_at && a.status !== 'declined').map(asVolunteer);
    } else if (led) {
      assignments = assignments.filter((a) => detailFor(a.position_id) || (a.sent_at && a.status !== 'declined'))
        .map((a) => (detailFor(a.position_id) ? a : asVolunteer(a)));
    }
    const needs = db.prepare('SELECT position_id, count FROM service_needs WHERE service_id = ?').all(s.id);
    // Every position of every team at this campus (or church-wide), plus anything someone was
    // scheduled into from elsewhere. Positions this service doesn't need show with needed = 0.
    const posIds = new Set(assignments.map((a) => a.position_id));
    const positions = db.prepare(`SELECT ps.id, ps.name, ps.team_id, t.name team_name, t.color team_color FROM positions ps JOIN teams t ON t.id = ps.team_id
        WHERE (t.archived = 0 AND (t.campus_id IS NULL OR t.campus_id = ?)) OR ps.id IN (${[...posIds, -1].map(() => '?').join(',')})
        ORDER BY t.name COLLATE NOCASE, ps.sort`).all(s.campus_id, ...posIds, -1);
    res.json({
      ...s,
      campus,
      type,
      can_edit_plan: canEditPlan(req, s),
      can_lock: isStaff(req) && canCampus(req.user, s.campus_id),
      items: planItems(s.id),
      positions: positions.map((p) => ({
        ...p,
        needed: detailFor(p.id) ? needs.find((n) => n.position_id === p.id)?.count ?? 0 : 0,
        can_schedule: canSchedule(req, s, p.team_id),
        ...(volunteer ? {} : { detail: detailFor(p.id) }),
        assignments: assignments.filter((a) => a.position_id === p.id),
      })).filter((p) => (!volunteer && detailFor(p.id)) || p.assignments.length),
      headcounts: db.prepare('SELECT area, count FROM headcounts WHERE service_id = ?').all(s.id),
    });
  });

  r.patch('/services/:id', requireRole('staff'), (req, res) => {
    const s = service(req, req.params.id);
    const b = { ...req.body };
    const onlyLock = Object.keys(b).every((k) => k === 'locked');
    if (s.locked && !onlyLock && !isAdmin(req)) throw bad('This service is locked. Unlock it first.');
    if (b.locked !== undefined) {
      b.locked = b.locked ? 1 : 0;
      audit(db, req, b.locked ? 'service.lock' : 'service.unlock', String(s.id));
    }
    if (b.starts_at !== undefined && !isDateTime(b.starts_at)) throw bad('Pick a date and time.');
    for (const k of ['title', 'series', 'notes']) if (b[k] !== undefined) b[k] = str(b[k]);
    if (b.duration_min !== undefined) b.duration_min = lengthMin(b.duration_min, s.duration_min);
    tx(db, () => {
      // Moving one service of a series to another day: skip its old day so it isn't recreated.
      if (s.service_type_id && b.starts_at && b.starts_at.slice(0, 10) !== s.starts_at.slice(0, 10)) {
        db.prepare('INSERT OR IGNORE INTO service_skips (service_type_id, day) VALUES (?, ?)').run(s.service_type_id, s.starts_at.slice(0, 10));
      }
      updateFields(db, 'services', s.id, b, ['title', 'series', 'notes', 'starts_at', 'duration_min', 'locked']);
    });
    res.json(getService(s.id));
  });

  r.delete('/services/:id', requireRole('staff'), (req, res) => {
    const s = service(req, req.params.id);
    // A service that has started (on its campus's clock) is history: its attendance and serving record stay.
    if (s.starts_at < campusNow(db, s.campus_id, now()).stamp) throw new HttpError(409, 'This service has already happened, so it can’t be deleted. Its attendance and history are kept.');
    tx(db, () => {
      // Remember the skipped date so the series doesn't create this service again.
      if (s.service_type_id) db.prepare('INSERT OR IGNORE INTO service_skips (service_type_id, day) VALUES (?, ?)').run(s.service_type_id, s.starts_at.slice(0, 10));
      db.prepare('DELETE FROM services WHERE id = ?').run(s.id);
    });
    audit(db, req, 'service.delete', `${s.id} ${s.starts_at}`);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- plan items
  function planItems(serviceId) {
    const items = db.prepare(`SELECT i.*, so.title song_title, so.author song_author, so.ccli, p.first_name, p.last_name, p.nickname
      FROM plan_items i LEFT JOIN songs so ON so.id = i.song_id LEFT JOIN people p ON p.id = i.person_id
      WHERE i.service_id = ? ORDER BY i.sort, i.id`).all(serviceId);
    // Each song's charts, lyrics and audio, so the plan can open them.
    const files = filesForSongs(db, items.map((i) => i.song_id));
    return items.map((i) => (i.song_id ? { ...i, files: files.get(i.song_id) || [] } : i));
  }

  // Only one row can mark where the service starts.
  function onlyStart(serviceId, itemId) {
    db.prepare('UPDATE plan_items SET is_start = 0 WHERE service_id = ? AND id != ?').run(serviceId, itemId);
  }

  function itemFields(b) {
    const out = {};
    if (b.kind !== undefined) out.kind = oneOf(b.kind, ['header', 'song', 'item'], 'item');
    for (const k of ['title', 'song_key', 'notes', 'info']) if (b[k] !== undefined) out[k] = str(b[k]);
    if (b.category !== undefined) out.category = str(b.category, 40);
    if (b.is_start !== undefined) out.is_start = b.is_start ? 1 : 0;
    if (b.song_id !== undefined) out.song_id = int(b.song_id);
    if (b.person_id !== undefined) out.person_id = int(b.person_id);
    if (out.song_id && !db.prepare('SELECT 1 FROM songs WHERE id = ?').get(out.song_id)) throw bad('That song wasn’t found. Please pick one from the list.');
    if (out.person_id && !db.prepare('SELECT 1 FROM people WHERE id = ?').get(out.person_id)) throw bad('That person wasn’t found. Please pick one from the list.');
    // 0 means "no length" (the screen sends it for a blank box); less than that is a mistake.
    if (b.length_sec !== undefined) {
      out.length_sec = int(b.length_sec) ?? 0;
      if (out.length_sec < 0) throw bad('Length can’t be less than 0.');
    }
    return out;
  }

  r.post('/services/:id/items', requireRole('leader'), (req, res) => {
    const s = service(req, req.params.id);
    requireEditPlan(req, s);
    const f = itemFields(req.body || {});
    if (f.song_id && !f.title) f.title = db.prepare('SELECT title FROM songs WHERE id = ?').get(f.song_id)?.title ?? '';
    if (f.song_id && !f.song_key) f.song_key = db.prepare('SELECT default_key FROM songs WHERE id = ?').get(f.song_id)?.default_key ?? '';
    f.sort = (db.prepare('SELECT COALESCE(MAX(sort), -1) m FROM plan_items WHERE service_id = ?').get(s.id).m) + 1;
    const keys = Object.keys(f);
    const id = db.prepare(`INSERT INTO plan_items (service_id, ${keys.join(', ')}) VALUES (?, ${keys.map(() => '?').join(', ')})`).run(s.id, ...Object.values(f)).lastInsertRowid;
    if (f.is_start) onlyStart(s.id, id);
    res.status(201).json(planItems(s.id));
  });

  r.patch('/items/:id', requireRole('leader'), (req, res) => {
    const item = db.prepare('SELECT * FROM plan_items WHERE id = ?').get(req.params.id);
    if (!item) throw notFound('Item');
    requireEditPlan(req, service(req, item.service_id));
    const f = itemFields(req.body || {});
    // Filling in a "fill in" slot (picking the song, naming the speaker…) clears its flag.
    if (f.placeholder === undefined && ['song_id', 'title', 'info', 'notes', 'person_id'].some((k) => f[k] !== undefined && f[k] !== item[k])) f.placeholder = 0;
    updateFields(db, 'plan_items', item.id, f, Object.keys(f));
    if (f.is_start) onlyStart(item.service_id, item.id);
    res.json(planItems(item.service_id));
  });

  r.delete('/items/:id', requireRole('leader'), (req, res) => {
    const item = db.prepare('SELECT * FROM plan_items WHERE id = ?').get(req.params.id);
    if (!item) throw notFound('Item');
    requireEditPlan(req, service(req, item.service_id));
    db.prepare('DELETE FROM plan_items WHERE id = ?').run(item.id);
    res.json(planItems(item.service_id));
  });

  r.put('/services/:id/items/order', requireRole('leader'), (req, res) => {
    const s = service(req, req.params.id);
    requireEditPlan(req, s);
    const upd = db.prepare('UPDATE plan_items SET sort = ? WHERE id = ? AND service_id = ?');
    tx(db, () => (req.body?.ids || []).forEach((id, i) => upd.run(i, int(id), s.id)));
    res.json(planItems(s.id));
  });

  // Body: { template_id, replace, needs } – needs (the template's positions) is staff-only.
  r.post('/services/:id/apply-template', requireRole('leader'), (req, res) => {
    const s = service(req, req.params.id);
    requireEditPlan(req, s);
    const t = db.prepare('SELECT * FROM service_templates WHERE id = ?').get(int(req.body?.template_id, 'Template'));
    if (!t || !canCampus(req.user, t.campus_id)) throw notFound('Template');
    tx(db, () => applyTemplate(db, t.id, s.id, { replace: Boolean(req.body?.replace), needs: Boolean(req.body?.needs) && isStaff(req) }));
    res.json(planItems(s.id));
  });

  // Copies another service's order of service (e.g. 9:00 → 11:00, or last week's as a template).
  r.post('/services/:id/copy-plan', requireRole('leader'), (req, res) => {
    const s = service(req, req.params.id);
    requireEditPlan(req, s);
    const from = service(req, int(req.body?.from_service_id, 'Service'));
    tx(db, () => {
      if (req.body?.replace) db.prepare('DELETE FROM plan_items WHERE service_id = ?').run(s.id);
      const base = db.prepare('SELECT COALESCE(MAX(sort), -1) m FROM plan_items WHERE service_id = ?').get(s.id).m + 1;
      // The copied plan's "service starts here" row wins over this one's.
      if (!req.body?.replace) db.prepare('UPDATE plan_items SET is_start = 0 WHERE service_id = ?').run(s.id);
      db.prepare(`INSERT INTO plan_items (service_id, sort, kind, title, song_id, song_key, length_sec, person_id, notes, category, info, is_start, placeholder)
        SELECT ?, sort + ?, kind, title, song_id, song_key, length_sec, person_id, notes, category, info, is_start, placeholder FROM plan_items WHERE service_id = ? ORDER BY sort`).run(s.id, base, from.id);
    });
    res.json(planItems(s.id));
  });

  // ---------------------------------------------------------------- songs
  r.get('/songs', requireRole('volunteer'), (req, res) => {
    const q = `%${str(req.query.q, 100).toLowerCase()}%`;
    res.json(db.prepare(`SELECT so.*, (SELECT COUNT(*) FROM song_files f WHERE f.song_id = so.id) file_count, (SELECT MAX(s.starts_at) FROM plan_items i JOIN services s ON s.id = i.service_id WHERE i.song_id = so.id AND s.starts_at <= datetime('now')) last_used,
        (SELECT COUNT(*) FROM plan_items i JOIN services s ON s.id = i.service_id WHERE i.song_id = so.id AND s.starts_at >= date('now', '-1 year')) uses_year
      FROM songs so WHERE so.archived = 0 AND (lower(so.title) LIKE ? OR lower(so.author) LIKE ?) ORDER BY so.title COLLATE NOCASE`).all(q, q));
  });

  const songFields = (b) => {
    const out = {};
    for (const k of ['title', 'author', 'ccli', 'default_key', 'notes']) if (b[k] !== undefined) out[k] = str(b[k], 500);
    if (b.bpm !== undefined) out.bpm = int(b.bpm, 'BPM');
    if (b.archived !== undefined) out.archived = b.archived ? 1 : 0;
    return out;
  };

  r.post('/songs', requireRole('leader'), (req, res) => {
    const f = songFields(req.body || {});
    if (!f.title) throw bad('Song title is required.');
    const keys = Object.keys(f);
    const info = db.prepare(`INSERT INTO songs (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...Object.values(f));
    res.status(201).json(db.prepare('SELECT * FROM songs WHERE id = ?').get(info.lastInsertRowid));
  });

  r.patch('/songs/:id', requireRole('leader'), (req, res) => {
    const f = songFields(req.body || {});
    if (f.title === '') throw bad('Song title is required.');
    updateFields(db, 'songs', int(req.params.id), f, Object.keys(f));
    res.json(db.prepare('SELECT * FROM songs WHERE id = ?').get(req.params.id));
  });

  // ---------------------------------------------------------------- scheduling
  // Why someone can't (or shouldn't) serve at this service. Conflicts are checked across all campuses.
  function conflictsFor(personId, s, positionId) {
    const out = [];
    const day = s.starts_at.slice(0, 10);
    const bo = db.prepare('SELECT reason FROM blockouts WHERE person_id = ? AND start_date <= ? AND end_date >= ?').get(personId, day, day);
    if (bo) out.push({ level: 'block', text: `Away${bo.reason ? `: ${bo.reason}` : ''}` });
    const end = addMinutes(s.starts_at, s.duration_min);
    const overlap = db.prepare(`SELECT s.starts_at, s.duration_min dur, c.short_name, c.name, ps.name position FROM assignments a
      JOIN services s ON s.id = a.service_id JOIN campuses c ON c.id = s.campus_id JOIN positions ps ON ps.id = a.position_id
      WHERE a.person_id = ? AND a.status != 'declined' AND s.id != ? AND s.starts_at < ? AND s.starts_at > ?`)
      .all(personId, s.id, end, addMinutes(s.starts_at, -24 * 60))
      .find((o) => addMinutes(o.starts_at, o.dur) > s.starts_at);
    if (overlap) out.push({ level: 'block', text: `Already serving ${overlap.position} at ${overlap.short_name || overlap.name} ${overlap.starts_at.slice(11)}` });
    const same = db.prepare(`SELECT ps.name FROM assignments a JOIN positions ps ON ps.id = a.position_id
      WHERE a.person_id = ? AND a.service_id = ? AND a.position_id != ? AND a.status != 'declined'`).get(personId, s.id, positionId ?? -1);
    if (same) out.push({ level: 'warn', text: `Also on ${same.name} this service` });
    const declined = db.prepare("SELECT 1 FROM assignments WHERE person_id = ? AND service_id = ? AND status = 'declined'").get(personId, s.id);
    if (declined) out.push({ level: 'warn', text: 'Declined this service' });
    // Their serving rule for this position's team ("3rd Sundays only"). A preference, so it can be overridden.
    const teamId = positionId != null ? db.prepare('SELECT team_id FROM positions WHERE id = ?').get(positionId)?.team_id : null;
    const outside = teamId != null ? outsideRule(db, personId, teamId, s) : null;
    if (outside) {
      const who = db.prepare('SELECT first_name, nickname FROM people WHERE id = ?').get(personId);
      const team = db.prepare('SELECT name FROM teams WHERE id = ?').get(teamId);
      out.push({ level: 'rule', text: `Outside ${who?.nickname || who?.first_name || 'their'}’s ${team?.name || 'team'} rule: ${outside}`, rule: outside });
    }
    return out;
  }

  // People who could fill a position, best choices first. recent_count = days they serve in the
  // four weeks either side, so the load is shared fairly.
  r.get('/services/:id/candidates', requireRole('leader'), (req, res) => {
    const s = service(req, req.params.id);
    const positionId = int(req.query.position_id, 'Position');
    const pos = db.prepare('SELECT * FROM positions WHERE id = ?').get(positionId);
    if (!pos) throw notFound('Position');
    // Candidates come with a team's roster and conflicts: only for teams you lead or may schedule.
    if (!seesTeamDetail(db, req.user, pos.team_id) && !canSchedule(req, s, pos.team_id)) throw forbidden();
    res.json(candidates(s, pos));
  });

  // eligible = may serve at this service's campus; eligibility_reason is the short why-not (or
  // 'Campus not set' for someone with no home campus and no list, who counts as eligible anywhere).
  function eligibility(personId, s) {
    const e = campusEligibility(db, personId, s.campus_id);
    return { eligible: e.eligible, eligibility_reason: e.reason };
  }

  function candidates(s, pos) {
    const rows = db.prepare(`SELECT DISTINCT p.id, p.first_name, p.last_name, p.nickname, p.photo, p.campus_id,
        MAX(tm.position_id = ?) plays_position,
        (SELECT MAX(s2.starts_at) FROM assignments a JOIN services s2 ON s2.id = a.service_id WHERE a.person_id = p.id AND a.status != 'declined' AND s2.starts_at < ?) last_served,
        (SELECT COUNT(DISTINCT substr(s2.starts_at, 1, 10)) FROM assignments a JOIN services s2 ON s2.id = a.service_id
          WHERE a.person_id = p.id AND a.status != 'declined' AND s2.id != ? AND s2.starts_at >= date(?, '-28 days') AND s2.starts_at < date(?, '+28 days')) recent_count,
        (SELECT COUNT(*) FROM assignments a JOIN services s2 ON s2.id = a.service_id
          WHERE a.person_id = p.id AND a.status != 'declined' AND a.position_id = ? AND s2.id != ?
            AND s2.starts_at >= date(?, '-8 days') AND s2.starts_at < date(?, '+9 days')) nearby
      FROM team_members tm JOIN people p ON p.id = tm.person_id
      WHERE tm.team_id = ? AND p.archived = 0 GROUP BY p.id`).all(pos.id, s.starts_at, s.id, s.starts_at, s.starts_at, pos.id, s.id, s.starts_at, s.starts_at, pos.team_id);
    return rows
      .map((p) => {
        const conflicts = conflictsFor(p.id, s, pos.id);
        const ruleHit = conflicts.find((c) => c.level === 'rule');
        return { ...p, plays_position: Boolean(p.plays_position), conflicts, outside_rule: Boolean(ruleHit), rule_summary: ruleHit?.rule ?? null, ...eligibility(p.id, s) };
      })
      .sort((a, b) => (a.eligible === b.eligible ? 0 : a.eligible ? -1 : 1)
        || (a.conflicts.some((c) => c.level === 'block') - b.conflicts.some((c) => c.level === 'block'))
        // People outside their serving rule come after everyone inside it (but before anyone who is away or double-booked).
        || (a.outside_rule - b.outside_rule)
        || (b.plays_position - a.plays_position)
        // Doing the same job the week before or after counts extra, so people get weeks off.
        || ((a.recent_count + 2 * a.nearby) - (b.recent_count + 2 * b.nearby))
        || String(a.last_served || '').localeCompare(String(b.last_served || '')));
  }

  r.post('/services/:id/assignments', requireRole('leader'), (req, res) => {
    const s = service(req, req.params.id);
    const positionId = int(req.body?.position_id, 'Position');
    const personId = int(req.body?.person_id, 'Person');
    requireSchedule(req, s, positionId);
    if (!db.prepare('SELECT 1 FROM people WHERE id = ? AND archived = 0').get(personId)) throw notFound('Person');
    // Enforced here, not just in the screen: someone who doesn't serve at this campus needs an explicit override.
    const elig = eligibility(personId, s);
    // The override is for staff and up, or someone with no campus limit; a campus-limited leader can't use it.
    const mayOverride = rank(req.user.role) >= rank('staff') || !req.user.campusIds;
    if (!elig.eligible && !(req.body?.allow_other_campus && mayOverride)) {
      // Staff who can manage this person (their campus is in reach) may fix the list in one tap.
      const person = db.prepare('SELECT campus_id FROM people WHERE id = ?').get(personId);
      const camp = db.prepare('SELECT name, short_name FROM campuses WHERE id = ?').get(s.campus_id);
      return res.status(409).json({ error: elig.eligibility_reason, other_campus: true, campus_id: s.campus_id, campus_name: camp ? (camp.short_name || camp.name) : '',
        can_add_campus: isStaff(req) && canCampus(req.user, person.campus_id) && canCampus(req.user, s.campus_id) });
    }
    const conflicts = conflictsFor(personId, s, positionId);
    if (conflicts.some((c) => c.level === 'block') && !req.body?.force) {
      return res.status(409).json({ error: conflicts.filter((c) => c.level === 'block').map((c) => c.text).join('; '), conflicts });
    }
    // Outside their serving rule: the leader must confirm. The spot keeps the "Outside rule" tag, and the request says so.
    const ruleHit = conflicts.find((c) => c.level === 'rule');
    if (ruleHit && !req.body?.allow_outside_rule) {
      return res.status(409).json({ error: ruleHit.text, outside_rule: true, rule: ruleHit.rule, conflicts });
    }
    // A new (or re-asked) spot is a draft until the scheduler sends requests.
    // Someone already confirmed in person ("accepted") doesn't need a request.
    const accepted = req.body?.status === 'accepted';
    db.prepare(`INSERT INTO assignments (service_id, position_id, person_id, status, sent_at, outside_rule) VALUES (?, ?, ?, ?, ${accepted ? "datetime('now')" : 'NULL'}, ?)
      ON CONFLICT(service_id, position_id, person_id) DO UPDATE SET status = excluded.status, outside_rule = excluded.outside_rule, responded_at = NULL, decline_reason = '', reminded_at = NULL,
        sent_at = CASE WHEN excluded.sent_at IS NOT NULL THEN excluded.sent_at WHEN assignments.status = 'declined' THEN NULL ELSE assignments.sent_at END
      WHERE NOT (assignments.status = 'accepted' AND excluded.status = 'pending')`) // adding someone who already said yes changes nothing
      .run(s.id, positionId, personId, accepted ? 'accepted' : 'pending', ruleHit ? 1 : 0);
    const a = db.prepare('SELECT id FROM assignments WHERE service_id = ? AND position_id = ? AND person_id = ?').get(s.id, positionId, personId);
    res.status(201).json({ ok: true, id: a.id, conflicts });
  });

  // Fills open spots with the best available people (no blockouts, double-booking or other-campus people),
  // optionally only one team's positions.
  // `open` (optional) counts spots still empty afterwards, so the screen can say "all filled" vs "no one free".
  function autofill(req, s, teamId = null, open = { n: 0 }) {
    const needs = db.prepare(`SELECT n.position_id, n.count FROM service_needs n JOIN positions ps ON ps.id = n.position_id
      WHERE n.service_id = ? AND (? IS NULL OR ps.team_id = ?)`).all(s.id, teamId, teamId);
    const added = [];
    for (const n of needs) {
      try { requireSchedule(req, s, n.position_id); } catch { continue; }
      const pos = db.prepare('SELECT * FROM positions WHERE id = ?').get(n.position_id);
      let filled = db.prepare("SELECT COUNT(*) n FROM assignments WHERE service_id = ? AND position_id = ? AND status != 'declined'").get(s.id, pos.id).n;
      for (const c of candidates(s, pos)) {
        if (filled >= n.count) break;
        if (!c.plays_position || c.conflicts.length || !c.eligible) continue;
        const info = db.prepare("INSERT OR IGNORE INTO assignments (service_id, position_id, person_id) VALUES (?, ?, ?)").run(s.id, pos.id, c.id);
        if (!info.changes) continue;
        added.push({ id: Number(info.lastInsertRowid), service_id: s.id, position: pos.name, person: `${c.nickname || c.first_name} ${c.last_name}` });
        filled++;
      }
      open.n += Math.max(0, n.count - filled);
    }
    return added;
  }

  function fillTeam(req) {
    const teamId = int(req.body?.team_id);
    if (!teamId) throw bad('Choose one team to fill.');
    if (!db.prepare('SELECT 1 FROM teams WHERE id = ?').get(teamId)) throw notFound('Team');
    return teamId;
  }

  r.post('/services/:id/autofill', requireRole('leader'), (req, res) => {
    const s = service(req, req.params.id);
    // One team at a time, so nobody can fill every team in one tap.
    const teamId = fillTeam(req);
    if (!canSchedule(req, s, teamId)) throw s.locked ? bad('This service is locked. An admin can unlock it.') : forbidden();
    const open = { n: 0 };
    res.json({ added: tx(db, () => autofill(req, s, teamId, open)), open: open.n });
  });

  // ---------------------------------------------------------------- month schedule
  // A month of services side by side (one repeating service, or every service at the visible
  // campuses), with each position's people, so a team can be scheduled a month at a time.
  r.get('/schedule', requireRole('leader'), (req, res) => {
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : new Date().toISOString().slice(0, 7);
    const seriesId = int(req.query.series_id);
    const campusId = int(req.query.campus_id);
    const teamId = int(req.query.team_id);
    // A leader who isn't staff sees only the teams they lead here.
    const led = ledTeamIds(db, req.user);
    if (led && teamId && !led.has(teamId)) throw forbidden();
    // The team's roster, rules and notes only go to someone who covers its campus.
    if (teamId) {
      const t = db.prepare('SELECT campus_id FROM teams WHERE id = ?').get(teamId);
      if (!t) throw notFound('Team');
      if (!canCampus(req.user, t.campus_id)) throw forbidden();
    }
    ensureServices(db);
    const cf = campusFilter(req.user, 's.campus_id');
    const services = db.prepare(`SELECT s.id, s.campus_id, s.service_type_id, s.title, s.starts_at, s.duration_min, s.locked,
        c.name campus_name, c.short_name campus_short, c.color campus_color, t.name series_name
      FROM services s JOIN campuses c ON c.id = s.campus_id LEFT JOIN service_types t ON t.id = s.service_type_id
      WHERE substr(s.starts_at, 1, 7) = ? AND (? IS NULL OR s.service_type_id = ?) AND (? IS NULL OR s.campus_id = ?) AND ${cf.sql}
      ORDER BY s.starts_at`).all(month, seriesId, seriesId, campusId, campusId, ...cf.args);
    const ids = services.map((x) => x.id);
    const inIds = `(${[...ids, -1].map(() => '?').join(',')})`;
    const needs = db.prepare(`SELECT service_id, position_id, count FROM service_needs WHERE service_id IN ${inIds}`).all(...ids, -1);
    const assignments = db.prepare(`SELECT a.id, a.service_id, a.position_id, a.person_id, a.status, a.sent_at, a.decline_reason, a.outside_rule, p.first_name, p.last_name, p.nickname, p.photo
      FROM assignments a JOIN people p ON p.id = a.person_id WHERE a.service_id IN ${inIds} ORDER BY a.created_at`).all(...ids, -1);
    // Positions of teams at these campuses (or church-wide). Without a team picked, only
    // positions something is needed or scheduled for.
    const campuses = [...new Set(services.map((x) => x.campus_id))];
    const used = new Set([...needs.map((n) => n.position_id), ...assignments.map((a) => a.position_id)]);
    const positions = db.prepare(`SELECT ps.id, ps.name, ps.team_id, t.name team_name, t.color team_color, t.campus_id team_campus
      FROM positions ps JOIN teams t ON t.id = ps.team_id
      WHERE t.archived = 0 AND (t.campus_id IS NULL OR t.campus_id IN (${[...campuses, -1].map(() => '?').join(',')}))
      ORDER BY t.name COLLATE NOCASE, t.id, ps.sort, ps.id`).all(...campuses, -1)
      .filter((p) => !led || led.has(p.team_id))
      .filter((p) => (teamId ? p.team_id === teamId : used.has(p.id)));

    const cells = {};
    for (const s of services) {
      for (const p of positions) {
        const list = assignments.filter((a) => a.service_id === s.id && a.position_id === p.id);
        const needed = needs.find((n) => n.service_id === s.id && n.position_id === p.id)?.count ?? 0;
        if (!list.length && !needed) continue;
        cells[`${s.id}:${p.id}`] = { needed, assignments: list };
      }
    }

    // The team's people: what they play, how often they serve this month (anywhere), and when they're away.
    let members = [];
    // The rule summary for everyone who schedules this team; the note only for those who see the team in full.
    const ruleFor = (personId, tid, detail) => {
      const v = ruleView(db, personId, tid, { showNote: detail });
      return { rule_summary: v?.restrictive ? v.summary : null, ...(detail && v?.note ? { rule_note: v.note } : {}) };
    };
    if (teamId) {
      const first = `${month}-01`;
      const last = `${month}-31`;
      const detail = seesTeamDetail(db, req.user, teamId); // "reachable" hints at missing contact details, so only for those who see them
      const unreachable = detail ? unreachableReasons(db, db.prepare('SELECT person_id FROM team_members WHERE team_id = ?').all(teamId).map((x) => x.person_id)) : new Map();
      members = db.prepare(`SELECT p.id, p.first_name, p.last_name, p.nickname, p.photo, MAX(tm.is_leader) is_leader,
          GROUP_CONCAT(tm.position_id) position_ids,
          (SELECT COUNT(DISTINCT substr(s2.starts_at, 1, 10)) FROM assignments a JOIN services s2 ON s2.id = a.service_id
            WHERE a.person_id = p.id AND a.status != 'declined' AND substr(s2.starts_at, 1, 7) = ?) month_count
        FROM team_members tm JOIN people p ON p.id = tm.person_id
        WHERE tm.team_id = ? AND p.archived = 0 GROUP BY p.id ORDER BY p.last_name COLLATE NOCASE, p.first_name COLLATE NOCASE`).all(month, teamId)
        .map((m) => ({
          ...m,
          ...(detail ? { reachable: !unreachable.has(m.id), unreachable_reason: unreachable.get(m.id) || null } : {}),
          is_leader: Boolean(m.is_leader),
          position_ids: String(m.position_ids || '').split(',').filter(Boolean).map(Number),
          away: db.prepare('SELECT start_date, end_date, reason FROM blockouts WHERE person_id = ? AND end_date >= ? AND start_date <= ? ORDER BY start_date').all(m.id, first, last),
          ...ruleFor(m.id, teamId, detail),
        }));
    }

    const canTeam = (s, tid) => canSchedule(req, s, tid);
    res.json({
      month,
      services: services.map((s) => ({ ...s, can_schedule: Object.fromEntries([...new Set(positions.map((p) => p.team_id))].map((tid) => [tid, canTeam(s, tid)])) })),
      positions,
      cells,
      members,
      led_team_ids: led ? [...led] : null,
    });
  });

  // Fills open spots across several services at once, in date order, so the load spreads over the month.
  r.post('/schedule/autofill', requireRole('leader'), (req, res) => {
    const ids = Array.isArray(req.body?.service_ids) ? req.body.service_ids.map((x) => int(x, 'Service')).slice(0, 200) : [];
    const teamId = fillTeam(req);
    const list = ids.map((id) => service(req, id)).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    if (list.length && !list.some((s) => canSchedule(req, s, teamId))) throw forbidden();
    const open = { n: 0 };
    res.json({ added: tx(db, () => list.flatMap((s) => autofill(req, s, teamId, open))), open: open.n });
  });

  // ---------------------------------------------------------------- sending requests
  // Drafts (scheduled but not yet told) in some services, optionally one team's, that this
  // person may schedule.
  function drafts(req, serviceIds, teamId) {
    const ids = serviceIds.slice(0, 300);
    if (!ids.length) return [];
    return db.prepare(`SELECT a.id, a.service_id, a.position_id, a.person_id, ps.team_id, ps.name position, s.starts_at, s.campus_id, s.locked,
        p.first_name, p.last_name, p.nickname, p.email, (SELECT 1 FROM users u WHERE u.person_id = p.id AND u.active = 1) has_account
      FROM assignments a JOIN services s ON s.id = a.service_id JOIN positions ps ON ps.id = a.position_id JOIN people p ON p.id = a.person_id
      WHERE a.sent_at IS NULL AND a.status != 'declined' AND a.service_id IN (${ids.map(() => '?').join(',')}) AND (? IS NULL OR ps.team_id = ?)
      ORDER BY p.last_name, p.first_name, s.starts_at`).all(...ids, teamId, teamId)
      .filter((a) => canSchedule(req, a, a.team_id));
  }
  const idList = (v) => String(v || '').split(',').map(Number).filter(Number.isInteger).slice(0, 300);

  r.get('/assignments/unsent', requireRole('leader'), (req, res) => {
    const list = drafts(req, idList(req.query.service_ids), int(req.query.team_id));
    const unreachable = unreachableReasons(db, list.map((a) => a.person_id));
    res.json(list.map(({ email, has_account, ...a }) => ({ ...a, reachable: !unreachable.has(a.person_id), unreachable_reason: unreachable.get(a.person_id) || null })));
  });

  // Body: { service_ids: [..], team_id? } — marks the drafts sent and tells each person once.
  r.post('/assignments/send', requireRole('leader'), (req, res) => {
    const list = drafts(req, (req.body?.service_ids || []).map(Number), int(req.body?.team_id));
    if (!list.length) return res.json({ sent: 0, people: 0 });
    // Recording who served on a past date is fine; asking people to serve on one is not.
    const tzOf = new Map();
    const dayOf = (cid) => {
      if (!tzOf.has(cid)) tzOf.set(cid, localNow(db.prepare('SELECT timezone FROM campuses WHERE id = ?').get(cid)?.timezone || 'UTC').date);
      return tzOf.get(cid);
    };
    if (list.some((a) => a.starts_at.slice(0, 10) < dayOf(a.campus_id))) throw bad('That service has already happened.');
    db.prepare(`UPDATE assignments SET sent_at = datetime('now'), sent_by = ? WHERE id IN (${list.map(() => '?').join(',')})`).run(req.user.id, ...list.map((a) => a.id));
    notifyScheduled(db, list.map((a) => a.id)); // including the sender, if they scheduled themselves
    audit(db, req, 'schedule.send', `${list.length} requests`);
    res.json({ sent: list.length, people: new Set(list.map((a) => a.person_id)).size });
  });

  // Body: { team_id? } — nudges people who were asked but haven't replied, for the positions
  // this person may schedule. Skips anyone nudged or auto-reminded in the last 12 hours.
  r.post('/services/:id/remind', requireRole('leader'), (req, res) => {
    const s = service(req, req.params.id);
    const tz = db.prepare('SELECT timezone FROM campuses WHERE id = ?').get(s.campus_id)?.timezone || 'UTC';
    const now = localNow(tz);
    if (s.starts_at <= `${now.date}T${now.time}`) throw bad('This service has already happened.');
    const teamId = int(req.body?.team_id);
    const all = db.prepare(`SELECT a.id, ps.team_id, a.nudged_at, a.reminded_at FROM assignments a JOIN positions ps ON ps.id = a.position_id
      WHERE a.service_id = ? AND a.status = 'pending' AND a.sent_at IS NOT NULL AND (? IS NULL OR ps.team_id = ?) LIMIT 500`).all(s.id, teamId, teamId);
    const list = all.filter((a) => canSchedule(req, s, a.team_id));
    if (teamId && !canSchedule(req, s, teamId)) throw forbidden();
    // Nothing this caller may remind: say so plainly, without hinting at other teams' pending requests.
    if (!list.length) return res.json({ reminded: 0, skipped: 0 });
    const cutoff = Date.now() - 12 * 3600e3;
    const recent = (v) => v && Date.parse(`${v.replace(' ', 'T')}Z`) > cutoff;
    const due = list.filter((a) => !recent(a.nudged_at) && !recent(a.reminded_at));
    if (due.length) remindPending(db, due.map((a) => a.id));
    audit(db, req, 'schedule.remind', `service ${s.id}: ${due.length} reminded, ${list.length - due.length} skipped`);
    res.json({ reminded: due.length, skipped: list.length - due.length });
  });

  r.patch('/assignments/:id', requireRole('volunteer'), (req, res) => {
    const a = db.prepare('SELECT * FROM assignments WHERE id = ?').get(req.params.id);
    if (!a) throw notFound('Assignment');
    const s = service(req, a.service_id);
    if (a.person_id !== req.user.personId) requireSchedule(req, s, a.position_id);
    const status = oneOf(req.body?.status, ['pending', 'accepted', 'declined'], null);
    if (!status) throw bad('Status must be accepted, declined or pending.');
    db.prepare("UPDATE assignments SET status = ?, decline_reason = ?, responded_at = datetime('now') WHERE id = ?")
      .run(status, status === 'declined' ? str(req.body?.reason, 300) : '', a.id);
    // The person's own reply goes to their team's leaders and whoever sent the request.
    if (status !== a.status && status !== 'pending' && a.person_id === req.user.personId) notifyResponse(db, a.id, status);
    res.json({ ok: true });
  });

  r.delete('/assignments/:id', requireRole('leader'), (req, res) => {
    const a = db.prepare('SELECT * FROM assignments WHERE id = ?').get(req.params.id);
    if (!a) throw notFound('Assignment');
    requireSchedule(req, service(req, a.service_id), a.position_id);
    const told = assignmentRow(db, a.id);
    db.prepare('DELETE FROM assignments WHERE id = ?').run(a.id);
    // Someone who was already asked hears they're no longer needed.
    if (told?.sent_at) notifyUnscheduled(db, told);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- the signed-in person's own schedule
  r.get('/my/schedule', requireRole('volunteer'), (req, res) => {
    const pid = req.user.personId;
    if (!pid) return res.json({ linked: false, assignments: [], blockouts: [], teams: [] });
    const myTeams = db.prepare(`SELECT t.id, t.name, t.color, t.campus_id, t.members_set_rules, tm.is_leader, ps.name position FROM team_members tm JOIN teams t ON t.id = tm.team_id
        LEFT JOIN positions ps ON ps.id = tm.position_id WHERE tm.person_id = ? ORDER BY t.name`).all(pid)
      .map(({ campus_id, members_set_rules, ...t }) => ({ ...t, members_set_rules: Boolean(members_set_rules), rule: ruleView(db, pid, t.id, { showNote: true }), service_types: typeOptions(db, { campus_id }), day: teamDay(db, t.id) }));
    res.json({
      linked: true,
      person_id: pid,
      assignments: db.prepare(`SELECT a.id, a.status, a.decline_reason, a.outside_rule, s.id service_id, s.starts_at, s.title, s.series,
          ps.name position, ps.team_id, t.name team, t.color team_color, c.name campus, c.short_name campus_short, c.address
        FROM assignments a JOIN services s ON s.id = a.service_id JOIN positions ps ON ps.id = a.position_id
        JOIN teams t ON t.id = ps.team_id JOIN campuses c ON c.id = s.campus_id
        WHERE a.person_id = ? AND a.sent_at IS NOT NULL AND s.starts_at >= date('now', '-1 day') ORDER BY s.starts_at`).all(pid)
        .map(({ team_id, outside_rule, ...a }) => ({ ...a, outside_rule_text: outside_rule ? outsideNote(db, pid, team_id, a.team) : null })),
      blockouts: db.prepare("SELECT * FROM blockouts WHERE person_id = ? AND end_date >= date('now') ORDER BY start_date").all(pid),
      teams: myTeams,
    });
  });

  return r;
}

export function addMinutes(localDateTime, minutes) {
  const d = new Date(`${localDateTime}:00Z`);
  d.setUTCMinutes(d.getUTCMinutes() + minutes);
  return d.toISOString().slice(0, 16);
}
