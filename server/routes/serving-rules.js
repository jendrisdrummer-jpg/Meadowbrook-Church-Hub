// Serving rules: which weeks a person serves with a team ("3rd Sundays only"). One rule per person
// per team. Volunteers set their own (unless the team turns that off), a team's leaders set them for
// people on that team, and staff set them within their campuses. Every change is audited.
import { Router } from 'express';
import { requireRole, canCampus, rank } from '../auth.js';
import { tx } from '../db.js';
import { bad, notFound, forbidden, int, str, isDate, audit, HttpError } from '../http.js';
import { loadRule, summaryFor, isRestrictive } from '../serving-rules.js';

// The service types a rule on this team can choose from (the team's campus; every campus for a church-wide team).
export function typeOptions(db, team) {
  return db.prepare(`SELECT st.id, st.name, st.campus_id, c.short_name campus_short, c.name campus_name FROM service_types st JOIN campuses c ON c.id = st.campus_id
    WHERE st.archived = 0 AND (? IS NULL OR st.campus_id = ?) ORDER BY st.campus_id, st.day_of_week, st.start_time, st.name`).all(team.campus_id, team.campus_id)
    .map((t) => ({ id: t.id, name: t.name, campus_id: t.campus_id, campus: t.campus_short || t.campus_name }));
}

// A rule as the screens show it. `note` only goes to people who see the team in full (or the person themselves).
export function ruleView(db, personId, teamId, { showNote = false } = {}) {
  const rule = loadRule(db, personId, teamId);
  if (!rule) return null;
  const by = rule.updated_by ? db.prepare(`SELECT p.first_name, p.nickname FROM users u LEFT JOIN people p ON p.id = u.person_id WHERE u.id = ?`).get(rule.updated_by) : null;
  return {
    summary: summaryFor(db, rule, teamId),
    weeks: rule.weeks,
    every_other_from: rule.every_other_from,
    max_per_month: rule.max_per_month,
    service_type_ids: rule.service_type_ids,
    restrictive: isRestrictive(rule),
    ...(showNote ? { note: rule.note } : {}),
    updated_by_name: by ? (by.nickname || by.first_name || '') : '',
    updated_by_self: Boolean(rule.updated_by) && personId === db.prepare('SELECT person_id FROM users WHERE id = ?').get(rule.updated_by)?.person_id,
    updated_at: rule.updated_at,
  };
}

