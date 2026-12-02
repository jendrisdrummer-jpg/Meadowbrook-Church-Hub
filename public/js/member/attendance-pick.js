// Which service the app's Take attendance opens first, and how the rest are ordered. Pure (no page code), so a test can
// feed it any day: `today` is a YYYY-MM-DD key and `nowMinutes` the minutes since midnight on the phone's clock.
const dayOf = (s) => s.starts_at.slice(0, 10);
const minutesOf = (s) => Number(s.starts_at.slice(11, 13)) * 60 + Number(s.starts_at.slice(14, 16));

// Returns { first, kind, rest }. kind is 'now' (a service today, the one closest to the time), 'next' (nothing today, so the
// soonest one still to come), 'recent' (nothing coming, so the latest one that has run) or null (no services at all).
// `rest` is every other service: the rest of today by time, then other days newest first, each day by time.
export function pickService(services, today, nowMinutes) {
  const list = [...(services || [])];
  if (!list.length) return { first: null, kind: null, rest: [] };
  const todays = list.filter((s) => dayOf(s) === today);
  let first, kind;
  if (todays.length) {
    first = todays.reduce((best, s) => (Math.abs(minutesOf(s) - nowMinutes) < Math.abs(minutesOf(best) - nowMinutes) ? s : best));
    kind = 'now';
  } else {
    const coming = list.filter((s) => dayOf(s) > today).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    if (coming.length) { first = coming[0]; kind = 'next'; } else {
      first = [...list].sort((a, b) => b.starts_at.localeCompare(a.starts_at))[0];
      kind = 'recent';
    }
  }
  const others = list.filter((s) => s.id !== first.id);
  const days = [...new Set(others.map(dayOf))].sort().reverse().sort((a, b) => (b === today) - (a === today));
  const rest = days.flatMap((d) => others.filter((s) => dayOf(s) === d).sort((a, b) => a.starts_at.localeCompare(b.starts_at)));
  return { first, kind, rest };
}

// Who may open the screen: leaders and above, or anyone with the Attendance switch. The same rule the Hub's page uses
// (`'take-attendance': me.attendance || can('leader')`); the server still decides every request.
export const canTakeAttendance = (user) => Boolean(user && (['leader', 'staff', 'admin'].includes(user.role) || user.switches?.attendance));
