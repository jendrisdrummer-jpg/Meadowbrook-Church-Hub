// Serving rules: which weeks a person serves with a team. The week maths here is pure (dates in,
// answer out, never "today"), so it can be tested without a database.
//
// A rule is up to three optional parts that must all be met:
//   how often  – certain weeks of the month (1st to 5th), or every other week from a date
//   how many   – at most N distinct service days a month on this team
//   which ones – only certain service types
// "Week N" is the Nth time that weekday falls in its month: ceil(day / 7), so "3rd Sunday" means
// what people expect.

const ORD = ['', '1st', '2nd', '3rd', '4th', '5th'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const weekOfMonth = (date) => Math.ceil(Number(String(date).slice(8, 10)) / 7);
const dayNumber = (date) => Math.floor(Date.parse(`${String(date).slice(0, 10)}T00:00:00Z`) / 864e5);

// Every other week from an anchor date: weeks where whole weeks since the anchor is even.
// Works before the anchor too (the pattern runs both ways).
export function onEveryOtherWeek(anchor, date) {
  const weeks = Math.floor((dayNumber(date) - dayNumber(anchor)) / 7);
  return ((weeks % 2) + 2) % 2 === 0;
}

const list = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

export const parseWeeks = (v) => String(v || '').split(',').map(Number).filter((n) => n >= 1 && n <= 5);

// Plain words for a rule: "3rd Sundays only", "1st and 3rd Sundays · at most 2 a month · 9:00 only".
// `day` is the weekday word ("Sunday") when the team's services share one; `typeNames` the chosen services.
export function summary(rule, { day = null, typeNames = [] } = {}) {
  const parts = [];
  const weeks = Array.isArray(rule.weeks) ? rule.weeks : parseWeeks(rule.weeks);
  if (weeks.length) parts.push(day ? `${list(weeks.map((w) => ORD[w]))} ${day}s only` : `${list(weeks.map((w) => ORD[w]))} week of the month only`);
  else if (rule.every_other_from) parts.push(day ? `Every other ${day}` : 'Every other week');
  if (rule.max_per_month) parts.push(`at most ${rule.max_per_month} a month`);
  if (typeNames.length) parts.push(`${list(typeNames)} only`);
  if (!parts.length) return 'Any week';
  return parts.join(' · ');
}

// True when the rule restricts anything (a note alone doesn't).
export const isRestrictive = (rule) => Boolean(parseWeeks(rule.weeks).length || rule.every_other_from || rule.max_per_month || (rule.service_type_ids || []).length);

export const weekdayName = (n) => DAYS[n] ?? null;

// The load of a rule row from the database, with its chosen service types.
export function loadRule(db, personId, teamId) {
  const row = db.prepare('SELECT * FROM serving_rules WHERE person_id = ? AND team_id = ?').get(personId, teamId);
  if (!row) return null;
  const ids = db.prepare('SELECT service_type_id FROM serving_rule_services WHERE person_id = ? AND team_id = ? ORDER BY service_type_id').all(personId, teamId).map((r) => r.service_type_id);
  return { ...row, weeks: parseWeeks(row.weeks), service_type_ids: ids };
}

// The weekday word for a team's services when they all fall on one day ("Sunday"), else null.
export function teamDay(db, teamId) {
  const t = db.prepare('SELECT campus_id FROM teams WHERE id = ?').get(teamId);
  if (!t) return null;
  const days = new Set(db.prepare(`SELECT DISTINCT day_of_week FROM service_types WHERE archived = 0 AND day_of_week IS NOT NULL AND (? IS NULL OR campus_id = ?)`)
    .all(t.campus_id, t.campus_id).map((r) => r.day_of_week));
  return days.size === 1 ? weekdayName([...days][0]) : null;
}

export function summaryFor(db, rule, teamId) {
  const names = rule.service_type_ids?.length
    ? rule.service_type_ids.map((id) => db.prepare('SELECT name FROM service_types WHERE id = ?').get(id)?.name).filter(Boolean)
    : [];
  return summary(rule, { day: teamDay(db, teamId), typeNames: names });
}

// Why this service is outside the rule, in words ("3rd Sundays only"), or null when it fits (or
// there is no rule). `service` is a services row (starts_at local "YYYY-MM-DDTHH:MM", service_type_id).
export function outsideRule(db, personId, teamId, service) {
  const rule = loadRule(db, personId, teamId);
  if (!rule || !isRestrictive(rule)) return null;
  const date = service.starts_at.slice(0, 10);
  let outside = false;
  if (rule.weeks.length && !rule.weeks.includes(weekOfMonth(date))) outside = true;
  if (rule.every_other_from && !onEveryOtherWeek(rule.every_other_from, date)) outside = true;
  // One-time services with no type ignore the "only these services" part (specials are scheduled by hand).
  if (rule.service_type_ids.length && service.service_type_id != null && !rule.service_type_ids.includes(service.service_type_id)) outside = true;
  if (rule.max_per_month) {
    // Other service days this month on this team (declined don't count, drafts do); this service is left out.
    const days = new Set(db.prepare(`SELECT DISTINCT substr(s2.starts_at, 1, 10) d FROM assignments a JOIN services s2 ON s2.id = a.service_id
      JOIN positions ps ON ps.id = a.position_id
      WHERE a.person_id = ? AND ps.team_id = ? AND a.status != 'declined' AND s2.id != ? AND substr(s2.starts_at, 1, 7) = ?`)
      .all(personId, teamId, service.id ?? -1, date.slice(0, 7)).map((r) => r.d));
    if (!days.has(date) && days.size >= rule.max_per_month) outside = true;
  }
  return outside ? summaryFor(db, rule, teamId) : null;
}

// What the volunteer is told when a leader scheduled them outside their rule, so they can decline easily.
export function outsideNote(db, personId, teamId, teamName) {
  const rule = loadRule(db, personId, teamId);
  if (!rule) return null;
  return `This is outside your usual serving rule for ${teamName}: ${summaryFor(db, rule, teamId)}.`;
}
