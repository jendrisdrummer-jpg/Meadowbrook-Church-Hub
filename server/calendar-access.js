// Who may see the calendar, and who may change it. One place decides, so every route and search path that returns events
// asks here and nowhere else (calendar plan, section 4, F1).
//
// The see order for an event, first answer wins:
//   0. Not released yet (a release batch, section 4a): gone for everyone except that batch's planners. Nothing below can show it.
//   1. Signed out, or a waiting account (limitUnlinked already treats it as signed out): only live, non-private events on a
//      calendar whose audience is "public".
//   2. Admin or Calendar editor with no campus limit: every calendar (private events still show only "Busy" unless allowed).
//   5. A calendar whose audience is "public" or "members": shown.
//   6. See-rules (role, team, team leaders, families of a team, campus) on a calendar whose audience is "rules".
//   9. Campus step: a campus-limited account loses "rules" calendars at other campuses.
// (Steps 3, 4 and 7, people's allow/deny and levels, arrive with the levels PR.)
// An event is shown when its status allows it (drafts only to editors, suggestions only to editors and whoever suggested
// them) and any calendar it is on is shown. Private events show as "Busy" or not at all; their details go only to the editor
// who made them, the people named on them and church-wide admins.
import { rank } from './auth.js';
import { getSetting } from './db.js';
import { sourceRow } from './calendar-source.js';

const inList = (list, id) => Array.isArray(list) && list.includes(Number(id));

// ---------------------------------------------------------------- the Google copy (Phase 0)
// Who can open the Google copy. Staff and up unless an admin chose otherwise.
export const VISIBLE_TO = ['admins', 'staff', 'leaders'];
const MIN_ROLE = { admins: 'admin', staff: 'staff', leaders: 'leader' };

export function googleVisibleTo(db) {
  const v = sourceRow(db)?.visible_to;
  return VISIBLE_TO.includes(v) ? v : 'staff';
}

// A person with no account, a waiting account (user.limited) and a volunteer never pass: they are below every level.
// Campus limits don't apply: Google events carry no campus, so a campus-limited staff member sees all of them.
export function canSeeGoogle(db, user) {
  if (!user || user.limited) return false;
  return rank(user.role) >= rank(MIN_ROLE[googleVisibleTo(db)]);
}

// Refresh now, confirm an empty answer, change who sees it: admins. Changing who sees it, or confirming that an emptied
// calendar is real, covers every campus: church-wide admins only.
export const canRefreshGoogle = (user) => Boolean(user) && !user.limited && user.role === 'admin';
export const canConfigureGoogle = (user) => canRefreshGoogle(user) && !user.campusIds;

// ---------------------------------------------------------------- planning teams
// A planning team is one whose members see the hidden calendar early: any team in the planning group of a batch that
// hasn't gone out, or in the church's default planning teams. Once every batch naming it is released it is an ordinary
// team again (unless it is also in the defaults). Only admins change who is on one.
export const PLANNING_TEAM_MESSAGE = 'Only an admin can change who is on a calendar planning team.';
export function isPlanningTeam(db, teamId) {
  const id = Number(teamId);
  if (!Number.isInteger(id)) return false;
  if (db.prepare(`SELECT 1 FROM calendar_release_teams rt JOIN calendar_releases r ON r.id = rt.release_id
    WHERE rt.team_id = ? AND r.released_at IS NULL`).get(id)) return true;
  return inList(getSetting(db, 'calendar_planning_teams', []), id);
}

// ---------------------------------------------------------------- the Hub calendar
// The Calendar editor switch: admins always, anyone else only if a church-wide admin gave it (user.calendarEditor). A waiting
// account never is one (toUser treats a switch as making the account not waiting, so this is belt and braces).
export const isCalendarEditor = (user) => Boolean(user) && !user.limited && Boolean(user.calendarEditor);
// Who may suggest an event: the roles in the church's setting (default leaders and staff). Editors don't need to.
export const SUGGEST_ROLES = ['volunteer', 'leader', 'staff'];
export function canSuggest(db, user) {
  if (!user || user.limited || isCalendarEditor(user)) return false;
  const roles = getSetting(db, 'calendar_suggest_roles', ['leader', 'staff']);
  return Array.isArray(roles) && roles.includes(user.role);
}
// May this person open the Hub's Calendar page? Leaders and up, and anyone with the editor switch. (The member app has its own
// Events tab; volunteers there reach the same events through the same access function.)
export const canOpenCalendar = (db, user) => Boolean(user) && !user.limited && (rank(user.role) >= rank('leader') || isCalendarEditor(user));

