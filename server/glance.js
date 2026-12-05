// "Your church at a glance" on Home: one small summary per area, built for the account asking.
// Each builder applies the same guard and campus scoping as the page it summarises, and returns null
// when this account may not open that page, so a card only exists for someone who can use it.
// A card that fails to build is left out (Home never breaks because one number did).
import { rank, canCampus, campusFilter, canRunGroups, canCourses, canStudies } from './auth.js';
import { groupLabels, groupTypes } from './group-label.js';
import { runnerGroupScope } from './routes/groups.js';
import { staffManages } from './routes/classes.js';
import { manages as managesForm } from './routes/forms.js';
import { attendanceSummary } from './routes/checkin.js';
import { reviewCount } from './media.js';
import { dailyViews } from './media-views.js';
import { calendarAccess } from './calendar-access.js';

export const WINDOW_DAYS = 30; // "Last 30 days": today and the 29 days before it
const WEEKS = 8;               // length of the little weekly charts

const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const sundayOf = (day) => addDays(day, -new Date(`${day}T12:00:00Z`).getUTCDay());
const marks = (list) => list.map(() => '?').join(',');

// Weekly totals for the last WEEKS Sundays (oldest first), zero where nothing happened. `rows` is [{ week, n }].
function weekly(rows, today) {
  const last = sundayOf(today);
  const by = new Map(rows.map((r) => [r.week, r.n]));
  return Array.from({ length: WEEKS }, (_, i) => addDays(last, (i - WEEKS + 1) * 7)).map((week) => ({ week, n: by.get(week) || 0 }));
}
// SQL that turns a date column into the Sunday its week starts on.
const WEEK_OF = (col) => `date(${col}, '-6 days', 'weekday 0')`;

