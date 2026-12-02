// Numbers for the staff cards on the member app's Home (Last Sunday). No page code here, so tests can run it.

// The latest Sunday that has a count, and what each campus had: { week, total, campuses: [{ name, n }] }, or { week: null } when
// nothing has been counted. Built from the attendance summary's own rows (GET /attendance/summary), so it covers exactly the
// campuses the account can see and counts them the way the Attendance page does.
export function lastSunday(sum) {
  const w = [...(sum?.weeks || [])].reverse().find((x) => x.total != null);
  if (!w) return { week: null };
  const by = new Map();
  for (const x of sum.services || []) {
    if (x.week !== w.week) continue;
    const c = by.get(x.campus_id) || { name: x.campus_short || x.campus, n: 0 };
    c.n += x.attendance;
    by.set(x.campus_id, c);
  }
  return { week: w.week, total: w.total, campuses: [...by.values()].sort((p, q) => q.n - p.n || p.name.localeCompare(q.name)) };
}