// What one viewer may do. Cheap to build: it loads nothing until asked, then once.
export function calendarAccess(db, user) {
  const u = user && !user.limited ? user : null; // a waiting account is treated as signed out
  const editor = isCalendarEditor(u);
  const unrestricted = Boolean(u) && !u.campusIds;
  const wideEditor = editor && unrestricted; // step 2
  const wideAdmin = Boolean(u) && u.role === 'admin' && unrestricted;

  let _teams; // the viewer's team ids, led team ids, and teams their household is on
  const teams = () => {
    if (_teams) return _teams;
    _teams = { member: new Set(), leader: new Set(), family: new Set(), campus: null };
    if (u?.personId) {
      for (const r of db.prepare('SELECT team_id, is_leader FROM team_members WHERE person_id = ?').all(u.personId)) {
        _teams.member.add(r.team_id);
        if (r.is_leader) _teams.leader.add(r.team_id);
      }
      for (const r of db.prepare(`SELECT DISTINCT tm.team_id FROM team_members tm JOIN people m ON m.id = tm.person_id
        WHERE m.household_id IS NOT NULL AND m.household_id = (SELECT household_id FROM people WHERE id = ?)`).all(u.personId)) _teams.family.add(r.team_id);
      _teams.campus = db.prepare('SELECT campus_id FROM people WHERE id = ?').get(u.personId)?.campus_id ?? null;
    }
    return _teams;
  };

  let _cals;
  const cals = () => {
    if (_cals) return _cals;
    _cals = new Map(db.prepare('SELECT * FROM calendars WHERE archived = 0 ORDER BY sort, name, id').all().map((c) => [c.id, c]));
    return _cals;
  };
  let _rules;
  const rules = (calendarId) => {
    if (!_rules) {
      _rules = new Map();
      for (const r of db.prepare("SELECT * FROM calendar_rules WHERE action = 'see'").all()) {
        if (!_rules.has(r.calendar_id)) _rules.set(r.calendar_id, []);
        _rules.get(r.calendar_id).push(r);
      }
    }
    return _rules.get(calendarId) || [];
  };

  // Steps 1, 2, 5, 6 and 9 for one calendar.
  function seesCalendar(c) {
    if (!c) return false;
    if (!u) return c.audience === 'public';
    if (wideEditor) return true;
    // A campus-limited editor also sees the calendars that belong to their own campuses, so they can work on them.
    let shown = c.audience === 'public' || c.audience === 'members';
    if (!shown && editor && c.campus_id != null && inList(u.campusIds, c.campus_id)) shown = true;
    if (!shown) {
      const t = teams();
      for (const r of rules(c.id)) {
        if (r.subject === 'role' && rank(u.role) >= rank(r.value)) shown = true;
        else if (r.subject === 'team' && t.member.has(Number(r.value))) shown = true;
        else if (r.subject === 'team_leaders' && t.leader.has(Number(r.value))) shown = true;
        else if (r.subject === 'team_families' && t.family.has(Number(r.value))) shown = true;
        else if (r.subject === 'campus' && (Number(r.value) === t.campus || inList(u.campusIds, r.value))) shown = true;
        if (shown) break;
      }
    }
    // Step 9 (F2): a campus-limited account loses a rules calendar that belongs to another campus.
    if (shown && c.audience === 'rules' && u.campusIds && c.campus_id != null && !inList(u.campusIds, c.campus_id)) return false;
    return shown;
  }

  // ---------------------------------------------------------------- releases (step 0)
  let _rel;
  const releases = () => {
    if (_rel) return _rel;
    _rel = new Map();
    for (const r of db.prepare('SELECT id, released_at, created_by FROM calendar_releases').all()) _rel.set(r.id, { ...r, teams: new Set() });
    for (const t of db.prepare('SELECT release_id, team_id FROM calendar_release_teams').all()) _rel.get(t.release_id)?.teams.add(t.team_id);
    return _rel;
  };
  // A batch that has no released_at yet. A missing batch row counts as unreleased too: it must never be treated as live.
  const unreleased = (e) => {
    if (e.release_id == null) return false;
    const r = releases().get(e.release_id);
    return !r || r.released_at == null;
  };
  // The planners of a batch: its planning-group teams' members, the person who created it, and church-wide admins.
  function planner(releaseId) {
    if (!u || releaseId == null) return false;
    const r = releases().get(releaseId);
    if (!r) return wideAdmin;
    if (wideAdmin || r.created_by === u.id) return true;
    for (const t of r.teams) if (teams().member.has(t)) return true;
    return false;
  }
  // The unreleased batches this person plans (for the editor's "Release" choice).
  const plannedReleaseIds = () => [...releases().values()].filter((r) => r.released_at == null && planner(r.id)).map((r) => r.id);

  // ---------------------------------------------------------------- events
  // May this person work on events at this campus? Church-wide events (no campus) need a person with no campus limit.
  const campusOk = (campusId) => !u?.campusIds || (campusId != null && inList(u.campusIds, campusId));
  const editorReach = (e) => editor && campusOk(e.campus_id);

  // May this person see this event's details (a private event's, or a hidden one at all)?
  let _people;
  function detailAllowed(e) {
    if (!u) return false;
    if (e.private === '' || e.private == null) return true;
    if (wideAdmin || e.created_by === u.id) return true;
    if (!u.personId) return false;
    if (!_people) _people = new Map();
    if (!_people.has(e.id)) _people.set(e.id, new Set(db.prepare('SELECT person_id FROM event_people WHERE event_id = ?').all(e.id).map((r) => r.person_id)));
    return _people.get(e.id).has(u.personId);
  }

  // The calendars an event is on: its home and the others.
  const calendarsOf = (e) => {
    const ids = new Set(e.calendar_id != null ? [e.calendar_id] : []);
    for (const id of e.also_calendar_ids ?? db.prepare('SELECT calendar_id FROM event_calendars WHERE event_id = ?').all(e.id).map((r) => r.calendar_id)) ids.add(id);
    return [...ids];
  };

  // Is this event on any calendar the viewer sees (steps 1 to 9)?
  function onVisibleCalendar(e) {
    if (wideEditor) return true; // step 2: every calendar, even one that was archived or has no home
    const on = calendarsOf(e);
    // An event no calendar holds (one an older version of the program made after the calendars were introduced) is shown by the
    // flags that version set: published to everyone, or to signed-in people only. Nothing more.
    if (!on.length) return Boolean(e.published) && (Boolean(u) || e.visibility === 'public');
    return on.some((id) => seesCalendar(cals().get(id)));
  }

  // The whole answer: can this viewer see this event at all? Row fields used: id, status, release_id, calendar_id, private,
  // suggested_by, created_by, campus_id.
  function eventVisible(e) {
    if (!e || e.archived) return false;
    // 0. Unreleased: only that batch's planners. Everything else below is skipped for everyone else.
    if (unreleased(e)) return planner(e.release_id) && (e.private !== 'hidden' || detailAllowed(e));
    if (e.status === 'draft') return editorReach(e);
    if (e.status === 'suggested' || e.status === 'declined') return editorReach(e) || (Boolean(u) && e.suggested_by === u.id);
    if (e.status !== 'live' && e.status !== 'cancelled') return false;
    // 1. Signed out: live and cancelled events on public calendars; private ones never.
    if (!u) return !e.private && onVisibleCalendar(e);
    if (e.private === 'hidden' && !detailAllowed(e)) return false;
    return onVisibleCalendar(e);
  }

  // May this viewer change this event? Church-wide admins and Calendar editors in reach; and planners of an unreleased batch
  // (limited to their campuses). A private event only for those allowed its details.
  function canEdit(e) {
    if (!u || !e) return false;
    if (e.private && !detailAllowed(e)) return false;
    if (unreleased(e)) return campusOk(e.campus_id) && planner(e.release_id);
    return editorReach(e) && (e.status === 'suggested' || e.status === 'declined' || e.status === 'draft' || eventVisible(e));
  }

  // May this viewer put an event on this calendar? Editors only, and a campus-limited one only on calendars of their campuses
  // or on a church-wide public or members calendar (the event itself stays at their campus).
  function addableCalendar(c) {
    if (!c || !editor) return false;
    if (wideEditor) return true;
    if (c.campus_id != null) return inList(u.campusIds, c.campus_id);
    return c.audience !== 'rules';
  }

  // What the viewer is shown of an event they may see: a "busy" one only as time.
  const presentation = (e) => (e.private && !detailAllowed(e) ? 'busy' : 'full');

  // Filter a list of event rows (with .id, .calendar_id...) to the ones this viewer may see, loading the other calendars once.
  function filterEvents(rows) {
    if (rows.length) {
      const ids = rows.map((r) => r.id);
      const also = new Map();
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        for (const r of db.prepare(`SELECT event_id, calendar_id FROM event_calendars WHERE event_id IN (${chunk.map(() => '?').join(',')})`).all(...chunk)) {
          if (!also.has(r.event_id)) also.set(r.event_id, []);
          also.get(r.event_id).push(r.calendar_id);
        }
      }
      for (const r of rows) r.also_calendar_ids = also.get(r.id) || [];
    }
    return rows.filter(eventVisible);
  }

  return {
    user: u, editor, wideEditor, wideAdmin,
    seesCalendar, eventVisible, canEdit, addableCalendar, detailAllowed, presentation, filterEvents, planner, plannedReleaseIds, unreleased, editorReach, campusOk,
    calendarsOf,
    // The calendars this viewer sees, in order, with what they may do on each.
    visibleCalendars: () => [...cals().values()].filter(seesCalendar),
    calendar: (id) => cals().get(Number(id)) || null,
  };
}

// For a route that only editors may use: the Calendar editor switch (admins always).
export function requireCalendarEditor(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (!isCalendarEditor(req.user)) return res.status(403).json({ error: 'Only calendar editors can do that. You can suggest an event instead.' });
  next();
}
