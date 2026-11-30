// "Your church at a glance": turns the server's summary cards (GET /api/dashboard/glance) into what Home draws.
// Pure (no page code), so the wording, the charts' text alternatives and the actions can be tested.
// The server already left out every card this account may not open; here we only drop quick actions the
// account can't use, and a card with nothing to say.

const plural = (n, one, many) => (n === 1 ? one : many);
const num = (n) => Number(n || 0).toLocaleString('en-US');
export const money = (c) => `$${((c || 0) / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
const lc = (w) => (/[A-Z]/.test(String(w).slice(1)) ? w : String(w).charAt(0).toLowerCase() + String(w).slice(1));

export const pctChange = (now, before) => (before ? Math.round(((now - before) / before) * 100) : null);
export const vsText = (now, before, what = 'the 30 days before') => {
  const p = pctChange(now, before);
  return p == null ? '' : p === 0 ? `same as ${what}` : `${p > 0 ? '↑' : '↓'} ${Math.abs(p)}% vs ${what}`;
};

// Slices for a donut: zero slices dropped, more than `max` folded into "Other". Each gets a colour index.
export function slices(list, max = 5) {
  const live = list.filter((s) => s.n > 0).sort((a, b) => b.n - a.n);
  const top = live.slice(0, max);
  if (live.length > max) top.splice(max - 1, max, { name: 'Other', n: live.slice(max - 1).reduce((a, s) => a + s.n, 0) });
  return top.map((s, i) => ({ ...s, i }));
}
const listText = (parts) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] || '');
const donut = (title, list) => {
  const s = slices(list);
  return s.length ? { kind: 'donut', slices: s, alt: `${title}: ${listText(s.map((x) => `${x.name.toLowerCase()} ${num(x.n)}`))}.` } : null;
};
const spark = (title, values, fmt = num) => (values.filter((v) => v != null).length >= 2
  ? { kind: 'spark', values, alt: `${title}: ${values.map((v) => (v == null ? 'no number' : fmt(v))).join(', ')}.` } : null);

const STATUS = [['member', 'Members'], ['regular', 'Regulars'], ['guest', 'Guests'], ['inactive', 'Inactive']];

// ctx: { me ({ appEditor, siteEditor }), groupOne, groupMany, courseOne, courseMany, fmtDate(day) }
// Returns null when there is nothing worth a card.
export function glanceModel(c, ctx) {
  const act = (label, href, icon, extra = {}) => ({ label, href, icon, ...extra });
  const card = (o) => ({ key: c.key, ...o, actions: o.actions.filter(Boolean).slice(0, 3) });

  switch (c.key) {
    case 'people':
      return card({
        title: 'People', icon: 'people', big: num(c.new_30), label: `new ${plural(c.new_30, 'person', 'people')}`, chip: 'Last 30 days',
        chart: donut('People by status', STATUS.map(([k, name]) => ({ name, n: c.by_status[k] }))),
        secondary: `${num(c.total)} ${plural(c.total, 'person', 'people')} in all`,
        actions: [act('All people', '#/people', 'people'), act('Guests', '#/people', 'hand', { people: 'guest' }), c.can_add && act('Person', '#/people', 'plus', { add: true })],
      });

    case 'sundays': {
      const hasSpots = c.spots && c.spots.needed > 0;
      if (!c.latest && !hasSpots) return null; // nothing recorded and nothing scheduled: no filler
      const weeks = c.weeks.map((w) => w.total);
      return card({
        title: 'Sundays', icon: 'calendar',
        big: c.latest ? num(c.latest.total) : `${c.spots.filled} of ${c.spots.needed}`,
        label: c.latest ? (c.is_last_sunday ? 'at church last Sunday' : `at church on ${ctx.fmtDate(c.latest.week)}`) : 'volunteer spots filled this week',
        chip: c.latest ? (c.is_last_sunday ? 'Last Sunday' : 'Latest Sunday') : 'This week',
        chart: spark(`Attendance over the last ${weeks.length} Sundays`, weeks),
        secondary: c.latest && hasSpots ? `${c.spots.filled} of ${c.spots.needed} volunteer spots filled this week` : (c.latest ? vsText(c.latest.total, c.latest.prev_total, 'a year ago') : ''),
        actions: [act('Services', '#/services', 'calendar'), act('Volunteer schedule', '#/schedule', 'roster'), act('Attendance', '#/attendance', 'chart')],
      });
    }

    case 'grow': {
      const { courses: k, studies: s } = c;
      if (!k && !(s && (s.active || s.finished_30))) return null;
      const parts = [];
      if (k) parts.push(`${num(k.in_courses)} ${plural(k.in_courses, 'person', 'people')} in ${k.running} ${plural(k.running, lc(ctx.courseOne), lc(ctx.courseMany))}`);
      if (s) parts.push(`${num(s.active)} Bible ${plural(s.active, 'study', 'studies')} going`);
      const big = k ? k.finished_30 : s.finished_30;
      return card({
        title: 'Grow', icon: 'cap', big: num(big),
        label: k ? `finished a ${lc(ctx.courseOne)}` : `Bible ${plural(big, 'study', 'studies')} finished`,
        chip: 'Last 30 days', chart: null, secondary: parts.join(' · '),
        actions: [k && act(ctx.courseMany, '#/classes', 'cap'), s && act('Bible studies', '#/studies', 'book'), k?.can_add && act(ctx.courseOne, '#/classes', 'plus', { add: true })],
      });
    }

    case 'groups': {
      const many = ctx.groupMany || c.label;
      if (!c.groups) return null;
      return card({
        title: many, icon: 'groups', big: num(c.people), label: `${plural(c.people, 'person', 'people')} in ${lc(many)}`, chip: 'Right now',
        chart: donut(`${many} by type`, c.by_type),
        secondary: `${num(c.groups)} ${plural(c.groups, lc(ctx.groupOne), lc(many))}`,
        actions: [act(`All ${lc(many)}`, '#/groups', 'groups'), c.can_add && act(ctx.groupOne, '#/groups', 'plus', { add: true })],
      });
    }

    case 'outreach': {
      const ev = c.events ? `${c.events} upcoming ${plural(c.events, 'event', 'events')}${c.next_event ? `, next: ${c.next_event.title}` : ''}` : 'No events coming up';
      const what = c.forms_30 && !c.cards_30 ? 'form responses' : c.cards_30 && !c.forms_30 ? 'connect cards' : 'forms and connect cards';
      return card({
        title: 'Outreach', icon: 'hand', big: num(c.total_30), label: what, chip: 'Last 30 days',
        chart: spark('Form responses and connect cards each week', c.weeks.map((w) => w.n)),
        secondary: [ev, vsText(c.total_30, c.prev_30)].filter(Boolean).join(' · '),
        actions: [act('Events', '#/events', 'event'), act('Forms', '#/forms', 'file'), act('Connect cards', '#/connect', 'hand')],
      });
    }

    case 'online': {
      // The Hub doesn't count plays, so this is what was added; `plays` is where a real count would go.
      if (!c.total && c.plays == null) return null;
      const plays = c.plays != null;
      const big = plays ? c.plays : c.added_30;
      return card({
        title: 'Online', icon: 'play', big: num(big), label: plays ? 'media plays' : `${plural(c.added_30, 'video', 'videos')} added`, chip: 'Last 30 days',
        chart: spark('Videos added each week', c.weeks.map((w) => w.n)),
        secondary: `${num(c.total)} published${c.needs_look ? ` · ${c.needs_look} to look at` : ''}`,
        actions: [act('Media', '#/media', 'play'), ctx.me?.appEditor && act('App', '#/app-builder', 'phone'), ctx.me?.siteEditor && act('Website', '#/website', 'globe')],
      });
    }

    case 'giving':
      return card({
        title: 'Giving', icon: 'heart', big: money(c.total_cents), label: 'given', chip: 'Last 30 days',
        chart: spark('Giving each week', c.weeks.map((w) => w.n), money),
        secondary: `${num(c.gifts)} ${plural(c.gifts, 'gift', 'gifts')} from ${num(c.givers)} ${plural(c.givers, 'giver', 'givers')}${c.prev_cents ? ` · ${vsText(c.total_cents, c.prev_cents)}` : ''}`,
        actions: [act('Giving', '#/giving', 'heart')],
      });
    default:
      return null;
  }
}
