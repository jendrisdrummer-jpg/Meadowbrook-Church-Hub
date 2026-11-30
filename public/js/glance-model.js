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
export function slices(list, max = 4) {
  const live = list.filter((s) => s.n > 0).sort((a, b) => b.n - a.n);
  const top = live.slice(0, max);
  if (live.length > max) top.splice(max - 1, max, { name: 'Other', n: live.slice(max - 1).reduce((a, s) => a + s.n, 0) });
  return top.map((s, i) => ({ ...s, i }));
}
const listText = (parts) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] || '');
const donut = (title, list, caption = '') => {
  const s = slices(list);
  return s.length ? { kind: 'donut', slices: s, caption, alt: `${title}: ${listText(s.map((x) => `${x.name.toLowerCase()} ${num(x.n)}`))}.` } : null;
};
// A line needs at least two weeks with something in them; a flat run of zeros says nothing.
const spark = (title, values, fmt = num) => (values.filter((v) => v > 0).length >= 2
  ? { kind: 'spark', values, alt: `${title}: ${values.map((v) => (v == null ? 'no number' : fmt(v))).join(', ')}.` } : null);

const an = (w) => (/^[aeiou]/i.test(w) ? 'an' : 'a');
const STATUS = [['member', 'Members'], ['regular', 'Regulars'], ['guest', 'Guests'], ['inactive', 'Inactive']];

// The Bible studies card: last week's sessions are the headline (the latest complete week, as on the Bible studies page).
function studiesCard(c, ctx, act) {
  const { courses: k, studies: s } = c;
  const w = s.sessions.last_week;
  const going = `${num(s.sessions.active)} ${plural(s.sessions.active, 'study', 'studies')} going`;
  const inCourses = k?.in_courses ? `${num(k.in_courses)} ${plural(k.in_courses, 'person', 'people')} in ${k.running} ${plural(k.running, lc(ctx.courseOne), lc(ctx.courseMany))}` : '';
  const o = { key: c.key, scope: '', title: 'Bible studies', icon: 'book', chart: null,
    actions: [act('Bible studies', '#/studies?tab=sessions', 'book'), k && act(ctx.courseMany, '#/classes', 'cap'), k?.can_add && act(`Add ${an(ctx.courseOne)} ${lc(ctx.courseOne)}`, '#/classes', 'plus', { add: true })].filter(Boolean).slice(0, 3) };
  const wk = s.sessions.weeks.map((x) => x.n);
  if (!w.count) {
    // Nothing logged last week: say so kindly and lead with the studies that are going, never a big 0.
    if (!s.sessions.active) return { ...o, sentence: 'No Bible study sessions were logged last week.', secondary: inCourses, chip: 'Last week' };
    return { ...o, big: num(s.sessions.active), label: `Bible ${plural(s.sessions.active, 'study', 'studies')} going`, chip: 'Right now', secondary: ['No sessions logged last week', inCourses].filter(Boolean).join(' · ') };
  }
  return { ...o, big: num(w.count), label: `${plural(w.count, 'session', 'sessions')} · ${num(w.people)} ${plural(w.people, 'person', 'people')} last week`, chip: 'Last week',
    chart: spark('Bible study sessions per week', wk), secondary: [going, inCourses].filter(Boolean).join(' · ') };
}

