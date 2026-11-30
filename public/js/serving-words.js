// The plain-words side of serving rules, shared by the server and the screens (so the live preview in the
// rule editor says exactly what gets saved). Pure: dates in, answers out, never "today".
//
// A rule is up to three optional parts that must all be met:
//   how often  – certain weeks of the month (1st to 5th), or every other week from a date
//   how many   – at most N distinct service days a month on this team
//   which ones – only certain service types
// "Week N" is the Nth time that weekday falls in its month: ceil(day / 7), so "3rd Sunday" means
// what people expect.

const ORD = ['', '1st', '2nd', '3rd', '4th', '5th'];

export const weekOfMonth = (date) => Math.ceil(Number(String(date).slice(8, 10)) / 7);
const dayNumber = (date) => Math.floor(Date.parse(`${String(date).slice(0, 10)}T00:00:00Z`) / 864e5);

// Every other week from an anchor date: weeks where whole weeks since the anchor is even.
// Works before the anchor too (the pattern runs both ways).
export function onEveryOtherWeek(anchor, date) {
  const weeks = Math.floor((dayNumber(date) - dayNumber(anchor)) / 7);
  return ((weeks % 2) + 2) % 2 === 0;
}

const list = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

export const parseWeeks = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map(Number).filter((n) => n >= 1 && n <= 5);

// Plain words for a rule: "3rd Sundays only", "1st and 3rd Sundays only · at most 2 a month · Sunday 9:00 AM only".
// `day` is the weekday word ("Sunday") when the team's services share one; `typeNames` the chosen services.
export function summary(rule, { day = null, typeNames = [] } = {}) {
  const parts = [];
  const weeks = parseWeeks(rule.weeks);
  if (weeks.length) parts.push(day ? `${list(weeks.map((w) => ORD[w]))} ${day}s only` : `${list(weeks.map((w) => ORD[w]))} week of the month only`);
  else if (rule.every_other_from) parts.push(day ? `Every other ${day}` : 'Every other week');
  if (rule.max_per_month) parts.push(`at most ${rule.max_per_month} a month`);
  if (typeNames.length) parts.push(`${list(typeNames)} only`);
  if (!parts.length) return 'Any week';
  return parts.join(' · ');
}

// True when the rule restricts anything (a note alone doesn't).
export const isRestrictive = (rule) => Boolean(parseWeeks(rule.weeks).length || rule.every_other_from || rule.max_per_month || (rule.service_type_ids || []).length);

export const ORDINALS = ORD;