export default function servingRuleRoutes(db) {
  const r = Router();

  // Who may set this person's rule for this team. Checked before anything about the person or team is
  // revealed to someone who has no business with it.
  function authorize(req) {
    const personId = int(req.params.id, 'Person');
    const teamId = int(req.params.teamId, 'Team');
    const self = Boolean(req.user.personId) && personId === req.user.personId;
    const leads = Boolean(req.user.personId && db.prepare('SELECT 1 FROM team_members WHERE team_id = ? AND person_id = ? AND is_leader = 1').get(teamId, req.user.personId));
    const staff = rank(req.user.role) >= rank('staff');
    if (!self && !leads && !staff) throw forbidden();
    const person = db.prepare('SELECT id, first_name, campus_id FROM people WHERE id = ?').get(personId);
    const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId);
    // Not found reads the same as not allowed unless the caller could see everything anyway.
    if (!person || !team) {
      if (!self && req.user.campusIds) throw forbidden();
      throw notFound(person ? 'Team' : 'Person');
    }
    // Leaders and staff stay inside their campuses (checked before anything about the person or team is
    // revealed); a person always may open their own.
    const inReach = canCampus(req.user, person.campus_id) && canCampus(req.user, team.campus_id);
    if (!self && !inReach) throw forbidden();
    if (!db.prepare('SELECT 1 FROM team_members WHERE team_id = ? AND person_id = ?').get(team.id, person.id)) {
      throw bad(self ? 'You’re not on that team.' : `${person.first_name} isn’t on ${team.name}.`);
    }
    if (staff && inReach) return { person, team, self };
    if (leads && inReach) return { person, team, self };
    if (self) {
      if (!team.members_set_rules) throw new HttpError(403, `Your team leaders set the serving pattern for ${team.name}. Ask one of them if something needs to change.`);
      return { person, team, self };
    }
    throw forbidden();
  }

  function clean(db2, team, b) {
    const weeks = [...new Set((Array.isArray(b.weeks) ? b.weeks : []).map((w) => int(w, 'Week')))].sort();
    if (weeks.some((w) => w < 1 || w > 5)) throw bad('Weeks are 1st to 5th.');
    const anchor = b.every_other_from || null;
    if (anchor && !isDate(anchor)) throw bad('Pick the date every other week starts from.');
    if (weeks.length && anchor) throw bad('Choose either certain weeks or every other week, not both.');
    const max = int(b.max_per_month, 'At most');
    if (max != null && (max < 1 || max > 5)) throw bad('“At most” can be 1 to 5 times a month.');
    const ids = [...new Set((Array.isArray(b.service_type_ids) ? b.service_type_ids : []).map((x) => int(x, 'Service')))];
    const allowed = new Set(typeOptions(db2, team).map((t) => t.id));
    if (ids.some((id) => !allowed.has(id))) throw bad(`Pick services that ${team.name} serves at.`);
    return { weeks, anchor, max, ids, note: str(b.note, 120) };
  }

  r.put('/people/:id/teams/:teamId/rule', requireRole('volunteer'), (req, res) => {
    const { person, team, self } = authorize(req);
    const v = clean(db, team, req.body || {});
    const before = loadRule(db, person.id, team.id);
    tx(db, () => {
      db.prepare(`INSERT INTO serving_rules (person_id, team_id, weeks, every_other_from, max_per_month, note, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(person_id, team_id) DO UPDATE SET weeks = excluded.weeks, every_other_from = excluded.every_other_from,
          max_per_month = excluded.max_per_month, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
        .run(person.id, team.id, v.weeks.join(','), v.anchor, v.max, v.note, req.user.id);
      db.prepare('DELETE FROM serving_rule_services WHERE person_id = ? AND team_id = ?').run(person.id, team.id);
      for (const id of v.ids) db.prepare('INSERT INTO serving_rule_services (person_id, team_id, service_type_id) VALUES (?, ?, ?)').run(person.id, team.id, id);
    });
    const view = ruleView(db, person.id, team.id, { showNote: true });
    audit(db, req, 'serving_rule.set', { person_id: person.id, team_id: team.id, rule: view.summary, was: before ? summaryFor(db, before, team.id) : null, note_changed: (before?.note || '') !== v.note, by_self: self });
    res.json({ rule: view });
  });

  r.delete('/people/:id/teams/:teamId/rule', requireRole('volunteer'), (req, res) => {
    const { person, team, self } = authorize(req);
    const had = loadRule(db, person.id, team.id);
    if (had) {
      db.prepare('DELETE FROM serving_rules WHERE person_id = ? AND team_id = ?').run(person.id, team.id);
      audit(db, req, 'serving_rule.clear', { person_id: person.id, team_id: team.id, was: summaryFor(db, had, team.id), by_self: self });
    }
    res.json({ ok: true });
  });

  return r;
}

// People on a team whose rule limits when they serve (a note alone doesn't count), for the team page.
export const ruleCount = (db, teamId) => db.prepare(`SELECT COUNT(DISTINCT sr.person_id) n FROM serving_rules sr
  JOIN team_members tm ON tm.team_id = sr.team_id AND tm.person_id = sr.person_id JOIN people p ON p.id = sr.person_id
  WHERE sr.team_id = ? AND p.archived = 0 AND (sr.weeks != '' OR sr.every_other_from IS NOT NULL OR sr.max_per_month IS NOT NULL
    OR EXISTS (SELECT 1 FROM serving_rule_services x WHERE x.person_id = sr.person_id AND x.team_id = sr.team_id))`).get(teamId).n;