export function buildGlance(db, user, { campusId, today, at, spots }) {
  const since = addDays(today, 1 - WINDOW_DAYS);
  const before = addDays(since, -WINDOW_DAYS); // the 30 days before the window, to compare with
  const firstWeek = addDays(sundayOf(today), -(WEEKS - 1) * 7);
  const leader = rank(user.role) >= rank('leader');
  const staff = rank(user.role) >= rank('staff');
  // A campus picked in the sidebar narrows what an account may already see, never widens it.
  // `strict` for things that always belong to a campus; `wide` also keeps church-wide rows.
  const strict = (col) => (campusId ? { sql: ` AND ${col} = ?`, args: [campusId] } : { sql: '', args: [] });
  const wide = (col) => (campusId ? { sql: ` AND (${col} = ? OR ${col} IS NULL)`, args: [campusId] } : { sql: '', args: [] });

  const cards = {
    // People page: leaders and up, every person at the account's campuses.
    people() {
      if (!leader) return null;
      const cf = campusFilter(user, 'campus_id');
      const pick = strict('campus_id');
      const r = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(created_at >= ?), 0) new_30,
          COALESCE(SUM(status = 'member'), 0) member, COALESCE(SUM(status = 'regular'), 0) regular,
          COALESCE(SUM(status = 'guest'), 0) guest, COALESCE(SUM(status = 'inactive'), 0) inactive
        FROM people WHERE archived = 0 AND ${cf.sql}${pick.sql}`).get(since, ...cf.args, ...pick.args);
      return { key: 'people', new_30: r.new_30, total: r.total, by_status: { member: r.member, regular: r.regular, guest: r.guest, inactive: r.inactive }, can_add: staff };
    },

    // Attendance page (leaders and up) and the week's volunteer spots, as the Home services card counts them.
    sundays() {
      if (!leader) return null;
      const a = attendanceSummary(db, user, { weeks: WEEKS, ...(campusId ? { campus_id: campusId } : {}) },
        new Date(`${today}T12:00:00Z`), { years: false }); // the campus's own today, not the server's UTC date
      const latest = [...a.weeks].reverse().find((w) => w.total != null) || null;
      return {
        key: 'sundays',
        latest: latest && { week: latest.week, total: latest.total, prev_total: latest.prev_total },
        is_last_sunday: Boolean(latest) && latest.week === a.to,
        weeks: a.weeks.map((w) => ({ week: w.week, total: w.total })),
        spots: spots(),
      };
    },

    // Courses page and Bible studies page, each only for the accounts that can open it.
    grow() {
      let courses = null;
      const classes = db.prepare('SELECT id, campus_id, archived FROM classes ORDER BY archived, title').all();
      const managed = new Set(db.prepare('SELECT class_id FROM class_managers WHERE user_id = ?').all(user.id).map((m) => m.class_id));
      const mine = classes.filter((c) => (staffManages(user, c) || managed.has(c.id)) && (!campusId || c.campus_id == null || c.campus_id === campusId));
      if (canCourses(user) || managed.size) {
        const live = mine.filter((c) => !c.archived).map((c) => c.id);
        const all = mine.map((c) => c.id);
        courses = {
          in_courses: live.length ? db.prepare(`SELECT COUNT(DISTINCT person_id) n FROM class_enrolments WHERE removed_at IS NULL AND class_id IN (${marks(live)})`).get(...live).n : 0,
          finished_30: all.length ? db.prepare(`SELECT COUNT(*) n FROM class_completions k WHERE k.revoked_at IS NULL AND k.completed_at >= ? AND k.class_id IN (${marks(all)})
            AND EXISTS (SELECT 1 FROM class_enrolments e WHERE e.class_id = k.class_id AND e.person_id = k.person_id AND e.removed_at IS NULL)`).get(since, ...all).n : 0,
          running: live.length,
          can_add: canCourses(user),
        };
      }
      let studies = null;
      if (canStudies(user)) {
        const cf = campusFilter(user, 's.campus_id');
        const pick = wide('s.campus_id');
        const count = (extra, ...more) => db.prepare(`SELECT COUNT(*) n FROM studies s WHERE ${cf.sql}${pick.sql} AND ${extra}`).get(...cf.args, ...pick.args, ...more).n;
        studies = { active: count("s.status = 'active'"), finished_30: count("s.status = 'finished' AND s.finished_on >= ?", since) };
        // Sessions the way the Bible studies page counts them (/studies/sessions/summary): Sunday to Saturday weeks, "last week" is
        // the latest complete one, the same campus rule as that page (a campus picked in the sidebar is strict). People = everyone
        // who took part in those sessions (the students ticked, plus the teacher it was logged for), each counted once.
        const thisWeek = sundayOf(today);
        const lastWeek = addDays(thisWeek, -7);
        const first = addDays(lastWeek, -7 * (WEEKS - 1));
        const rows = db.prepare(`SELECT x.held_on, x.students, x.logged_for FROM study_sessions x JOIN studies s ON s.id = x.study_id
          WHERE x.held_on >= ? AND x.held_on <= ? AND ${cf.sql}${campusId ? ' AND s.campus_id = ?' : ''}`).all(first, addDays(lastWeek, 6), ...cf.args, ...(campusId ? [campusId] : []));
        const weeks = Array.from({ length: WEEKS }, (_, i) => addDays(first, i * 7)).map((week) => ({ week, n: rows.filter((x) => x.held_on >= week && x.held_on <= addDays(week, 6)).length }));
        const people = new Set();
        for (const x of rows) {
          if (x.held_on < lastWeek) continue;
          if (x.logged_for) people.add(x.logged_for);
          try { for (const st of JSON.parse(x.students || '[]')) people.add(st.id); } catch { /* an unreadable row adds no one */ }
        }
        const activeNow = db.prepare(`SELECT COUNT(*) n FROM studies s WHERE s.status = 'active' AND ${cf.sql}${campusId ? ' AND s.campus_id = ?' : ''}`).get(...cf.args, ...(campusId ? [campusId] : [])).n;
        studies.sessions = { last_week: { start: lastWeek, end: addDays(lastWeek, 6), count: weeks[WEEKS - 1].n, people: people.size }, weeks, active: activeNow };
      }
      return courses || studies ? { key: 'grow', courses, studies } : null;
    },

    // Groups page, for accounts that run groups (staff, admins, the small groups team). Everyone else
    // only sees the groups they are in, which is not a church-wide number, so they get no card.
    groups() {
      if (!canRunGroups(db, user)) return null;
      const scope = runnerGroupScope(user);
      const pick = wide('g.campus_id');
      const where = `g.archived = 0 AND (${scope.sql})${pick.sql}`;
      const args = [...scope.args, ...pick.args];
      const total = db.prepare(`SELECT COUNT(*) n FROM groups g WHERE ${where}`).get(...args).n;
      const people = db.prepare(`SELECT COUNT(DISTINCT gm.person_id) n FROM group_members gm JOIN groups g ON g.id = gm.group_id
        JOIN people p ON p.id = gm.person_id AND p.archived = 0 WHERE ${where}`).get(...args).n;
      // By type, in the church's own order (Settings), then any type the church has since dropped. Empty when it uses no types.
      const types = groupTypes(db);
      let by_type = [];
      if (types.length) {
        const counts = new Map(db.prepare(`SELECT g.group_type t, COUNT(*) n FROM groups g WHERE ${where} GROUP BY g.group_type`).all(...args).map((r) => [r.t, r.n]));
        by_type = [...types, ...[...counts.keys()].filter((t) => t && !types.includes(t)), ''].filter((t) => counts.get(t)).map((t) => ({ name: t || 'No type', n: counts.get(t) }));
      }
      return { key: 'groups', people, groups: total, by_type, label: groupLabels(db).many, can_add: true };
    },

    // Forms, Events and Connect cards pages (staff). Responses count only on forms this account may read.
    outreach() {
      if (!staff) return null;
      const kf = campusFilter(user, 'k.campus_id');
      const kpick = strict('k.campus_id');
      const forms = db.prepare('SELECT id, campus_id FROM forms').all()
        .filter((f) => canCampus(user, f.campus_id) && managesForm(user, f) && (!campusId || f.campus_id == null || f.campus_id === campusId)).map((f) => f.id);
      const cardsIn = (a, b) => db.prepare(`SELECT COUNT(*) n FROM connect_cards k WHERE k.created_at >= ? AND k.created_at < ? AND ${kf.sql}${kpick.sql}`).get(a, b, ...kf.args, ...kpick.args).n;
      const formsIn = (a, b) => (forms.length ? db.prepare(`SELECT COUNT(*) n FROM form_responses WHERE created_at >= ? AND created_at < ? AND form_id IN (${marks(forms)})`).get(a, b, ...forms).n : 0);
      const end = addDays(today, 1);
      const weekRows = [
        ...db.prepare(`SELECT ${WEEK_OF('substr(k.created_at, 1, 10)')} week, COUNT(*) n FROM connect_cards k WHERE k.created_at >= ? AND ${kf.sql}${kpick.sql} GROUP BY week`).all(firstWeek, ...kf.args, ...kpick.args),
        ...(forms.length ? db.prepare(`SELECT ${WEEK_OF('substr(created_at, 1, 10)')} week, COUNT(*) n FROM form_responses WHERE created_at >= ? AND form_id IN (${marks(forms)}) GROUP BY week`).all(firstWeek, ...forms) : []),
      ];
      const sum = new Map();
      for (const r of weekRows) sum.set(r.week, (sum.get(r.week) || 0) + r.n);
      // Same list as Events → Upcoming (staff): not archived, at their campuses or church-wide, not yet over.
      const ef = campusFilter(user, 'e.campus_id');
      const epick = wide('e.campus_id');
      // Through the one calendar access check, so an event waiting for its release is not counted or named here.
      const access = calendarAccess(db, user);
      const upcoming = access.filterEvents(db.prepare(`SELECT e.* FROM events e WHERE e.archived = 0 AND e.status IN ('live', 'cancelled', 'draft') AND (${ef.sql} OR e.campus_id IS NULL)${epick.sql}
        AND substr(COALESCE(e.ends_at, e.starts_at), 1, 10) >= ? ORDER BY e.starts_at LIMIT 200`).all(...ef.args, ...epick.args, today)).filter((e) => access.presentation(e) === 'full');
      const cards_30 = cardsIn(since, end);
      const forms_30 = formsIn(since, end);
      const prev = cardsIn(before, since) + formsIn(before, since);
      return {
        key: 'outreach', cards_30, forms_30, total_30: cards_30 + forms_30, prev_30: prev,
        weeks: weekly([...sum].map(([week, n]) => ({ week, n })), today),
        events: upcoming.length, next_event: upcoming[0] ? { title: upcoming[0].title, starts_at: upcoming[0].starts_at } : null,
      };
    },

    // Media page (staff), church-wide like the page itself. Views are what the Hub counts when a video
    // starts playing (server/media-views.js); `added_30` is kept for the days before any were counted.
    online() {
      if (!staff) return null;
      const added = db.prepare("SELECT COUNT(*) n FROM media WHERE status = 'published' AND created_at >= ?").get(since).n;
      const total = db.prepare("SELECT COUNT(*) n FROM media WHERE status = 'published'").get().n;
      const daily = dailyViews(db, today, WINDOW_DAYS).map((d) => d.n);
      return { key: 'online', added_30: added, total, needs_look: reviewCount(db), views_30: daily.reduce((a, n) => a + n, 0), days: daily };
    },

    // Giving page: only the Finance flag, even for admins. Its totals are church-wide, as the page's are.
    giving() {
      if (!user.finance) return null;
      const t = (a, b) => db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) total, COUNT(*) gifts, COUNT(DISTINCT COALESCE(person_id, lower(email))) givers
        FROM gifts WHERE status = 'succeeded' AND given_on BETWEEN ? AND ?`).get(a, b);
      const now = t(since, today);
      const rows = db.prepare(`SELECT ${WEEK_OF('given_on')} week, SUM(amount_cents) n FROM gifts WHERE status = 'succeeded' AND given_on BETWEEN ? AND ? GROUP BY week`).all(firstWeek, today);
      const rec = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(CASE every WHEN 'week' THEN amount_cents * 52 / 12 WHEN '2week' THEN amount_cents * 26 / 12 ELSE amount_cents END), 0) monthly
        FROM recurring_gifts WHERE status = 'active'`).get();
      return { key: 'giving', total_cents: now.total, gifts: now.gifts, givers: now.givers, prev_cents: t(before, addDays(since, -1)).total, weeks: weekly(rows, today), recurring: rec.n, recurring_monthly_cents: rec.monthly };
    },
  };

  const out = [];
  for (const build of Object.values(cards)) {
    try {
      const c = build();
      if (c) out.push(c);
    } catch (e) {
      console.error('Home summary: a card could not be built:', e.message);
    }
  }
  return out;
}