// ctx: { me ({ appEditor, siteEditor }), groupOne, groupMany, courseOne, courseMany, fmtDate(day) }
// Returns null when there is nothing worth a card.
export function glanceModel(c, ctx) {
  const act = (label, href, icon, extra = {}) => ({ label, href, icon, ...extra });
  const card = (o) => ({ key: c.key, scope: '', ...o, actions: o.actions.filter(Boolean).slice(0, 3) });

  // When the headline would be 0, the card says something true instead: the next real fact, or one plain sentence.
  const plain = (o, sentence) => card({ ...o, big: '', label: '', chart: null, secondary: '', sentence });

  switch (c.key) {
    case 'people': {
      const o = { title: 'People', icon: 'people', actions: [act('All people', '#/people', 'people'), act('Guests', '#/people', 'hand', { people: 'guest' }), c.can_add && act('Add a person', '#/people', 'plus', { add: true })] };
      if (!c.total) return plain({ ...o, chip: 'Right now' }, 'No people yet. Add the first person to get started.');
      // The donut always covers everyone, so say so; the big number is the 30-day count only when it differs from the total.
      const chart = donut('People by status', STATUS.map(([k, name]) => ({ name, n: c.by_status[k] })), `All ${num(c.total)} ${plural(c.total, 'person', 'people')}`);
      if (!c.new_30 || c.new_30 === c.total) return card({ ...o, big: num(c.total), label: plural(c.total, 'person', 'people'), chip: 'Right now', chart });
      return card({ ...o, big: num(c.new_30), label: 'new in the last 30 days', chip: 'Last 30 days', chart });
    }

    case 'sundays': {
      const hasSpots = c.spots && c.spots.needed > 0;
      const o = { title: 'Sundays', icon: 'calendar', actions: [act('Services', '#/services', 'calendar'), act('Schedule', '#/schedule', 'roster'), act('Attendance', '#/attendance', 'chart')] };
      if (!c.latest && !hasSpots) return null; // nothing recorded and nothing scheduled: no filler
      if (!c.latest?.total) {
        return hasSpots ? card({ ...o, big: `${c.spots.filled} of ${c.spots.needed}`, label: 'volunteer spots filled this week', chip: 'This week', chart: null, secondary: '' })
          : plain({ ...o, chip: 'Last Sunday' }, 'No one was counted at church last Sunday.');
      }
      const weeks = c.weeks.map((w) => w.total);
      return card({
        ...o, big: num(c.latest.total), label: c.is_last_sunday ? 'at church' : `on ${ctx.fmtDate(c.latest.week)}`,
        chip: c.is_last_sunday ? 'Last Sunday' : 'Latest Sunday',
        chart: spark(`Attendance over the last ${weeks.length} Sundays`, weeks),
        secondary: vsText(c.latest.total, c.latest.prev_total, 'a year ago'),
      });
    }

    case 'grow': {
      const { courses: k, studies: s } = c;
      // Anyone who can open Bible studies gets that card, led by last week's sessions; courses stay as a small link and a line.
      if (s?.sessions) return studiesCard(c, ctx, act);
      if (!k && !(s && (s.active || s.finished_30))) return null;
      const inCourses = k?.in_courses ? { big: num(k.in_courses), label: `${plural(k.in_courses, 'person', 'people')} in ${k.running} ${plural(k.running, lc(ctx.courseOne), lc(ctx.courseMany))}` } : null;
      const studies = s?.active ? { big: num(s.active), label: `Bible ${plural(s.active, 'study', 'studies')} going` } : null;
      const finished = (k ? k.finished_30 : s.finished_30) > 0
        ? { big: num(k ? k.finished_30 : s.finished_30), label: k ? `finished a ${lc(ctx.courseOne)}` : `Bible ${plural(s.finished_30, 'study', 'studies')} finished`, chip: 'Last 30 days' } : null;
      const lead = finished || (inCourses && { ...inCourses, chip: 'Right now' }) || (studies && { ...studies, chip: 'Right now' });
      const o = { title: 'Grow', icon: 'cap', actions: [k && act(ctx.courseMany, '#/classes', 'cap'), s && act('Bible studies', '#/studies', 'book'), k?.can_add && act(`Add ${an(ctx.courseOne)} ${lc(ctx.courseOne)}`, '#/classes', 'plus', { add: true })] };
      if (!lead) return plain({ ...o, chip: 'Last 30 days' }, `Nobody has finished a ${lc(ctx.courseOne)} in the last 30 days.`);
      const facts = [inCourses, studies].filter((f) => f && f.label !== lead.label).map((f) => `${f.big} ${f.label}`);
      return card({ ...o, ...lead, chart: null, secondary: facts.join(' · ') });
    }

    case 'groups': {
      const many = ctx.groupMany || c.label;
      if (!c.groups) return null;
      const o = { title: many, icon: 'groups', chip: 'Right now', actions: [act(`All ${lc(many)}`, '#/groups', 'groups'), c.can_add && act(`Add ${an(ctx.groupOne)} ${lc(ctx.groupOne)}`, '#/groups', 'plus', { add: true })] };
      // The donut counts groups by type (what the server counts), and its caption says so.
      const chart = donut(`${many} by type`, c.by_type, `${num(c.groups)} ${plural(c.groups, 'group', 'groups')} by type`);
      // The headline is how many groups are meeting; the people in them (people on the Hub, not a head count) sit quietly under it.
      return card({ ...o, big: num(c.groups), label: `${plural(c.groups, lc(ctx.groupOne), lc(many))} meeting`, chart: chart && (c.people ? chart : { ...chart, caption: 'By type' }),
        secondary: c.people ? `${num(c.people)} ${plural(c.people, 'person', 'people')} from the Hub` : '' });
    }

    case 'outreach': {
      const o = { title: 'Outreach', icon: 'hand', actions: [act('Events', '#/events', 'event'), act('Forms', '#/forms', 'file'), act('Connect cards', '#/connect', 'hand')] };
      const ev = c.events ? `${c.events} upcoming ${plural(c.events, 'event', 'events')}${c.next_event ? `, next: ${c.next_event.title}` : ''}` : 'No events coming up';
      if (!c.total_30) {
        return c.events ? card({ ...o, big: num(c.events), label: `upcoming ${plural(c.events, 'event', 'events')}`, chip: 'Coming up', chart: null, secondary: c.next_event ? `Next: ${c.next_event.title}` : '' })
          : plain({ ...o, chip: 'Last 30 days' }, 'No form responses or connect cards in the last 30 days.');
      }
      const what = c.forms_30 && !c.cards_30 ? 'form responses' : c.cards_30 && !c.forms_30 ? 'connect cards' : 'forms and connect cards';
      return card({
        ...o, big: num(c.total_30), label: what, chip: 'Last 30 days',
        chart: spark('Form responses and connect cards each week', c.weeks.map((w) => w.n)),
        secondary: [ev, vsText(c.total_30, c.prev_30)].filter(Boolean).join(' · '),
      });
    }

    case 'online': {
      // The Hub doesn't count plays, so this is what was added; `plays` is where a real count would go.
      if (!c.total && c.plays == null) return null;
      const plays = c.plays != null;
      const big = plays ? c.plays : c.added_30;
      const o = { title: 'Online', icon: 'play', actions: [act('Media', '#/media', 'play'), ctx.me?.appEditor && act('App', '#/app-builder', 'phone'), ctx.me?.siteEditor && act('Website', '#/website', 'globe')] };
      const look = c.needs_look ? `${c.needs_look} to look at` : '';
      if (!big) {
        return c.total ? card({ ...o, big: num(c.total), label: `${plural(c.total, 'video', 'videos')} published`, chip: 'Right now', chart: null, secondary: look })
          : plain({ ...o, chip: 'Last 30 days' }, 'No media plays in the last 30 days.');
      }
      return card({
        ...o, big: num(big), label: plays ? 'media plays' : `${plural(c.added_30, 'video', 'videos')} added`, chip: 'Last 30 days',
        chart: spark('Videos added each week', c.weeks.map((w) => w.n)),
        secondary: `${num(c.total)} published${look ? ` · ${look}` : ''}`,
      });
    }

    case 'giving': {
      // Giving is church-wide even when Home is filtered to one campus, so say so.
      const o = { title: 'Giving', icon: 'heart', chip: 'Last 30 days', scope: ctx.filtered ? 'Whole church' : '', actions: [act('Giving', '#/giving', 'heart')] };
      if (!c.total_cents) return plain(o, 'No gifts recorded in the last 30 days.');
      return card({
        ...o, big: money(c.total_cents), label: 'given',
        chart: spark('Giving each week', c.weeks.map((w) => w.n), money),
        secondary: `${num(c.gifts)} ${plural(c.gifts, 'gift', 'gifts')} from ${num(c.givers)} ${plural(c.givers, 'giver', 'givers')}${c.prev_cents ? ` · ${vsText(c.total_cents, c.prev_cents)}` : ''}`,
      });
    }
    default:
      return null;
  }
}
