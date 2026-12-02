// Which service times to show a person: pure (no page, no network), so the campus rules can be tested on their own.
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const clock = (hhmm) => new Date(`2000-01-01T${hhmm}:00`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// The one campus this account belongs to, or null. A person's own campus decides it; with none, an account that
// covers exactly one campus. No campus, or more than one (the pastor who serves at both), means "all campuses".
export function ownCampus(app) {
  const u = app.user;
  if (!u) return null;
  if (u.campus_id) return u.campus_id;
  return Array.isArray(u.campus_ids) && u.campus_ids.length === 1 ? u.campus_ids[0] : null;
}

// "9:00 & 11:00 AM": one meridiem when every time shares it.
export function compactTimes(list) {
  const parts = list.map((t) => clock(t.start_time).replace(/\s/g, ' '));
  const suffix = (s) => s.slice(-2);
  // Only a 12-hour clock has a meridiem to share; a 24-hour one just lists the times.
  const same = /^(AM|PM)$/i.test(suffix(parts[0])) && parts.every((p) => suffix(p) === suffix(parts[0]));
  return (same ? parts.map((p, i) => (i < parts.length - 1 ? p.slice(0, -3) : p)) : parts).join(' & ');
}

// The services to show, grouped by campus: [{ campus_id, name, short, address, times: [t], text }].
// One campus (the person's own, when it has services): that campus first, with all of its times, and nothing else
// unless `all` is asked for (the full Service times list puts the others after it). No campus, or both: every campus,
// labelled by campus.
export function campusServices(app, { all = false } = {}) {
  const own = ownCampus(app);
  const groups = [...Map.groupBy(app.times, (t) => t.campus_id).values()].map((list) => ({
    campus_id: list[0].campus_id, name: list[0].campus_name, short: list[0].campus_short || list[0].campus_name, address: list[0].address, times: list,
  }));
  const mine = groups.find((g) => g.campus_id === own);
  const pick = mine ? (all ? [mine, ...groups.filter((g) => g !== mine)] : [mine]) : groups;
  return pick.map((g) => {
    const days = [...Map.groupBy(g.times, (t) => t.day_of_week)];
    return { ...g, days: days.map(([d, ts]) => d), text: days.map(([d, ts]) => `${days.length > 1 ? `${DAY_NAMES[d].slice(0, 3)} ` : ''}${compactTimes(ts)}`).join(' · ') };
  });
}

