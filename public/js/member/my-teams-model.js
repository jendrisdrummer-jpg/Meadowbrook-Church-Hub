// My teams (member app): turns what `GET /schedule?month=` already returns (one answer per month, already limited to the teams this
// account may see and the campuses it covers) into the screen's lists. Pure functions, no clock reads except the `now` passed in,
// so a test can run them on any day.

// "YYYY-MM-DDTHH:MM" on the device's clock, the same shape services are stored in.
export const localStamp = (now = new Date()) => new Date(now.getTime() - now.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);

// The months that cover today and the next `weeks` weeks ("2026-12", "2027-01"), for one /schedule call each.
export function monthsToLoad(now = new Date(), weeks = 8) {
  const end = localStamp(new Date(now.getTime() + weeks * 7 * 864e5)).slice(0, 7);
  const out = [];
  const d = new Date(`${localStamp(now).slice(0, 7)}-15T12:00:00Z`);
  for (let i = 0; i < 4; i++) {
    const m = d.toISOString().slice(0, 7);
    out.push(m);
    if (m >= end) break;
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

// One person's spot: accepted, waiting (asked, no reply yet), declined, or draft (scheduled but not asked yet).
export const kindOf = (a) => (a.status === 'declined' ? 'declined' : a.status === 'accepted' ? 'accepted' : a.sent_at ? 'waiting' : 'draft');

/**
 * @param grids  the `/schedule` answers (any number of months; services seen twice are merged)
 * @param opts   { now, weeks (default 8), teamId (only this team) }
 */
export function buildMyTeams(grids, { now = new Date(), weeks = 8, teamId = null } = {}) {
  const from = localStamp(now);
  const to = localStamp(new Date(now.getTime() + weeks * 7 * 864e5));
  const services = new Map();
  const positions = new Map();
  const cells = new Map();
  for (const g of grids) {
    for (const s of g.services || []) services.set(s.id, s);
    for (const p of g.positions || []) positions.set(p.id, p);
    for (const [k, c] of Object.entries(g.cells || {})) cells.set(k, c);
  }
  const teams = new Map();
  const out = { services: [], waiting: [], gaps: [], drafts: [], teams: [] };
  const waitingBy = new Map();
  const draftsBy = new Map();
  const bucket = (map, p) => {
    if (!map.has(p.team_id)) map.set(p.team_id, { team: { id: p.team_id, name: p.team_name, color: p.team_color }, count: 0, items: [], by: new Map(), can: false });
    return map.get(p.team_id);
  };

  const upcoming = [...services.values()].filter((s) => s.starts_at > from && s.starts_at <= to).sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id - b.id);
  for (const s of upcoming) {
    const byTeam = new Map();
    const counts = { open: 0, waiting: 0, declined: 0, draft: 0 };
    for (const p of [...positions.values()].filter((x) => !teamId || x.team_id === teamId)) {
      const c = cells.get(`${s.id}:${p.id}`);
      if (!c) continue;
      const can = Boolean(s.can_schedule?.[p.team_id]);
      const people = (c.assignments || []).map((a) => ({ ...a, kind: kindOf(a) }));
      const live = people.filter((a) => a.kind !== 'declined').length;
      const open = Math.max(0, (c.needed || 0) - live);
      teams.set(p.team_id, { id: p.team_id, name: p.team_name, color: p.team_color });
      if (!byTeam.has(p.team_id)) byTeam.set(p.team_id, { id: p.team_id, name: p.team_name, color: p.team_color, can, positions: [] });
      byTeam.get(p.team_id).positions.push({ id: p.id, name: p.name, needed: c.needed || 0, open, people });

      const taken = new Set(people.filter((a) => a.kind !== 'declined').map((a) => a.person_id));
      for (const a of people) {
        if (a.kind === 'waiting') {
          const b = bucket(waitingBy, p);
          b.count++; b.items.push({ service_id: s.id, starts_at: s.starts_at, position: p.name, person: a });
          if (can) { b.can = true; b.by.set(s.id, (b.by.get(s.id) || 0) + 1); }
          counts.waiting++;
        } else if (a.kind === 'declined') {
          counts.declined++;
        } else if (a.kind === 'draft') {
          const b = bucket(draftsBy, p);
          b.count++; b.items.push({ service_id: s.id, starts_at: s.starts_at, position: p.name, person: a });
          if (can) { b.can = true; b.by.set(s.id, (b.by.get(s.id) || 0) + 1); }
          counts.draft++;
        }
      }
      // Every empty spot is one line to act on. A spot someone declined is shown by their name ("Find a replacement"); a decline that
      // someone else already covers needs nothing, and the rest of the empty spots are plain open ones.
      const declined = people.filter((a) => a.kind === 'declined');
      for (let i = 0; i < open; i++) {
        const d = declined[i];
        out.gaps.push({ type: d ? 'declined' : 'open', service_id: s.id, starts_at: s.starts_at, campus_short: s.campus_short || s.campus_name, team_id: p.team_id, team_name: p.team_name, position_id: p.id, position: p.name, ...(d ? { person: d, reason: d.decline_reason || '' } : {}), can, taken });
      }
      counts.open += open;
    }
    if (byTeam.size) out.services.push({ id: s.id, starts_at: s.starts_at, campus_id: s.campus_id, campus_name: s.campus_name, campus_short: s.campus_short, title: s.title || s.series_name || '', teams: [...byTeam.values()], counts });
  }
  const done = (m) => [...m.values()].map(({ by, ...b }) => ({ ...b, services: [...by].map(([id, n]) => ({ id, n })), serviceIds: [...by.keys()], mayCount: [...by.values()].reduce((x, y) => x + y, 0) })).sort((a, b) => a.team.name.localeCompare(b.team.name));
  out.waiting = done(waitingBy);
  out.drafts = done(draftsBy);
  out.teams = [...teams.values()].sort((a, b) => a.name.localeCompare(b.name));
  return out;
}
